// The page's languages: every text it can show has an entry in each language file, with the same gaps.
//   node tests/languages.mjs [--missing]   (--missing prints the missing texts of each language)
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {languages, firstLanguage, setLanguage, t, gameName, matches} from '../builder/ui/i18n.js';
import {fmt, plural} from '../builder/ui/format.js';
import {riserIds, sockets} from '../builder/part-labels.js';
import {riserIds as solverRisers} from '../tools/optimizer_mounts.mjs';
import {statDefinitions, cardSections, majorStatGroups} from '../builder/stat-definitions.js';
import {detailedStats, detailedStatData, statFamilies} from '../builder/detailed-stats.mjs';
import {alternatesNote} from '../tools/build_difference.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const unescape = text => text.replace(/\\(['"`])/g, '$1');
const strings = (text, pattern) => [...text.matchAll(pattern)].map(match => unescape(match.slice(1).find(Boolean) ?? ''));
const literal = String.raw`'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"`;

/** Every text the page can show, from its own files. */
function pageTexts() {
  const found = new Set(), add = texts => [texts].flat().forEach(text => { if (text && /\p{L}/u.test(text)) found.add(text); });
  const files = ['builder', 'builder/ui'].flatMap(dir => readdirSync(new URL(`../${dir}/`, import.meta.url)).filter(name => /\.m?js$/.test(name)).map(name => `${dir}/${name}`));
  for (const file of files) {
    const code = read(file);
    // The string arguments of t() and plural(): the first ones, and both sides of a condition.
    for (const call of code.matchAll(/(?<![\w.$])(?:t|plural)\(/g)) {
      const rest = code.slice(call.index + call[0].length);
      for (let depth = 1, i = 0; depth; i++) {
        const c = rest[i];
        if (c === undefined) break;
        if ('\'"`'.includes(c)) {
          let end = i + 1;
          while (rest[end] !== c) end += rest[end] === '\\' ? 2 : 1;
          if (depth === 1 && c !== '`' && !/^\s*===?/.test(rest.slice(end + 1)) && !/===?\s*$/.test(rest.slice(0, i))) add(unescape(rest.slice(i + 1, end)));
          i = end;
        } else if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) depth--;
      }
    }
  }
  const app = read('builder/app.js') + read('builder/results.js');
  // Texts these two pick from a table before they translate them.
  add(strings(app, new RegExp(`(?:title|summary):(?:${literal})`, 'g')));
  for (const table of ['labels=', 'labels:', 'proving=', 'meaning=', 'modeNames=']) {
    for (const start of app.split(table).slice(1)) add(strings(start.split(/[\n}]/)[0], new RegExp(`[:?]\\s*(?:${literal})`, 'g')));
  }
  add(strings(app.match(/const facts=.*/)[0], new RegExp(`,(?:${literal})`, 'g')));
  add(strings(app.match(/solutionName=.*/)[0], new RegExp(`:(?:${literal})`, 'g')));
  for (const text of strings(app, /t\(`((?:\\.|[^`\\])*)`/g)) for (const stock of strings(app.match(/stock=round.*/)[0], new RegExp(`[?:](?:${literal})`, 'g'))) add(text.replace('${stock}', stock));
  add(strings(read('builder/stat-response-view.js').match(/const notes=[\s\S]*?;/)[0], new RegExp(`:(?:${literal})`, 'g')));
  add(strings(read('builder/part-labels.js').match(/const tuningNames=.*/)[0], new RegExp(`:(?:${literal})`, 'g')));
  add(strings(read('builder/generate-run.mjs'), new RegExp(`Error\\((?:${literal})`, 'g')));
  add(strings(read('builder/saved-builds.js'), new RegExp(`(?:return|\\?)\\s*(?:${literal})`, 'g')).filter(text => /^ (Saved|This)/.test(text)).map(text => text.trim()));
  add(strings(read('builder/saved-builds.js'), new RegExp(`Error\\((?:${literal})`, 'g')).filter(text => !text.startsWith('Invalid')));
  add(strings(read('builder/build-code.js'), new RegExp(`Error\\((?:${literal})`, 'g')));
  add(Object.values(sockets));
  // The markup, as translatePage reads it.
  const html = read('builder/index.html').replace(/<!--[\s\S]*?-->/g, '').replace(/<(title|script|style)\b[\s\S]*?<\/\1>/g, '').split('<body>')[1];
  const entity = text => text.replace(/&middot;/g, '·').replace(/&amp;/g, '&').trim().replace(/\s+/g, ' ');
  add(html.split(/<[^>]*>/).map(entity).filter(text => text !== 'Loading…' && !/^(DF|\/ WORKSHOP|i|Δ|.*↗|WASM)$/.test(text)));
  add([...html.matchAll(/ (?:title|placeholder|aria-label|label)="([^"]*)"/g)].map(match => entity(match[1])).filter(text => !/^AN-94/.test(text)));
  // Stat names, units and row captions.
  for (const {path, label, unit} of statDefinitions) if (!path.includes('Legend') && !path.includes('legend')) add([label, unit]);
  add(['Vertical recoil', 'Horizontal recoil']);
  for (const [id, {label, unit}] of Object.entries(detailedStats)) add([label, unit, detailedStatData(id)]);
  add(Object.keys(statFamilies).map(family => family[0].toUpperCase() + family.slice(1)));
  const layout = read('builder/stat-definitions.js').match(/const cardLayout = [\s\S]*?\n};/)[0];
  add(strings(layout, new RegExp(`(?:line|axes)\\((?:${literal})`, 'g')));
  add(strings(layout, new RegExp(`\\['[^']*', (?:${literal})\\]`, 'g')).filter(text => !text.startsWith('Legend')));
  add(['Horizontal', 'Vertical', 'Other', 'Random and spring kick', 'Not measured']);
  // Results and curves (tools/).
  const core = read('tools/rust_core.mjs');
  const labels = strings(core.match(/PHASE_LABELS = .*/)[0], new RegExp(`: ?(?:${literal})`, 'g'));
  assert(labels.includes('Max') && labels.includes('Alternate 2'));
  add(labels);
  const claims = strings(core.match(/ALL_ROUND_CLAIMS = [\s\S]*?;/)[0].replaceAll('${MARGIN}', '3%'), /`([^`]*)`/g);
  add(strings(core.match(/reason: !searchComplete[\s\S]*?\}/)[0], new RegExp(`[?:]\\s*(?:${literal})`, 'g')));
  add(['Proven optimal', 'Best found', ...claims.map(claim => 'Certified: ' + claim)]);
  // Auto budget's claim and the reasons for a missing build (`autoBudget`).
  const auto = core.slice(core.indexOf('function autoBudget('), core.indexOf('const AUTO_SHARE'));
  add(strings(auto, new RegExp(`[?:] (?:${literal})`, 'g')).filter(text => / /.test(text)));
  add(strings(core, new RegExp(`AUTO_CLAIM = (?:${literal})`, 'g')).map(claim => 'Certified: ' + claim));
  add(strings(core + read('tools/quick_build.mjs'), new RegExp(`(?:note|\\?|:)[ =:]*(?:${literal})`, 'g')).filter(text => /^Max is /.test(text)));
  for (const found of [0, 1]) for (const complete of [true, false]) add(alternatesNote(found, complete));
  for (const {title} of majorStatGroups) add([`${title} response`, `Effective ${title} points`]);
  const curves = read('tools/builder_stat_response.mjs');
  add(strings(curves, new RegExp(`(?:label|x_label|current_label|title):(?:pellets>1\\?)?(?:${literal})`, 'g')).filter(text => !text.endsWith(' ')));
  return found;
}

// Which language the page opens in.
assert.equal(firstLanguage('vi', ['en-US']), 'vi');
assert.equal(firstLanguage(null, ['fr-FR', 'vi-VN', 'en']), 'vi');
assert.equal(firstLanguage(null, ['zh-CN']), 'zh-Hans');
assert.equal(firstLanguage(null, ['zh']), 'zh-Hans');
assert.equal(firstLanguage(null, ['zh-TW']), 'en');
assert.equal(firstLanguage(null, ['zh-Hant-HK', 'vi']), 'vi');
assert.equal(firstLanguage('toString', []), 'en');
// A search finds the names of both languages, without accents.
assert(matches('nong ngan', 'Nòng Súng Ngắn'));
assert(matches('dai', 'Nòng Đài'));
assert(!matches('dai ngan', 'Nòng Dài'));
assert(matches('silent', 'Bộ Giảm Thanh', 'Silent Suppressor'));
assert(matches('枪管', '长枪管'));
assert(matches('', 'x'));
assert.deepEqual([...riserIds].sort(), [...solverRisers].sort());
assert(Array.isArray(cardSections(majorStatGroups[0], {}, {})));

const gaps = text => (text.match(/\{\w+\}/g) ?? []).sort().join();
const needed = pageTexts();
let bad = 0;
globalThis.fetch = async url => new Response(read(url.pathname.slice(url.pathname.indexOf('data/client_names'))));  // the client's names, read from disk
for (const code of Object.keys(languages).filter(code => code !== 'en')) {
  const {default: texts} = await import(`../builder/languages/${code}.js`);
  const {terms} = JSON.parse(read(`data/client_names_${code}.json`));
  const missing = [...needed].filter(text => !Object.hasOwn(texts, text) && !Object.hasOwn(terms, text));
  const unused = Object.keys(texts).filter(text => !needed.has(text));
  const wrong = Object.entries(texts).filter(([text, own]) => !own.trim() || gaps(text) !== gaps(own)).map(([text]) => text);
  if (process.argv.includes('--missing')) console.log(JSON.stringify(missing, null, 1));
  else for (const [what, list] of Object.entries({missing, unused, wrong})) if (list.length) { bad++; console.error(`${code}: ${list.length} ${what}\n  ${list.slice(0, 40).join('\n  ')}`); }
  await setLanguage(code);
  assert.equal(t('Control'), terms.Control);
  assert.equal(gameName('no such id', 'English name'), 'English name');
  if (!missing.length) assert(plural(2, '{n} slot kept', '{n} slots kept').includes('2'));
}
await setLanguage('en');
// What rounds to 0 shows no minus sign.
assert.deepEqual([fmt(-0.04), fmt(-0.05, 0), fmt(-0.06), fmt(0.1 + 0.2), fmt(-1234.56)], ['0', '0', '-0.1', '0.3', '-1,234.6']);
assert.equal(t('Keeps {rate} rpm.', {rate: 5}), 'Keeps 5 rpm.');
if (bad) process.exit(1);
console.log(`ok ${needed.size} texts in ${Object.keys(languages).length} languages`);
