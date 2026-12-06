import { z } from "zod";
import type { TaskManagerDB } from "../store/db";
import { LEGACY_BRAND } from "../shared/brand";
import { bearer, CodeModeError, digest, parse, randomUUID, secret } from "./common";
import { readCapabilities, type ReadCapability } from "./read";
import { runCode } from "./runner";
import { encode, RunError, RUNNER_LIMITS } from "./protocol";
import { Drafts, draftSchemas, type DraftOperation } from "./drafts";
import { Lifecycle } from "./lifecycle";

export const sdkVersion = "1";
export const scopeSchema = z.enum(["read", "draft", "lifecycle"]);
type Scope = z.infer<typeof scopeSchema>;
export const runSchema = z.object({
  requestId: z.string().uuid(),
  mode: z.enum(["read", "draft"]),
  sdkVersion: z.literal(sdkVersion),
  code: z.string().min(1).max(RUNNER_LIMITS.source),
}).strict();
export type RunInput = z.infer<typeof runSchema>;
export type Credential = { pid: string; agent: string; scopes: Scope[]; id: string };
type RunRow = {
  id: string; fingerprint: string; state: string; result: string | null; error: string | null;
  calls: number; duration: number; used: string;
};
type Active = { controller: AbortController; credential: Credential; launch?: () => void };

export class CodeMode {
  private readonly active = new Map<string, Active>();
  private running = 0;
  private pairingDigest?: string;
  private session?: { digest: string; expires: number };
  readonly drafts: Drafts;
  readonly lifecycle: Lifecycle;

  constructor(readonly kdb: TaskManagerDB, pairingCode?: string) {
    this.pairingDigest = pairingCode && digest(pairingCode);
    kdb.db.exec(`
      CREATE TABLE IF NOT EXISTS code_mode_projects (
        pid TEXT PRIMARY KEY, enabled INTEGER NOT NULL, exclusive INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS code_mode_credentials (
        id TEXT PRIMARY KEY, pid TEXT NOT NULL, agent TEXT NOT NULL, token TEXT UNIQUE NOT NULL,
        scopes TEXT NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS code_mode_runs (
        id TEXT PRIMARY KEY, pid TEXT NOT NULL, agent TEXT NOT NULL, request_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL, code_digest TEXT NOT NULL, state TEXT NOT NULL,
        result TEXT, error TEXT, calls INTEGER DEFAULT 0, duration INTEGER DEFAULT 0,
        used TEXT DEFAULT '[]', created INTEGER NOT NULL, UNIQUE(pid, agent, request_id));
    `);
    kdb.db.query("UPDATE code_mode_runs SET state='failed',error=? WHERE state IN ('queued','running')")
      .run(JSON.stringify({ code: "RUNNER_UNAVAILABLE", message: "Server restarted." }));
    this.drafts = new Drafts(kdb);
    this.lifecycle = new Lifecycle(kdb);
    kdb.db.exec(`CREATE TRIGGER IF NOT EXISTS code_mode_remove_project AFTER DELETE ON projects BEGIN
      DELETE FROM code_mode_projects WHERE pid=OLD.id;
      DELETE FROM code_mode_credentials WHERE pid=OLD.id;
      DELETE FROM code_mode_runs WHERE pid=OLD.id;
      DELETE FROM code_mode_proposals WHERE pid=OLD.id;
      DELETE FROM code_mode_lifecycle WHERE pid=OLD.id;
    END`);
  }

  settings(pid: string) {
    const row = this.kdb.db.query<{ enabled: number; exclusive: number }, [string]>(
      "SELECT enabled,exclusive FROM code_mode_projects WHERE pid=?").get(pid);
    return { enabled: !!row?.enabled, exclusive: !!row?.exclusive };
  }

  setSettings(pid: string, enabled: boolean, exclusive = this.settings(pid).exclusive) {
    this.kdb.project(pid).meta();
    this.kdb.db.query(`INSERT INTO code_mode_projects(pid,enabled,exclusive) VALUES(?,?,?)
      ON CONFLICT(pid) DO UPDATE SET enabled=excluded.enabled,exclusive=excluded.exclusive`)
      .run(pid, +enabled, +(enabled && exclusive));
    if (!enabled) for (const active of this.active.values()) {
      if (active.credential.pid === pid) active.controller.abort();
    }
    return this.settings(pid);
  }

