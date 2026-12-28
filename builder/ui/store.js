// What the browser remembers between visits. A browser that blocks storage only forgets.
const key = name => 'df-weapon-optimizer.' + name;
export const recall = name => { try { return JSON.parse(localStorage.getItem(key(name))); } catch { return null; } };
export const remember = (name, value) => { try { localStorage.setItem(key(name), JSON.stringify(value)); } catch { /* Blocked or full. */ } };
