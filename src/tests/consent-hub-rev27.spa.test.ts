// Consent hub round (LINK_REV 27, 2026-12-02): the SPA half. Pure functions pulled from the shipped index.html.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();

describe('2a: the unclear card says to mark it in the console while the claim lacks unclearMark', () => {
  const { _lkUmNote } = loadFns(['_lkUmNote']);
  it('an intake or consent row, console without the cap: the note; with the cap, or another type: none', () => {
    expect(_lkUmNote('intakeSave', { unclearMark: 'off' })).toContain('The console keeps its own hold until you mark it there too (Unclear saves).');
    expect(_lkUmNote('consentSave', {})).toContain('(Unclear saves)');
    expect(_lkUmNote('intakeSave', { unclearMark: 'live' })).toBe('');
    expect(_lkUmNote('checkIn', {})).toBe('');
  });
  it('the Status card paints it', () => expect(HTML).toMatch(/\$\{_lkUmNote\(a\.type, caps\)\}/));
});

describe('2c: an open answer on an unclear-held row says to check the unclear save first', () => {
  const env = loadFns(['_ikSaveBlock', '_ikOpenOf', '_ikOpenAct'], `
    const _ikRev = () => 4; const _ik = () => ({ resend: {}, debT: 0 }); const _ikOldConsole = () => 'old';
    const _ikHoldReason = () => 'Check the unclear save first.'; const _ikTodo = () => [1];`);
  const det = (status: string, holds: string[]) => ({ row: { key: 'k', status }, detail: { holds: holds.map((text) => ({ text })) },
    actions: [{ type: 'intakeAnswer', status: 'pending' }] });
  const list = { takenAt: '2026-12-02T00:00:00Z', stale: false };
  it('unclear hold + open answer: the hold reason, never "Updating plan"', () => {
    expect(env._ikSaveBlock(det('ready', ['Unclear save — check in Elvanto']), list, {})).toBe('Check the unclear save first.');
  });
  it('another row with an open answer still says Updating plan', () => {
    expect(env._ikSaveBlock(det('ready', []), list, {})).toBe('Updating plan…');
  });
  it('a needs-you row gives its hold reason first', () => {
    expect(env._ikSaveBlock(det('needs-you', ['Unclear save — check in Elvanto']), list, {})).toBe('Check the unclear save first.');
  });
});

