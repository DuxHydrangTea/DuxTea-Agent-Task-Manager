import { existsSync, writeFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { TaskManagerDB } from "../../src/store/db";
import { HandoffError } from "../../src/store/handoffs";

const [filename, id, candidate, marker, gate, operation] = Bun.argv.slice(2);
const db = TaskManagerDB.open(filename, "me");
try {
  const handoffs = db.project("demo").handoffs;
  const expectedRevision = handoffs.get(id).revision;
  writeFileSync(marker, "ready");
  const deadline = Date.now() + 10_000;
  while (!existsSync(gate)) {
    if (Date.now() >= deadline) throw new Error("Race barrier timed out");
    await Bun.sleep(10);
  }
  const input = { id, expectedRevision, requestId: randomUUID() };
  const result = operation === "confirm"
    ? handoffs.confirm("me", { ...input, stopped: true, target: candidate })
    : handoffs.resume(candidate, { ...input, token: randomBytes(32).toString("base64url") });
  console.log(JSON.stringify({ result: "ok", state: result.state, target: result.target }));
} catch (err) {
  if (!(err instanceof HandoffError)) throw err;
  console.log(JSON.stringify({ result: err.code }));
} finally {
  db.close();
}
