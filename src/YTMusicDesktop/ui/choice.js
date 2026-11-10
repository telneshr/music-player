'use strict';

// Drop-down choices drawn by the app instead of by Windows. The real <select> stays in the page, out
// of sight, and keeps the value: the code that sets it, reads it or waits for its change works as
// before. The list opens above everything else, and closes when something outside it is used.
const Choice = (() => {
  const VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const ROW_PX = 42, MOST_PX = 320;
  let made = 0, opened = null;

  function enhance(select) {
    if (select.dataset.choice) return;
    select.dataset.choice = '1';
    const id = 'choice' + (++made);
    const wrap = make('div', 'choice'), button = make('button', 'choicebtn'), text = make('span', 'choicetext'), list = make('div', 'choicelist');
    text.id = id + '-now';
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    button.append(text, svgIcon('expand', 'ic choicearrow'));
    // Read out as "Preset, Flat": the row's own name, then the choice.
    const name = select.id && document.querySelector(`label[for="${select.id}"]`);
    if (name) {
      name.id = name.id || id + '-name';
      button.setAttribute('aria-labelledby', name.id + ' ' + text.id);
    }
    list.id = id;
    list.setAttribute('role', 'listbox');
    list.popover = 'auto';
    button.popoverTargetElement = list;
    select.before(wrap);
    wrap.append(button, list, select);
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    // (A click on the row's name goes to the hidden list: pass it on.)
    select.addEventListener('focus', () => button.focus());

    const options = () => Array.from(select.options);
    const rows = () => Array.from(list.getElementsByClassName('choiceopt'));
    const isOpen = () => list.matches(':popover-open');
    let at = -1, skipClick = false, typed = '', typedAt = 0;

    function show() {
      const now = select.selectedOptions[0];
      text.textContent = now ? now.textContent : '';
      options().forEach((o, i) => { if (rows()[i]) rows()[i].setAttribute('aria-selected', String(o === now)); });
      button.disabled = select.disabled;
    }

    function fill() {
      // (A list in parts shows each part's name above its choices.)
      let n = 0;
      const rowOf = (o) => fillRow(make('div', 'choiceopt'), o, n++);
      const made = [];
      for (const child of select.children) {
        if (child.tagName !== 'OPTGROUP') { made.push(rowOf(child)); continue; }
        const head = make('div', 'choicegroup', child.label);
        head.setAttribute('role', 'presentation');
        made.push(head, ...Array.from(child.children, rowOf));
      }
      list.replaceChildren(...made);
      show();
    }

    function fillRow(row, o, i) {
      row.id = id + '-' + i;
      row.setAttribute('role', 'option');
      row.append(make('span', 'choiceoptname', o.textContent), svgIcon('check', 'ic choicecheck'));
      row.addEventListener('click', () => pick(i));
      row.addEventListener('pointermove', () => { if (at !== i) mark(i, false); });
      return row;
    }

    function mark(i, bring = true) {
      at = i;
      rows().forEach((r, k) => r.classList.toggle('on', k === i));
      if (i < 0 || !rows()[i]) { button.removeAttribute('aria-activedescendant'); return; }
      button.setAttribute('aria-activedescendant', rows()[i].id);
      if (bring) rows()[i].scrollIntoView({ block: 'nearest' });
    }

    function pick(i) {
      const o = options()[i];
      if (isOpen()) list.hidePopover();
      if (!o || o.selected) return;
      VALUE.set.call(select, o.value);
      show();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    // Under the button, or above it when there's more room there.
    function place() {
      const r = button.getBoundingClientRect(), tall = Math.min(MOST_PX, list.childElementCount * ROW_PX + 12);
      const below = innerHeight - r.bottom - 14, above = r.top - 14, up = below < Math.min(tall, 170) && above > below;
      list.style.left = r.left + 'px';
      list.style.width = r.width + 'px';
      list.style.maxHeight = Math.max(ROW_PX * 2, Math.min(MOST_PX, up ? above : below)) + 'px';
      list.style.top = up ? 'auto' : r.bottom + 6 + 'px';
      list.style.bottom = up ? innerHeight - r.top + 6 + 'px' : 'auto';
      list.classList.toggle('up', up);
    }

    // (Before it opens, not after: a key pressed straight away then starts from the current choice.)
    list.addEventListener('beforetoggle', (e) => {
      const on = e.newState === 'open';
      if (on) place();
      button.setAttribute('aria-expanded', String(on));
      opened = on ? list : opened === list ? null : opened;
      mark(on ? select.selectedIndex : -1, false);
    });
    list.addEventListener('toggle', (e) => { if (e.newState === 'open' && rows()[at]) rows()[at].scrollIntoView({ block: 'nearest' }); });
    button.addEventListener('click', (e) => { if (skipClick) { skipClick = false; e.preventDefault(); } });
    button.addEventListener('keydown', (e) => {
      const n = options().length;
      if (!isOpen()) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); list.showPopover(); }
        return;
      }
      // While the list is open its keys are its own: none of them is also one of the app's shortcuts
      // (Escape would go back a screen, a letter might start something).
      e.stopPropagation();
      if (e.key === 'Escape') { list.hidePopover(); e.preventDefault(); return; }
      if (e.key === 'ArrowDown') mark(Math.min(n - 1, at + 1));
      else if (e.key === 'ArrowUp') mark(Math.max(0, at - 1));
      else if (e.key === 'Home') mark(0);
      else if (e.key === 'End') mark(n - 1);
      else if (e.key === 'Enter') pick(at);
      else if (e.key === ' ') { skipClick = true; pick(at); } // (the key's click comes when it's let go)
      else if (e.key === 'Tab') { list.hidePopover(); return; }
      else if (e.key.length === 1) {
        // Typing goes to the first choice that starts with it.
        typed = (e.timeStamp - typedAt < 700 ? typed : '') + e.key.toLowerCase();
        typedAt = e.timeStamp;
        const found = options().findIndex((o) => o.textContent.trim().toLowerCase().startsWith(typed));
        if (found >= 0) mark(found);
      } else return;
      e.preventDefault();
    });

    // Code that sets the value, changes the choices or switches the list off is shown at once.
    Object.defineProperty(select, 'value', { configurable: true, get: () => VALUE.get.call(select), set: (v) => { VALUE.set.call(select, v); show(); } });
    new MutationObserver((changes) => (changes.some((c) => c.type !== 'attributes') ? fill() : show()))
      .observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled'] });
    fill();
  }

  // The list is placed once, when it opens: anything that moves the page under it closes it.
  const shut = (e) => { if (opened && !(e && e.target instanceof Node && opened.contains(e.target))) opened.hidePopover(); };
  document.addEventListener('scroll', shut, true);
  addEventListener('resize', shut);

  all('select.text').forEach(enhance);
  return { enhance };
})();
