import {readFile} from 'node:fs/promises';
import {availableParallelism} from 'node:os';
import {Worker} from 'node:worker_threads';
import {combineExactOrdinaryShards, planExactOrdinaryPartitions, runExactOrdinaryPhases} from './exact_ordinary.mjs';
import {rankOrdinaryGpuStarts} from './exact_ordinary_gpu_starts.mjs';
import {exactOrdinaryProgress, exactOrdinaryShardProgress} from './exact_ordinary_progress.mjs';

// One coordinator budget covers concurrent pools in this Node process.
const mountCacheGrowthBudget = 96 * 1024 * 1024;
let reservedMountCacheBytes = 0;

export async function runExactOrdinaryNodePool(input, modules, runtime, {
  workers = Math.min(4, availableParallelism()),
  jobs = workers,
  staged = false,
  gpuStarts = process.env.DF_GPU_STARTS === '1',
} = {}) {
  const start = Date.now();
  if (staged && !input.solver_starts && input.request.mode === 'bd') {
    try {
      input = {...input, solver_starts: JSON.parse(await readFile(
        new URL('../data/solver_starts/' + input.pack.weaponId + '.json', import.meta.url), 'utf8'))};
    } catch {
      // The stock search can still proceed if the start catalog is unavailable.
    }
  }
  const limit = input.request.time_limit_seconds ?? 30;
  const deadlineEpochMs = limit === 0 ? Infinity : start + limit * 1000;
  const partitions = planExactOrdinaryPartitions(input, modules, {workers, jobs, staged});
  const {signal, onProgress, ...payload} = input;
  signal?.throwIfAborted();
  const cap = payload.request.mode === 'bd' ? (payload.request.budget ??
    payload.request.budgets?.[0] ?? payload.shop.weapons[payload.pack.weaponId]?.gunsmithLimit) : null;
  const slots = Number.isSafeInteger(cap) && cap >= 0 && cap < 100000 ? cap + 2 : 1;
  const allFailures = new Map();
  const passTimes = new Map();
  const workerArgs = process.execArgv.filter(arg => !arg.startsWith('--input-type'));
  let gpuReport;
  async function runPass(phase) {
    signal?.throwIfAborted();
    if (Date.now() >= deadlineEpochMs && phase) return [];
    const passStart = performance.now();
    let rankedStarts;
    if (gpuStarts && phase?.kind === 'maximum') {
      const {byPartition, report} = await rankOrdinaryGpuStarts(input, modules, partitions, deadlineEpochMs);
      rankedStarts = byPartition;
      gpuReport = report;
    }
    const incumbentBuffer = new SharedArrayBuffer(slots * BigUint64Array.BYTES_PER_ELEMENT);
    const active = new Map();
    const reports = [];
    const failures = new Map();
    const snapshots = new Map();
    const running = new Set();
    let timer, lastProgress = start, abort;
    let cursor = 0, closed = false;
    function publishProgress(force = false) {
      const now = Date.now();
      if (!onProgress || (!force && now - lastProgress < 250)) return;
      lastProgress = now;
      const partition_progress = partitions.map(({id}) => {
        const row = snapshots.get(id);
        return {id, state: failures.has(id) ? 'failed' : row?.exhausted ? 'closed' :
          running.has(id) ? 'running' : row ? 'incomplete' : 'pending',
          tree_nodes: row?.tree_nodes ?? 0, layouts: row?.layouts ?? 0, evaluated: row?.evaluated ?? 0,
          root_lower_loss: row?.root_lower_loss};
      });
      onProgress({...exactOrdinaryProgress(partitions, snapshots, phase, performance.now() - passStart),
        partition_progress, gpu_starts: gpuReport});
    }
    const runWorker = () => new Promise(resolve => {
      let partition, worker;
      const cacheReply = phase?.kind === 'maximum' && payload.request.mode === 'bd'
        ? new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)) : null;
      let cacheLease = 0;
      const releaseCache = () => {
        reservedMountCacheBytes -= cacheLease;
        cacheLease = 0;
      };
      const fail = error => {
        if (partition && !closed) {
          running.delete(partition.id);
          failures.set(partition.id, error.message ?? String(error));
        }
        partition = undefined;
        resolve();
      };
      const next = () => {
        if (closed || signal?.aborted || Date.now() >= deadlineEpochMs || cursor >= partitions.length) {
          partition = undefined;
          resolve();
          return;
        }
        partition = partitions[cursor++];
        try {
          running.add(partition.id);
          worker.postMessage({partition, rankedStarts: rankedStarts?.get(partition.id)});
        } catch (error) {
          fail(error);
        }
      };
      try {
        worker = new Worker(new URL('./exact_ordinary_thread.mjs', import.meta.url), {
          workerData: {input: payload, runtime: runtime.href, deadlineEpochMs, incumbentBuffer, phase,
            progress: Boolean(onProgress), cacheReply},
          // Node permits Workers to inherit V8 flags such as --jitless,
          // though it rejects the same flags in an explicit execArgv.
          execArgv: workerArgs.length === process.execArgv.length ? undefined : workerArgs,
        });
      } catch (error) {
        partition = partitions[cursor++];
        fail(error);
        return;
      }
      active.set(worker, releaseCache);
      worker.on('error', fail);
      worker.on('exit', releaseCache);
      worker.on('exit', code => fail(Error(`Exact ordinary worker exited before reporting (${code})`)));
      worker.on('message', message => {
        if (message.mountCacheGrowth !== undefined && cacheReply) {
          const bytes = message.mountCacheGrowth;
          const grant = !closed && partition && Atomics.load(cacheReply, 0) === 0 &&
            Number.isSafeInteger(bytes) && bytes > 0 && bytes <= mountCacheGrowthBudget - reservedMountCacheBytes;
          if (grant) {
            cacheLease += bytes;
            reservedMountCacheBytes += bytes;
          }
          Atomics.store(cacheReply, 0, grant ? 1 : -1);
          Atomics.notify(cacheReply, 0);
          return;
        }
        if (!partition || closed) return;
        if (message.result || message.error !== undefined) {
          running.delete(partition.id);
          releaseCache();
          if (message.result) {
            reports.push(message.result);
            snapshots.set(partition.id, exactOrdinaryShardProgress(message.result));
          } else failures.set(partition.id, message.error);
          next();
        } else if (message.progress) {
          snapshots.set(partition.id, message.progress);
          publishProgress();
        }
      });
      next();
    });
    try {
      const races = [Promise.all(Array.from({length: Math.min(workers, partitions.length)}, runWorker))];
      if (Number.isFinite(deadlineEpochMs)) races.push(new Promise(resolve => {
        // Allow workers to deliver their partial archives after the shared deadline.
        timer = setTimeout(resolve, Math.max(0, deadlineEpochMs - Date.now()) + 1500);
      }));
      if (signal) races.push(new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, {once: true});
        if (signal.aborted) abort();
      }));
      await Promise.race(races);
      publishProgress(true);
      if (!reports.length && failures.size && (!phase || phase.kind === 'maximum')) {
        throw Error(failures.values().next().value);
      }
      allFailures.set(phase?.kind, failures);
      return reports;
    } finally {
      closed = true;
      clearTimeout(timer);
      if (abort) signal.removeEventListener('abort', abort);
      await Promise.allSettled([...active].map(async ([worker, releaseCache]) => {
        try { await worker.terminate(); } finally { releaseCache(); }
      }));
      passTimes.set(phase?.kind, performance.now() - passStart);
    }
  }
  const result = staged ? await runExactOrdinaryPhases(partitions, runPass, input, modules)
    : combineExactOrdinaryShards(partitions, await runPass(), input, modules);
  const passes = result.solver.phases ?? [result.solver];
  for (const pass of passes) {
    pass.workers = Math.min(workers, partitions.length);
    pass.partition_count = partitions.length;
    if (jobs > workers) pass.elapsed_ms = passTimes.get(pass.phase) ?? 0;
    for (const part of pass.partitions) {
      const error = allFailures.get(pass.phase)?.get(part.id);
      if (error) part.error = error;
    }
  }
  result.solver.workers = Math.min(workers, partitions.length);
  result.solver.partition_count = partitions.length;
  result.solver.elapsed_ms = Date.now() - start;
  if (gpuReport) result.solver.gpu_starts = gpuReport;
  return result;
}
