// The fake API and KV for cloudflare/bench.mjs, used both in Node (to reach a realistic state) and inside workerd.
const encode = text => new TextEncoder().encode(text);
// Answers arrive in network-sized pieces, so that the Worker's own joining of them is measured.
export function frame(ids) {
  const text = encode(JSON.stringify({prices: ids.map((itemId, i) => ({price: 12304 + i, priceReference: 10848, priceGuide: 10253, itemId, createdAt: '2026-12-28T21:17:08Z'}))}));
  const bytes = new Uint8Array(5 + text.length), pieces = [];
  new DataView(bytes.buffer).setUint32(1, text.length);
  bytes.set(text, 5);
  for (let i = 0; i < bytes.length; i += 1360) pieces.push(bytes.slice(i, i + 1360));
  return pieces;
}
export const asked = body => JSON.parse(new TextDecoder().decode(body.subarray(5))).itemIds;
/** Four days of trades up to `last`, as GetItemAuctionPriceSeries sends them. */
export const series = last => encode(JSON.stringify({prices: [3, 2, 1, 0].map(n => ({priceLow: 11037, priceHigh: 15957, priceAvg: 15565.636363636364,
  priceReferenceLow: 18069, priceReferenceHigh: 18069, priceReferenceAvg: 18069, priceGuideLow: 12267, priceGuideHigh: 12267, priceGuideAvg: 12267,
  createdAt: new Date(last - n * 864e5).toISOString().replace('.000', '')}))}));
/** fetch() for the Worker. framesFor: ids -> pieces. */
export const fakeFetch = (mapText, seriesBytes, framesFor) => async (url, init) => {
  if (url === 'map') return new Response(mapText);
  if (url.endsWith('GetItemAuctionPriceSeries')) return new Response(seriesBytes);
  const pieces = framesFor(asked(init.body));
  let i = 0;
  return new Response(new ReadableStream({pull(c) { i < pieces.length ? c.enqueue(pieces[i++].slice()) : c.close(); }}));
};
export const fakeEnv = store => ({DF_API_KEY: 'k', MAP_URL: 'map', PRICES: {
  wrote: [],
  async get(key, type) { const value = store.get(key) ?? null; return value && type === 'json' ? JSON.parse(value) : value; },
  async put(key, value) { store.set(key, value); this.wrote.push(key); }}});