// ---- 3b / 3c: per-name lines on an unlinked form
const P = (n: number) => `9e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const strip = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const FORM = (blocks: any[], o: any = {}) => ({ subId: P(90), name: 'Sample, Jamie, Riley & Morgan', submitted: '2026-11-20', status: 'pending', consentDate: '20/11/2026',
  contactOptOut: false, total: '', otherOptOuts: [], names: [], linked: null, declined: false, formName: 'Jamie, Riley & Morgan Sample', blocks, ...o });
const BL = (i: number, o: any = {}) => ({ i, name: ['Jamie', 'Riley', 'Morgan'][i] + ' Sample', personId: null, linkedId: null, status: 'pending', ...o });
function blkEnv() {
  return loadFns(['_ikBlkNow', '_ikClNeeds', '_ikClAllLinked', '_ikClBlocksHtml', '_ikFixText', '_ikClDecl', 'esc', '_icJs'], `
    const IK_FIX_REASON = {}; const _ikSeenLine = () => ''; const _lkSeen = (x) => x;
    const I = { fixes: {}, decl: {} }; const _ik = () => I;
    const _ikBlkPid = (b) => b.personId || b.linkedId || null;`, ['_ikBlkNow', '_ikClNeeds', '_ikClAllLinked', '_ikClBlocksHtml', '_ikFixText', 'I']);
}
const ST_OK = { console: { capabilities: { consentApprove: 'live' } } };

describe('3c: the count and the per-name lines', () => {
  it('no blocks (an older console): every undeclined form counts, as before', () => {
    const e = blkEnv();
    expect(e._ikClNeeds({ subId: P(1), submitted: '2026-11-20', declined: false })).toBe(true);
    expect(e._ikClNeeds({ subId: P(1), submitted: '2026-11-20', declined: true })).toBe(false);
  });
  it('with blocks: counts while a name is pending and not left pending; declined, approved and left-pending names do not', () => {
    const e = blkEnv();
    expect(e._ikClNeeds(FORM([BL(0), BL(1), BL(2)]))).toBe(true);
    expect(e._ikClNeeds(FORM([BL(0, { status: 'approved' }), BL(1, { status: 'declined' }), BL(2, { later: true })]))).toBe(false);
    expect(e._ikClNeeds(FORM([BL(0, { status: 'approved' }), BL(2, { later: true }), BL(1)]))).toBe(true);
  });
  it('a tap on this phone counts at once: Leave pending and a sent approve drop the name from the count', () => {
    const e = blkEnv();
    const f = FORM([BL(0, { personId: P(1) }), BL(1)]);
    e.I.decl[`form|2026-11-20|${P(90)}:1`] = true; // left pending now
    expect(e._ikClNeeds(f)).toBe(true); // name 0 still pending
    e.I.fixes[`ca:${P(90)}:0`] = { id: 'x', status: 'sent', decision: 'approve' };
    expect(e._ikClNeeds(f)).toBe(false);
  });
  it('a linked name offers Approve in Elvanto and Decline; an unlinked one Decline and Leave pending', () => {
    const e = blkEnv();
    const h = strip(e._ikClBlocksHtml(FORM([BL(0, { linkedId: P(1) }), BL(1), BL(2, { personId: P(3), status: 'approved' })]), 0, ST_OK));
    expect(h).toContain('Jamie Sample Pending Linked on the console');
    expect(h).toContain('Riley Sample Pending Not linked');
    expect(h).toContain('Morgan Sample Approved');
    expect((h.match(/Approve in Elvanto/g) || []).length).toBe(1); // only the linked, pending name
    expect((h.match(/Leave pending/g) || []).length).toBe(1);      // only the unlinked one
    expect((h.match(/Decline/g) || []).length).toBe(2);
  });
  it('a console without consentApprove gets no Approve or Decline; Leave pending goes with them (same gate)', () => {
    const e = blkEnv();
    const h = strip(e._ikClBlocksHtml(FORM([BL(0, { linkedId: P(1) }), BL(1)]), 0, { console: { capabilities: {} } }));
    expect(h).not.toContain('Approve in Elvanto');
    expect(h).not.toContain('Decline');
    expect(h).not.toContain('Leave pending');
  });
  it('a left-pending name shows Undo; its mark posts as a block row (uuid:digit)', () => {
    const e = blkEnv();
    const h = e._ikClBlocksHtml(FORM([BL(1, { later: true })]), 0, ST_OK);
    expect(strip(h)).toContain('Riley Sample Left pending');
    expect(strip(h)).toContain('Undo');
    expect(h).toContain(`${P(90)}:1`);
  });
  it('a busy or failed approve shows its own words, and no buttons while busy', () => {
    const e = blkEnv();
    e.I.fixes[`ca:${P(90)}:0`] = { id: 'a', status: 'pending', decision: 'approve' };
    const h = strip(e._ikClBlocksHtml(FORM([BL(0, { linkedId: P(1) })]), 0, ST_OK));
    expect(h).toContain('Waiting for the console.');
    expect(h).not.toContain('Approve in Elvanto');
    expect(e._ikFixText({ status: 'unclear' }, ST_OK, 'Jamie')![1]).toContain('may not have saved');
  });
  it('every name is escaped', () => {
    const e = blkEnv();
    expect(e._ikClBlocksHtml(FORM([BL(0, { name: '<img src=x>' })]), 0, ST_OK)).not.toContain('<img');
  });
  it('Find person drops once every name has a person', () => {
    const e = blkEnv();
    expect(e._ikClAllLinked(FORM([BL(0, { linkedId: P(1) }), BL(1, { personId: P(2) })]))).toBe(true);
    expect(e._ikClAllLinked(FORM([BL(0, { linkedId: P(1) }), BL(1)]))).toBe(false);
    expect(e._ikClAllLinked({ subId: 'x' })).toBe(false);
  });
});

describe('rev 27 gate fixes (YS 1-3)', () => {
  it('1: a Decline on a block Elvanto has linked carries personId; an unlinked block sends null; Approve uses the console link too', () => {
    const f = FORM([BL(0, { personId: P(1) }), BL(1, { linkedId: P(2) }), BL(2)]);
    const e = loadFns(['_ikBlkOpen', '_ikBlkPid', 'esc'], `
      const _ikFormName = (n) => n;
      const I = { blkAsk: null }; const _ik = () => I; const _ikLk = () => ({ res: { rows: [__f] } });
      const modal = () => {}; const _lkDay = (d) => d;`.replace('__f', JSON.stringify(f)), ['_ikBlkOpen', 'I']);
    e._ikBlkOpen(0, 0, 'decline'); expect(e.I.blkAsk.personId).toBe(P(1));
    e._ikBlkOpen(0, 1, 'decline'); expect(e.I.blkAsk.personId).toBeNull(); // console-linked only: Elvanto has no link to name
    e._ikBlkOpen(0, 2, 'decline'); expect(e.I.blkAsk.personId).toBeNull();
    e._ikBlkOpen(0, 1, 'approve'); expect(e.I.blkAsk.personId).toBe(P(2));
  });
  it('2: a row with blocks hides the old local Decline; a row without keeps it', () => {
    const { _ikClDeclBtn, esc, _icJs } = loadFns(['_ikClDeclBtn', 'esc', '_icJs']);
    expect(_ikClDeclBtn({ subId: P(1), submitted: '2026-11-20', declined: false, blocks: [BL(0)] }, false, null)).toBe('');
    expect(_ikClDeclBtn({ subId: P(1), submitted: '2026-11-20', declined: false }, false, null)).toContain('Decline');
  });
  it('3: a ysVisitor category step reads "Moved X to Visitors"', () => {
    const f = loadFns(['_ikVal', '_ikNm', '_ikNames', '_ikPoss', '_ikResultLine']);
    const d = { forms: { student: { values: { first: 'Ava', last: 'Nguyen' } }, parent: { values: { first: 'Jo', last: 'Nguyen' } } } };
    expect(f._ikResultLine({ action: 'category', role: 'student', key: 'category:student:ysVisitor:x' }, d)).toBe('Moved Ava to Visitors');
    expect(f._ikResultLine({ action: 'category', role: 'student', key: 'category:student:newPeople:x' }, d)).toBe('Moved Ava to New People');
  });
});

describe('hub polish: block rows and the form foot', () => {
  it('each block row carries a toned status tag and a name-bearing aria-label on every button', () => {
    const e = blkEnv();
    const h = e._ikClBlocksHtml(FORM([BL(0, { linkedId: P(1) }), BL(1, { name: "O'Neil <b>" }), BL(2, { personId: P(3), status: 'approved' })]), 0, ST_OK);
    expect(h).toContain('class="lk-tag ik-ok">Approved<');
    expect(h).toContain('class="lk-tag ik-wait">Pending<');
    expect(h).toContain('aria-label="Approve Jamie Sample"');
    expect(h).toContain('aria-label="Decline Jamie Sample"');
    expect(h).toContain('aria-label="Leave pending O&#39;Neil &lt;b&gt;"');
    expect(h).not.toContain('<b>');
    expect(e._ikClBlocksHtml(FORM([BL(0, { status: 'declined' })]), 0, ST_OK)).toContain('class="lk-tag ik-bad">Declined<');
  });
  it('a block wrapper is marked lk-blk and the lone-action grid rules skip a card holding one', () => {
    const e = blkEnv();
    expect(e._ikClBlocksHtml(FORM([BL(0)]), 0, ST_OK)).toContain('class="lk-mt lk-blk"');
    const css = HTML.split(/\r?\n/).filter((l) => l.startsWith('.rc:has(>.rc-foot>:only-child)') || l.startsWith('.rc:not(:has(.lk-blk))>'));
    expect(css.length).toBe(6);
    css.forEach((l) => expect(l).toContain(':not(:has(.lk-blk))'));
  });
  it('a Profile archived hub row adds the existing hold sentence under the reason', () => {
    expect(HTML).toContain("(r[1] === 'Profile archived' ? `<div class=\"lk-d\">${esc(IK_HOLD[r[1]])}</div>` : '')");
    expect(HTML).toContain("'Profile archived': 'This profile is archived. Unarchive it to finish this family.'");
  });
});

