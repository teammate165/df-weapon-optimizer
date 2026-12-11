import {assert} from './chart-fixture-runtime.mjs?v=a6c51a1161331446';

const point = value => [value, value];
const staticTypes = new Set(['StaticAttributeModify', 'StaticAttributeReplace']);
const ignoredTuneTargets = new Set(['GBreathScale', 'GAiming_ADSTime']);
const cachedRanges = new WeakMap();
const tableIds = new WeakMap();
let nextTableId = 0;
const tableBits = new WeakMap();
const negativeZero = (_, value) => Object.is(value, -0) ? '-0' : value;

// The exact binary64 bits of a position table's values in row order, as UTF-16
// code units. Tables are immutable once built (the range memo above relies on
// that too), so each table is encoded once.
function encodeTable(table) {
  let text = tableBits.get(table);
  if (text !== undefined) return text;
  let count = 0;
  for (const row of table) count += row.length;
  const values = new Float64Array(count);
  let at = 0;
  for (const row of table) for (let i = 0; i < row.length; i++) values[at++] = row[i];
  const units = new Uint16Array(values.buffer);
  text = '';
  for (let i = 0; i < units.length; i += 8192) text += String.fromCharCode.apply(null, units.subarray(i, i + 8192));
  tableBits.set(table, text);
  return text;
}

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
  // orderedAxisRange(box, axis)[0] when every control is a singleton: the same
  // binary64 operations in the same order, without allocation. A range box
  // takes orderedAxisRange itself; both throw on the same inputs.
  orderedAxisRange.singletonValue = (box, axis) => {
    const {base, multA, multC, prefix, terms} = folds[axis];
    let sum = prefix;
    for (let i = 0; i < terms.length; i++) {
      const term = terms[i];
      if (term.control === undefined) sum += term.value;
      else {
        const range = box[term.control];
        if (range[0] !== range[1]) return orderedAxisRange(box, axis)[0];
        sum += tables[term.control][range[0]][axis];
      }
    }
    const value = tuneModifier === 'Addend' ? ((base + sum) * multA) * multC : (base * (1 + sum)) * multC;
    assert(Number.isFinite(value));
    return value;
  };
  // singletonValue(box, axis) for every position of `control` (other controls
  // fixed) into out[]. The sum before the control's term is formed once and the
  // later terms are added in program order per position, so each value is the
  // same operation sequence as singletonValue. Returns false (out unspecified)
  // when another control is a range or a value is not finite; the caller then
  // evaluates position by position, which throws where it always did.
  orderedAxisRange.singletonSweep = (box, axis, control, out) => {
    const {base, multA, multC, prefix, terms} = folds[axis];
    let before = prefix, at = -1;
    for (let i = 0; i < terms.length; i++) {
      const term = terms[i];
      if (term.control === control) { at = i; break; }
      if (term.control === undefined) before += term.value;
      else {
        const range = box[term.control];
        if (range[0] !== range[1]) return false;
        before += tables[term.control][range[0]][axis];
      }
    }
    for (let i = at < 0 ? terms.length : at + 1; i < terms.length; i++) {
      const term = terms[i];
      if (term.control !== undefined && box[term.control][0] !== box[term.control][1]) return false;
    }
    const table = tables[control];
    for (let p = 0; p < table.length; p++) {
      let sum = before;
      if (at >= 0) {
        sum += table[p][axis];
        for (let i = at + 1; i < terms.length; i++) {
          const term = terms[i];
          sum += term.control === undefined ? term.value : tables[term.control][box[term.control][0]][axis];
        }
      }
      const value = tuneModifier === 'Addend' ? ((base + sum) * multA) * multC : (base * (1 + sum)) * multC;
      if (!Number.isFinite(value)) return false;
      out[p] = value;
    }
    return true;
  };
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
  // position tables and the sign of zero in the program's operands. The key
  // equals JSON.stringify([initialValues, plans, tables]) (with -0 kept apart)
  // up to a one-to-one renaming: the JSON header holds the table shapes, and
  // the table values, all finite, follow as their exact binary64 bits, which
  // tell -0 from 0 just as the replacer does.
  orderedAxisRange.inputKey = () => {
    let key = JSON.stringify([initialValues, plans, tables.map(table => table.map(row => row.length))],
      negativeZero) + '|';
    for (const table of tables) key += encodeTable(table);
    return key;
  };
  orderedAxisRange.programKey = () => JSON.stringify([initialValues, plans, tables.map(table => {
    if (!tableIds.has(table)) tableIds.set(table, nextTableId++);
    return tableIds.get(table);
  })], negativeZero);
  return orderedAxisRange;
}
