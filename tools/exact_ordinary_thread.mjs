import {parentPort, workerData} from 'node:worker_threads';
import {solveExactOrdinary} from './exact_ordinary.mjs';
import {sharedExactIncumbents} from './exact_ordinary_incumbents.mjs';
import {nodeNormRuntime, v8NormFloorFor} from '../docs/optimization/v8-norm-floor.mjs';

const {input, runtime, deadlineEpochMs, incumbentBuffer, phase, progress, cacheReply} = workerData;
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
parentPort.on('message', ({partition, rankedStarts}) => {
  try {
    const result = solveExactOrdinary(input, {curves, kernel, calculate}, {
      partition, phase, deadlineEpochMs, collectArchive: true, sharedIncumbents, rankedStarts, variableNormLower, reserveMountCache,
    });
    parentPort.postMessage({result});
  } catch (error) {
    parentPort.postMessage({error: error?.message ?? String(error)});
  }
});
