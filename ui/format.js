// Number and text formatting shared by the Workshop. Missing values render as an em dash.

export function fmt(value, digits = 1) {
  if (!Number.isFinite(value)) return '—';
  return (Math.abs(value) < 1e-12 ? 0 : value).toLocaleString(undefined, {maximumFractionDigits: digits});
}

// Signed delta: "+2", "-0.5", "0".
export const signed = (value, digits = 1) => (value > 0 ? '+' : '') + fmt(value, digits);

// "1 slot", "3 slots"; pass the plural form for irregular words.
export const plural = (count, word, many = word + 's') => `${count.toLocaleString()} ${count === 1 ? word : many}`;
