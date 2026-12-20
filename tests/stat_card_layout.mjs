// The stats pane's compact card layout (builder/stat-definitions.js `cardSections`): related stats share a line,
// duplicates collapse, camera shake is an ADS/hip × axis grid, and no visible stat
// is dropped.
import assert from 'node:assert/strict';
import {cardSections, detailRows, majorStatGroups, statDefinitions} from '../builder/stat-definitions.js';

const group = key => majorStatGroups.find(g => g.detail === key);
const items = sections => sections.flatMap(s => s.kind === 'grid' ? s.rows.flatMap(r => r.cells) : s.items).filter(Boolean);
const paths = sections => items(sections).map(i => i.path);

const stability = (hip, extra = {}) => ({stability: {breathRangeDeg: 0.4, holdBreathSeconds: 20, holdBreathRecoilScale: 0.95,
  hitCameraSway: 0.8, hitGunSway: 0.8, moveStability: 1, fireCameraStability: 1, breathLegend: {normal: 0.4, held: 0.06, unstable: 0.8},
  adsCameraShakeVertical: 0.645, adsCameraShakeHorizontal: 0.27, hipCameraShakeVertical: hip, hipCameraShakeHorizontal: 0.27, ...extra}});

// Breath sway's duplicate legend row collapses; Camera Stability yields to the amplitudes.
const card = cardSections(group('stability'), stability(0.645), stability(0.645));
assert.deepEqual(card.map(s => s.title), ['Breath sway', 'Hold breath', 'Camera shake', 'Sway']);
assert(!paths(card).includes('stability.breathLegend.normal'));
assert(!paths(card).includes('stability.fireCameraStability'));
// ADS and hip shake always get their own rows, even when equal.
const shake = card.find(s => s.title === 'Camera shake');
assert.deepEqual(shake.rows.map(r => r.label), ['ADS', 'hip']);
const split = cardSections(group('stability'), stability(0.6), stability(0.645)).find(s => s.title === 'Camera shake');
assert.deepEqual(split.rows.map(r => r.label), ['ADS', 'hip']);
// A weapon without camera-shake data keeps Camera Stability.
const bare = cardSections(group('stability'), {stability: {breathRangeDeg: 0.4, fireCameraStability: 1}},
  {stability: {breathRangeDeg: 0.4, fireCameraStability: 0.9}});
assert(paths(bare).includes('stability.fireCameraStability'));

// Change direction: lower camera shake is better.
assert.equal(split.rows[1].cells[1].change, 'better');
assert.equal(split.rows[0].cells[0].change, null);

// Accuracy: duplicate legend rows collapse, and ADS spread hides when it is 0 in both snapshots.
const waist = (aim) => ({waist: {hipSpreadDeg: 2.2, maxSpreadDeg: 5.6, adsSpreadDeg: aim, aimMaxSpreadDeg: 180, uiFactor: 0.56,
  legend: {moving: 2.8, idle: 2.2, max: 5.6}}});
const accuracy = paths(cardSections(group('waist'), waist(0), waist(0)));
assert.deepEqual(accuracy, ['waist.hipSpreadDeg', 'waist.legend.moving', 'waist.maxSpreadDeg', 'waist.uiFactor']);
assert(paths(cardSections(group('waist'), waist(0.5), waist(0))).includes('waist.adsSpreadDeg'));

// Nothing visible is dropped: on a snapshot where every defined stat is 1, each card places exactly the rows the
// shared row plan shows (detailRows).
const ones = {};
for (const {path} of statDefinitions) {
  const keys = path.split('.');
  keys.slice(0, -1).reduce((at, key) => at[key] ??= {}, ones)[keys.at(-1)] = 1;
}
for (const g of majorStatGroups) {
  assert.deepEqual(new Set(paths(cardSections(g, ones, ones))), new Set(detailRows(g, ones, ones).map(r => r.path)), g.detail);
}
console.log('Stat cards: lines, duplicate collapse, camera-shake grid, change direction, nothing dropped.');
