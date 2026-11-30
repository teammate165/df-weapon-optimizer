import {assert} from './chart-fixture-runtime.mjs?v=cb79903ef2550005';

const point = value => [value, value];
const staticTypes = new Set(['StaticAttributeModify', 'StaticAttributeReplace']);
const ignoredTuneTargets = new Set(['GBreathScale', 'GAiming_ADSTime']);
const cachedRanges = new WeakMap();
const tableIds = new WeakMap();
let nextTableId = 0;

function tableRange(table, axis, lo, hi, memoize) {
  let lower = table[lo][axis], upper = lower;
  if (lo === hi) return point(lower);
  let ranges, key;
  if (memoize) {
    ranges = cachedRanges.get(table);
    if (!ranges) cachedRanges.set(table, ranges = new Map());
    key = (axis * table.length + lo) * table.length + hi;
    const known = ranges.get(key);
    if (known) return known;
  }
  for (let index = lo + 1; index <= hi; index++) {
    const value = table[index][axis];
    lower = Math.min(lower, value);
    upper = Math.max(upper, value);
  }
  const result = [lower, upper];
  if (ranges && ranges.size < 512) ranges.set(key, result);
  return result;
}

export function createOrderedAxisIntervals({pack, build, mode, controls, fixed, axes, kernel, cache = null,
  ignoredTargets = ignoredTuneTargets, fallback = axis => fixed.baseTargets[axis], tuneModifier = 'Mult_A',
  tuneAfterBase = false, verifyDeclaredTargets = false}) {
  const collector = kernel.u.screeningStateContract;
  assert(collector?.evaluate === kernel.u);
  const collect = (mounted, tunes) => collector.collect(pack, {mounted},
    {mode, tacticalEffective: true, tunes, includeAmmo: false, ammoItemId: null}).operations;

  const ids = new Map();
  const tunes = {};
  const tables = controls.map(({slotPath, id, positions, functions}, index) => {
    const mounted = build.mounted.find(row => row.slotPath === slotPath);
    assert(mounted && !ids.has(id));
    ids.set(id, {index, itemId: mounted.itemId});
    const declaredTargets = verifyDeclaredTargets ? new Set(functions?.map(({target}) => target)) : null;
    const tableKey = cache ? JSON.stringify([mounted.itemId, mounted.slotPath, mounted.hostItemId,
      mounted.socketId, id, axes, positions, tuneModifier, declaredTargets && [...declaredTargets]]) : null;
    let rows = cache?.get(tableKey);
    if (!rows) rows = positions.map(position => {
      const operations = collect([mounted], {[slotPath]: {[id]: position}})
        .filter(op => op.sourceTuneId === id);
      for (const op of operations) {
        assert(op.operation === 'StaticAttributeModify' && op.scope === 'NONE' &&
          (!declaredTargets || declaredTargets.has(op.target)) &&
          Number.isFinite(op.value) && (axes.includes(op.target)
            ? op.modifier === tuneModifier : ignoredTargets.has(op.target)));
      }
      return axes.map(axis => {
        const matches = operations.filter(op => op.target === axis);
        assert.equal(matches.length, 1);
        return matches[0].value;
      });
    });
    cache?.set(tableKey, rows);
    (tunes[slotPath] ??= {})[id] = positions[0];
    return rows;
  });

  function writes(op, axis) {
    if (!staticTypes.has(op.operation)) return 0;
    const main = /^WeaponMainAttribute\.MainAttrValues\.(\d+)$/.exec(op.target);
    const rule = main && (pack.attributeRules?.weaponOverrides?.[main[1]] ??
      pack.attributeRules?.defaults?.[main[1]]);
    const direct = rule?.curveMappings?.some(row => row.target === axis) ? 0 :
      (rule?.directRuleTargets ?? []).filter(target => target === axis).length;
    return Number(op.target === axis) + direct;
  }

  const operations = collect(build.mounted, tunes);
  const initialValues = axes.map(axis => Number(fallback(axis)) || 0);
  const plans = axes.map((axis, index) => {
    const program = [];
    const markers = new Set();
    for (const op of operations) {
      if (tuneAfterBase && !op.sourceTuneId) continue;
      const count = writes(op, axis);
      if (!count) continue;
      const value = Number(op.value);
      if (op.sourceTuneId) {
        const control = ids.get(op.sourceTuneId);
        assert(control?.itemId === op.sourceItemId && count === 1 && op.modifier === tuneModifier);
        assert(!markers.has(control.index) && value === tables[control.index][0][index]);
        markers.add(control.index);
        program.push({control: control.index, modifier: op.modifier});
      } else if (Number.isFinite(value)) {
        for (let i = 0; i < count; i++) program.push({modifier: op.modifier, value});
      }
    }
    assert.equal(markers.size, controls.length);
    const mappings = ['2', '3', '4', '5', '6'].flatMap(id => {
      const rule = pack.attributeRules?.weaponOverrides?.[id] ?? pack.attributeRules?.defaults?.[id];
      return (rule?.curveMappings ?? []).filter(map =>
        map.target === axis && pack.curves?.[map.curveIds?.[mode]]);
    });
    // The enabled tunings do not write any main attributes or references.
    // Consequently the already-computed native mapping is constant here.
    assert(mappings.length <= 1);
    if (mappings.length && !tuneAfterBase) {
      const type = mappings[0].mappingType;
      const modifier = {
        DeltaMappingThenScale: 'Mult_C', AbsoluteMapping: 'Initial',
        AbsoluteMappingThenScale: 'Initial', DeltaMapping: 'Addend',
      }[type];
      assert(modifier);
      const value = fixed.mappedValues.get(axis);
      assert(Number.isFinite(value));
      program.push({modifier, value});
    }
    return program;
  });

  // Fold the fixed buckets once while retaining the source addition order
  // in the bucket that contains tuning positions.
  const folds = plans.map((program, axis) => {
    let initial = initialValues[axis], addend = 0, multA = 0, multC = 1, prefix = 0;
    const terms = [];
    for (const op of program) {
      switch (op.modifier) {
        case 'Initial': case 'final': initial = op.value; break;
        case 'Addend':
          if (tuneModifier !== 'Addend') { addend += op.value; break; }
          if (!terms.length && op.control === undefined) prefix += op.value;
          else terms.push(op);
          break;
        case 'Mult_A':
          if (tuneModifier === 'Addend') { multA += op.value; break; }
          if (!terms.length && op.control === undefined) prefix += op.value;
          else terms.push(op);
          break;
        case 'Mult_C': multC *= op.value; break;
      }
    }
    return {base: tuneModifier === 'Addend' ? initial : initial + addend, multA: 1 + multA, multC, prefix, terms};
  });
  function orderedAxisRange(box, axis) {
    const {base, multA, multC, prefix, terms} = folds[axis];
    let lower = prefix, upper = prefix;
    for (const {control, value} of terms) {
      if (control === undefined) {
        lower += value;
        upper += value;
      } else {
        const [lo, hi] = box[control];
        const range = tableRange(tables[control], axis, lo, hi, cache !== null);
        lower += range[0];
        upper += range[1];
      }
    }
    const project = tuneModifier === 'Addend'
      ? value => ((base + value) * multA) * multC
      : value => (base * (1 + value)) * multC;
    const a = project(lower), b = project(upper);
    assert(Number.isFinite(a) && Number.isFinite(b));
    return [Math.min(a, b), Math.max(a, b)];
  }
  orderedAxisRange.extremePositions = (box, axis, maximum = false) => {
    const {base, multA, multC} = folds[axis];
    if ((tuneModifier === 'Addend' ? multA : base) < 0 || multC < 0 ||
        !orderedAxisRange(box, axis).every(Number.isFinite)) return null;
    const sign = maximum ? -1 : 1;
    return tables.map(rows => rows.reduce((best, row, index) =>
      sign * row[axis] < sign * rows[best][axis] ? index : best, 0));
  };
  orderedAxisRange.minimizingPositions = (box, axis) => orderedAxisRange.extremePositions(box, axis);
  // Encode the entire immutable ordered program, including the native
  // position tables and the sign of zero in the program's operands.
  orderedAxisRange.inputKey = () => JSON.stringify([initialValues, plans, tables],
    (_, value) => Object.is(value, -0) ? '-0' : value);
  orderedAxisRange.programKey = () => JSON.stringify([initialValues, plans, tables.map(table => {
    if (!tableIds.has(table)) tableIds.set(table, nextTableId++);
    return tableIds.get(table);
  })], (_, value) => Object.is(value, -0) ? '-0' : value);
  return orderedAxisRange;
}
