// The local Workshop's "Accelerated (local)" search method (spec §10 milestone 7). Node only; not shipped:
// builder_bridge.mjs calls it for `search_method: 'accelerated'` (and Exact ordinary under `--dev`); the Pages export never sees it.
//
// It runs the milestone 4 front door (accelerated_solve.mjs) on the Workshop's own pack, maps the solver's compact
// progress lines onto the Workshop's streamed progress events, and returns Exact ordinary's Workshop result shape:
// every witness is evaluated natively (stats, components, recoil chart) and must replay identically, rows carry
// `proof` ('Proven optimal' / 'Best found'), `certified` and, when a phase is open, its `gap`. Refusals are errors
// the page shows; there is no fallback to another solver.
import {existsSync} from 'node:fs';
import {DEFAULT_BINARY, solveAccelerated} from './accelerated_solve.mjs';
import {workshopConstraints, workshopProgress, workshopResult} from './accelerated_core.mjs';
import {defaultRecoilWeights} from '../builder/optimizer_weights.mjs';

// Moved to the host-neutral core (2026-12-08); re-exported for existing callers.
export {workshopProgress, workshopResult};

/** Refuse what the Accelerated solver does not model, in words the page can show. */
export function acceleratedRefusal(request, binary = DEFAULT_BINARY) {
  if (request.preset === 'agility') return 'Highest Agility was removed (2026-12-21); use Custom.';
  if (!['recoil', 'custom'].includes(request.preset ?? 'recoil')) {
    return 'Accelerated (local) solves Lowest Recoil only, or a Custom priority list. Choose one or another search method.';
  }
  if (!existsSync(binary)) {
    return 'Accelerated (local) is not built on this machine. Run: cargo build --release --manifest-path solver/Cargo.toml';
  }
  if ((request.budgets?.length ?? 1) !== 1) return 'Accelerated (local) solves one budget at a time.';
  const limit = request.time_limit_seconds ?? 30;
  if (!Number.isFinite(limit) || limit < 0 || limit > 1000 || (limit > 0 && limit < 1)) {
    return 'Accelerated (local) search time must be 0 (unlimited) or 1–1000 seconds.';
  }
  return null;
}

/** Run one Workshop request. `input` is the bridge's {request, pack, shop, prices, provenance}; aborting `stop`
 * stops the search, which then answers with every phase's best build as Best found. */
export async function runAcceleratedWorkshop(input, modules, runtimeDir, {onProgress, stop, binary = DEFAULT_BINARY} = {}) {
  const {request, pack, shop, prices, provenance} = input;
  const refusal = acceleratedRefusal(request, binary);
  if (refusal) throw Error(refusal);
  const {mode} = request;
  const {weights, constraints, budget} = workshopConstraints(request, defaultRecoilWeights);
  // DF_ACCELERATED_THREADS caps the solver's threads (default: one per logical CPU), e.g. while gaming.
  const threads = process.env.DF_ACCELERATED_THREADS;
  if (threads !== undefined && !/^[1-9]\d{0,3}$/.test(threads)) throw Error(`Invalid DF_ACCELERATED_THREADS ${threads}`);
  const out = await solveAccelerated({weapon: pack.weaponId, mode, weights, request: constraints, threads,
    seconds: request.time_limit_seconds ?? 30, runtime: runtimeDir, binary, signal: stop, progressSeconds: 1,
    inline: {pack, shop, prices, modules, dataVersion: provenance?.data_version ?? null},
    onProgress: line => onProgress?.(workshopProgress(line))});
  if (out.exit === 1) {
    const bad = out.results.find(row => row.replay !== 'identical');
    throw Error(`Accelerated (local) result failed native replay (a solver bug): ${bad?.label} ${JSON.stringify(bad?.replay)}`);
  }
  return workshopResult(out, {request, pack, modules, weights, budget});
}
