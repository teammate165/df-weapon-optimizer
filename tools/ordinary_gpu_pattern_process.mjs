import {openGpuPatternScorer} from './ordinary_gpu_pattern.mjs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

// Run in a separate process so native driver or Dawn crashes leave the solver alive.
// The device and shader are prepared as soon as the process starts (reported with {ready}),
// so the parent can overlap this cold start with its own sampling and send rows later.
const require = createRequire(new URL('../.scratch/node-gpu-benchmark/package.json', import.meta.url));
const backend = process.platform === 'win32' ? 'd3d12' : process.platform === 'darwin' ? 'metal' : 'vulkan';
const started = performance.now();
const scorer = (async () => {
  const {create, globals} = await import(pathToFileURL(require.resolve('webgpu')).href);
  Object.assign(globalThis, globals);
  const opened = openGpuPatternScorer(create(['backend=' + backend]));
  await opened.ready;
  return opened;
})();
scorer.then(opened => opened.ready).then(
  timings => process.send({ready: true, ...timings, process_ready_ms: performance.now() - started}),
  error => process.send({error: error.message}));

process.once('disconnect', () => process.exit(0));
process.once('message', async rows => {
  try {
    process.send({...await (await scorer).score(rows), backend});
  } catch (error) {
    process.send({error: error.message});
  }
});
