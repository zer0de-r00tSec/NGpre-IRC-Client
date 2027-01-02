// Kleine Helfer: Elemente, Menüs, Dialoge.

export const $ = (sel, root = document) => root.querySelector(sel);
/** Bedienung mit dem Finger: nichts von selbst fokussieren, sonst springt die Tastatur auf. */
export const TOUCH = matchMedia('(pointer: coarse)').matches;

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
    box.removeAttribute('style');
    movable(box, $('h2', form));
    box.returnValue = '';
    box.onclose = () => { resolve(box.returnValue === 'ok'); };
    box.showModal();
    if (TOUCH) { const head = $('h2', form); head.tabIndex = -1; head.focus(); } else $('.body input, .body select, .body textarea', box)?.focus();
  });
}

/** Dialog an der Titelzeile verschieben; die Titelzeile bleibt immer erreichbar. */
function movable(box, bar) {
  bar.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const r = box.getBoundingClientRect();
    const [dx, dy] = [e.clientX - r.left, e.clientY - r.top];
    bar.setPointerCapture(e.pointerId);
    bar.onpointermove = (m) => {
      const x = Math.max(80 - r.width, Math.min(innerWidth - 80, m.clientX - dx));
      const y = Math.max(0, Math.min(innerHeight - 40, m.clientY - dy));
      Object.assign(box.style, { margin: '0', left: `${x}px`, top: `${y}px`, right: 'auto', bottom: 'auto' });
    };
    bar.onpointerup = () => { bar.onpointermove = null; };
    bar.onpointercancel = bar.onpointerup;
  });
}

/** Textfeld mit Auswahlliste zum Scrollen. options() liefert die Einträge, look(node, value) gestaltet sie. */
export function combo(input, options, look) {
  let list = null;
  const shut = () => { list?.remove(); list = null; };
  const take = (value) => { input.value = value; shut(); input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change')); };
  const open = (all) => {
    shut();
    const needle = all ? '' : input.value.trim().toLowerCase();
    const found = options().filter((o) => o.toLowerCase().includes(needle));
    if (!found.length) return;
    list = el('div.drop', { role: 'listbox', onmousedown: (e) => e.preventDefault() }, found.map((value) => {
      const node = el(`button${value === input.value ? '.sel' : ''}`, { type: 'button', tabIndex: -1, role: 'option', onclick: () => take(value) }, value);
      look?.(node, value);
      return node;
    }));
    (input.closest('dialog') || document.body).append(list);
    const r = input.getBoundingClientRect();
    const below = innerHeight - r.bottom - 8;
    const height = Math.min(260, list.scrollHeight + 2, Math.max(below, r.top - 8));
    Object.assign(list.style, { left: `${r.left}px`, width: `${r.width}px`, maxHeight: `${height}px`, top: `${below >= height ? r.bottom + 2 : r.top - height - 2}px` });
    $('.sel', list)?.scrollIntoView({ block: 'center' });
  };
  input.addEventListener('input', (e) => { if (e.isTrusted) open(false); });
  input.addEventListener('blur', shut);
  input.addEventListener('keydown', (e) => {
    const at = list ? [...list.children].findIndex((n) => n.classList.contains('sel')) : -1;
    if (e.key === 'Escape' && list) { e.preventDefault(); e.stopPropagation(); shut(); }
    else if (e.key === 'Enter' && list && at >= 0) { e.preventDefault(); take(list.children[at].textContent); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!list) { open(true); return; }
      list.children[at]?.classList.remove('sel');
      const next = list.children[(at + (e.key === 'ArrowDown' ? 1 : -1) + list.children.length) % list.children.length];
      next.classList.add('sel');
      next.scrollIntoView({ block: 'nearest' });
    }
  });
  const arrow = el('button', { type: 'button', tabIndex: -1, 'aria-label': 'Auswahl öffnen', onmousedown: (e) => e.preventDefault(), onclick: () => { if (list) shut(); else { input.focus(); open(true); } } }, '▾');
  return el('span.combo', {}, input, arrow);
}

/** Farbtafel unter node. take(wert) bekommt die Wahl; own() öffnet die freie Auswahl, reset() stellt den Standard her. */
let board = null;
export function shutPalette() { board?.remove(); board = null; }
export function palette(node, { colors, names, value, read, take, own, reset }) {
  shutPalette();
  const done = (fn) => (...x) => { shutPalette(); $('input', node)?.focus({ preventScroll: true }); fn(...x); };
  const chip = (c, i) => {
    const dark = parseInt(c.slice(1, 3), 16) * 0.3 + parseInt(c.slice(3, 5), 16) * 0.59 + parseInt(c.slice(5), 16) * 0.11 < 128;
    const b = el(`button${c === value.toLowerCase() ? '.sel' : ''}`, { type: 'button', title: `${names[i] || i}, ${c}`, onclick: done(() => take(c)) }, String(i));
    Object.assign(b.style, { background: c, color: dark ? '#fff' : '#000' });
    return b;
  };
  const code = el('input', { type: 'text', placeholder: 'z. B. 4, #f00', 'aria-label': 'IRC-Nummer oder Farbwert', spellcheck: false });
  const enter = () => { const c = read(code.value); if (c) done(() => take(c))(); else code.classList.add('wrong'); };
  code.addEventListener('input', () => code.classList.remove('wrong'));
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); enter(); } });
  board = el('div.palette', {
    role: 'dialog', tabIndex: -1, 'aria-label': 'Farbe wählen',
    onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(() => {})(); } },
  }, el('div.base', {}, colors.slice(0, 16).map(chip)), el('div.more', {}, colors.slice(16).map((c, i) => chip(c, i + 16))),
  el('div.buttons', {}, code, el('button', { type: 'button', onclick: done(own) }, 'Eigene Farbe …'), el('button', { type: 'button', onclick: done(reset) }, 'Standard')));
  (node.closest('dialog') || document.body).append(board);
  const r = node.getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = board;
  // Unten kein Platz: daneben, damit Feld und Vorschau frei bleiben
  const below = r.bottom + 6 + h <= innerHeight;
  const top = below ? r.bottom + 6 : innerHeight - h - 6;
  const left = below ? r.left : r.right + 12 + w <= innerWidth ? r.right + 12 : r.left - w - 12;
  Object.assign(board.style, { left: `${Math.max(6, Math.min(innerWidth - w - 6, left))}px`, top: `${Math.max(6, Math.min(innerHeight - h - 6, top))}px` });
  ($('.sel', board) || board).focus({ preventScroll: true });      // sonst schließt Esc das ganze Fenster
}
for (const name of ['pointerdown', 'wheel']) document.addEventListener(name, (e) => { if (board && !board.contains(e.target)) shutPalette(); }, { passive: true });

export const field = (label, input) => el('label', {}, label, input);
export const check = (label, input) => el('label.check', {}, input, label);
