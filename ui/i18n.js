// The page's languages. Site text is written in English and looked up in languages/<code>.js; guns, parts and game words
// come from the client's own names (data/client_names_<code>.json, tools/import_client_names.py). Anything missing shows in
// English. Rules must test ids, never a translated text. To add a language: those two files and a line here.
export const languages = {en: 'English', vi: 'Tiếng Việt', 'zh-Hans': '简体中文'};

let current = 'en', texts = {}, game = {terms: {}, names: {}};
export const language = () => current;
// Numbers follow the page's language; English keeps the visitor's own format.
export const locale = () => current === 'en' ? undefined : current;

/** The text in the chosen language. `{name}` gaps are filled from `gaps`, so a language can order them its own way. */
export const t = (text, gaps) => {
  const found = texts[text] ?? game.terms[text] ?? text;
  return gaps ? found.replace(/\{(\w+)\}/g, (gap, key) => gaps[key] ?? gap) : found;
};

/** A gun's or part's name in the chosen language, from its id. */
export const gameName = (id, english) => game.names[id] ?? english;

/** The visitor's stored choice, else the first language of the browser the page has, else English. */
export function firstLanguage(stored, preferred = []) {
  if (Object.hasOwn(languages, stored)) return stored;
  for (const tag of preferred) {
    const [base, ...rest] = tag.split('-');
    if (Object.hasOwn(languages, base)) return base;
    // Only Simplified Chinese: Taiwan, Hong Kong and Macau read Traditional.
    if (base === 'zh' && !rest.some(part => ['Hant', 'TW', 'HK', 'MO'].includes(part))) return 'zh-Hans';
  }
  return 'en';
}

/** Load a language and make it current. A file that does not load leaves its texts in English. */
export async function setLanguage(code) {
  let found = {}, names = {terms: {}, names: {}};
  if (code !== 'en') {
    [found, names] = await Promise.all([
      import(`../languages/${code}.js?v=b6ebd50386921642`).then(module => module.default).catch(() => ({})),
      fetch(new URL(`../data/client_names_${code}.json?v=b6ebd50386921642`, import.meta.url)).then(response => response.ok ? response.json() : names).catch(() => names),
    ]);
  }
  [current, texts, game] = [code, found, names];
}

const attributes = ['title', 'placeholder', 'aria-label', 'label'];
const originals = new Map();
/** Translate the page's own markup. The first call notes every English text, so call it before anything is rendered. */
export function translatePage(root = document) {
  if (!originals.size) {
    const walker = document.createTreeWalker(root.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (/\p{L}/u.test(walker.currentNode.data)) originals.set(walker.currentNode, walker.currentNode.data);
    for (const element of root.body.querySelectorAll('*')) for (const name of attributes) {
      if (element.hasAttribute(name)) originals.set(element.getAttributeNode(name), element.getAttribute(name));
    }
  }
  for (const [node, english] of originals) {
    const text = english.trim().replace(/\s+/g, ' ');
    node.nodeValue = english.replace(english.trim(), () => t(text));
  }
  document.documentElement.lang = current;
}

const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
/** Whether every word of `query` is in one of the names, whatever the accents and case. */
export const matches = (query, ...names) => {
  const words = plain(query).split(/\s+/).filter(Boolean), text = names.map(name => plain(String(name ?? ''))).join('\n');
  return words.every(word => text.includes(word));
};
