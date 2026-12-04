import {readFile} from 'node:fs/promises';
import {availableParallelism, constants, getPriority, setPriority} from 'node:os';
import {Worker} from 'node:worker_threads';
import {combineExactOrdinaryShards, combineExactOrdinarySplit, planExactOrdinaryPartitions,
  runExactOrdinaryPhases} from './exact_ordinary.mjs';
import {rankOrdinaryGpuStarts} from './exact_ordinary_gpu_starts.mjs';
import {exactOrdinaryProgress, exactOrdinaryShardProgress} from './exact_ordinary_progress.mjs';

// Windows 11 runs a windowless background process (a sweep case, the Workshop
// bridge) on the efficiency cores only of a hybrid CPU, after about 3 s. An
// above-normal priority class keeps the workers on performance cores too
// (docs/optimization/solver_performance.md#core-use-2026-12-04). Opt in with
// DF_PROOF_PRIORITY=above_normal (an os.constants.priority name without
// PRIORITY_); by default the process priority is left alone.
export function applyProofPriority(name = process.env.DF_PROOF_PRIORITY) {
  if (!name) return undefined;
  const value = constants.priority['PRIORITY_' + name.toUpperCase()];
  if (value === undefined) throw Error(`Unknown DF_PROOF_PRIORITY ${name}`);
  try {
    if (getPriority() !== value) setPriority(value);
  } catch {
    // Raising priority needs privileges outside Windows; the proof is unaffected.
  }
  return getPriority();
}

// One coordinator budget covers concurrent pools in this Node process.
const mountCacheGrowthBudget = 96 * 1024 * 1024;
let reservedMountCacheBytes = 0;

