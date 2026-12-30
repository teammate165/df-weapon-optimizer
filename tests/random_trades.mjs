// All-Round's trade and tie-break against plain Low Recoil searches, on real guns with random bans, recoil caps and budgets.
//   node tests/random_trades.mjs [--control <older solver>] [--binary <solver>] [--cases <sweep case>[,...]] [--seconds 60] [--seed 1] [--mode sol|bd] [--data <export>/data]
// The trade search claims that no build within the cap has a lower felt recoil x pace, and the tie-break that no build over
// 1% steadier trades within the slack. Plain searches look for one, at other paces and recoils. They come from --control:
// give a build from before the change, since the default (--binary itself) shares any broken bound. Run several seeds at once.
// Then the first alternate: the best trade among builds that differ from that one in 3 main parts. The plain searches look for a
// better one, and for the same one, with the parts of 3 families banned instead (fixtures/apart.mjs).
// Detonation's Min and Balanced are left out: `native_oracle.mjs --trade` checks those.
// A case is open when a search runs out of time. Exit 1: a claim was wrong, or no case was compared.
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {defaultRecoilWeights as weights} from '../builder/optimizer_weights.mjs';
import {allRoundTries} from '../tools/all_round.mjs';
import {exportModel} from '../tools/export_rust_model.mjs';
import {presets} from '../tools/optimizer_presets.mjs';
import {DEFAULT_DATA, fail, loadRuntime, parseFlags, REPO} from '../tools/proof_cli.mjs';
import {QUICK_SWAY} from '../tools/quick_build.mjs';
import {prepareSolve, replayRow} from '../tools/rust_core.mjs';
import {DEFAULT_BINARY, runSolver} from '../tools/rust_solve.mjs';
import {createDifference, MIN_DIFFERENCE} from '../tools/build_difference.mjs';
import {apartBans, bansToward} from './fixtures/apart.mjs';

const usage = 'node tests/random_trades.mjs [--control <older solver>] [--binary <solver>] [--cases <sweep case>[,...]] [--seconds 60] [--seed 1] [--mode sol|bd] [--data <export>/data]';
const {flags} = parseFlags(process.argv.slice(2), {usage, defaults: {control: undefined, binary: DEFAULT_BINARY, cases: undefined, seconds: '60', seed: '1', mode: 'sol', data: DEFAULT_DATA}});
const {data, binary, control = binary, mode} = flags, {modules} = await loadRuntime();
const all = JSON.parse(spawnSync(process.execPath, [join(REPO, 'tools/sweep_cases.mjs'), '--data', data, '--modes', mode], {encoding: 'utf8', maxBuffer: 1 << 28}).stdout);
const cases = flags.cases ? flags.cases.split(',').map(id => all.find(x => x.case === id) ?? fail(`No sweep case ${id}`, usage)) : all;
let seed = Number(flags.seed);
const random = () => {
  seed = Math.imul(seed ^ seed >>> 15, 2246822519) + 0x9e3779b9 | 0;
  return ((seed ^ seed >>> 13) >>> 0) / 2 ** 32;
};
const run = async (solver, text, request, seconds = '8') => {
  const out = await runSolver(solver, ['solve', '--stdin', '--seconds', seconds, '--threads', '2'], {model: text, request: JSON.stringify(request)});
  if (!Array.isArray(out?.results)) throw Error(`no result: ${JSON.stringify(out).slice(0, 300)}`);
  return out;
};
const ROUNDING = 1e-9, SLACK = 1.02, TRADE_PRECISION = 1.01;
// The tie-break may leave out a steadier build that fits the slack by less than this factor (solver/lean/src/trade.rs).
const STEADY_PRECISION = 1.002;

