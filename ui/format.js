// Number and text formatting shared by the Workshop. Missing values render as an em dash.
import {locale, t} from './i18n.js?v=3299af6f84020cfd';

export function fmt(value, digits = 1) {
  if (!Number.isFinite(value)) return '—';
  return (Math.abs(value) < 1e-12 ? 0 : value).toLocaleString(locale(), {maximumFractionDigits: digits});
}

// Signed delta: "+2", "-0.5", "0".
export const signed = (value, digits = 1) => (value > 0 ? '+' : '') + fmt(value, digits);

// plural(3, '{n} slot kept', '{n} slots kept'): both forms are texts of their own, for languages that differ.
export const plural = (count, one, many) => t(count === 1 ? one : many, {n: fmt(count)});
