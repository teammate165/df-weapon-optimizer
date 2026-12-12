// Import-resolution guardrail: link (never run) the solver module graph and fail on a missing file or export.
//
//   node --experimental-vm-modules --no-warnings tools/check_imports.mjs [--staged] [--root <checkout>]
//
// Roots: every module in the `modules` list of tools/build_github_pages.py plus the Node entry points below.
// Each file is compiled as a vm.SourceTextModule and linked; instantiate() makes V8 resolve every static
// `import {a} from './x.mjs'` / `export ... from` against the real export lists, without evaluating any code.
// Dynamic imports with a string-literal specifier are added to the graph as well (module must exist).
// External, never read: node: builtins (real export names), bare packages and anything under .scratch/ (the
// gitignored calibration runtime and WebGPU module; stubbed with exactly the names the importer asks for).
// --staged reads every file from the git index (git cat-file), so an export or file that exists only in the
// working tree fails the commit. Run by tools/check_syntax.py (pre-commit hook and CI).
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {builtinModules} from 'node:module';
import {dirname, join, posix, relative, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import vm from 'node:vm';

const ENTRY_POINTS = ['tools/builder_bridge.mjs', 'tools/exact_ordinary_node_pool.mjs', 'tools/exact_ordinary_thread.mjs',
  'tests/exact_ordinary_native_oracle.mjs'];

const argv = process.argv.slice(2);
const staged = argv.includes('--staged');
const rootIndex = argv.indexOf('--root');
const ROOT = resolve(rootIndex >= 0 ? argv[rootIndex + 1] : join(dirname(fileURLToPath(import.meta.url)), '..'));
if (!vm.SourceTextModule) {
  console.error('check_imports: run with node --experimental-vm-modules');
  process.exit(2);
}

// ---------------------------------------------------------------- source tree (working tree or git index)
const git = (args, input) => execFileSync('git', args, {cwd: ROOT, input, maxBuffer: 1 << 28});
let readSource;
if (staged) {
  const index = new Map();
  for (const line of git(['ls-files', '-s', '-z']).toString('utf8').split('\0')) {
    const match = /^\d+ ([0-9a-f]+) 0\t(.+)$/.exec(line);
    if (match && /\.(m?js|json)$/.test(match[2])) index.set(match[2], match[1]);
  }
  const paths = [...index.keys()];
  const blob = git(['cat-file', '--batch'], paths.map(path => index.get(path)).join('\n') + '\n');
  const contents = new Map();
  let offset = 0;
  for (const path of paths) {
    const end = blob.indexOf(10, offset);
    const size = Number(blob.toString('utf8', offset, end).split(' ')[2]);
    contents.set(path, blob.toString('utf8', end + 1, end + 1 + size));
    offset = end + 1 + size + 1;
  }
  readSource = rel => contents.get(rel) ?? null;
} else {
  readSource = rel => existsSync(join(ROOT, rel)) ? readFileSync(join(ROOT, rel), 'utf8') : null;
}

function pagesModules() {
  const source = staged ? git(['show', ':tools/build_github_pages.py']).toString('utf8')
    : readFileSync(join(ROOT, 'tools/build_github_pages.py'), 'utf8');
  const list = /^\s*modules = \[([^\]]*)\]/m.exec(source);
  if (!list) throw Error('tools/build_github_pages.py: `modules = [...]` list not found');
  return [...list[1].matchAll(/'([^']+)'/g)].map(match => `tools/${match[1]}.mjs`);
}

