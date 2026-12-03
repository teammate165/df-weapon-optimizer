// DOM helpers shared by every Workshop module. See docs/builder/ui_standards.md.

export const $ = id => document.getElementById(id);

const entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
// Escape every interpolated value in an HTML template string.
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => entities[c]);

// Toggle buttons and segmented controls expose their state through aria-pressed;
// CSS styles button[aria-pressed=true], so never style pressed state with a class.
export function setPressed(buttons, isPressed) {
  for (const button of buttons) button.setAttribute('aria-pressed', String(Boolean(isPressed(button))));
}

// Bind a group of toggle buttons that select one value from data-<key>.
export function bindToggleGroup(buttons, key, onSelect) {
  const list = [...buttons];
  for (const button of list) {
    button.addEventListener('click', () => {
      setPressed(list, other => other === button);
      onSelect(button.dataset[key], button);
    });
  }
  return value => setPressed(list, button => button.dataset[key] === value);
}
