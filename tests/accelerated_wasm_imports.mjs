// The browser's WebAssembly build of the Accelerated solver, without game data: it is not older than the Rust
// source, and builder/accelerated-wasm.mjs's WASI shim provides every call it imports (a missing one makes the
// live site fall back to Node). Rebuild: cargo build --release --target wasm32-wasip1 --bin accelerated
// --manifest-path solver/Cargo.toml
//
//   node tests/accelerated_wasm_imports.mjs [--wasm <file>]
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {parseFlags, REPO} from '../tools/proof_cli.mjs';
import {compileAcceleratedWasm} from '../builder/accelerated-wasm.mjs';

const {flags} = parseFlags(process.argv.slice(2), {usage: 'node tests/accelerated_wasm_imports.mjs [--wasm <file>]',
  defaults: {wasm: join(REPO, 'solver/target/wasm32-wasip1/release/accelerated.wasm')}});
const built = statSync(flags.wasm).mtimeMs;
const stale = readdirSync(join(REPO, 'solver'), {recursive: true})
  .filter(file => !file.startsWith('target') && /\.rs$|Cargo\.(toml|lock)$/.test(file))
  .filter(file => statSync(join(REPO, 'solver', file)).mtimeMs > built);
assert.deepEqual(stale, [], 'accelerated.wasm is older than these sources; rebuild it');
await compileAcceleratedWasm(readFileSync(flags.wasm));
console.log('accelerated_wasm_imports: ok');
