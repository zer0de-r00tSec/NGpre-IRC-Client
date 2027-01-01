// Bedienung mit dem Finger: langes Drücken statt Rechtsklick, Platz für die Tastatur, Hinweis zum Drehen.
import { $, closeMenus, el, menuOpen, TOUCH } from '/dom.js';

const root = document.documentElement;
root.classList.add('web');

/** Zurück-Taste der Android-App: schließt, was gerade offen ist. Liefert false, wenn es nichts zu schließen gab. */
window.ngpreBack = () => {
  if (menuOpen()) closeMenus();
  else if ($('#dialog').open) $('#dialog').close('');
  else if (!$('#main').hidden && !$('#search').hidden) $('#search [data-do=close]').click();
  else return false;
  return true;
};

if (TOUCH) {
  root.classList.add('touch');
  const input = $('#input');
  const log = $('#log');
  input.enterKeyHint = 'send';

  // ---------- Langes Drücken öffnet das Rechtsklick-Menü; iPhones kennen dafür kein eigenes Ereignis ----------
  let hold = null;
  let held = false;
  const release = () => { clearTimeout(hold); hold = null; };
  document.addEventListener('touchstart', (e) => {
    release();
    held = false;
    const { target } = e;
    if (e.touches.length > 1 || target.closest('input, textarea, select, .popup, dialog')) return;
    const { clientX, clientY } = e.touches[0];
    hold = setTimeout(() => {
      held = true;
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }));
    }, 450);
    start = [clientX, clientY];
  }, { passive: true });
  let start = [0, 0];
  document.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (Math.hypot(t.clientX - start[0], t.clientY - start[1]) > 10) release();
  }, { passive: true });
  document.addEventListener('touchend', (e) => { release(); if (held) e.preventDefault(); }, { passive: false });
  document.addEventListener('touchcancel', release);
  // Android schickt zusätzlich ein eigenes Ereignis
  document.addEventListener('contextmenu', (e) => {
    if (!e.isTrusted || e.target.closest('input, textarea')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  // Antippen daneben schließt Menüs; iPhones melden das sonst nur bei Knöpfen
  document.addEventListener('pointerdown', (e) => { if (menuOpen() && !e.target.closest('.popup, #menubar')) closeMenus(); }, true);

  // ---------- Knöpfe, die auf der Handytastatur fehlen ----------
  const key = (label, name, what) => el('button.key', {
    type: 'button', title: name, 'aria-label': name,
    onpointerdown: (e) => e.preventDefault(),         // Tastatur offen lassen
    onclick: () => what(),
  }, label);
  const press = (k) => input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  $('#nick').after(key('⇥', 'Vervollständigen', () => press('Tab')), key('↑', 'Zuletzt Gesendetes', () => press('ArrowUp')));
  input.after(key('➤', 'Senden', () => press('Enter')));

  // ---------- Seitenleisten ein- und ausklappen ----------
  const side = (name, label, title) => {
    const flip = (on) => { root.classList.toggle(`no-${name}`, !on); button.setAttribute('aria-pressed', String(on)); };
    const button = key(label, title, () => {
      const on = root.classList.contains(`no-${name}`);
      localStorage[`zeige-${name}`] = on ? '1' : '0';
      flip(on);
    });
    flip(localStorage[`zeige-${name}`] !== '0');
    return button;
  };
  $('#menubar').before(side('tree', '☰', 'Netze und Channels'));
  $('#top').append(side('users', '☺', 'Nickliste'));

  // ---------- Tastatur: iPhones legen sie über die Seite, statt sie zu verkleinern ----------
  const view = window.visualViewport;
  const fit = () => {
    root.style.setProperty('--height', `${Math.round(view.height)}px`);
    root.classList.toggle('typing', document.activeElement === input && view.height < 270 && view.width > view.height);
    window.scrollTo(0, 0);
  };
  view.addEventListener('resize', fit);
  view.addEventListener('scroll', () => window.scrollTo(0, 0));
  input.addEventListener('focus', fit);
  input.addEventListener('blur', fit);
  fit();

  // Wer unten war, bleibt unten, wenn die Tastatur auf- oder zugeht
  let bottom = true;
  let high = 0;
  log.addEventListener('scroll', () => { if (log.clientHeight === high) bottom = log.scrollHeight - log.scrollTop - high < 30; }, { passive: true });
  new ResizeObserver(() => { high = log.clientHeight; if (bottom) log.scrollTop = log.scrollHeight; }).observe(log);

  $('#main').append(el('div', { id: 'turn' }, el('div.phone'), el('h2', {}, 'Bitte drehen'),
    el('p', {}, 'Der Client ist fürs Querformat gemacht. Dreht sich nichts, schalte die Ausrichtungssperre des Handys aus.')));
}