describe('the wiring in index.html', () => {
  it('the hub list counts with _ikClNeeds and lists Left pending apart', () => {
    expect(HTML).toMatch(/inWk\(f && f\.submitted\) && _ikClNeeds\(f\)/);
    expect(HTML).toContain("Left pending (' + lat.length + ')");
  });
  it('a consentApprove post and its restore after the app was closed', () => {
    expect(HTML).toMatch(/type: 'consentApprove', payload: \{ subId: p\.sub, block: p\.bi, personId: p\.personId, decision: p\.decision \}/);
    expect(HTML).toContain("['consentFix', 'consentLink', 'consentApprove'].map");
  });
});

describe('3d: an intake Decline also offers to decline the one matching single-name form', () => {
  const env = (rows: any[]) => loadFns(['_hubDeclForm', '_hubFold', '_ikClDecl', '_ikClSplit', '_ikFormName', '_ikAnd', 'tidyName'], `
    const _hubRows = () => ${JSON.stringify(rows)}; const _ik = () => ({ decl: {} });`, ['_hubDeclForm']);
  const one = (o: any = {}) => ({ subId: P(1), name: 'Dummyton, Sam', submitted: '2026-11-20', declined: false, linked: null, formName: 'Sam Dummyton', ...o });
  it('exactly one unlinked single-name form with that name: found', () => {
    expect(env([one()])._hubDeclForm('Sam Dummyton')!.subId).toBe(P(1));
    expect(env([one({ name: 'Sam Dummyton' })])._hubDeclForm('sam  dummyton')!.subId).toBe(P(1)); // fold: case and spaces
  });
  it('none, two, a linked form, a multi-name form, a block form with several names, or a console without declined: nothing', () => {
    expect(env([])._hubDeclForm('Sam Dummyton')).toBeNull();
    expect(env([one(), one({ subId: P(2) })])._hubDeclForm('Sam Dummyton')).toBeNull();
    expect(env([one({ linked: { personId: P(5), name: 'Sam Dummyton' } })])._hubDeclForm('Sam Dummyton')).toBeNull();
    expect(env([one({ name: 'Dummyton, Sam, Alex', formName: 'Sam, Alex Dummyton' })])._hubDeclForm('Sam Dummyton')).toBeNull();
    expect(env([one({ blocks: [{ i: 0 }, { i: 1 }] })])._hubDeclForm('Sam Dummyton')).toBeNull();
    const { declined: _d, ...old } = one();
    expect(env([old])._hubDeclForm('Sam Dummyton')).toBeNull();
  });
  it('the Decline button asks first, and the confirm says it also declines their consent form', () => {
    expect(HTML).toContain('_hubDeclAsk(${_icJs(mode)}');
    expect(HTML).toContain("Also declines their consent form (filled in ");
    expect(HTML).toMatch(/_hubMarkRow\('form', p\.day, p\.sub, 'decline'\)/);
  });
});

