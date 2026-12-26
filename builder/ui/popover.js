// Anchored floating card (hover/focus tooltips and info cards). One element per
// popover, appended to <body>, positioned in the viewport and clamped 12px from
// its edges. The anchor gets aria-describedby while the popover is shown.
//
// placement 'side': right of the anchor, else left (part comparison tooltips).
// placement 'above': above the anchor, else below it, right-aligned to it (info buttons).

const MARGIN = 12;

export function createPopover({id, className = 'popover', role = 'tooltip', width = 300, placement = 'side', expands = false}) {
  let element = null, anchor = null, hideTimer = null;
  const ensure = () => {
    if (element) return element;
    element = document.createElement('div');
    element.id = id;
    element.className = className;
    element.setAttribute('role', role);
    element.hidden = true;
    element.addEventListener('mouseenter', () => clearTimeout(hideTimer));
    element.addEventListener('mouseleave', () => scheduleHide());
    document.body.append(element);
    return element;
  };
  function position() {
    if (!element || !anchor?.isConnected) return;
    const box = anchor.getBoundingClientRect(), w = Math.min(width, innerWidth - 2 * MARGIN);
    element.style.width = w + 'px';
    const height = element.offsetHeight;
    let left, top;
    if (placement === 'above') {
      left = Math.max(MARGIN, Math.min(box.right - w, innerWidth - w - MARGIN));
      const above = box.top - height - 8, below = box.bottom + 8;
      top = above < MARGIN && below + height <= innerHeight - MARGIN ? below : Math.max(MARGIN, Math.min(above, innerHeight - height - MARGIN));
    } else {
      left = box.right + MARGIN + w <= innerWidth - MARGIN ? box.right + MARGIN : Math.max(MARGIN, box.left - w - MARGIN);
      top = Math.max(MARGIN, Math.min(box.top, innerHeight - height - MARGIN));
    }
    element.style.left = left + 'px';
    element.style.top = top + 'px';
  }
  function release() {
    if (!anchor) return;
    anchor.removeAttribute('aria-describedby');
    if (expands) anchor.setAttribute('aria-expanded', 'false');
  }
  function show(target, html) {
    clearTimeout(hideTimer);
    ensure();
    if (anchor !== target) release();
    anchor = target;
    anchor.setAttribute('aria-describedby', id);
    if (expands) anchor.setAttribute('aria-expanded', 'true');
    if (html !== undefined) element.innerHTML = html;
    element.hidden = false;
    position();
  }
  function hide() {
    clearTimeout(hideTimer);
    if (element) element.hidden = true;
    release();
    anchor = null;
  }
  function scheduleHide(delay = 100) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, delay);
  }
  // Replace the content of the shown popover without moving its anchor.
  function update(html) {
    if (!element || element.hidden) return;
    element.innerHTML = html;
    position();
  }
  return {
    show, hide, scheduleHide, update,
    get anchor() { return anchor; },
    get open() { return Boolean(element && !element.hidden); },
    contains: node => Boolean(element?.contains(node)),
  };
}
