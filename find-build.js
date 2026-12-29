// The must-haves of the Find a build panel: fire rate, magazine size and sight. A fire-rate part or a sight is an ordinary
// equipped part (a sight's slot is also kept), so the build itself says what is picked; only the magazine size is a rule
// for the search. Everything offered is measured on the stock gun through `evaluate`, never read from a name.
import {riserIds} from './part-labels.js?v=1ed8e639320b9092';
import {$, esc, setPressed} from './ui/dom.js?v=1ed8e639320b9092';
import {fmt} from './ui/format.js?v=1ed8e639320b9092';
import {openDialog} from './ui/dialog.js?v=1ed8e639320b9092';
import {matches, t} from './ui/i18n.js?v=1ed8e639320b9092';

/** `page` is the Workshop: evaluate(request), context() {key, weapon_id, mode, allow_legacy?, hidden, category(id)},
 * build() {config, locks, rpm, fireParts}, equip({remove, add, keep}), compare(config, slotPath), names {short, full, english},
 * slotName(slot), card(id, slotPath, entry), changed(). */
export function createFindBuild(page) {
  let offer = null, size = null, mount = null, loading = null, asked = false;
  const equipped = path => page.build().config.find(row => row.slotPath === path)?.itemId;
  const mounted = rows => rows.every(row => equipped(row.slotPath) === row.itemId);
  const isSight = id => page.context().category(id) === 'scope' && !riserIds.has(id);

  // ---------- What the gun offers ----------
  async function measure(context) {
    const {hidden, key, category, ...request} = context;
    const evaluate = (config, extra = {}) => page.evaluate({...request, config, tunes: {}, ...extra});
    const stock = await evaluate([], {fire_options: true}), slots = stock.build.slots;
    const scans = await Promise.all(slots.map(slot => evaluate([], {compare_slot: slot.slotPath})));
    const base = stock.stats.current.weaponStats, capacity = new Map();
    for (const {itemId, available, stats} of scans.flatMap(scan => scan.comparisons)) {
      if (itemId && available && stats.weaponStats.magazineCapacity !== base.magazineCapacity) capacity.set(itemId, stats.weaponStats.magazineCapacity);
    }
    // Where a sight can go: the gun's own optic slot first, then each riser, and each riser on a riser.
    const sightsOf = slot => slot.options.filter(id => isSight(id) && !hidden.includes(id));
    const own = slots.filter(slot => sightsOf(slot).length).sort((a, b) => (b.socketId === 11) - (a.socketId === 11))[0];
    const mounts = own ? [{id: '', config: [], sightPath: own.slotPath, sights: sightsOf(own)}] : [];
    const add = async (config, parent, itemId) => {
      const rows = [...config, {slotPath: parent.slotPath, itemId}], {build} = await evaluate(rows);
      if (!build.mounted.some(row => row.slotPath === parent.slotPath && row.itemId === itemId)) return;
      const slot = build.slots.find(child => child.slotPath.startsWith(parent.slotPath + '/') && sightsOf(child).length);
      if (!slot) return;
      mounts.push({id: rows.map(row => row.itemId).join('+'), config: rows, sightPath: slot.slotPath, sights: sightsOf(slot)});
      for (const next of slot.options.filter(id => riserIds.has(id) && !hidden.includes(id) && !rows.some(row => row.itemId === id))) await add(rows, slot, next);
    };
    if (own) for (const id of own.options.filter(id => riserIds.has(id) && !hidden.includes(id))) await add([], own, id);
    // A gun whose sight needs another part first is offered those parts as its mounts.
    else for (const slot of slots) for (const id of slot.options.filter(id => !hidden.includes(id))) await add([], slot, id);
    const sizeSlots = slots.filter(slot => slot.options.some(id => capacity.has(id))).map(slot => slot.slotPath);
    return {key, stock: base, slots, fire: stock.fire_options, capacity, sizeSlots, mounts};
  }

  /** Measure the gun if it changed, then draw. The size belongs to one gun in one mode. */
  async function refresh() {
    const context = page.context();
    if (offer?.key === context.key) { render(); return; }
    if (loading === context.key) return;
    loading = context.key; offer = null; size = null; asked = false;
    render();
    try {
      const found = await measure(context);
      if (loading !== context.key) return;
      offer = found; loading = null;
      render(); page.changed();
      if (asked && found.mounts.length) chooseSight();
    } catch (error) { if (loading === context.key) { loading = null; console.error(error); } }
  }

  // ---------- Fire rate ----------
  const picks = () => (offer?.fire ?? []).filter(option => mounted(option.config));
  const firing = modes => String(modes) === String(offer.stock.supportedFireModes) ? '' :
    modes.includes('Auto') ? t('full auto') : modes.includes('Burst') ? t('burst') : t('single fire');
  function fireRows() {
    const row = (id, label, note, rpm, on) => `<button type="button" data-fire="${esc(id)}" aria-pressed="${on}"><span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span><span>${esc(t('{rate} rpm', {rate: fmt(rpm, 0)}))}</span></button>`;
    const slot = option => offer.slots.find(slot => slot.slotPath === option.config.at(-1).slotPath) ?? {socketId: Number(option.config.at(-1).slotPath.split('/').at(-1))};
    return row('', t('Stock parts'), '', offer.stock.fireRateRpm, !picks().length) + offer.fire.map(option =>
      row(option.itemId, page.names.short(option.itemId), [page.slotName(slot(option)), firing(option.supportedFireModes)].filter(Boolean).join(', '),
        option.fireRateRpm, picks().includes(option))).join('');
  }
  // A size that only a fire-rate part gives is offered once that part is picked: the search never adds one by itself.
  const sizes = () => {
    const {fireParts} = page.build(), picked = new Set(picks().flatMap(option => option.config.map(row => row.itemId)));
    const usable = [...offer?.capacity ?? []].filter(([id]) => picked.has(id) || !fireParts.includes(id));
    return offer ? [...new Set([offer.stock.magazineCapacity, ...usable.map(([, rounds]) => rounds)])].sort((a, b) => a - b) : [];
  };
  /** Bring the build from the `before` rows to the `after` rows, leaving parts that are in both as they are. */
  const change = (before, after) => page.equip({
    remove: before.map(row => row.slotPath).filter(path => !after.some(row => row.slotPath === path)),
    add: after.filter(row => equipped(row.slotPath) !== row.itemId),
    keep: after.map(row => row.slotPath),
  });
  async function pickFire(id) {
    const before = picks(), option = offer.fire.find(option => option.itemId === id);
    let after = [];
    if (option) {
      const own = option.config.at(-1);
      // Off again (with whatever hangs on it), or on instead of what shares its slot.
      after = before.filter(other => before.includes(option) ? !other.config.some(row => row.slotPath === own.slotPath) :
        !other.config.some(row => option.config.some(mine => mine.slotPath === row.slotPath && mine.itemId !== row.itemId)));
      if (!before.includes(option)) after.push(option);
    }
    await change(before.flatMap(other => other.config), [...new Map(after.flatMap(other => other.config).map(row => [row.slotPath, row])).values()]);
  }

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
    const found = await page.compare(option.config, option.sightPath).catch(() => null);
    if (mount !== option || !$('sight-dialog').open) return;
    entry = found;
    // Only what is inside the cards changes: a card or button replaced while it is pressed would lose the click.
    const fresh = document.createElement('template');
    fresh.innerHTML = sightCards();
    const cards = $('sight-list').querySelectorAll('[data-part]');
    fresh.content.querySelectorAll('[data-part]').forEach((card, i) => cards[i].replaceChildren(...card.childNodes));
  }
  function chooseSight() {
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
    const {rpm} = page.build(), chosen = sight(), choices = sizes();
    if (offer && !choices.includes(size)) size = null;
    $('find-musts').setAttribute('aria-busy', String(!offer));
    $('fire-field').hidden = !offer?.fire.length;
    $('size-field').hidden = choices.length < 2;
    $('sight-field').hidden = Boolean(offer) && !offer.mounts.length;
    if (offer?.fire.length) {
      $('fire-rate').textContent = t('{rate} rpm', {rate: fmt(rpm, 0)});
      $('fire-rows').innerHTML = fireRows();
    }
    $('size-options').innerHTML = [null, ...choices].map(n => `<button type="button" data-size="${n ?? ''}" aria-pressed="${n === size}">${n ?? esc(t('Any'))}</button>`).join('');
    setPressed([$('any-sight')], () => !chosen);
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
  $('any-sight').onclick = async () => { if (sight()) await change(sightRows(sight()), []); };
  // Pressed before the gun is measured: the window opens as soon as it is.
  $('choose-sight').onclick = () => { if (offer?.mounts.length) chooseSight(); else asked = !offer; };

  return {
    refresh, render,
    /** What the search is told: slots to keep, parts it may not add, and `one_of`, the parts of which it must mount one. */
    rules() {
      const {config, locks, fireParts} = page.build();
      const keep = picks().flatMap(option => option.config.map(row => row.slotPath));
      const off = [...fireParts];
      if (size === null || !offer) return {keep, off};
      const kept = config.filter(row => locks.has(row.slotPath) || keep.includes(row.slotPath));
      const other = kept.find(({itemId}) => offer.capacity.has(itemId) && offer.capacity.get(itemId) !== size);
      if (other) throw Error(t('{part} holds {n} rounds, but you asked for {size}. Change one of them.', {part: page.names.full(other.itemId), n: offer.capacity.get(other.itemId), size}));
      off.push(...[...offer.capacity].filter(([, rounds]) => rounds !== size).map(([id]) => id));
      if (size === offer.stock.magazineCapacity) return {keep, off};
      const held = new Set(kept.map(row => row.itemId));
      return {keep, off, one_of: [...offer.capacity].filter(([id, rounds]) => rounds === size && (held.has(id) || !fireParts.includes(id))).map(([id]) => id)};
    },
    /** The picks in words: what the search will do, and the short list shown over the results. */
    says() {
      const chosen = sight(), long = [], short = [];
      if (offer?.fire.length) long.push(t('Keeps {rate} rpm.', {rate: fmt(page.build().rpm, 0)}));
      if (offer?.fire.length) short.push(t('{rate} rpm', {rate: fmt(page.build().rpm, 0)}));
      short.push(...picks().map(option => page.names.short(option.itemId)));
      const kept = offer?.sizeSlots.some(path => page.build().locks.has(path));
      if (sizes().length > 1) long.push(size !== null ? t('{n} rounds.', {n: size}) : kept ? t('Keeps your magazine.') : t('Any magazine.'));
      if (size !== null) short.push(t('{n} rounds', {n: size}));
      if (offer?.mounts.length) long.push(chosen ? t('Keeps {part}.', {part: page.names.full(chosen.id)}) : t('Any sight, or none.'));
      if (chosen) short.push(page.names.full(chosen.id));
      return {long, short};
    },
  };
}
