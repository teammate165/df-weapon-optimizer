// The Choose a gun window: guns by class, coloured by Detonation shop tier, searchable by name or class.
import {$, esc} from './ui/dom.js?v=932ce1d1739224e1';
import {fmt} from './ui/format.js?v=932ce1d1739224e1';
import {matches, t} from './ui/i18n.js?v=932ce1d1739224e1';
import {openDialog} from './ui/dialog.js?v=932ce1d1739224e1';

// The game's gun classes, by the start of the gun's id.
const gunClasses = () => ({1801: t('Assault rifles'), 1802: t('Submachine guns'), 1803: t('Shotguns'), 1804: t('Machine guns'),
  1805: t('Marksman rifles'), 1806: t('Sniper rifles'), 1807: t('Pistols')});

function priceLabel(weapon, mode) {
  if (mode === 'mp') return '';
  const price = mode === 'bd' ? weapon.tier?.price : weapon.price;
  return Number.isFinite(price) ? t('Price {price}', {price: fmt(price, 0)}) : t('Price unavailable');
}

/** `weapons()`: the catalog's guns; `name(id)` and `portrait(id)`: how the page shows one; `choose(id)`: one was picked. */
export function createGunWindow({weapons, name, portrait, choose}) {
  function render() {
    const mode = $('mode').value, query = $('weapon-search').value, classes = gunClasses();
    const classOf = gun => classes[gun.id.slice(0, 4)] ?? t('Special weapons');
    // Tiers are the Detonation shop's.
    const tier = gun => mode === 'bd' && gun.tier?.tier || 0;
    const card = gun => {
      const price = priceLabel(gun, mode), selected = gun.id === $('weapon').value;
      const shop = tier(gun) ? t('Tier {tier}, mod budget {price}', {tier: tier(gun), price: fmt(gun.tier.gunsmithLimit, 0)}) : '';
      return `<button type="button" class="part-card ${shop ? 'tier-' + tier(gun) : ''} ${selected ? 'selected' : ''}" data-weapon="${esc(gun.id)}">` +
        `${portrait(gun.baseId ?? gun.id)}<span><span class="part-name">${esc(name(gun.id))}</span>` +
        `${shop ? `<small class="tier">${esc(shop)}</small>` : ''}${price ? `<small>${esc(price)}</small>` : ''}</span></button>`;
    };
    const found = weapons().filter(gun => matches(query, name(gun.id), gun.name, gun.id, classOf(gun))).sort((a, b) => tier(a) - tier(b));
    $('weapon-list').innerHTML = [...Object.values(classes), t('Special weapons')].map(label => {
      const guns = found.filter(gun => classOf(gun) === label);
      return guns.length ? `<h3>${esc(label)}</h3>` + guns.map(card).join('') : '';
    }).join('') || `<p class="helper">${esc(t('No matching weapons.'))}</p>`;
  }
  $('weapon-list').onclick = event => {
    const button = event.target.closest('[data-weapon]');
    if (!button) return;
    $('weapon-dialog').close();
    choose(button.dataset.weapon);
  };
  $('weapon-search').oninput = render;
  for (const button of document.querySelectorAll('[data-choose-weapon]')) {
    button.onclick = () => { $('weapon-search').value = ''; render(); openDialog($('weapon-dialog'), '#weapon-search'); };
  }
}
