import { readSync, writeSync } from "node:fs";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import wasmPath from "@jitl/quickjs-wasmfile-release-sync/wasm" with { type: "file" };
import { newQuickJSWASMModuleFromVariant, newVariant } from "quickjs-emscripten-core";
import { LEGACY_BRAND } from "../shared/brand";
import { encode, FrameBuffer, RunError, RUNNER_LIMITS } from "./protocol";

const frames = new FrameBuffer();
function receive() {
  const chunk = Buffer.alloc(8192);
  while (true) {
    const frame = frames.next();
    if (frame !== undefined) return frame;
    const count = readSync(0, chunk, 0, chunk.length, null);
    if (count === 0) throw new RunError("RUNNER_ERROR", "Runner input closed.");
    frames.push(chunk.subarray(0, count));
  }
}

function send(frame: unknown) {
  const bytes = Buffer.from(encode(frame, RUNNER_LIMITS.frame) + "\n");
  for (let offset = 0; offset < bytes.length;) {
    offset += writeSync(1, bytes, offset, bytes.length - offset);
  }
}

// Construct the capability surface and capture JSON primitives before running guest code.
const bootstrap = `(invoke, names) => {
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const duxtea = Object.create(null);
  for (const name of parse(names)) {
    const [group, method] = name.split(".");
    const namespace = duxtea[group] ??= Object.create(null);
    namespace[method] = (args = {}) => {
      const response = parse(invoke(name, stringify(args)));
      if (!response.ok) throw new Error(response.message);
      return response.value;
    };
  }
  for (const namespace of Object.values(duxtea)) Object.freeze(namespace);
  Object.defineProperty(globalThis, "duxtea", { value: Object.freeze(duxtea) });
  Object.defineProperty(globalThis, ${JSON.stringify(LEGACY_BRAND)}, { value: duxtea });
  Object.defineProperty(globalThis, "__encodeResult", { value: stringify });
}`;

async function execute(code: string, capabilities: string[]) {
  const module = await newQuickJSWASMModuleFromVariant(newVariant(variant, {
    wasmBinary: await Bun.file(wasmPath).arrayBuffer(),
  }));
  using runtime = module.newRuntime();
  runtime.setMemoryLimit(RUNNER_LIMITS.memory);
  runtime.setMaxStackSize(RUNNER_LIMITS.stack);
  let deadline = performance.now() + RUNNER_LIMITS.cpuMs;
  let interrupted = false;
  runtime.setInterruptHandler(() => (interrupted = performance.now() >= deadline));
  using vm = runtime.newContext();
  let calls = 0;
  let bridgeError: RunError | undefined;
  using invoke = vm.newFunction("invoke", (nameHandle, argsHandle) => {
    try {
      if (++calls > RUNNER_LIMITS.calls) throw new RunError("LIMIT_EXCEEDED", "Capability call limit reached.");
      const name = vm.getString(nameHandle);
      const raw = vm.getString(argsHandle);
      if (!capabilities.includes(name)) throw new RunError("CAPABILITY_DENIED", "Capability unavailable.");
      if (Buffer.byteLength(raw) > RUNNER_LIMITS.argument) {
        throw new RunError("LIMIT_EXCEEDED", "Capability arguments are too large.");
      }
      send({ type: "call", name, args: JSON.parse(raw) });
      const before = performance.now();
      const reply = receive();
      deadline += performance.now() - before;
      if (reply?.type !== "reply") throw new RunError("RUNNER_ERROR", "Invalid broker reply.");
      return vm.newString(encode(reply, RUNNER_LIMITS.frame));
    } catch (error) {
      if (error instanceof RunError) bridgeError = error;
      return vm.newString('{"ok":false,"message":"Capability call failed."}');
    }
  });
  const check = () => {
    if (interrupted) throw new RunError("TIMEOUT", "Script exceeded its execution budget.");
    if (bridgeError) throw bridgeError;
  };
  using setup = vm.unwrapResult(vm.evalCode(bootstrap, "bootstrap.js", { type: "global" }));
  using names = vm.newString(JSON.stringify(capabilities));
  using ready = vm.unwrapResult(vm.callFunction(setup, vm.undefined, invoke, names));
  // Compile the expression separately so it cannot change the trusted wrapper.
  const compiled = vm.evalCode(`(${code}\n)`, "script.js", { type: "global" });
  if (compiled.error) {
    compiled.error.dispose();
    check();
    throw new RunError("INVALID_CODE", "Expected a JavaScript function expression.");
  }
  using fn = compiled.value;
  if (vm.typeof(fn) !== "function") throw new RunError("INVALID_CODE", "Expected a JavaScript function.");
  using wrap = vm.unwrapResult(vm.evalCode("(async (fn, encode) => encode(await fn()))"));
  using stringify = vm.getProp(vm.global, "__encodeResult");
  const called = vm.callFunction(wrap, vm.undefined, fn, stringify);
  if (called.error) {
    called.error.dispose();
    check();
    throw new RunError("SCRIPT_ERROR", "Script execution failed.");
  }
  using promise = called.value;
  while (true) {
    check();
    const state = vm.getPromiseState(promise);
    if (state.type === "fulfilled") {
      using value = state.value;
      if (vm.typeof(value) !== "string") throw new RunError("SCRIPT_ERROR", "Return a JSON value.");
      const json = vm.getString(value);
      if (Buffer.byteLength(json) > RUNNER_LIMITS.result) {
        throw new RunError("LIMIT_EXCEEDED", "Script result is too large.");
      }
      return JSON.parse(json);
    }
    if (state.type === "rejected") {
      state.error.dispose();
      throw new RunError("SCRIPT_ERROR", "Script execution failed.");
    }
    const jobs = runtime.executePendingJobs(32);
    if (jobs.error) {
      jobs.error.dispose();
      check();
      throw new RunError("SCRIPT_ERROR", "Script execution failed.");
    }
    if (jobs.value === 0) throw new RunError("SCRIPT_ERROR", "Script is waiting for an unresolved promise.");
  }
}

export async function runWorker() {
  try {
    const request = receive();
    const value = await execute(request.code, request.capabilities);
    send({ type: "result", value });
  } catch (error) {
    const publicError = error instanceof RunError ? error : new RunError("RUNNER_ERROR", "Runner failed.");
    send({ type: "error", code: publicError.code, message: publicError.message });
  }
}

if (import.meta.main) await runWorker();
