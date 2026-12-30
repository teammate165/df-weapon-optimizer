// Default vs current recoil paths with a draggable, distance-scaled mannequin.
// Mannequin scale follows DFTTK: clamp(5 / distanceMetres, 0.05, 8) of a 100-unit
// target (docs/recoil/mannequin_scale.md). Colours: .chart-* classes in style.css.
import {esc} from './ui/dom.js?v=cecb91cc788e6152';
import {fmt} from './ui/format.js?v=cecb91cc788e6152';
import {t} from './ui/i18n.js?v=cecb91cc788e6152';

const WIDTH = 440, HEIGHT = 270;
// The shooting range's dummy (tools/import_client_pictures.py). DFTTK's scale counts its picture's empty border: the body
// fills 1152 of its 1327 pixels.
const MANNEQUIN_URL = new URL('./assets/weapon-pictures/mannequin.webp', import.meta.url).href;
const MANNEQUIN_ASPECT = 692 / 893, BODY = 1152 / 1327;
const POSITION_KEY = 'df-weapon-optimizer.recoil-mannequin-position.v2';
const DISTANCE_KEY = 'df-weapon-optimizer.recoil-mannequin-distance.v1';
const clampDistance = value => Math.max(1, Math.min(100, Math.round(value)));

function readStored(key, parse) {
  try { const raw = localStorage.getItem(key); return raw === null ? null : parse(raw); } catch { return null; }
}
function store(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage blocked: keep the in-memory value */ }
}

export function createRecoilChart({svg, distanceInput, distanceOutput}) {
  let position = readStored(POSITION_KEY, raw => {
    const saved = JSON.parse(raw);
    return Number.isFinite(saved?.x) && Number.isFinite(saved?.y) ? {x: saved.x, y: saved.y} : null;
  });
  let distance = readStored(DISTANCE_KEY, raw => Number.isFinite(Number(raw)) ? clampDistance(Number(raw)) : null) ?? 10;
  let size = {height: 210 * BODY, width: 210 * BODY * MANNEQUIN_ASPECT}, drag = null, last = null;

  const bounded = (x, y) => {
    const visible = 24;
    return {
      x: Math.max(visible - size.width / 2, Math.min(WIDTH - visible + size.width / 2, x)),
      y: Math.max(visible - size.height / 2, Math.min(HEIGHT - visible + size.height / 2, y)),
    };
  };
  const savePosition = () => { if (position) store(POSITION_KEY, JSON.stringify(position)); };
  function move(x, y) {
    position = bounded(x, y);
    const image = svg.querySelector('.recoil-mannequin');
    if (image) {
      image.setAttribute('x', position.x - size.width / 2);
      image.setAttribute('y', position.y - size.height / 2);
    }
  }
  const svgPoint = event => new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse());

  distanceInput.value = distance;
  distanceOutput.textContent = `${distance} m`;
  distanceInput.addEventListener('input', () => {
    distance = clampDistance(Number(distanceInput.value) || 10);
    distanceOutput.textContent = `${distance} m`;
    store(DISTANCE_KEY, String(distance));
    if (last) draw(last);
  });
  svg.addEventListener('pointerdown', event => {
    const image = event.target.closest?.('.recoil-mannequin');
    if (!image || event.button !== 0) return;
    const point = svgPoint(event);
    drag = {
      offsetX: point.x - (Number(image.getAttribute('x')) + size.width / 2),
      offsetY: point.y - (Number(image.getAttribute('y')) + size.height / 2),
    };
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  svg.addEventListener('pointermove', event => {
    if (!drag) return;
    const point = svgPoint(event);
    move(point.x - drag.offsetX, point.y - drag.offsetY);
  });
  svg.addEventListener('pointerup', event => {
    if (!drag) return;
    drag = null;
    savePosition();
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
  });
  svg.addEventListener('pointercancel', () => { if (drag) { drag = null; savePosition(); } });
  svg.addEventListener('keydown', event => {
    if (!event.target.matches('.recoil-mannequin') || !event.key.startsWith('Arrow')) return;
    const step = event.shiftKey ? 10 : 2, center = position ?? {x: size.width / 2, y: HEIGHT / 2};
    move(center.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0),
      center.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0));
    savePosition();
    event.preventDefault();
  });

  // reference/current: arrays of {x, y} shot offsets in source-model units.
  function draw({reference, current}) {
    last = {reference, current};
    const all = [{x: 0, y: 0}, ...reference, ...current];
    const minX = Math.min(...all.map(p => p.x)), maxX = Math.max(...all.map(p => p.x));
    const minY = Math.min(...all.map(p => p.y)), maxY = Math.max(...all.map(p => p.y));
    const scale = Math.min(360 / Math.max(maxX - minX, 1), 210 / Math.max(maxY - minY, 1));
    const centerX = (minX + maxX) / 2, centerY = (minY + maxY) / 2;
    const x = v => WIDTH / 2 + (v - centerX) * scale, y = v => HEIGHT / 2 + (v - centerY) * scale;
    const targetScale = Math.max(.05, Math.min(8, 5 / Math.max(1, distance)));
    const height = scale * (100 * 13.2 / 34) * targetScale * BODY;
    size = {height, width: height * MANNEQUIN_ASPECT};
    position = bounded(position?.x ?? size.width / 2, position?.y ?? HEIGHT / 2);
    const line = (points, className) => `<polyline class="${className}" points="${[{x: 0, y: 0}, ...points].map(p => `${x(p.x)},${y(p.y)}`).join(' ')}"/>`;
    const verticalSpan = points => Math.max(0, ...points.map(p => p.y)) - Math.min(0, ...points.map(p => p.y));
    const summary = t('{n} shots. Height {before} → {after} units', {n: current.length, before: fmt(verticalSpan(reference), 2), after: fmt(verticalSpan(current), 2)});
    const gridX = Array.from({length: 9}, (_, i) => x((Math.floor(centerX / 10) - 4 + i) * 10));
    const gridY = Array.from({length: 5}, (_, i) => y((Math.floor(centerY / 10) - 2 + i) * 10));
    svg.innerHTML =
      `<image class="recoil-mannequin" href="${MANNEQUIN_URL}" x="${position.x - size.width / 2}" y="${position.y - size.height / 2}" width="${size.width}" height="${size.height}" preserveAspectRatio="none" role="img" aria-label="Draggable mannequin scale; use arrow keys to move, Shift plus arrow for larger steps" tabindex="0"><title>Drag to reposition; arrow keys move, Shift plus arrow moves farther</title></image>` +
      gridX.map(v => `<line class="chart-grid" x1="${v}" y1="0" x2="${v}" y2="${HEIGHT}"/>`).join('') +
      gridY.map(v => `<line class="chart-grid" x1="0" y1="${v}" x2="${WIDTH}" y2="${v}"/>`).join('') +
      line(reference, 'chart-reference') + line(current, 'chart-series') +
      current.map(p => `<circle class="chart-point" cx="${x(p.x)}" cy="${y(p.y)}" r="2.3"/>`).join('') +
      `<text class="chart-caption" x="12" y="254">${esc(summary)}</text>`;
  }
  return {draw};
}
