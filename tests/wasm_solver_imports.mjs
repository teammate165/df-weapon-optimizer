// The browser's WebAssembly build of the Rust solver, without game data: it is not older than the Rust
// source, and builder/wasm-solver.mjs's WASI shim provides every call it imports (a missing one makes the
// live site fall back to Node). Rebuild: cargo build --release --target wasm32-wasip1 --bin solver
// --manifest-path solver/Cargo.toml
//
//   node tests/wasm_solver_imports.mjs [--wasm <file>]
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {parseFlags, REPO} from '../tools/proof_cli.mjs';
import {compileWasm} from '../builder/wasm-solver.mjs';

const {flags} = parseFlags(process.argv.slice(2), {usage: 'node tests/wasm_solver_imports.mjs [--wasm <file>]',
  defaults: {wasm: join(REPO, 'solver/target/wasm32-wasip1/release/solver.wasm')}});
const built = statSync(flags.wasm).mtimeMs;
const stale = readdirSync(join(REPO, 'solver'), {recursive: true})
  .filter(file => !file.startsWith('target') && /\.rs$|Cargo\.(toml|lock)$/.test(file))
  .filter(file => statSync(join(REPO, 'solver', file)).mtimeMs > built);
assert.deepEqual(stale, [], 'solver.wasm is older than these sources; rebuild it');
await compileWasm(readFileSync(flags.wasm));
console.log('wasm_solver_imports: ok');