  pair(code: string) {
    if (!this.pairingDigest || digest(code) !== this.pairingDigest) {
      throw new CodeModeError("UNAUTHORIZED", 401, "Pairing code invalid or already used.");
    }
    this.pairingDigest = undefined;
    const token = secret();
    this.session = { digest: digest(token), expires: Date.now() + 8 * 60 * 60 * 1000 };
    return { token, expires: this.session.expires };
  }

  authorizeOperator(request: Request, pid: string) {
    const token = bearer(request);
    if (!token || !this.session || this.session.expires <= Date.now() || digest(token) !== this.session.digest) {
      throw new CodeModeError("UNAUTHORIZED", 401, "An operator session is required.");
    }
    return this.kdb.project(pid).meta().settings.me;
  }

  credentials(pid: string) {
    return this.kdb.db.query<{ id: string; agent: string; scopes: string; expires: number; revoked: number }, [string]>(
      "SELECT id,agent,scopes,expires,revoked FROM code_mode_credentials WHERE pid=? ORDER BY expires DESC")
      .all(pid).map((row) => ({ ...row, scopes: JSON.parse(row.scopes) as Scope[], revoked: !!row.revoked }));
  }

  issue(pid: string, agent: string, scopes: Scope[], ttlMinutes: number) {
    if (!this.settings(pid).enabled) throw new CodeModeError("FORBIDDEN", 403, "Code Mode is disabled.");
    if (!this.kdb.project(pid).meta().members.some((member) => member.agent && member.name === agent)) {
      throw new CodeModeError("FORBIDDEN", 403, "Choose a registered agent on this project.");
    }
    const id = randomUUID();
    const token = secret();
    const expires = Date.now() + ttlMinutes * 60000;
    this.kdb.db.query("INSERT INTO code_mode_credentials(id,pid,agent,token,scopes,expires) VALUES(?,?,?,?,?,?)")
      .run(id, pid, agent, digest(token), JSON.stringify(scopes), expires);
    return { id, agent, scopes, expires, token };
  }

  revoke(pid: string, id: string) {
    this.kdb.db.query("UPDATE code_mode_credentials SET revoked=1 WHERE id=? AND pid=?").run(id, pid);
    for (const active of this.active.values()) if (active.credential.id === id) active.controller.abort();
  }

  authorize(request: Request, pid?: string) {
    const token = bearer(request);
    const record = token && this.kdb.db.query<{ id: string; pid: string }, [string]>(
      "SELECT id,pid FROM code_mode_credentials WHERE token=?").get(digest(token));
    if (!record) throw new CodeModeError("UNAUTHORIZED", 401, "A Code Mode credential is required.");
    if (pid && record.pid !== pid) throw new CodeModeError("FORBIDDEN", 403, "Credential scope mismatch.");
    return this.check(record.id, record.pid);
  }

  check(id: string, pid: string, scope?: Scope): Credential {
    const row = this.kdb.db.query<{ agent: string; scopes: string; expires: number; revoked: number }, [string, string]>(
      "SELECT agent,scopes,expires,revoked FROM code_mode_credentials WHERE id=? AND pid=?").get(id, pid);
    if (!row || row.revoked || row.expires <= Date.now()) {
      throw new CodeModeError("UNAUTHORIZED", 401, "Credential expired or revoked.");
    }
    const scopes = JSON.parse(row.scopes) as Scope[];
    if (!this.settings(pid).enabled || (scope && !scopes.includes(scope)) ||
      !this.kdb.project(pid).meta().members.some((member) => member.agent && member.name === row.agent)) {
      throw new CodeModeError("FORBIDDEN", 403, "Credential scope unavailable.");
    }
    return { agent: row.agent, id, pid, scopes };
  }

