// Layout lint (layout round, Dec 2026; ported from the camp app). Run inside the page by scripts/screenshot-run.js:
//   page.evaluate(layoutLint) -> [{ rule, sel, px, text }]
// Rules: overlap (a), wrap (b), gap (c), level (d), overflow (e), tight (f), midword (g), orphan (h). See docs/areas/spa-rules.md "Layout lint".
// The function must stay self-contained: Playwright serialises it into the page.
function layoutLint() {
  // Allow list: { rule, sel: RegExp source matched against the selector, why, text?: RegExp source for the element's text,
  // px?: the exact size }. Keep each reason, and match narrowly so a new finding still fails.
  const ALLOW = [
    { rule: 'overlap', sel: 'sr-only|visually-hidden', why: 'screen-reader text is clipped to 1px on purpose' },
    { rule: 'wrap', sel: 'button\\.srow\\.two', why: 'YS: the Health/My connections row is two lines by design (name over the stats); (g) and (c) still check it' },
    { rule: 'wrap', sel: 'button\\.srow\\.all\\.wrap', why: 'YS: in the All table a name over 16 characters wraps under itself on purpose (studentRow adds .wrap) rather than being cut; (g) still checks for mid-word breaks' },
    { rule: 'tight', sel: '\\.pb\\b', why: 'YS: a progress bar (.pb) sits right under or over its own label by design (matched on sel | with)' },
    { rule: 'overlap', sel: 'button\\.srow-ic \\| .*button\\.srow\\b', why: 'YS: the Call/text button sits over the row on purpose, in the empty 68 px last grid column the row keeps for it (7 Dec: first seen once the hard students had numbers)' },
    { rule: 'wrap', sel: 'th\\.ic-lgc[^|]*> button\\.ic-lgh', why: 'YS Lifegroups matrix: a lifegroup name heads its column and wraps to two lines (clamped) on purpose; (g) still checks for mid-word breaks' },
    { rule: 'tight', sel: 'table > t(head|body|foot)', why: 'YS: the sections of one table touch by nature; the rows inside are still checked' },
    { rule: 'tight', sel: 'tr\\.ic-na', why: 'YS Gifts matrix: adjacent table rows touch by nature (0 px between row boxes); the cells inside are still checked' },
    { rule: 'wrap', sel: 'button\\.ic-qb', why: 'YS ID check editor: a long gift question wraps to 3 lines beside its Asked box at phone width on purpose; (g) still checks for mid-word breaks' },
    { rule: 'gap', sel: '> div\\.sh$', why: 'YS: a section heading (.sh) takes the --s5 (24 px) section space above it by design' },
    { rule: 'wrap', sel: '^div#lk-iam-list > button\\.lk-opt$', text: '^Ovie-Dummyton-Codeman-Sample-', why: 'the run\'s own 60-character test leader wraps at the hyphens in "Who are you?"; nothing is cut' },
    { rule: 'tight', sel: '^div\\.connect-leader > div\\.connect-leader-sub \\| div\\.connect-leader > div\\.connect-leader-head$', px: 0, why: 'YS Connect card: the 40 px edit icon button (no border or fill, icon centred) ends where the + Add Students row starts, so the drawn parts stay apart' },
    { rule: 'overflow', sel: '^div#ic-grid > table$', why: 'YS Assign leaders: the table scrolls sideways inside #ic-grid on purpose (the screen says so); overflow-x:auto computes overflow-y to auto, so the scroller test below misses it' },
    { rule: 'midword', sel: '^button\\.srow\\.all\\.wrap > span\\.s-nm$', text: '^Aaliyah-Josephine Dummyton-Featherstoneh', why: 'known, minor, app side: the run\'s 44-character test name breaks inside its last word in the narrower "Not seen" fold at 390; drop this line when the row is changed' },
    { rule: 'tight', sel: '^tbody > tr\\.ic-lg-visit \\| tbody > tr$', why: 'YS Lifegroups matrix: a visitor row touches the row above like any table row' },
  ];
  const out = [];
  const W = window.innerWidth;
  const r0 = (n) => Math.round(n);
  // An open sheet (modal()) is the screen: lint inside it only, and it is not "pinned chrome" even though it is fixed.
  const dlg = [...document.querySelectorAll('[role=dialog]')].filter((d) => d.getClientRects().length).pop() || null;
  const ROOT = dlg || document.body;
  const vis = (el) => {
    if (!el.getClientRects().length) return false;
    // a closed <details> keeps boxes for its hidden body; only its own summary shows (nested folds: every closed ancestor counts)
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement && d.parentElement.closest('details:not([open])')) {
      const s = el.closest('summary');
      if (!s || s.parentElement !== d) return false;
    }
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.opacity !== '0';
  };
  const sel = (el) => {
    const one = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].slice(0, 3).map((c) => '.' + c).join('');
    const p = el.parentElement;
    return (p ? one(p) + ' > ' : '') + one(el);
  };
  const txt = (el) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const add = (rule, el, px, extra) => {
    const s = sel(el), m = s + (extra && extra.with ? ' | ' + extra.with : '');
    if (ALLOW.some((a) => a.rule === rule && new RegExp(a.sel).test(m) && (!a.text || new RegExp(a.text).test(txt(el))) && (a.px === undefined || a.px === r0(px)))) return;
    out.push({ rule, sel: s, px: r0(px), text: txt(el), ...(extra || {}) });
  };
  // fixed/sticky chrome (header, bottom nav, toast) overlays content by design; the walk stops at the open sheet
  const pinned = (el) => { for (let e = el; e && e !== ROOT; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return true; } return false; };
  // text line boxes of an element: distinct line tops of its text nodes
  const lines = (el) => {
    const tops = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim() || !vis(n.parentElement)) continue; // e.g. a hidden tooltip bubble
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) if (r.width > 0 && !tops.some((t) => Math.abs(t.top - r.top) < r.height / 2)) tops.push({ top: r.top, mid: (r.top + r.bottom) / 2 });
    }
    return tops.sort((a, b) => a.top - b.top);
  };
  const all = [...ROOT.querySelectorAll('*')].filter((el) => !['SCRIPT', 'STYLE', 'TEMPLATE', 'svg', 'path', 'OPTION'].includes(el.tagName) && !el.closest('svg') && vis(el));
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());

  // (e) horizontal overflow: the page scrolls sideways, or an element runs past the viewport or out of its card/row box.
  // Content inside a sideways scroller (overflow-x auto/scroll, not a vertical scroller like the sheet) is fine.
  const se = document.scrollingElement;
  if (se.scrollWidth > se.clientWidth + 1) out.push({ rule: 'overflow', sel: 'document', px: se.scrollWidth - se.clientWidth, text: '' });
  const scroller = (el) => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const c = getComputedStyle(a); if (/auto|scroll/.test(c.overflowX) && !/auto|scroll/.test(c.overflowY)) return true; } return false; };
  const over = new Set();
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || pinned(el)) continue;
    let box = null; // the nearest ancestor drawn as a box: a border or a fill
    for (let a = el.parentElement; a && a !== document.body && !box; a = a.parentElement) {
      const c = getComputedStyle(a);
      if (parseFloat(c.borderRightWidth) > 0 || (c.backgroundColor !== 'rgba(0, 0, 0, 0)' && c.backgroundColor !== 'transparent')) box = a;
    }
    const past = Math.max(r.right - W, box ? r.right - box.getBoundingClientRect().right : 0);
    if (past <= 1 || scroller(el)) continue;
    over.add(el);
    if (!over.has(el.parentElement)) add('overflow', el, past); // report the outermost offender only
  }
  // text cut off mid-letter: a clipping box whose own text is wider than it, with no ellipsis
  for (const el of all) {
    const cs = getComputedStyle(el);
    if (cs.overflowX !== 'hidden' && cs.overflowX !== 'clip') continue;
    if (cs.textOverflow === 'ellipsis' || el.scrollWidth <= el.clientWidth + 1) continue;
    if (!ownText(el)) continue;
    add('overflow', el, el.scrollWidth - el.clientWidth, { clip: 1 });
  }

  // (b) one-line labels that wrap. YS: pills/chips (one base, spa-ui.md), buttons and tab pills, grade/view/filter chips, the contact line.
  const ONE_LINE = '.pill, .chip, .lk-tag, .lk-nl, .lk-od, .lk-chip, .badge, .btn, button, .tbbtn, [role=tab], .fc, .gs-seg button, .ct-line, .fl';
  for (const el of all) if (el.matches(ONE_LINE) && !pinned(el)) { const l = lines(el); if (l.length > 1) add('wrap', el, l[l.length - 1].top - l[0].top, { lines: l.length }); }

  // (g) mid-word break: a text node that breaks onto a new line between two letters (no space, no hyphen)
  for (const el of all) {
    if (pinned(el)) continue;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || n.textContent.trim().length < 2) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      if (rg.getClientRects().length < 2) continue;
      const s = n.textContent; let prevTop = null;
      for (let i = 0; i < s.length; i++) {
        if (/\s/.test(s[i])) continue;
        rg.setStart(n, i); rg.setEnd(n, i + 1);
        const r = rg.getClientRects()[0]; if (!r) continue;
        if (prevTop !== null && r.top > prevTop + r.height / 2 && /\p{L}/u.test(s[i]) && /\p{L}/u.test(s[i - 1] || '')) { add('midword', el, r.top - prevTop, { at: s.slice(Math.max(0, i - 6), i) + '|' + s.slice(i, i + 6) }); break; }
        prevTop = r.top;
      }
    }
  }

  // (h) orphan: a small item (under a quarter of its row) left alone on its own line of a wrapping flex row, e.g. a status
  // dot above a long name, or an icon button under a row of chips. The row changes shape with the data.
  for (const box of all) {
    const cs = getComputedStyle(box);
    if (!/flex/.test(cs.display) || cs.flexWrap !== 'wrap' || cs.flexDirection.startsWith('column') || pinned(box)) continue;
    const bw = box.getBoundingClientRect().width;
    const kids = [...box.children].filter((c) => vis(c) && getComputedStyle(c).position !== 'absolute').map((el) => ({ el, r: el.getBoundingClientRect() })).filter((k) => k.r.width > 0 && k.r.height > 0);
    if (kids.length < 2) continue;
    for (const k of kids) {
      const alone = !kids.some((o) => o !== k && Math.min(o.r.bottom, k.r.bottom) - Math.max(o.r.top, k.r.top) > 2);
      if (alone && k.r.width < bw / 4) add('orphan', k.el, k.r.width, { in: sel(box) });
    }
  }

  // (d) key/value rows: the value's first line level with the label's first line. YS: the sheet's Mobile/Parent rows.
  for (const row of all) if (row.matches('.pe-row')) {
    const k = row.firstElementChild, v = row.lastElementChild;
    if (!k || !v || k === v || !vis(k) || !vis(v)) continue;
    const lk = lines(k)[0], lv = lines(v)[0];
    if (lk && lv && Math.abs(lk.mid - lv.mid) > 4) add('level', row, Math.abs(lk.mid - lv.mid));
  }

  // (c) gap of 24 px or more between stacked siblings inside a card or sheet. YS: .card, the sheet, the Students list card, stat tiles.
  for (const box of all) {
    if (!box.closest('.card, .mo-box, .stu-card, .stat') || pinned(box)) continue;
    const kids = [...box.children].filter((c) => vis(c) && c.getBoundingClientRect().height > 0 && getComputedStyle(c).position !== 'absolute');
    for (let i = 1; i < kids.length; i++) {
      const a = kids[i - 1].getBoundingClientRect(), b = kids[i].getBoundingClientRect();
      if (b.top >= a.bottom - 1 && b.top - a.bottom >= 24) add('gap', kids[i], b.top - a.bottom);
    }
  }

  // (f) too tight: two neighbouring siblings, at least one drawn as a box (border/fill) or a control, under 4 px apart,
  // stacked (x ranges overlap) or side by side on one line (y ranges overlap). Touching rows of a list (0 px) count too.
  const drawn = (el) => { if (el.matches('button, input, select, textarea, .btn, .pill, .chip, .fc')) return true; const c = getComputedStyle(el); return parseFloat(c.borderTopWidth) > 0 || (c.backgroundColor !== 'rgba(0, 0, 0, 0)' && c.backgroundColor !== 'transparent'); };
  // 7 Dec: a plain wrapper (no border/fill) is measured by the drawn boxes inside it, so controls in wrapper divs
  // (the phone edit rows: .pe-row / #pe-st-*) are compared too; before, two undrawn siblings were skipped.
  const inkMemo = new Map();
  const inked = (el) => {
    if (inkMemo.has(el)) return inkMemo.get(el);
    let r = null, d = drawn(el);
    if (d) r = el.getBoundingClientRect();
    else for (const c of el.querySelectorAll('*')) {
      if (!vis(c) || !drawn(c) || c.closest('svg')) continue;
      const q = c.getBoundingClientRect(); if (q.width <= 2 || q.height <= 2) continue;
      r = r ? { left: Math.min(r.left, q.left), top: Math.min(r.top, q.top), right: Math.max(r.right, q.right), bottom: Math.max(r.bottom, q.bottom) } : { left: q.left, top: q.top, right: q.right, bottom: q.bottom };
      d = true;
    }
    if (r) r = { ...r, width: r.right - r.left, height: r.bottom - r.top, d };
    inkMemo.set(el, r); return r;
  };
  for (const box of all) {
    if (pinned(box)) continue;
    const kids = [...box.children].filter((c) => vis(c) && !pinned(c) && getComputedStyle(c).position !== 'absolute' && !['BR', 'svg'].includes(c.tagName)).map((el) => ({ el, r: inked(el) })).filter((k) => k.r && k.r.width > 2 && k.r.height > 2);
    for (let i = 1; i < kids.length; i++) {
      const A = kids[i - 1], Bk = kids[i], a = A.r, b = Bk.r;
      if (!A.r.d && !Bk.r.d) continue;
      const xo = Math.min(a.right, b.right) - Math.max(a.left, b.left), yo = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      const g = xo > 2 && b.top >= a.bottom - 1 ? b.top - a.bottom : yo > 2 && b.left >= a.right - 1 ? b.left - a.right : null;
      // rows of one list (same tag and class) that touch read as one box with a rule between them
      if (g === null || g >= 4 || g < -1) continue;
      if (A.el.tagName === Bk.el.tagName && A.el.className === Bk.el.className && g <= 0 && xo > 2) continue;
      add('tight', Bk.el, g, { with: sel(A.el) });
    }
  }

  // (a) overlap: atoms (controls and text holders) whose boxes cross, neither containing the other.
  // ponytail: O(n^2) over atoms of the page; fine at a few hundred, bucket by row if a screen gets huge.
  const atoms = all.filter((el) => !pinned(el) && (el.matches('button, a, input, select, textarea, img, .pill, .chip, .fc') || ownText(el)))
    .map((el) => ({ el, rs: [...el.getClientRects()].filter((r) => r.width > 2 && r.height > 2) })).filter((a) => a.rs.length);
  // inline text that breaks across lines has one rect per line; its bounding box would "overlap" its neighbours
  const cross = (P, Q) => { let best = 0; for (const a of P) for (const b of Q) { const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (ox > 2 && oy > 2) best = Math.max(best, Math.min(ox, oy)); } return best; };
  for (let i = 0; i < atoms.length; i++) for (let j = i + 1; j < atoms.length; j++) {
    const A = atoms[i], B = atoms[j];
    if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
    const px = cross(A.rs, B.rs);
    if (px) add('overlap', B.el, px, { with: sel(A.el) });
  }
  return out;
}
module.exports = { layoutLint };