/** One random question: 'same', 'open', 'none' (All-Round leaves the gun out, or nothing fits the bans) or {wrong}. */
async function question() {
  const entry = cases[Math.floor(random() * cases.length)], {config: _, ...base} = entry.request;
  const {pack} = await exportModel({weapon: entry.id, mode, data, request: base});
  const share = 0.3 + 0.5 * random(), kept = new Set((base.fixed ?? []).map(lock => lock.itemId));
  const banned = Object.keys(pack.parts).filter(id => random() < share && !kept.has(id));
  const request = {...base, max_only: true, budget: Math.round(base.budget * (0.3 + random())), forbidden_item_ids: [...new Set([...base.forbidden_item_ids ?? [], ...banned])]};
  const spread = 2.5 * random() ** 2;
  let exported;
  // Random bans and budgets can leave no legal build for the locked parts.
  try { exported = await exportModel({weapon: entry.id, mode, data, request}); } catch { return 'none'; }
  const {shop, prices} = exported, text = JSON.stringify(exported.model);
  const scorer = presets.recoil.create({pack: exported.pack, request: {mode, weights}, ...modules, mode, resolve: config => modules.curves.o(exported.pack, config, mode)});
  const {solverRequest} = prepareSolve({pack: exported.pack, mode, weights, request, modules});
  const [attempt] = allRoundTries({pack: exported.pack, mode, modules, fixed: request.fixed, scorer, solverRequest});
  if (!attempt) return 'none';
  const {limits, request: {quick: {steady: _steady, apart: _apart, tiers: _tiers, ...quick}, recoil_max: _cap, ...plain}} = attempt;
  const low = await run(control, text, {...plain, stat_limits: QUICK_SWAY});
  if (low.stopped) return 'open';
  if (!low.results.length) return 'none';
  const cap = low.results[0].loss * (1 + spread), problems = [];
  const trade = row => Math.sqrt(row.loss) * row.detailedValues.snapPace;
  const check = row => {
    const {identical, problems: found} = replayRow({row, pack: exported.pack, mode, weights, modules, shop, prices, limits, nativeValues: false});
    if (!identical) problems.push(`replay: ${found.join('; ')}`);
    if (row.loss > cap) problems.push(`loss ${row.loss} over the cap`);
  };
  const ask = more => run(binary, text, {...plain, recoil_max: cap, quick: {...quick, ...more}});
  const best = (await ask({precision: 1})).results[0];
  if (best?.status !== 'certified') return 'open';
  check(best);
  const goal = trade(best), pace = best.detailedValues.snapPace;
  let open = false;
  for (const factor of [1, 0.995, 0.98, 0.95, 0.9, 1.02, 1.06, 1.15]) {
    const out = await run(control, text, {...plain, recoil_max: cap, stat_limits: {...limits, snapPace: pace * factor}}), [row] = out.results;
    open ||= out.stopped;
    if (row && trade(row) < goal * (1 - 1e-12)) problems.push(`better trade ${trade(row)} at pace x ${factor}`);
    if (factor === 1 && row?.status === 'certified' && row.loss !== best.loss) problems.push(`other loss ${row.loss} at the same pace`);
  }
  const floor = cap * 0.2, steady = await ask({precision: TRADE_PRECISION, steady: {slack: SLACK, floor}}), [row] = steady.results;
  if (row) {
    check(row);
    if (trade(row) > goal * TRADE_PRECISION * SLACK * (1 + ROUNDING)) problems.push(`steady build trades ${trade(row)}, past the slack`);
  }
  if (!row || !steady.quick?.steadiest) open = true;
  else if (row.loss > floor) for (const factor of [0.985, 0.96, 0.9, 0.8]) {
    const loss = row.loss * factor * factor, most = goal * SLACK / STEADY_PRECISION * (1 - ROUNDING);
    const [other] = (await run(control, text, {...plain, recoil_max: loss, stat_limits: {...limits, snapPace: most / Math.sqrt(loss)}})).results;
    if (other && trade(other) <= most) problems.push(`steadier build: loss ${other.loss} against ${row.loss}`);
  }
  const difference = createDifference({pack: exported.pack, mode, kernel: modules.kernel, costs: mode === 'bd' ? shop.partCosts : prices});
  const other = await run(binary, text, {...plain, recoil_max: cap, quick: {...quick, precision: 1, apart: true}}, '24'), [own, next, last] = other.results;
  // An equally good Max at the same price is as right, but has other alternates.
  const other_max = JSON.stringify(own?.config) !== JSON.stringify(best.config), tied = other_max && own && trade(own) === goal && own.loss === best.loss && own.cost === best.cost;
  if (other_max && !tied) problems.push('the alternates changed Max');
  const differs = row => difference.count(row.config, best.config) >= MIN_DIFFERENCE;
  if (other.proven.alternate1 && !tied) {
    if (next) check(next);
    if (next && !differs(next)) problems.push('the alternate is too close to Max');
    if (last && !(differs(last) && difference.count(last.config, next.config) >= MIN_DIFFERENCE && trade(last) >= trade(next) * (1 - 1e-12))) problems.push('the second alternate is too close or too good');
    const plainly = async (parts, pace) => {
      const ask = {...request, forbidden_item_ids: [...new Set([...request.forbidden_item_ids, ...parts])]};
      let model;
      try { ({model} = await exportModel({weapon: entry.id, mode, data, request: ask})); } catch { return []; }
      const out = await run(control, JSON.stringify(model), {...plain, recoil_max: cap, stat_limits: {...limits, snapPace: pace}});
      return out.results.filter(row => differs(row)).map(row => ({...row, sure: row.status === 'certified'}));
    };
    const least = next ? trade(next) : Infinity, at = next?.detailedValues.snapPace ?? limits.snapPace;
    const bans = apartBans(exported.pack, difference, best.config).sort(() => random() - 0.5).slice(0, 4);
    for (const [i, parts] of bans.entries()) for (const row of await plainly(parts, at * [1, 0.97, 1.05, 0.9][i])) {
      if (trade(row) < least * (1 - 1e-12)) problems.push(`better alternate: trade ${trade(row)} against ${least}`);
    }
    const toward = next && bansToward(exported.pack, difference, best.config, next.config);
    if (toward) for (const row of (await plainly(toward, at)).filter(row => row.sure)) {
      if (row.loss !== next.loss) problems.push(`other alternate: loss ${row.loss} against ${next.loss} at the same pace`);
      again++;
    }
    next ? alternates++ : noAlternate++;
  } else open = true;
  if (problems.length) return {wrong: `${entry.weapon} ${JSON.stringify({case: entry.case, cap, loss: best.loss, goal, budget: request.budget, problems, banned: request.forbidden_item_ids})}`};
  return open ? 'open' : 'same';
}

let alternates = 0, noAlternate = 0, again = 0;
const count = {same: 0, open: 0, none: 0, wrong: 0}, end = performance.now() + Number(flags.seconds) * 1e3;
while (performance.now() < end) {
  const answer = await question();
  if (answer.wrong) console.log(`WRONG ${answer.wrong}`);
  count[answer.wrong ? 'wrong' : answer]++;
}
console.log(JSON.stringify({seed: Number(flags.seed), ...count, alternates, noAlternate, foundAgain: again}));
if (!count.same) console.log('No case was compared.');
process.exitCode = count.wrong || !count.same ? 1 : 0;
