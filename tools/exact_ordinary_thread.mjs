import {parentPort, workerData} from 'node:worker_threads';
import {solveExactOrdinary} from './exact_ordinary.mjs';
import {sharedExactIncumbents} from './exact_ordinary_incumbents.mjs';
import {nodeNormRuntime, v8NormFloorFor} from '../docs/optimization/v8-norm-floor.mjs';

const {input, runtime, deadlineEpochMs, incumbentBuffer, phase, progress, cacheReply, splitFlag} = workerData;
const [curves, kernel, {t: calculate}] = await Promise.all(['curves', 'kernel', 'attributes']
  .map(name => import(new URL(name + '.mjs', runtime))));
if (progress) input.onProgress = event => parentPort.postMessage({progress: event});
const sharedIncumbents = sharedExactIncumbents(incumbentBuffer);
const variableNormLower = v8NormFloorFor(nodeNormRuntime(process));
let cacheCoordinatorAvailable = true;
const reserveMountCache = cacheReply ? bytes => {
  if (!cacheCoordinatorAvailable) return false;
  Atomics.store(cacheReply, 0, 0);
  parentPort.postMessage({mountCacheGrowth: bytes});
  if (Atomics.wait(cacheReply, 0, 0, 2000) === 'timed-out') {
    cacheCoordinatorAvailable = false;
    return false;
  }
  return Atomics.load(cacheReply, 0) === 1;
} : undefined;
// The pool raises splitFlag[0] when a worker is idle; the walk answers with one
// piece of its untried domain (or null) and never visits that piece itself.
const splitRequest = splitFlag ? new Int32Array(splitFlag) : null;
const split = splitRequest ? {
  requested: () => Atomics.load(splitRequest, 0) === 1,
  give: piece => {
    Atomics.store(splitRequest, 0, 0);
    parentPort.postMessage({split: piece});
  },
} : undefined;
// Job wall and thread CPU time: CPU short of wall means the OS kept this
// runnable thread waiting (pool worker_use; solver_performance.md#core-use-2026-12-04).
const threadCpuMs = () => {
  const usage = process.threadCpuUsage?.();
  return usage ? (usage.user + usage.system) / 1000 : NaN;
};
parentPort.on('message', ({partition, rankedStarts}) => {
  const startMs = performance.now(), startCpuMs = threadCpuMs();
  const use = () => ({wall_ms: performance.now() - startMs, cpu_ms: threadCpuMs() - startCpuMs});
  try {
    const result = solveExactOrdinary(input, {curves, kernel, calculate}, {
      partition, phase, deadlineEpochMs, collectArchive: true, sharedIncumbents, rankedStarts, variableNormLower, reserveMountCache,
      split,
    });
    parentPort.postMessage({result, use: use()});
  } catch (error) {
    parentPort.postMessage({error: error?.message ?? String(error), use: use()});
  }
});
