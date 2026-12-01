import {gpuPatternScores} from './ordinary_gpu_pattern.mjs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

// Run in a separate process so native driver or Dawn crashes leave the solver alive.
const require = createRequire(new URL('../.scratch/node-gpu-benchmark/package.json', import.meta.url));
async function patterns(rows) {
  const {create, globals} = await import(pathToFileURL(require.resolve('webgpu')).href);
  Object.assign(globalThis, globals);
  const backend = process.platform === 'win32' ? 'd3d12' : process.platform === 'darwin' ? 'metal' : 'vulkan';
  const gpu = create(['backend=' + backend]);
  return {...await gpuPatternScores(gpu, rows), backend};
}

process.once('message', async rows => {
  try {
    process.send(await patterns(rows));
  } catch (error) {
    process.send({error: error.message});
  }
});