describe('4c: Send again follows its new outbox row to Landed or Failed', () => {
  const { _elRsWords, _elRsPoll } = loadFns(['_elRsWords', '_elRsPoll'], `
    const calls = { fresh: [], paint: {} };
    const API = { fresh: async (p) => { calls.fresh.push(p); return [globalThis.__act]; } };
    const document = { getElementById: (id) => id.startsWith('el-rs-st-') ? calls.paint : (globalThis.__btn = globalThis.__btn || { remove() { globalThis.__removed = true; }, dataset: {} }) };`,
  ['_elRsWords', '_elRsPoll']);
  it('the words for each status', () => {
    expect(_elRsWords({ status: 'sent' })).toEqual(['Landed', 'ok']);
    expect(_elRsWords({ status: 'refused', detail: 'Not in Elvanto' })[0]).toBe('Failed: Not in Elvanto');
    expect(_elRsWords({ status: 'unclear' })[0]).toContain('Failed');
    expect(_elRsWords({ status: 'pending' })[1]).toBe('wait');
  });
  it('a landed row says Landed and the Send again button goes', async () => {
    (globalThis as any).__act = { status: 'sent' };
    await _elRsPoll(0, 'id-1');
    expect((globalThis as any).__removed).toBe(true);
  });
  it('the resend answer carries the row id and the Who? modal polls it', () => {
    expect(HTML).toContain('if (res && res.id) _elRsPoll(i, res.id);');
    expect(HTML).toContain('id="el-rs-st-${i}"');
  });
});

describe('4e: the Refresh button reads the console progress', () => {
  it('_hubProg sums done and total over this week\'s dates only', async () => {
    const I: any = { hubAsk: 1 };
    (globalThis as any).__I4 = I;
    const { _hubProg } = loadFns(['_hubProg'], `const _ik = () => globalThis.__I4; const _ikDraw = () => {};
      const API = { fresh: async () => ({ console: { progress: { 'intake:intake:2026-10-16': { done: 2, total: 5, stage: 's' }, 'intake:consent:2026-10-16': { done: 1, total: 3, stage: 's' }, 'intake:intake:2026-10-09': { done: 9, total: 9, stage: 's' } } } }) };`, ['_hubProg']);
    await _hubProg(I, [['intake', '2026-10-16'], ['consent', '2026-10-16']]);
    expect(I.hubProg).toEqual({ done: 3, total: 8 });
    await _hubProg(I, [['intake', '2026-10-23']]);
    expect(I.hubProg).toBeNull();
  });
  it('the button says Reading week k of N, then the console count', () => {
    expect(HTML).toContain("'Reading week ' + I.hubWeek.x + ' of ' + I.hubWeek.y");
    expect(HTML).toContain("(I.hubProg ? ' (' + I.hubProg.done + ' of ' + I.hubProg.total + ')' : '')");
  });
});

describe('4f: the Text all confirm names the step and who gets the text', () => {
  it('the bulk confirm lists each parent text and the step it completes', () => {
    expect(HTML).toContain("items.map((it) => it.stepText)"); // task 8: the items (stepText, sendTo) now come from the server picker (hub-pick.ts gate)
    expect(HTML).toContain("(it.sendTo ? ': ' + it.sendTo : '')");
    expect(HTML).toContain("'Writes to Elvanto. Each one sends the consent text and completes the step: '");
  });
});

describe('review fix 1: a block Leave pending mark settles on blocks[].later', () => {
  it('the _hubLoad cleanup matches subId:block, keeps the flip until the block says it', () => {
    expect(HTML).toContain("[sub, bi] = String(key).split(':')");
    expect(HTML).toContain("!b || !!b.later === I.decl[k]");
  });
});
