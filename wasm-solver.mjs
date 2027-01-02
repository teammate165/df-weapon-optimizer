// The Rust solver as WebAssembly in the browser: a hand-written WASI preview 1 shim for the
// `wasm32-wasip1` command build (`solver solve --stdin --threads 1`), and a worker wrapper that can stop it.
//
// The search runs synchronously inside the module, so it cannot read a stop message. It runs in its own worker;
// with `--hook-ms` it prints hook lines ({"hook":<progress line>,"results":[rows]}) with the current picks, and a
// stop terminates that worker and returns the last hook's rows, all Best found. Rows are re-checked by the caller
// (tools/rust_core.mjs checkResult). Host-neutral: no node:* imports.
//
//   compileWasm(source) -> WebAssembly.Module
//   runWasm(module, {model, solverRequest, seconds, hookMs, onLine}) -> native solve JSON (synchronous)
//   solveWasm({module, model, solverRequest, seconds, hookMs, signal, onProgress, createWorker}) -> Promise<out>

// The WASI imports the shim implements; a module that declares any other is refused at load.
export const WASI_IMPORTS = Object.freeze(['args_get', 'args_sizes_get', 'environ_get', 'environ_sizes_get', 'clock_time_get',
  'fd_close', 'fd_fdstat_get', 'fd_filestat_get', 'fd_prestat_get', 'fd_prestat_dir_name', 'fd_read', 'fd_write', 'path_open',
  'path_rename', 'poll_oneoff', 'proc_exit', 'random_get']);
const ERRNO = {success: 0, badf: 8, inval: 28, notcapable: 76};

/** Compile the module from a URL, a Response, an ArrayBuffer or bytes, and check its imports. */
export async function compileWasm(source) {
  let bytes = source;
  if (typeof source === 'string' || source instanceof URL) bytes = await fetch(source);
  if (typeof Response !== 'undefined' && bytes instanceof Response) {
    if (!bytes.ok) throw Error(`solver.wasm: HTTP ${bytes.status}`);
    bytes = await bytes.arrayBuffer();
  }
  const module = await WebAssembly.compile(bytes);
  const unknown = WebAssembly.Module.imports(module)
    .filter(entry => entry.module !== 'wasi_snapshot_preview1' || !WASI_IMPORTS.includes(entry.name))
    .map(entry => `${entry.module}.${entry.name}`);
  if (unknown.length) throw Error(`solver.wasm imports what the shim does not provide: ${unknown.join(', ')}`);
  return module;
}

class Exit {
  constructor(code) {
    this.code = code;
  }
}