export async function runExactOrdinaryNodePool(input, modules, runtime, {
  workers = Math.min(4, availableParallelism()),
  jobs = workers,
  staged = false,
  gpuStarts = process.env.DF_GPU_STARTS === '1',
  // A job must run this long before an idle worker may split it; also the
  // wait before asking again a job that had nothing to give.
  splitAfterMs = 1000,
} = {}) {
  const start = Date.now();
  const processPriority = applyProofPriority();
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
  const workerUse = new Map();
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
    // Jobs are whole partitions (owners) or pieces split from a running job
    // (docs/optimization/problem_definition.md#splitting-an-open-partition). A
    // partition reports once its owner and every piece split from it are done.
    const roots = new Map(partitions.map(partition => [partition.id, {partition, open: 1, shards: [], jobs: []}]));
    const queue = partitions.map(partition => ({partition, root: roots.get(partition.id), owner: true}));
    for (const job of queue) job.root.jobs.push(job);
    const reports = [];
    const failures = new Map();
    const snapshots = new Map();
    const lanes = [];
    let timer, lastProgress = start, abort, closed = false, openRoots = partitions.length, splitJobs = 0;
    let soleRoot, soleSince;
    // Lane time with a job (busy), its thread CPU time, and lane time without a job (idle).
    const use = {busy_ms: 0, cpu_ms: 0, idle_ms: 0};
    let resolveDone;
    const done = new Promise(resolve => { resolveDone = resolve; });
    const rootSnapshot = root => {
      const owner = root.jobs[0].progress;
      if (!owner) return undefined;
      const sum = key => root.jobs.reduce((total, job) => total + (job.progress?.[key] ?? 0), 0);
      return {...owner, exhausted: false, tree_nodes: sum('tree_nodes'), layouts: sum('layouts'),
        evaluated: sum('evaluated'), calibration_evaluations: sum('evaluated')};
    };
    function publishProgress(force = false) {
      const now = Date.now();
      if (!onProgress || (!force && now - lastProgress < 250)) return;
      lastProgress = now;
      for (const root of roots.values()) {
        if (root.open > 0 && !root.failed) {
          const row = rootSnapshot(root);
          if (row) snapshots.set(root.partition.id, row);
        }
      }
      const partition_progress = partitions.map(({id}) => {
        const row = snapshots.get(id), root = roots.get(id);
        return {id, state: root.failed ? 'failed' : row?.exhausted ? 'closed' :
          root.jobs.some(job => job.running) ? 'running' : row ? 'incomplete' : 'pending',
          tree_nodes: row?.tree_nodes ?? 0, layouts: row?.layouts ?? 0, evaluated: row?.evaluated ?? 0,
          root_lower_loss: row?.root_lower_loss,
          jobs: root.jobs.filter(job => job.running).length,
          mount_bound_evaluations: row?.mount_bound_evaluations ?? 0,
          mount_bound_cache_hits: row?.mount_bound_cache_hits ?? 0,
          mount_bound_activation_hits: row?.mount_bound_activation_hits ?? 0,
          mount_bound_declined: row?.mount_bound_declined ?? 0,
          mount_stat_bound_status: row?.mount_stat_bound_status,
          mount_stat_bound_cuts: row?.mount_stat_bound_cuts ?? 0};
      });
      let tail;
      if (soleRoot) {
        const running = soleRoot.jobs.filter(job => job.running);
        tail = {id: soleRoot.partition.id, elapsed_ms: performance.now() - soleSince,
          tree_nodes: soleRoot.jobs[0].progress?.tree_nodes ?? 0, jobs: running.length,
          helpers: running.filter(job => !job.owner).length,
          helper_nodes: soleRoot.jobs.filter(job => !job.owner)
            .reduce((sum, job) => sum + (job.progress?.tree_nodes ?? 0), 0)};
      }
      onProgress({...exactOrdinaryProgress(partitions, snapshots, phase, performance.now() - passStart),
        partition_progress, active_jobs: lanes.filter(lane => lane.job).length, workers: lanes.length,
        split_jobs: splitJobs, tail_partition: tail, gpu_starts: gpuReport});
    }
    const finishRoot = root => {
      openRoots--;
      if (!root.failed) {
        try {
          const report = root.shards.length === 1 ? root.shards[0]
            : combineExactOrdinarySplit(payload, modules, root.partition, root.shards, phase?.kind);
          reports.push(report);
          snapshots.set(root.partition.id, exactOrdinaryShardProgress(report));
        } catch (error) {
          root.failed = true;
          failures.set(root.partition.id, error.message ?? String(error));
        }
      }
      const open = [...roots.values()].filter(row => row.open > 0);
      if (open.length === 1 && soleRoot !== open[0]) {
        soleRoot = open[0];
        soleSince = performance.now();
      } else if (open.length !== 1) soleRoot = undefined;
      publishProgress(true);
      if (!openRoots) resolveDone();
    };
    const endJob = (job, result, error) => {
      job.running = false;
      if (result) job.progress = exactOrdinaryShardProgress(result);
      const {root} = job;
      if (error !== undefined && !root.failed) {
        root.failed = true;
        failures.set(root.partition.id, error);
      } else if (result) root.shards.push(result);
      if (--root.open === 0) finishRoot(root);
    };
    const now = () => Date.now();
    // Each idle worker asks the longest-running job for one piece of its untried domain.
    const requestSplits = () => {
      if (closed || queue.length || signal?.aborted || now() >= deadlineEpochMs) return;
      const idle = lanes.filter(lane => !lane.job && !lane.dead).length;
      let need = idle - lanes.filter(lane => lane.splitPending).length;
      if (need <= 0) return;
      const t = now();
      const victims = lanes.filter(lane => lane.job && !lane.splitPending && t - lane.job.startedAt >= splitAfterMs &&
        t >= lane.noSplitUntil).sort((a, b) => a.job.startedAt - b.job.startedAt);
      for (const lane of victims) {
        if (need-- <= 0) break;
        lane.splitPending = true;
        Atomics.store(lane.splitFlag, 0, 1);
      }
    };
    const dispatch = () => {
      if (closed) return;
      for (const lane of lanes) {
        if (lane.job || lane.dead) continue;
        if (signal?.aborted || now() >= deadlineEpochMs) break;
        let job;
        while ((job = queue.shift()) && job.root.failed) endJob(job);
        if (!job) break;
        lane.job = job;
        job.running = true;
        job.startedAt = now();
        use.idle_ms += performance.now() - lane.idleSince;
        lane.noSplitUntil = 0;
        try {
          lane.worker.postMessage({partition: job.partition,
            rankedStarts: job.owner ? rankedStarts?.get(job.partition.id) : undefined});
        } catch (error) {
          lane.job = undefined;
          endJob(job, undefined, error.message ?? String(error));
        }
      }
      requestSplits();
    };
    const startLane = () => {
      const lane = {splitFlag: new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)),
        splitPending: false, noSplitUntil: 0, cacheLease: 0, idleSince: performance.now()};
      const cacheReply = phase?.kind === 'maximum' && payload.request.mode === 'bd'
        ? new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)) : null;
      const releaseCache = () => {
        reservedMountCacheBytes -= lane.cacheLease;
        lane.cacheLease = 0;
      };
      lane.releaseCache = releaseCache;
      const settle = (result, error) => {
        const job = lane.job;
        lane.job = undefined;
        lane.idleSince = performance.now();
        lane.splitPending = false;
        Atomics.store(lane.splitFlag, 0, 0);
        releaseCache();
        if (job && !closed) endJob(job, result, error);
      };
      const worker = lane.worker = new Worker(new URL('./exact_ordinary_thread.mjs', import.meta.url), {
        workerData: {input: payload, runtime: runtime.href, deadlineEpochMs, incumbentBuffer, phase,
          progress: Boolean(onProgress), cacheReply, splitFlag: lane.splitFlag.buffer},
        // Node permits Workers to inherit V8 flags such as --jitless,
        // though it rejects the same flags in an explicit execArgv.
        execArgv: workerArgs.length === process.execArgv.length ? undefined : workerArgs,
      });
      const die = error => {
        if (lane.dead) return;
        lane.dead = true;
        settle(undefined, error);
        if (closed) return;
        dispatch();
        if (lanes.every(row => row.dead)) for (const job of queue.splice(0)) endJob(job, undefined, error);
      };
      worker.on('error', error => die(error.message ?? String(error)));
      worker.on('exit', releaseCache);
      worker.on('exit', code => die(`Exact ordinary worker exited before reporting (${code})`));
      worker.on('message', message => {
        if (message.mountCacheGrowth !== undefined && cacheReply) {
          const bytes = message.mountCacheGrowth;
          const grant = !closed && lane.job && Atomics.load(cacheReply, 0) === 0 &&
            Number.isSafeInteger(bytes) && bytes > 0 && bytes <= mountCacheGrowthBudget - reservedMountCacheBytes;
          if (grant) {
            lane.cacheLease += bytes;
            reservedMountCacheBytes += bytes;
          }
          Atomics.store(cacheReply, 0, grant ? 1 : -1);
          Atomics.notify(cacheReply, 0);
          return;
        }
        if (!lane.job || closed) return;
        if (message.use) {
          use.busy_ms += message.use.wall_ms;
          use.cpu_ms += message.use.cpu_ms;
        }
        if (message.split !== undefined) {
          lane.splitPending = false;
          if (message.split) {
            // The owner has already stopped short of this piece, so it must be searched.
            const job = {partition: message.split, root: lane.job.root, owner: false};
            job.root.open++;
            job.root.jobs.push(job);
            queue.push(job);
            splitJobs++;
          } else lane.noSplitUntil = now() + splitAfterMs;
          dispatch();
        } else if (message.result || message.error !== undefined) {
          settle(message.result, message.error);
          dispatch();
        } else if (message.progress) {
          lane.job.progress = message.progress;
          publishProgress();
        }
      });
      lanes.push(lane);
    };
    for (let i = 0; i < Math.min(workers, partitions.length); i++) {
      try {
        startLane();
      } catch (error) {
        if (!lanes.length) throw error;
        break;
      }
    }
    dispatch();
    const splitPoll = setInterval(dispatch, 250);
    try {
      const races = [done];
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
      clearInterval(splitPoll);
      clearTimeout(timer);
      if (abort) signal.removeEventListener('abort', abort);
      await Promise.allSettled(lanes.map(async lane => {
        try { await lane.worker.terminate(); } finally { lane.releaseCache(); }
      }));
      const passEnd = performance.now();
      passTimes.set(phase?.kind, passEnd - passStart);
      for (const lane of lanes) if (!lane.job) use.idle_ms += passEnd - lane.idleSince;
      workerUse.set(phase?.kind, Object.fromEntries(Object.entries(use).map(([key, ms]) => [key, Math.round(ms)])));
    }
  }
  const result = staged ? await runExactOrdinaryPhases(partitions, runPass, input, modules)
    : combineExactOrdinaryShards(partitions, await runPass(), input, modules);
  const passes = result.solver.phases ?? [result.solver];
  for (const pass of passes) {
    pass.workers = Math.min(workers, partitions.length);
    pass.partition_count = partitions.length;
    if (jobs > workers) pass.elapsed_ms = passTimes.get(pass.phase) ?? 0;
    if (workerUse.has(pass.phase)) pass.worker_use = workerUse.get(pass.phase);
    for (const part of pass.partitions) {
      const error = allFailures.get(pass.phase)?.get(part.id);
      if (error) part.error = error;
    }
  }
  result.solver.workers = Math.min(workers, partitions.length);
  result.solver.partition_count = partitions.length;
  result.solver.elapsed_ms = Date.now() - start;
  if (gpuReport) result.solver.gpu_starts = gpuReport;
  if (processPriority !== undefined) result.solver.process_priority = processPriority;
  return result;
}
