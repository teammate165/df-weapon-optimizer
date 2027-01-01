// What `node cloudflare/logs.mjs --summary` prints: a run that got no prices still ends ok, so lost refreshes are counted from its log lines.
const KINDS = {refresh: 'price refresh', publish: 'publish', history: 'history'};
// As scheduledRun in dfapi-worker.js: minutes 0, 2, ... 12 of a quarter hour refresh, 14 publishes, the odd ones save history.
const kind = seconds => { const minute = Math.floor(seconds / 60) % 15; return minute % 2 ? 'history' : minute === 14 ? 'publish' : 'refresh'; };

export function summarize(events) {
  const runs = {refresh: [], publish: [], history: []}, notes = {};
  let lost = 0, partly = 0;
  for (const {source, $workers: w} of events) {
    if (w?.eventType !== 'scheduled') continue;
    if (w.cpuTimeMs !== undefined) runs[kind(w.event.scheduledTime)].push(w);
    else if (source?.event === 'prices-missed') source.errors?.length ? lost++ : partly++;
    else if (source?.event) notes[source.event] = (notes[source.event] ?? 0) + 1;
  }
  const lines = Object.entries(runs).map(([name, list]) => {
    const cpu = list.map(w => w.cpuTimeMs).sort((a, b) => a - b), bad = list.filter(w => w.outcome !== 'ok').length;
    return `${KINDS[name]}: ${cpu.length} runs` + (cpu.length ? `, CPU median ${cpu[cpu.length >> 1]} ms, maximum ${cpu.at(-1)} ms, ${cpu.filter(ms => ms >= 10).length} at 10 ms or more, ${bad} not ok` : '');
  });
  lines.push(`refreshes that lost answers: ${lost} of ${runs.refresh.length}; with single items unpriced: ${partly}`);
  if (Object.keys(notes).length) lines.push(`other events: ${Object.entries(notes).map(([name, n]) => `${name} ${n}`).join(', ')}`);
  return lines;
}
