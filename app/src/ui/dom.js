// Kleine Helfer: Elemente, Menüs, Dialoge.

export const $ = (sel, root = document) => root.querySelector(sel);

/** el('div.klasse', {title: '...'}, kind, kind...) - Text wird immer als Text eingefügt. */
export function el(spec, props = {}, ...kids) {
  const [tag, ...classes] = spec.split('.');
  const node = document.createElement(tag);
  if (classes.length) node.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list') node[k] = v;
    else if (v !== undefined) node.setAttribute(k, v);
  }
  node.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return node;
}

// ---------- Menüs ----------
// Eintrag: {label, hint?, help?, run?, items?, off?, check?} | '-' | {title}
const stack = [];
let opener = null;

export function closeMenus(from = 0) {
  while (stack.length > from) stack.pop().remove();
  if (!from && opener) { opener.setAttribute('aria-expanded', 'false'); opener = null; }
}
export const menuOpen = () => stack.length > 0;

export function openMenu(items, x, y, { level = 0, by = null, flip = null } = {}) {
  closeMenus(level);
  if (!level && by) { opener = by; by.setAttribute('aria-expanded', 'true'); }
  const box = el('div.popup', { role: 'menu' });
  for (const item of items) {
    if (item === '-') { box.append(el('hr')); continue; }
    if (item.title) { box.append(el('div.title', {}, item.title)); continue; }
    const sub = item.items;
    const button = el('button', { type: 'button', role: 'menuitem', disabled: Boolean(item.off || (sub && !sub.length)), title: item.help || '' },
      el('span', {}, `${item.check ? '✓ ' : ''}${item.label}`), el('small', {}, sub ? '›' : item.hint || ''));
    const show = () => {
      const r = button.getBoundingClientRect();
      openMenu(sub, r.right - 2, r.top - 4, { level: level + 1, flip: r.left + 2 });
    };
    button.addEventListener('mouseenter', () => { if (sub) show(); else closeMenus(level + 1); });
    button.addEventListener('click', () => {
      if (sub) { show(); $('button', stack.at(-1))?.focus(); return; }
      closeMenus();
      item.run?.();
    });
    box.append(button);
  }
  document.body.append(box);
  stack.push(box);
  const r = box.getBoundingClientRect();
  if (x + r.width > innerWidth) x = flip !== null ? flip - r.width : innerWidth - r.width - 4;
  box.style.left = `${Math.max(4, x)}px`;
  box.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
}

document.addEventListener('mousedown', (e) => {
  if (menuOpen() && !e.target.closest('.popup, #menubar')) closeMenus();
});
window.addEventListener('blur', () => closeMenus());
document.addEventListener('keydown', (e) => {
  if (!menuOpen()) return;
  const box = stack.at(-1);
  const all = [...box.querySelectorAll('button:not(:disabled)')];
  const at = all.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') all[(at + 1) % all.length]?.focus();
  else if (e.key === 'ArrowUp') all[(at - 1 + all.length) % all.length]?.focus();
  else if (e.key === 'ArrowRight' && at >= 0) all[at].click();
  else if (e.key === 'Escape' || (e.key === 'ArrowLeft' && stack.length > 1)) closeMenus(stack.length - 1);
  else return;
  e.preventDefault();
  e.stopPropagation();
}, true);

// ---------- Dialoge ----------
/**
 * Zeigt einen Dialog. ok() darf einen Fehler werfen, dann bleibt er offen und zeigt den Text.
 * Liefert true bei OK, sonst false.
 */
export function dialog({ title, body, ok, okText = 'Speichern', cancelText = 'Abbrechen', extra = [], wide = false }) {
  const box = $('#dialog');
  if (box.open) box.close();
  return new Promise((resolve) => {
    const error = el('p.error', { role: 'alert' });
    const form = el('form', {
      async onsubmit(e) {
        e.preventDefault();
        error.textContent = '';
        try {
          await ok?.();
          box.close('ok');
        } catch (ex) { error.textContent = ex.message; }
      },
    }, el('h2', {}, title), el('div.body', {}, body, error),
    el('footer', {}, el('span.left.buttons', {}, extra),
      cancelText && el('button', { type: 'button', onclick: () => box.close('') }, cancelText),
      okText && el('button.primary', {}, okText)));
    box.replaceChildren(form);
    box.className = wide ? 'wide' : '';
    box.returnValue = '';
    box.onclose = () => { resolve(box.returnValue === 'ok'); };
    box.showModal();
    $('.body input, .body select, .body textarea', box)?.focus();
  });
}

export const field = (label, input) => el('label', {}, label, input);
export const check = (label, input) => el('label.check', {}, input, label);