  catalog(credential: Credential, name?: string, offset = 0, limit = 20) {
    this.check(credential.id, credential.pid, "read");
    const entries: Array<[string, z.ZodType]> = Object.entries(readCapabilities).map(([name, capability]) => [name, capability.schema]);
    if (credential.scopes.includes("draft")) entries.push(...Object.entries(draftSchemas));
    const all = entries
      .filter(([key]) => !name || `duxtea.${key}`.includes(name.replace(`${LEGACY_BRAND}.`, "duxtea.")))
      .map(([name, schema]) => ({ name: `duxtea.${name}`, inputSchema: z.toJSONSchema(schema, { io: "input" }) }));
    return { sdkVersion, items: all.slice(offset, offset + limit), nextOffset: offset + limit < all.length ? offset + limit : null };
  }

  private runRow(id: string, pid: string, agent?: string) {
    const row = this.kdb.db.query<RunRow, [string, string, string | null, string | null]>(
      "SELECT * FROM code_mode_runs WHERE id=? AND pid=? AND (? IS NULL OR agent=?)").get(id, pid, agent ?? null, agent ?? null);
    if (!row) throw new CodeModeError("NOT_FOUND", 404, "Run unavailable.");
    return row;
  }

  get(id: string, pid: string, agent?: string) {
    const row = this.runRow(id, pid, agent);
    const proposal = this.kdb.db.query<{ id: string }, [string]>("SELECT id FROM code_mode_proposals WHERE run=?").get(id);
    return { runId: row.id, status: row.state, result: row.result === null ? undefined : JSON.parse(row.result),
      proposalId: proposal?.id, error: row.error ? JSON.parse(row.error) : undefined, calls: row.calls, durationMs: row.duration };
  }

  cancel(id: string, credential: Credential) {
    this.runRow(id, credential.pid, credential.agent);
    this.active.get(id)?.controller.abort();
    return this.get(id, credential.pid, credential.agent);
  }

