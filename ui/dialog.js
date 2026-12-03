// One behaviour for every Workshop <dialog>: modal, Escape closes (native),
// a click on the backdrop closes, and any [data-dialog-close] button closes.
// Markup convention (see docs/builder/ui_standards.md):
//   <dialog id="x-dialog"><div class="pane-heading"><h2>Title</h2>
//     <button data-dialog-close>Close</button></div>…</dialog>

const enhanced = new WeakSet();

export function enhanceDialog(dialog) {
  if (enhanced.has(dialog)) return dialog;
  enhanced.add(dialog);
  dialog.addEventListener('click', event => {
    if (event.target.closest('[data-dialog-close]')) { dialog.close(); return; }
    // A click on the ::backdrop targets the dialog itself, outside its box.
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right &&
      event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
  return dialog;
}

export function initDialogs(root = document) {
  root.querySelectorAll('dialog').forEach(enhanceDialog);
}

// Open as a modal and move focus to `focus` (an element or selector) if given.
export function openDialog(dialog, focus) {
  enhanceDialog(dialog);
  if (!dialog.open) dialog.showModal();
  const target = typeof focus === 'string' ? dialog.querySelector(focus) : focus;
  target?.focus();
  return dialog;
}

// Dialog created on demand (e.g. response curves). Same behaviour as static ones.
export function createDialog(id, className = '') {
  let dialog = document.getElementById(id);
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = id;
    if (className) dialog.className = className;
    document.body.append(dialog);
  }
  return enhanceDialog(dialog);
}

// Standard heading row with a title block and the shared close button.
export function dialogHeading(titleHtml, closeLabel = 'Close') {
  return `<div class="pane-heading"><div>${titleHtml}</div><button type="button" data-dialog-close>${closeLabel}</button></div>`;
}
