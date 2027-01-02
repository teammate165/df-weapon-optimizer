// The must-haves of the Find a build panel: fire rate, magazine size and sight. A fire-rate part or a sight is an ordinary
// equipped part (a sight's slot is also kept), so the build itself says what is picked; only the magazine size and no sight are rules
// for the search. Everything offered is measured on the stock gun through `evaluate`, never read from a name.
import {riserIds} from './part-labels.js?v=932ce1d1739224e1';
import {$, esc, setPressed} from './ui/dom.js?v=932ce1d1739224e1';
import {fmt, rateRange} from './ui/format.js?v=932ce1d1739224e1';
import {openDialog} from './ui/dialog.js?v=932ce1d1739224e1';
import {matches, t} from './ui/i18n.js?v=932ce1d1739224e1';

/** `page` is the Workshop: evaluate(request), context() {key, weapon_id, mode, allow_legacy?, hidden, category(id)},
 * build() {config, slots, locks, rates, fireParts}, equip(async () => ({remove, add, keep})), compare(config, slotPath), names {short, full, english},
 * slotName(slot), sights() the ids of every sight and riser, card(id, slotPath, entry), changed(). */
export function createFindBuild(page) {
  let offer = null, size = null, bare = false, mount = null, loading = null, asked = false;
  const equipped = path => page.build().config.find(row => row.slotPath === path)?.itemId;
  const mounted = rows => rows.every(row => equipped(row.slotPath) === row.itemId);
  const isSight = id => page.context().category(id) === 'scope' && !riserIds.has(id);

  // ---------- What the gun offers ----------
  const asker = ({hidden, key, category, ...request}) => (config, extra = {}) => page.evaluate({...request, config, tunes: {}, ...extra});
  const sightsOf = (slot, hidden) => slot.options.filter(id => isSight(id) && !hidden.includes(id));
  /** The gun's own optic slot, not one on a riser. */
  const sightSlot = (slots, hidden) => slots.filter(slot => sightsOf(slot, hidden).length)
    .sort((a, b) => (b.socketId === 11) - (a.socketId === 11) || a.slotPath.split('/').length - b.slotPath.split('/').length)[0];
  /** Where a sight can go with the `base` rows mounted: the gun's own optic slot first, then each riser, and each riser on a riser. */
  async function sightMounts(context, base, slots) {
    const {hidden} = context, evaluate = asker(context), own = sightSlot(slots, hidden);
    const mounts = own ? [{id: '', config: [], sightPath: own.slotPath, sights: sightsOf(own, hidden)}] : [];
    const add = async (config, parent, itemId) => {
      const rows = [...config, {slotPath: parent.slotPath, itemId}], {build} = await evaluate([...base, ...rows]);
      if (!build.mounted.some(row => row.slotPath === parent.slotPath && row.itemId === itemId)) return;
      const slot = build.slots.find(child => child.slotPath.startsWith(parent.slotPath + '/') && sightsOf(child, hidden).length);
      if (!slot) return;
      mounts.push({id: rows.map(row => row.itemId).join('+'), config: rows, sightPath: slot.slotPath, sights: sightsOf(slot, hidden)});
      for (const next of slot.options.filter(id => riserIds.has(id) && !hidden.includes(id) && !rows.some(row => row.itemId === id))) await add(rows, slot, next);
    };
    if (own) for (const id of own.options.filter(id => riserIds.has(id) && !hidden.includes(id))) await add([], own, id);
    // A gun whose sight needs another part first is offered those parts as its mounts.
    else for (const slot of slots) for (const id of slot.options.filter(id => !hidden.includes(id))) await add([], slot, id);
    return mounts;
  }
  async function measure(context) {
    const {key, hidden} = context, evaluate = asker(context);
    const stock = await evaluate([], {fire_options: true}), slots = stock.build.slots;
    const scans = await Promise.all(slots.map(slot => evaluate([], {compare_slot: slot.slotPath})));
    const base = stock.stats.current.weaponStats, capacity = new Map();
    for (const {itemId, available, stats} of scans.flatMap(scan => scan.comparisons)) {
      if (itemId && available && stats.weaponStats.magazineCapacity !== base.magazineCapacity) capacity.set(itemId, stats.weaponStats.magazineCapacity);
    }
    const mounts = await sightMounts(context, [], slots), own = sightSlot(slots, hidden)?.slotPath;
    const sizeSlots = slots.filter(slot => slot.options.some(id => capacity.has(id))).map(slot => slot.slotPath);
    return {key, stock: base, rates: stock.fire_rates, slots, fire: stock.fire_options, capacity, sizeSlots, mounts, stockMounts: mounts, own, at: own};
  }
  /** Some parts move the gun's own optic slot (the PKM's bullpup kit): measure the mounts again where it is now. */
  async function follow() {
    const found = offer, {own} = found, {slots, config} = page.build(), context = page.context();
    const slot = !own || slots.some(({slotPath}) => slotPath === own) ? null : sightSlot(slots, context.hidden);
    const at = slot === null ? own : slot?.slotPath;
    if (at === found.at) return;
    Object.assign(found, {at, mounts: slot === null ? found.stockMounts : [], moving: Boolean(slot)});
    if (!slot) return;
    try {
      const mounts = await sightMounts(context, config.filter(row => row.slotPath !== at && !row.slotPath.startsWith(at + '/')), slots);
      if (offer !== found || found.at !== at) return;
      Object.assign(found, {mounts, moving: false});
      render(); page.changed();
      if (asked) chooseSight();
    } catch (error) { if (offer === found && found.at === at) { found.at = null; found.moving = false; render(); console.error(error); } }
  }

  /** Measure the gun if it changed, then draw. The size belongs to one gun in one mode. */
  async function refresh() {
    const context = page.context();
    if (offer?.key === context.key) { follow(); render(); return; }
    if (loading === context.key) return;
    loading = context.key; offer = null; size = null; bare = false; asked = false;
    render();
    try {
      const found = await measure(context);
      if (loading !== context.key) return;
      offer = found; loading = null;
      follow(); render(); page.changed();
      if (asked && offer.mounts.length) chooseSight();
    } catch (error) { if (loading === context.key) { loading = null; console.error(error); } }
  }

  // ---------- Fire rate ----------
  // Picked parts, with the rows they are mounted by: another part may have moved one to a slot of its own.
  const picks = () => (offer?.fire ?? []).flatMap(option => {
    if (mounted(option.config)) return [option];
    const row = page.build().config.find(row => row.itemId === option.itemId);
    return row ? [{...option, config: [row]}] : [];
  });
  const isPicked = option => picks().some(({itemId}) => itemId === option.itemId);
  const firing = modes => String(modes) === String(offer.stock.supportedFireModes) ? '' :
    modes.includes('Auto') ? t('full auto') : modes.includes('Burst') ? t('burst') : t('single fire');
  function fireRows() {
    const row = (id, label, note, rates, on) => `<button type="button" data-fire="${esc(id)}" aria-pressed="${on}"><span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span><span>${esc(t('{rate} rpm', {rate: rateRange(rates)}))}</span></button>`;
    const slot = option => offer.slots.find(slot => slot.slotPath === option.config.at(-1).slotPath) ?? {socketId: Number(option.config.at(-1).slotPath.split('/').at(-1))};
    return row('', t('Stock parts'), '', offer.rates, !picks().length) + offer.fire.map(option =>
      row(option.itemId, page.names.short(option.itemId), [page.slotName(slot(option)), firing(option.supportedFireModes), option.no_delay && t('no firing delay')].filter(Boolean).join(', '),
        option.fire_rates, isPicked(option))).join('');
  }
  // A size that only a fire-rate part gives is offered once that part is picked: the search never adds one by itself.
  const sizes = () => {
    const {fireParts} = page.build(), picked = new Set(picks().flatMap(option => option.config.map(row => row.itemId)));
    const usable = [...offer?.capacity ?? []].filter(([id]) => picked.has(id) || !fireParts.includes(id));
    return offer ? [...new Set([offer.stock.magazineCapacity, ...usable.map(([, rounds]) => rounds)])].sort((a, b) => a - b) : [];
  };
  /** Bring the build from the `before` rows to the `after` rows, leaving parts that are in both as they are. */
  const plan = (before, after) => ({
    remove: before.map(row => row.slotPath).filter(path => !after.some(row => row.slotPath === path)),
    add: after.filter(row => equipped(row.slotPath) !== row.itemId),
    keep: after.map(row => row.slotPath),
  });
  const change = (before, after) => page.equip(async () => plan(before, after));
  /** Rows that mount the parts of `options` together, each in its usual slot or, where another part removed that, in the
   * slot that takes it now. A part that no longer fits is left out. */
  async function arrange(options, others) {
    const {weapon_id, mode, allow_legacy} = page.context();
    const evaluate = async rows => (await page.evaluate({weapon_id, mode, allow_legacy, config: [...others, ...rows], tunes: {}})).build;
    const fits = async rows => { const {mounted} = await evaluate(rows); return rows.every(row => mounted.some(m => m.slotPath === row.slotPath && m.itemId === row.itemId)); };
    let rows = [], placed = 0;
    for (const {itemId, config} of options) {
      const added = extra => [...new Map([...rows, ...extra].map(row => [row.slotPath, row])).values()];
      let next = added(config);
      if (!await fits(next)) {
        const slot = (await evaluate(rows)).slots.find(slot => slot.options.includes(itemId) && !rows.some(row => row.slotPath === slot.slotPath));
        next = slot && added([{slotPath: slot.slotPath, itemId}]);
        if (!next || !await fits(next)) continue;
      }
      rows = next; placed++;
    }
    return {rows, complete: placed === options.length};
  }
  const pickFire = id => page.equip(async () => {
    const before = picks(), option = offer.fire.find(option => option.itemId === id);
    let after = [];
    if (option) {
      const own = option.config.at(-1), on = isPicked(option);
      const usual = offer.fire.filter(other => other !== option && isPicked(other));
      // Off again (with whatever hangs on it), or on instead of what shares its slot.
      const stay = usual.filter(other => on ? !other.config.some(row => row.slotPath === own.slotPath) :
        !other.config.some(row => option.config.some(mine => mine.slotPath === row.slotPath && mine.itemId !== row.itemId)));
      const old = before.flatMap(other => other.config.map(row => row.slotPath));
      const others = page.build().config.filter(row => !old.some(path => row.slotPath === path || row.slotPath.startsWith(path + '/')));
      // The part just pressed wins over one it cannot be combined with.
      let found = await arrange(on ? stay : [...stay, option], others);
      if (!on && !found.complete) found = await arrange([option, ...stay], others);
      after = found.rows.length || on ? found.rows : option.config;
    }
    return plan(before.flatMap(other => other.config), after);
  });

  // ---------- Sight ----------
  /** The kept sight and what it is mounted on, read from the build. */
  function sight() {
    const {locks} = page.build();
    const found = (offer?.mounts ?? []).filter(option => mounted(option.config) && option.sights.includes(equipped(option.sightPath)) && locks.has(option.sightPath))
      .sort((a, b) => b.config.length - a.config.length)[0];
    return found && {mount: found, id: equipped(found.sightPath)};
  }
  const sightRows = on => on ? [...on.mount.config, {slotPath: on.mount.sightPath, itemId: on.id}] : [];
  const mountName = option => option.config.length ? option.config.map(row => page.names.full(row.itemId)).join(' + ') : t('On the gun');

  let entry = null;
  function drawMounts() {
    const base = mount.config[0]?.itemId, first = offer.mounts.filter(option => option.config.length < 2);
    const stack = base ? offer.mounts.filter(option => option.config[0]?.itemId === base) : [];
    const button = (option, on, label) => `<button type="button" data-mount="${esc(option.id)}" aria-pressed="${on}">${esc(label)}<small>${esc(t('{n} sights', {n: option.sights.length}))}</small></button>`;
    $('sight-mount').hidden = first.length < 2;
    $('sight-mount').innerHTML = first.map(option => button(option, option.config[0]?.itemId === base, mountName(option))).join('');
    $('sight-stack').hidden = stack.length < 2;
    $('sight-stack').innerHTML = stack.map(option => button(option, option === mount, option.config.length < 2 ? t('Nothing on top') : '+ ' + page.names.full(option.config.at(-1).itemId))).join('');
  }
  function sightCards() {
    const chosen = sight();
    return mount.sights.filter(id => matches($('sight-search').value, page.names.full(id), page.names.english(id)))
      .map(id => page.card(id, mount.sightPath, entry, chosen?.mount === mount && chosen.id === id)).join('') || `<p class="helper">${esc(t('No matching sights.'))}</p>`;
  }
  const drawSights = () => { $('sight-list').innerHTML = sightCards(); };
  async function showMount(option) {
    mount = option; entry = null; drawMounts(); drawSights();
    const found = await page.compare(option.config, option.sightPath).catch(error => ({error: error.message}));
    if (mount !== option || !$('sight-dialog').open) return;
    entry = found;
    // Only what is inside the cards changes: a card or button replaced while it is pressed would lose the click.
    const fresh = document.createElement('template');
    fresh.innerHTML = sightCards();
    const cards = $('sight-list').querySelectorAll('[data-part]');
    fresh.content.querySelectorAll('[data-part]').forEach((card, i) => cards[i].replaceChildren(...card.childNodes));
  }
  function chooseSight() {
    asked = false;
    $('sight-search').value = '';
    openDialog($('sight-dialog'), '#sight-search');
    showMount(sight()?.mount ?? offer.mounts[0]);
  }
  for (const id of ['sight-mount', 'sight-stack']) $(id).onclick = event => {
    const button = event.target.closest('[data-mount]');
    if (!button) return;
    showMount(offer.mounts.find(option => option.id === button.dataset.mount));
    $(id).querySelector('[aria-pressed=true]')?.focus();
  };
  $('sight-search').oninput = drawSights;
  $('sight-list').onclick = async event => {
    const card = event.target.closest('[data-part]');
    if (!card) return;
    $('sight-dialog').close();
    await change(sightRows(sight()), sightRows({mount, id: card.dataset.part}));
    $('choose-sight').focus();
  };

  // ---------- The fields ----------
  function render() {
    const {rates} = page.build(), chosen = sight(), choices = sizes();
    if (offer && !choices.includes(size)) size = null;
    if (chosen) bare = false;  // also a sight kept on the gun itself
    $('find-musts').setAttribute('aria-busy', String(!offer || Boolean(offer.moving)));
    $('fire-field').hidden = !offer?.fire.length;
    $('size-field').hidden = choices.length < 2;
    $('sight-field').hidden = Boolean(offer) && !offer.mounts.length && !offer.moving;
    if (offer?.fire.length) {
      $('fire-rate').textContent = t('{rate} rpm', {rate: rateRange(rates)});
      $('fire-rows').innerHTML = fireRows();
    }
    $('size-options').innerHTML = [null, ...choices].map(n => `<button type="button" data-size="${n ?? ''}" aria-pressed="${n === size}">${n ?? esc(t('Any'))}</button>`).join('');
    setPressed([$('any-sight')], () => !chosen && !bare);
    setPressed([$('no-sight')], () => bare);
    setPressed([$('choose-sight')], () => chosen);
    $('choose-sight').innerHTML = chosen ? `${esc(page.names.full(chosen.id))}<small>${esc(chosen.mount.config.length ? t('on {mount}', {mount: mountName(chosen.mount)}) : t('Change sight'))}</small>` : esc(t('Choose a sight'));
  }
  $('fire-rows').onclick = async event => {
    const button = event.target.closest('[data-fire]');
    if (!button) return;
    const id = button.dataset.fire;
    await pickFire(id);
    $('fire-rows').querySelector(`[data-fire="${CSS.escape(id)}"]`)?.focus();
  };
  $('size-options').onclick = event => {
    const button = event.target.closest('[data-size]');
    if (!button) return;
    size = button.dataset.size ? Number(button.dataset.size) : null;
    setPressed($('size-options').children, other => other === button);
    page.changed(true);
  };
  for (const id of ['any-sight', 'no-sight']) $(id).onclick = async () => {
    if (sight()) await change(sightRows(sight()), []);
    bare = id === 'no-sight' && !sight();  // still kept: the page was busy
    render(); page.changed(true);
  };
  // Pressed before the gun, or its moved optic slot, is measured: the window opens as soon as it is.
  $('choose-sight').onclick = () => { if (offer?.mounts.length) chooseSight(); else asked = !offer || Boolean(offer.moving); };

  // The parts of the asked size the search may use (null: the stock size, or any), and why what is kept rules that size out.
  const keptPaths = () => new Set([...page.build().locks, ...picks().flatMap(option => option.config.map(row => row.slotPath))]);
  const sizeParts = held => size === null || !offer || size === offer.stock.magazineCapacity ? null :
    [...offer.capacity].filter(([id, rounds]) => rounds === size && (held.has(id) || !page.build().fireParts.includes(id))).map(([id]) => id);
  function sizeClash() {
    if (size === null || !offer) return '';
    const paths = keptPaths(), kept = page.build().config.filter(row => paths.has(row.slotPath));
    const other = kept.find(({itemId}) => offer.capacity.has(itemId) && offer.capacity.get(itemId) !== size);
    if (other) return t('{part} holds {n} rounds, but you asked for {size}. Change one of them.', {part: page.names.full(other.itemId), n: offer.capacity.get(other.itemId), size});
    const held = new Set(kept.map(row => row.itemId)), ids = sizeParts(held);
    if (!ids || ids.some(id => held.has(id))) return '';
    // Only these slots of the stock gun take a part of that size (checked on every gun, 2026-12-29).
    const slots = offer.slots.filter(slot => slot.options.some(id => ids.includes(id)));
    return slots.length && slots.every(slot => paths.has(slot.slotPath)) ?
      t('{size} rounds won\'t fit while you keep: {slot}.', {slot: slots.map(slot => page.slotName(slot)).join(', '), size}) : '';
  }

  return {
    refresh, render, sizeClash,
    /** The slots the picks keep. */
    keeps: () => picks().flatMap(option => option.config.map(row => row.slotPath)),
    /** Which of these are picked: a magazine size, a fire-rate part, no sight. The size comes first, so a clash names the part that alone
     * gives that size: without the part the size goes too. */
    inUse: () => [size !== null && 'size', picks().length && 'fire', bare && 'sight'].filter(Boolean),
    /** What the search is told: slots to keep, parts it may not add, and `one_of`, the parts of which it must mount one.
     * `without`: picks to leave out, by their `inUse` names. */
    rules(without = new Set()) {
      const {config, fireParts} = page.build();
      const keep = without.has('fire') ? [] : picks().flatMap(option => option.config.map(row => row.slotPath));
      const off = [...fireParts, ...bare && !without.has('sight') ? page.sights() : []];
      if (size === null || !offer || without.has('size')) return {keep, off};
      const clash = sizeClash();
      if (clash) throw Error(clash);
      off.push(...[...offer.capacity].filter(([, rounds]) => rounds !== size).map(([id]) => id));
      const paths = keptPaths(), one_of = sizeParts(new Set(config.filter(row => paths.has(row.slotPath)).map(row => row.itemId)));
      // A fire-rate part that gives the size stays allowed when its pick is left out.
      return one_of ? {keep, off: off.filter(id => !one_of.includes(id)), one_of} : {keep, off};
    },
    /** The picks in words: what the search will do, and the short list shown over the results. */
    says() {
      const chosen = sight(), long = [], short = [];
      if (offer?.fire.length) long.push(t('Keeps {rate} rpm.', {rate: rateRange(page.build().rates)}));
      if (offer?.fire.length) short.push(t('{rate} rpm', {rate: rateRange(page.build().rates)}));
      short.push(...picks().map(option => page.names.short(option.itemId)));
      const kept = offer?.sizeSlots.some(path => page.build().locks.has(path));
      if (sizes().length > 1) long.push(size !== null ? t('{n} rounds.', {n: size}) : kept ? t('Keeps your magazine.') : t('Any magazine.'));
      if (size !== null) short.push(t('{n} rounds', {n: size}));
      if (offer?.mounts.length) long.push(chosen ? t('Keeps {part}.', {part: page.names.full(chosen.id)}) : bare ? t('No sight.') : t('Any sight, or none.'));
      if (chosen) short.push(page.names.full(chosen.id));
      else if (bare) short.push(t('No sight'));
      return {long, short};
    },
  };
}
