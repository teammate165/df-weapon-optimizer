// Spike (throwaway): time the Accelerated solver natively vs as WebAssembly (WASI, one thread).
//   node .scratch/wasm-spike/run.mjs <data> <weapon,...> [native|wasm|both]
import {spawnSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {WASI} from 'node:wasi';
import {join, resolve} from 'node:path';
import {exportModel} from '../../../tools/export_accelerated_model.mjs';

const [data, weapons, which = 'both'] = process.argv.slice(2);
const dir = resolve('.scratch/wasm-spike');
mkdirSync(join(dir, 'models'), {recursive: true});
const request = JSON.stringify({weights: JSON.parse(process.env.WEIGHTS ?? '{"pattern":0,"camera":0,"kick":1}'), stat_limits: {}, minimum_stats: []});
const native = resolve('solver/target/release/accelerated.exe');
const wasmFile = resolve(process.env.WASM ?? 'solver/target/wasm32-wasip1/release/accelerated.wasm');
const module = await WebAssembly.compile(readFileSync(wasmFile));

const summary = out => {
  const r = JSON.parse(out.trim().split('\n').at(-1));
  return {results: r.results.map(x => [x.label, x.status, x.cost, x.loss]), nodes: r.phases?.map(p => p.nodes)};
};

for (const weapon of weapons.split(',')) {
  const modelFile = join(dir, 'models', `${weapon}.json`);
  if (!existsSync(modelFile)) {
    const {model} = await exportModel({weapon, mode: 'bd', data: resolve(data)});
    writeFileSync(modelFile, JSON.stringify(model));
  }
  const args = ['solve', '--model', modelFile, '--request', request, '--seconds', '0', '--threads', '1'];
  const row = {weapon};
  if (which !== 'wasm') {
    const t = performance.now();
    const run = spawnSync(native, args, {encoding: 'utf8', maxBuffer: 1 << 30});
    row.native_s = +((performance.now() - t) / 1e3).toFixed(2);
    if (run.status !== 0) row.native_error = run.stderr.slice(-300);
    else row.native = summary(run.stdout);
  }
  if (which !== 'native') {
    // WASI sees the model through a preopened directory; stdout is captured to a file.
    const outFile = join(dir, `${weapon}-wasm.out`);
    const {openSync, closeSync} = await import('node:fs');
    const fd = openSync(outFile, 'w');
    const wasi = new WASI({version: 'preview1', args: ['accelerated', 'solve', '--model', `/m/${weapon}.json`,
      '--request', request, '--seconds', '0', '--threads', '1'], preopens: {'/m': join(dir, 'models')}, stdout: fd,
      returnOnExit: true});
    const t = performance.now();
    const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
    const code = wasi.start(instance);
    row.wasm_s = +((performance.now() - t) / 1e3).toFixed(2);
    closeSync(fd);
    if (code !== 0) row.wasm_error = `exit ${code}`;
    else row.wasm = summary(readFileSync(outFile, 'utf8'));
  }
  if (row.native && row.wasm) row.identical = JSON.stringify(row.native.results) === JSON.stringify(row.wasm.results);
  console.log(JSON.stringify(row));
}