// Every tools/ module the export ships: the `modules` list plus the Exact ordinary tuple
// (`for name in ('exact_ordinary', ...)`). Both are copied flat into model/, so a shipped module that imports a
// tools/ module outside these lists breaks the Pages worker (2026-12-12: custom_objective.mjs).
function pagesShipped() {
  const source = staged ? git(['show', ':tools/build_github_pages.py']).toString('utf8')
    : readFileSync(join(ROOT, 'tools/build_github_pages.py'), 'utf8');
  const tuple = /for name in \(('exact_ordinary'[^)]*)\)/.exec(source);
  if (!tuple) throw Error("tools/build_github_pages.py: the `for name in ('exact_ordinary', ...)` tuple not found");
  return new Set([...pagesModules(), ...[...tuple[1].matchAll(/'([^']+)'/g)].map(match => `tools/${match[1]}.mjs`)]);
}

function unshippedPagesImports() {
  const shipped = pagesShipped(), problems = [];
  for (const rel of shipped) {
    const source = readSource(rel) ?? '';
    for (const [, specifier] of source.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"](\.\/[^'"]+\.mjs)['"]/g)) {
      const target = resolveRelative(rel, specifier);
      if (target.startsWith('tools/') && !shipped.has(target)) {
        problems.push(`${rel} imports ${target}, which tools/build_github_pages.py does not ship: add it to \`modules\``);
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------- linking
const errors = [];
const modules = new Map();   // repo-relative path -> SourceTextModule
const sources = new Map();
const compiled = new Set();  // every repo file compiled at least once (for the summary)
const patches = new Map();   // rel -> export names already reported missing; stubbed so the next one surfaces
const builtins = new Set(builtinModules);

// Names one module imports from a specifier: used to stub externals with exactly what is asked for.
function requestedNames(source, specifier) {
  const names = new Set();
  const quoted = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:import|export)\\s*([^;'"]*?)\\s*from\\s*['"]${quoted}['"]`, 'g');
  for (const [, clause] of source.matchAll(pattern)) {
    const braces = /\{([^}]*)\}/.exec(clause);
    if (braces) for (const item of braces[1].split(',')) {
      const name = item.trim().split(/\s+as\s+/)[0].trim();
      if (name) names.add(name);
    }
    const head = clause.replace(/\{[^}]*\}/, '').replace(/\*\s*as\s+\w+/, '').replace(/,/g, ' ').trim();
    if (head && !/^\*$/.test(head)) names.add('default');
  }
  return [...names];
}

function stub(names, identifier) {
  return new vm.SyntheticModule([...new Set(names)], function () {}, {identifier});
}

async function external(specifier, source, identifier) {
  if (specifier.startsWith('node:') || builtins.has(specifier)) {
    const real = await import(specifier);
    return stub([...Object.keys(real), 'default'], identifier);
  }
  return stub(requestedNames(source, specifier), identifier);
}

function resolveRelative(fromRel, specifier) {
  if (specifier.startsWith('file:')) return relative(ROOT, fileURLToPath(specifier)).split('\\').join('/');
  return posix.normalize(posix.join(posix.dirname(fromRel), specifier));
}

const isRelative = specifier => /^(\.{1,2}\/|\/|file:)/.test(specifier);
const outsideRepo = rel => rel.startsWith('../') || rel.startsWith('.scratch/') || /(^|\/)node_modules\//.test(rel);

function load(rel, importer) {
  if (modules.has(rel)) return modules.get(rel);
  const source = readSource(rel);
  if (source === null) {
    errors.push(`${importer ?? 'roots'}: cannot resolve ${rel}${staged ? ' (not in the staged tree)' : ''}`);
    const missing = stub([], rel);
    modules.set(rel, missing);
    return missing;
  }
  let module;
  if (rel.endsWith('.json')) module = stub(['default'], rel);
  else {
    try {
      const stubs = [...(patches.get(rel) ?? [])].map(name => `
export let ${name};`).join('');
      module = new vm.SourceTextModule(source + stubs, {identifier: pathToFileURL(join(ROOT, rel)).href});
      compiled.add(rel);
    } catch (error) {
      errors.push(`${rel}: ${error.message}`);
      module = stub([], rel);
    }
  }
  modules.set(rel, module);
  sources.set(rel, source);
  return module;
}

const relOf = module => module.identifier.startsWith('file:') ? relative(ROOT, fileURLToPath(module.identifier)).split('\\').join('/') : module.identifier;

async function linker(specifier, referencing) {
  const fromRel = relOf(referencing);
  const source = sources.get(fromRel) ?? '';
  if (!isRelative(specifier)) return external(specifier, source, specifier);
  const rel = resolveRelative(fromRel, specifier);
  if (outsideRepo(rel)) return external(specifier, source, rel);
  return load(rel, fromRel);
}

// Literal dynamic imports become extra roots so the files they name must exist too.
function dynamicTargets(rel, source) {
  const targets = [];
  for (const [, , specifier] of source.matchAll(/\bimport\(\s*(['"])([^'"]+)\1\s*\)/g)) {
    if (!isRelative(specifier)) continue;
    const target = resolveRelative(rel, specifier);
    if (!outsideRepo(target)) targets.push([target, rel]);
  }
  return targets;
}

// V8 names the missing export and its module, not the importer: find the importer(s) in the graph.
// Each missing export is stubbed into its target and the root relinked, so every missing export is listed.
function missingExport(message) {
  const match = /requested module '([^']+)' does not provide an export named '([^']+)'/.exec(message);
  if (!match) return null;
  const [, specifier, name] = match;
  const importers = [...sources].filter(([, source]) => requestedNames(source, specifier).includes(name)).map(([rel]) => rel);
  const targets = importers.filter(() => isRelative(specifier)).map(rel => resolveRelative(rel, specifier));
  return {importers, targets, name};
}

const started = performance.now();
const roots = [...new Set([...pagesModules(), ...ENTRY_POINTS])];
const queue = roots.map(rel => [rel, null]);
const linked = new Set();
const scanned = new Set();
while (queue.length) {
  const [rel, importer] = queue.shift();
  if (linked.has(rel)) continue;
  linked.add(rel);
  const module = load(rel, importer);
  if (!(module instanceof vm.SourceTextModule)) continue;
  const source = sources.get(rel) ?? '';
  try {
    if (module.status === 'unlinked') await module.link(linker);  // link() also instantiates: exports resolved here
  } catch (error) {
    const missing = missingExport(error.message);
    errors.push(`${missing?.importers.join(', ') || rel}: ${error.message}`);
    modules.clear();  // a failed graph stays errored; recompile from scratch
    sources.clear();
    const fresh = missing?.targets.filter(target => !patches.get(target)?.has(missing.name)) ?? [];
    for (const target of fresh) patches.set(target, new Set([...(patches.get(target) ?? []), missing.name]));
    if (fresh.length) { linked.delete(rel); queue.unshift([rel, importer]); continue; }
  }
  for (const target of dynamicTargets(rel, source)) queue.push(target);
  // Every repo module pulled in statically gets its own dynamic imports followed as well.
  for (const [dep, depSource] of sources) if (!scanned.has(dep) && !dep.endsWith('.json')) {
    scanned.add(dep);
    for (const target of dynamicTargets(dep, depSource)) queue.push(target);
  }
}

errors.push(...unshippedPagesImports());
const unique = [...new Set(errors)];
for (const error of unique) console.error(error);
console.log(`imports: ${roots.length} roots, ${compiled.size} modules ${unique.length ? `FAILED (${unique.length})` : 'ok'}` +
  ` (${staged ? 'staged tree' : 'working tree'}, ${Math.round(performance.now() - started)} ms)`);
process.exit(unique.length ? 1 : 0);