/** Run one solve to the end on this thread. Hook lines go to `onLine`; returns the result line. */
export function runWasm(module, {model, solverRequest, seconds = 0, hookMs = 0, onLine}) {
  const args = ['solver', 'solve', '--stdin', '--threads', '1', '--seconds', String(seconds),
    ...(hookMs > 0 ? ['--hook-ms', String(hookMs)] : [])];
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const stdin = encoder.encode(`${typeof model === 'string' ? model : JSON.stringify(model)}\n${JSON.stringify(solverRequest)}\n`);
  let stdinAt = 0, pending = '', stderr = '', result = null;
  const argBytes = args.map(arg => encoder.encode(arg + '\0'));
  let memory;
  const u8 = () => new Uint8Array(memory.buffer);
  const view = () => new DataView(memory.buffer);
  const line = text => {
    if (!text.trim()) return;
    const row = JSON.parse(text);
    if (row.solver === 'rust') result = row;
    else if (row.hook || row.found) onLine?.(row);
  };
  const out = (fd, bytes) => {
    if (fd === 1) {
      pending += decoder.decode(bytes, {stream: true});
      let newline;
      while ((newline = pending.indexOf('\n')) >= 0) {
        line(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
      }
    } else {
      stderr = (stderr + decoder.decode(bytes)).slice(-20000);
    }
  };
  const iovecs = (iovs, count) => Array.from({length: count}, (_, i) =>
    [view().getUint32(iovs + 8 * i, true), view().getUint32(iovs + 8 * i + 4, true)]);
  const wasi = {
    args_sizes_get(argc, size) {
      view().setUint32(argc, args.length, true);
      view().setUint32(size, argBytes.reduce((total, bytes) => total + bytes.length, 0), true);
      return ERRNO.success;
    },
    args_get(argv, buffer) {
      for (const [i, bytes] of argBytes.entries()) {
        view().setUint32(argv + 4 * i, buffer, true);
        u8().set(bytes, buffer);
        buffer += bytes.length;
      }
      return ERRNO.success;
    },
    environ_sizes_get(count, size) {
      view().setUint32(count, 0, true);
      view().setUint32(size, 0, true);
      return ERRNO.success;
    },
    environ_get: () => ERRNO.success,
    clock_time_get(id, _precision, time) {
      // 0 realtime, otherwise monotonic (Rust's Instant): nanoseconds.
      const ms = id === 0 ? Date.now() : performance.timeOrigin + performance.now();
      view().setBigUint64(time, BigInt(Math.round(ms * 1e6)), true);
      return ERRNO.success;
    },
    fd_close: () => ERRNO.success,
    fd_fdstat_get(fd, stat) {
      if (fd > 2) return ERRNO.badf;
      u8().fill(0, stat, stat + 24);
      view().setUint8(stat, 2); // character device
      view().setBigUint64(stat + 8, 0xffffffffffffffffn, true);
      view().setBigUint64(stat + 16, 0xffffffffffffffffn, true);
      return ERRNO.success;
    },
    fd_filestat_get(fd, stat) {
      if (fd > 2) return ERRNO.badf;
      u8().fill(0, stat, stat + 64);
      view().setUint8(stat + 16, 2);
      return ERRNO.success;
    },
    // No preopened directories: the model and request come on stdin.
    fd_prestat_get: () => ERRNO.badf,
    fd_prestat_dir_name: () => ERRNO.badf,
    path_open: () => ERRNO.notcapable,
    path_rename: () => ERRNO.notcapable,
    fd_read(fd, iovs, count, read) {
      if (fd !== 0) return ERRNO.badf;
      let total = 0;
      for (const [at, length] of iovecs(iovs, count)) {
        const chunk = stdin.subarray(stdinAt, stdinAt + length);
        u8().set(chunk, at);
        stdinAt += chunk.length;
        total += chunk.length;
        if (chunk.length < length) break;
      }
      view().setUint32(read, total, true);
      return ERRNO.success;
    },
    fd_write(fd, iovs, count, written) {
      if (fd !== 1 && fd !== 2) return ERRNO.badf;
      let total = 0;
      for (const [at, length] of iovecs(iovs, count)) {
        out(fd, u8().slice(at, at + length));
        total += length;
      }
      view().setUint32(written, total, true);
      return ERRNO.success;
    },
    // One thread never sleeps on a condition; any clock subscription fires at once.
    poll_oneoff(subscriptions, events, count, done) {
      for (let i = 0; i < count; i++) {
        const sub = subscriptions + 48 * i, event = events + 32 * i;
        u8().fill(0, event, event + 32);
        view().setBigUint64(event, view().getBigUint64(sub, true), true);
        view().setUint8(event + 10, view().getUint8(sub + 8));
      }
      view().setUint32(done, count, true);
      return ERRNO.success;
    },
    proc_exit(code) {
      throw new Exit(code);
    },
    random_get(buffer, length) {
      for (let at = 0; at < length; at += 65536) {
        crypto.getRandomValues(u8().subarray(buffer + at, buffer + Math.min(length, at + 65536)));
      }
      return ERRNO.success;
    },
  };
  const instance = new WebAssembly.Instance(module, {wasi_snapshot_preview1: wasi});
  memory = instance.exports.memory;
  let code = 0;
  try {
    instance.exports._start();
  } catch (error) {
    if (!(error instanceof Exit)) throw error;
    code = error.code;
  }
  line(pending);
  if ((code !== 0 && code !== 2) || !result) {
    throw Error(`solver.wasm exited ${code}: ${stderr.trim().split('\n').slice(-5).join('\n')}`);
  }
  return result;
}

/** The worker side of solveWasm: run the solve, post hook lines, then the result or the error. */
export function handleWorkerMessage(data, post) {
  try {
    const out = runWasm(data.module, {...data, onLine: line => post({type: 'hook', line})});
    post({type: 'result', out});
  } catch (error) {
    post({type: 'error', message: String(error?.message ?? error)});
  }
}

/** The result of a stopped search: the last hook's rows, its phase with bound and gap. Phases the hook marks proven
 * (they finished before the stop) keep their certified rows; the rest are Best found. */
export function stoppedResult(model, solverRequest, hook) {
  const progress = hook?.hook ?? null;
  const names = solverRequest.alternates || solverRequest.quick?.apart ? ['maximum', 'alternate1', 'alternate2'] : ['maximum', 'minimum', 'balanced'];
  const proves = names.filter((name, i) => hook?.proven?.[i] !== true);
  // Operations proves its three results together, so its open phase is the first result not proven yet. The hook's
  // bound covers every open node, so it bounds Max; an alternate may still come from a parked one and gets none.
  const phase = {max: 'maximum', min: 'minimum', bal: 'balanced', top: proves[0]}[progress?.ph];
  const maxGap = () => {
    const max = hook.results[0]?.loss, lb = progress.lb;
    if (phase !== 'maximum' || !Number.isFinite(max) || !Number.isFinite(lb)) return {bound: null, gap: null};
    return {bound: Math.min(lb, max), gap: Math.max(0, max - lb)};
  };
  const proven = Object.fromEntries(names.map((name, i) => [name, hook?.proven?.[i] === true]));
  return {solver: 'rust', stamp: model.stamp, weapon_id: model.weapon_id, mode: model.mode,
    weights: solverRequest.weights, stat_limits: solverRequest.stat_limits, pattern_max: solverRequest.pattern_max ?? null,
    proven, search_complete: false, interrupted: true, stopped: true,
    // Hook rows carry the solver's own cost; Warfare has no prices.
    results: (hook?.results ?? []).map(row => model.mode === 'mp' ? {...row, cost: null} : row),
    phases: [...names.filter(name => proven[name]).map(name => ({phase: name, ms: 0, nodes: 0, layouts: 0, parked: 0,
      proven: true, bound: null, gap: 0})),
    ...(phase && !proven[phase] ? [{phase, ms: Math.round(progress.t * 1e3), nodes: progress.n, layouts: 0, parked: progress.pk ?? 0,
      proven: false, ...(solverRequest.alternates ? maxGap()
        : {bound: progress.lb ?? progress.ub ?? null, gap: progress.gap ?? null})}] : [])],
    frontier: progress ? {open: progress.fr ?? null, parked: progress.pk ?? null, peak: null} : null,
    stats: {threads: 1, nodes: progress?.n ?? 0, elapsed_ms: progress ? Math.round(progress.t * 1e3) : 0}};
}

/** Solve in a worker. Hook lines go to onProgress; an aborted `signal` terminates the worker and resolves with
 * `stoppedResult` (never rejects for a stop). `createWorker()` returns {postMessage, terminate, onmessage, onerror}. */
export function solveWasm({module, model, solverRequest, seconds = 0, hookMs = 250, signal, onProgress,
  createWorker = () => new Worker(new URL('./wasm-solver-worker.mjs?v=932ce1d1739224e1', import.meta.url), {type: 'module'})}) {
  return new Promise((resolve, reject) => {
    let last = null, settled = false;
    const found = new Map();
    const worker = createWorker();
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', stop);
      worker.terminate();
      fn(value);
    };
    // A quick search's latest builds may come from finished steps, which the current step's hook does not list.
    const labels = ['Max', ...(solverRequest.quick?.apart ? ['Alternate 1', 'Alternate 2'] : ['Min', 'Balanced'])];
    const stop = () => finish(resolve, stoppedResult(model, solverRequest, found.size ? {hook: last?.hook,
      proven: labels.map(label => found.get(label)?.status === 'certified'),
      results: [...found].map(([label, row]) => ({...row, label}))} : last));
    worker.onmessage = ({data}) => {
      // A trade says on each line whether the result is finished (`held`: certified, or Detonation's). The quick build's alternates
      // count once finished: only then does their line carry the limits they were held to.
      if (data.type === 'hook' && data.line.found) {
        if (data.line.label === 'Max' || data.line.found.held || 'held' in data.line) found.set(data.line.label, {...data.line.found, status: data.line.held && data.line.found.status || 'best_found'});
      }
      else if (data.type === 'hook') {
        last = data.line;
        onProgress?.(data.line);
      } else if (data.type === 'result') finish(resolve, data.out);
      else finish(reject, Error(data.message));
    };
    worker.onerror = error => finish(reject, error instanceof Error ? error : Error(error?.message ?? 'solver.wasm worker failed'));
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, {once: true});
    try {
      worker.postMessage({module, model: typeof model === 'string' ? model : JSON.stringify(model), solverRequest, seconds, hookMs});
    } catch (error) {
      finish(reject, error); // terminates the worker
    }
  });
}
