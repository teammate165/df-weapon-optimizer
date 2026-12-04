// Summarize a V8 .cpuprofile (from node --cpu-prof): self time by file and function, inclusive time,
// and optionally line-level ticks inside one function. Node only, not shipped.
//
//   node tools/summarize_cpu_profile.mjs <dir-or-file.cpuprofile> [--top 30] [--lines <functionName>]
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
const {values: args, positionals: [target]} = parseArgs({allowPositionals: true,
  options: {top: {type: 'string', default: '30'}, lines: {type: 'string'}}});
if (!target) throw Error('Pass a .cpuprofile file or the directory that holds one');
const file = statSync(target).isDirectory()
  ? join(target, readdirSync(target).filter(name => name.endsWith('.cpuprofile')).sort().at(-1)) : target;
const prof = JSON.parse(readFileSync(file, 'utf8'));
const top = Number(args.top);
const byId = new Map(prof.nodes.map(node => [node.id, node]));
const parent = new Map();
for (const node of prof.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
const sampled = new Map();
for (let i = 0; i < prof.samples.length; i++) {
  sampled.set(prof.samples[i], (sampled.get(prof.samples[i]) ?? 0) + (prof.timeDeltas[i] ?? 0));
}
const label = node => {
  const {functionName, url, lineNumber} = node.callFrame;
  return `${functionName || '(anon)'} ${url.split(/[\/]/).at(-1)}:${lineNumber + 1}`;
};
const self = new Map(), inclusive = new Map(), files = new Map();
let total = 0;
for (const [id, us] of sampled) {
  const name = label(byId.get(id));
  self.set(name, (self.get(name) ?? 0) + us);
  const fileName = name.split(' ').at(-1).split(':')[0];
  files.set(fileName, (files.get(fileName) ?? 0) + us);
  total += us;
  const seen = new Set();
  for (let at = id; at !== undefined; at = parent.get(at)) {
    const key = label(byId.get(at));
    if (seen.has(key)) continue;
    seen.add(key);
    inclusive.set(key, (inclusive.get(key) ?? 0) + us);
  }
}
const pct = us => (100 * us / total).toFixed(1).padStart(5) + '%';
const print = (title, map) => {
  console.log(`--- ${title}`);
  for (const [key, us] of [...map].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(pct(us), key);
};
console.log(`${file}: ${Math.round(total / 1000)} ms sampled`);
print('self by file', files);
print('self by function', self);
print('inclusive', inclusive);
if (args.lines) {
  const ticks = new Map();
  let count = 0;
  for (const node of prof.nodes) {
    if (node.callFrame.functionName !== args.lines) continue;
    for (const {line, ticks: n} of node.positionTicks ?? []) {
      const key = `${node.callFrame.url.split(/[\/]/).at(-1)}:${line}`;
      ticks.set(key, (ticks.get(key) ?? 0) + n);
      count += n;
    }
  }
  console.log(`--- line ticks in ${args.lines}`);
  for (const [key, n] of [...ticks].sort((a, b) => b[1] - a[1]).slice(0, top)) {
    console.log((100 * n / count).toFixed(1).padStart(5) + '%', key);
  }
}