  async run(credential: Credential, value: unknown) {
    const input = parse(runSchema, value);
    const { id: credentialId, agent, pid } = credential;
    this.check(credentialId, pid, "read");
    if (input.mode === "draft") this.check(credentialId, pid, "draft");
    if (Buffer.byteLength(input.code) > RUNNER_LIMITS.source) {
      throw new CodeModeError("LIMIT_EXCEEDED", 413, "Script source is too large.");
    }
    const fingerprint = digest(JSON.stringify([input.mode, input.sdkVersion, input.code]));
    const existing = this.kdb.db.query<RunRow, [string, string, string]>(
      "SELECT * FROM code_mode_runs WHERE pid=? AND agent=? AND request_id=?").get(pid, agent, input.requestId);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new CodeModeError("CONFLICT", 409, "Request ID is already in use.");
      return this.get(existing.id, pid, agent);
    }
    if (this.active.size >= 4 || [...this.active.values()].some((active) => active.credential.agent === agent &&
      active.credential.pid === pid)) throw new CodeModeError("LIMIT_EXCEEDED", 429, "Runner is busy.");
    const id = randomUUID();
    const queued = this.running >= 2;
    this.kdb.db.query(`INSERT INTO code_mode_runs(id,pid,agent,request_id,fingerprint,code_digest,state,created)
      VALUES(?,?,?,?,?,?,?,?)`).run(id, pid, agent, input.requestId, fingerprint, digest(input.code), queued ? "queued" : "running", Date.now());
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(new RunError("TIMEOUT", "Run exceeded its time budget.")), RUNNER_LIMITS.wallMs);
    const slot: Active = { controller, credential };
    this.active.set(id, slot);
    const launch = () => {
      slot.launch = undefined;
      this.running++;
      return this.execute(id, credential, input, controller).finally(() => {
        clearTimeout(deadline);
        this.active.delete(id);
        this.running--;
        const next = [...this.active.values()].find((entry) => entry.launch);
        next?.launch?.();
      });
    };
    if (!queued) return launch();
    slot.launch = () => {
      void launch().catch(() => {
        this.kdb.db.query("UPDATE code_mode_runs SET state='failed',error=? WHERE id=? AND state IN ('queued','running')")
          .run(JSON.stringify({ code: "RUNNER_UNAVAILABLE", message: "Queued run failed." }), id);
      });
    };
    controller.signal.addEventListener("abort", () => {
      if (!slot.launch) return;
      slot.launch = undefined;
      this.active.delete(id);
      clearTimeout(deadline);
      const failure = controller.signal.reason instanceof RunError ? controller.signal.reason :
        new RunError("CANCELED", "Run canceled.");
      this.kdb.db.query("UPDATE code_mode_runs SET state=?,error=? WHERE id=? AND state='queued'")
        .run(failure.code === "TIMEOUT" ? "timed_out" : "canceled",
          JSON.stringify({ code: failure.code, message: failure.message }), id);
    }, { once: true });
    return this.get(id, pid, agent);
  }

  private async execute(id: string, credential: Credential, input: RunInput, controller: AbortController) {
    const { id: credentialId, pid, agent } = credential;
    const start = performance.now();
    const store = this.kdb.project(pid);
    const used = new Set<string>();
    const operations: DraftOperation[] = [];
    const capabilities = Object.keys(readCapabilities);
    if (input.mode === "draft") capabilities.push(...Object.keys(draftSchemas));
    let proposalFailure: unknown;
    let calls = 0;
    let rows = 0;
    let state = "succeeded";
    let result: string | null = null;
    let error: string | null = null;
    const count = (size: number) => {
      rows += size;
      if (rows > 200) {
        controller.abort();
        throw new RunError("LIMIT_EXCEEDED", "Run row limit reached.");
      }
    };
    try {
      this.check(credentialId, pid, "read");
      if (input.mode === "draft") this.check(credentialId, pid, "draft");
      this.kdb.db.query("UPDATE code_mode_runs SET state='running' WHERE id=? AND state='queued'").run(id);
      const output = await runCode(input.code, capabilities, (name, args) => {
        this.check(credentialId, pid, "read");
        calls++;
        used.add(name);
        if (Object.hasOwn(draftSchemas, name)) {
          this.check(credentialId, pid, "draft");
          try { return this.drafts.collect(store, operations, name as keyof typeof draftSchemas, args); }
          catch (error) { proposalFailure = error; throw error; }
        }
        const capability = readCapabilities[name as ReadCapability];
        parse(capability.schema as z.ZodType, args);
        return capability.run(store, args, count);
      }, controller.signal);
      this.check(credentialId, pid, "read");
      if (proposalFailure) throw proposalFailure;
      result = encode(output, RUNNER_LIMITS.result);
    } catch (cause) {
      const failure = rows > 200 ? new RunError("LIMIT_EXCEEDED", "Run row limit reached.") :
        controller.signal.reason instanceof RunError ? controller.signal.reason :
        proposalFailure instanceof CodeModeError || proposalFailure instanceof RunError ? proposalFailure :
        cause instanceof RunError || cause instanceof CodeModeError ? cause :
          new RunError("RUNNER_ERROR", "Runner failed.");
      state = failure.code === "TIMEOUT" ? "timed_out" : failure.code === "CANCELED" ? "canceled" : "failed";
      const publicCode = failure.code === "INVALID_CODE" ? "INVALID_REQUEST" :
        failure.code === "RUNNER_ERROR" ? "RUNNER_UNAVAILABLE" :
        failure.code === "CAPABILITY_DENIED" ? "FORBIDDEN" : failure.code;
      error = JSON.stringify({ code: publicCode, message: failure.message });
    }
    this.kdb.atomic(() => {
      if (state === "succeeded" && result !== null && operations.length) {
        this.drafts.save(credential, id, operations, result);
      }
      this.kdb.db.query("UPDATE code_mode_runs SET state=?,result=?,error=?,calls=?,duration=?,used=? WHERE id=?")
        .run(state, result, error, calls, Math.round(performance.now() - start), JSON.stringify([...used]), id);
    });
    return this.get(id, pid, agent);
  }

  recentRuns(pid: string) {
    return this.kdb.db.query("SELECT id,agent,state,calls,duration,used,created,error FROM code_mode_runs WHERE pid=? ORDER BY rowid DESC LIMIT 25").all(pid);
  }

  async checkRunner() {
    const result = await runCode("() => true", [], () => null);
    if (result !== true) throw new CodeModeError("RUNNER_UNAVAILABLE", 503, "Runner returned an unexpected result.");
    return { ok: true };
  }
}
