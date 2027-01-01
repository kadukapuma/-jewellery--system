// Enter moves to the next field (Shift+Enter to the previous one), in every form of the app.
//
// - Runs after the field's own handlers: a field that uses Enter for something else (search boxes,
//   the POS scan box, a popup's search) calls e.preventDefault() and is left alone.
// - Multi-line boxes (textarea) keep Enter for new lines; buttons and links keep Enter for clicking.
// - Fields are looked for in the same popup (or <form>, or page) as the current one.
// - From the last field: in a <form> Enter submits it as usual; in a popup it moves to the main
//   button (the last one in the popup's actions), so a second Enter saves.

const FIELDS = 'input, select, textarea';
const SKIP_TYPES = new Set(['hidden', 'button', 'submit', 'reset', 'image', 'file']);

function isVisible(el) {
  return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
}

function isField(el) {
  if (el.disabled || el.tabIndex < 0 || SKIP_TYPES.has(el.type)) return false;
  // Read-only boxes are shown values (totals etc.), except the pick-from-a-popup fields.
  if (el.readOnly && !el.dataset.picker) return false;
  if (el.closest('[aria-hidden="true"], [inert]')) return false;
  return isVisible(el);
}

function containerOf(el) {
  return el.closest('[role="dialog"]') || el.form || el.closest('main') || document.body;
}

function onKeyDown(e) {
  if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing) return;
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const el = e.target;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement)) return;
  if (SKIP_TYPES.has(el.type)) return;

  const box = containerOf(el);
  const fields = [...box.querySelectorAll(FIELDS)].filter((f) => f === el || isField(f));
  const at = fields.indexOf(el);
  if (at < 0) return;

  const next = fields[at + (e.shiftKey ? -1 : 1)];
  if (next) {
    e.preventDefault();
    next.focus();
    if (typeof next.select === 'function' && /^(text|number|tel|email|search|url|password|)$/.test(next.type) && !next.readOnly) {
      try { next.select(); } catch { /* some input types cannot be selected */ }
    }
    return;
  }
  if (e.shiftKey) { e.preventDefault(); return; }

  // Last field.
  if (el.form) return; // let the form submit
  const actions = box.querySelector('.MuiDialogActions-root');
  const buttons = actions ? [...actions.querySelectorAll('button')].filter((b) => !b.disabled && isVisible(b)) : [];
  e.preventDefault();
  if (buttons.length) buttons[buttons.length - 1].focus();
}

let installed = false;
export function installEnterToNext() {
  if (installed) return;
  installed = true;
  document.addEventListener('keydown', onKeyDown);
}
