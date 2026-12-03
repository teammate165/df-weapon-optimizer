// SVG helpers for Workshop charts. Colours come from CSS classes in style.css
// (.chart-grid, .chart-axis-label, .chart-reference, .chart-series, .chart-marker,
// .chart-cursor) so charts follow the theme tokens; do not hard-code fills here.

const NS = 'http://www.w3.org/2000/svg';

export function svgEl(tag, attrs = {}, text = '') {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  if (text) element.textContent = text;
  return element;
}

// Round a span outward to a uniform 1/2/5 × 10^n tick interval.
export function niceStep(span, ticks = 5) {
  const raw = (span || 1) / ticks, power = 10 ** Math.floor(Math.log10(raw)), unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}
