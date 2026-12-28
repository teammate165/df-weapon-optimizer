// Where the native oracle (tests/exact_ordinary_native_oracle.mjs) tests each registered detailed stat. Shared with
// tests/detailed_stat_registry.mjs, which fails fast when a stat is constant on its sockets: the oracle's own failure
// comes ~40 s into the suite and does not name the cause.

// Socket sets for the remove-the-best fixtures: the default one, unless the optimum there already has the most extreme
// value of the constrained quantity. A new stat that no default-set part moves needs its own entry.
export const removeBestSockets = {
  // Found with PROBE_REMOVE_BEST='<sockets JSON>' (prints whether each constraint can remove the optimum there).
  default: [['1', '13030000109', '13030000111'], ['2', '13020000347', '13020000173'], ['5', '13120000030', '13120000234']],
  // More Stability lowers recoil on most parts: this grip pair trades it the other way (110: +4, 234: +6, worse loss).
  'floor:stability': [['3', '13040000110', '13040000234']],
  // No default-set part changes fire rate; the Silent Suppressor lowers it (and kick), so a kick-led optimum takes it.
  fireRate: [['2', '13020000347'], ['2/6', '13130000169', '13130000155']],
  // Both default barrels have the same range: here the long and short barrels and two muzzles trade it for recoil.
  effectiveRange: [['2', '13020000351', '13020000349'], ['2/6', '13130000164', '13130000224']],
  // Gun kick moves only on the compensators: the horizontal and vertical ones, so each axis has a lower build.
  gunKickHorizontal: [['2', '13020000347'], ['2/6', '13130000167', '13130000168']],
  // Muzzles only: with the barrel, its 168-muzzle build is best on pattern, shake and kick and has the least vertical
  // gun kick, so no recoil weighting leaves a build past it (camera shake by row amplitude, 2026-12-21).
  gunKickVertical: [['2/6', '13130000167', '13130000168']],
  // Hit sway: only the AR grip patch moves the gun's (+50%), and it moves the camera's on top of Stability.
  hitGunSway: [['1', '13030000191'], ['1/30', '13540000003']],
  hitCameraSway: [['1', '13030000191'], ['1/30', '13540000003']],
  // M1014 (rifles have no ADS spread): the -5% GSpread_ADS barrel and muzzles against their plain alternatives.
  adsSpread: [['2', '13020000452', '13020000453'], ['2/6', '13130000184', '13130000189']],
  ...(process.env.PROBE_REMOVE_BEST && { default: JSON.parse(process.env.PROBE_REMOVE_BEST) }),
};

// The weapon and budget of a stat's fixtures: ADS spread is 0 on rifles (only shotgun ADS spread rows have an area).
export const statWeapon = metric => metric === 'adsSpread' ? {id: '18030000001', budget: 600} : {id: '18010000001', budget: 800};

// Every mount choice over `sockets` ([slotPath, ...items]; each socket may also stay empty).
export function* selections(sockets, depth = 0, config = []) {
  if (depth === sockets.length) {
    yield config.slice();
    return;
  }
  const [slotPath, ...choices] = sockets[depth];
  yield* selections(sockets, depth + 1, config);
  for (const itemId of choices) {
    config.push({ slotPath, itemId });
    yield* selections(sockets, depth + 1, config);
    config.pop();
  }
}
