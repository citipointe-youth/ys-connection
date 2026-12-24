// Matching: "YS students to link" (operator 24 Dec 2026, option 1). A Needs linking student with a free same-name Elvanto student row is
// listed with Elvanto's own name and grade under it; Link all links the ticked ones. Unclear or clashing rows are never pre-ticked. Fictional names.
import { describe, it, expect } from 'vitest';
import { autoMatch, linkProposals } from '../services/link-rules';
import { makeLinkService } from '../services/link.service';
import { InMemoryLinkRepository, InMemoryStudentRepository, InMemorySettingsRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import { loadIndexHtml, extractFn, loadFns } from './helpers/extract-fn';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stu = (n: number, firstName: string, lastName: string, x: any = {}) => ({ id: u(n), firstName, lastName, gender: 'female', grade: 9, ...x });
const row = (n: number, firstName: string, lastName: string, x: any = {}) => ({ personId: u(n), firstName, lastName, gender: 'female', grade: null, kind: 'student',
  active: false, studentId: null, match: 'none', consent: 'unknown', ...x });
const run = (students: any[], roster: any[], need = students.map((s) => s.id)) => linkProposals(new Set(need), roster, students).map((p) => [p.personId, p.why]);

describe('linkProposals', () => {
  it('one free same-name Elvanto row is clear, with what each side says', () => {
    expect(linkProposals(new Set([u(1)]), [row(11, 'Jo', "O'Sample", { grade: 9 })] as any, [stu(1, 'Jo', 'O Sample')] as any))
      .toEqual([{ studentId: u(1), name: 'Jo O Sample', grade: 9, personId: u(11), elvantoName: "Jo O'Sample", elvantoGrade: 9 }]);
    expect(run([stu(1, 'Jo', 'Sample')], [row(11, 'Jo', 'Sample')])).toEqual([[u(11), undefined]]); // no grade in Elvanto is not a clash
  });
  it('several people of the name, a gender clash or a grade clash are listed with a reason, after the clear ones', () => {
    expect(run([stu(1, 'Ann', 'Sample'), stu(2, 'Bea', 'Sample')], [row(11, 'Ann', 'Sample', { gender: 'male' }), row(12, 'Bea', 'Sample')])).toEqual([[u(12), undefined], [u(11), 'gender']]);
    expect(run([stu(1, 'Ann', 'Sample')], [row(11, 'Ann', 'Sample', { grade: 10 })])).toEqual([[u(11), 'grade']]);
    expect(run([stu(1, 'Ann', 'Sample')], [row(11, 'Ann', 'Sample'), row(12, 'Ann', 'Sample')])).toEqual([[u(11), 'several'], [u(12), 'several']]);
    expect(run([stu(1, 'Ann', 'Sample'), stu(2, 'Ann', 'Sample')], [row(11, 'Ann', 'Sample')], [u(1)])).toEqual([[u(11), 'several']]); // twice in YS, even when only one needs linking
    for (const other of [{ studentId: u(9), match: 'auto', active: true }, { match: 'ignored' }, { kind: 'leader', active: true }])
      expect(run([stu(1, 'Ann', 'Sample')], [row(11, 'Ann', 'Sample'), row(12, 'Ann', 'Sample', other)])).toEqual([[u(11), 'several']]);
  });
  it('a graduated student of the same name counts as another person', () => {
    expect(run([stu(1, 'Ann', 'Sample'), stu(2, 'Ann', 'Sample', { graduatedAt: '2025-12-01' })], [row(11, 'Ann', 'Sample')])).toEqual([[u(11), 'several']]);
  });
  it('a student already linked to any row is never offered another (the Needs linking group is up to 60 s old)', () => {
    expect(run([stu(1, 'Ann', 'Sample')], [row(11, 'Ann', 'Sample', { studentId: u(1), match: 'manual' }), row(12, 'Ann', 'Sample')])).toEqual([]);
  });
  it('a later Do not contact row of the same name takes the student from a hand-made link to an inactive row; other hand-made links stay', () => {
    const held = (x: any = {}) => row(11, 'Ann', 'Sample', { studentId: u(1), match: 'manual', ...x }), dnc = (x: any = {}) => row(12, 'Ann', 'Sample', { consent: 'contact', active: true, ...x });
    const go = (roster: any[], s = [stu(1, 'Ann', 'Sample')]) => autoMatch(roster, s as any).map((c) => [c.personId, c.studentId, c.match]);
    expect(go([held(), dnc()])).toEqual([[u(11), null, 'none'], [u(12), u(1), 'auto']]);
    expect(go([held(), dnc({ kind: 'other' })])).toEqual([[u(11), null, 'none']]); // unlinked, so the name rule holds the flag
    expect(go([held(), row(12, 'Ann', 'Sample', { active: true })])).toEqual([]);
    expect(go([held({ active: true }), dnc()])).toEqual([]); // an active row is the admin's own pick, as before
    expect(go([held({ consent: 'all' }), dnc()])).toEqual([]);
    expect(go([held({ firstName: 'Annie' }), dnc()])).toEqual([[u(11), null, 'none'], [u(12), u(1), 'auto']]); // renamed since the link, on either side: the YS name decides, as in dnc.ts
    expect(go([held(), dnc({ firstName: 'Annie' })], [stu(1, 'Annie', 'Sample')])).toEqual([[u(11), null, 'none'], [u(12), u(1), 'auto']]);
    expect(go([held(), dnc()], [stu(1, 'Annabel', 'Other')])).toEqual([]); // named differently in YS: letting go would not bring the flag
  });
  it('never: a name with a Do not contact row, a student not in Needs linking, a graduated one, a held, ignored or leader row', () => {
    const s = [stu(1, 'Ann', 'Sample')];
    expect(run(s, [row(11, 'Ann', 'Sample'), row(12, 'Ann', 'Sample', { consent: 'contact' })])).toEqual([]);
    expect(run(s, [row(11, 'Ann', 'Sample', { consent: 'all' })])).toEqual([]);
    expect(run(s, [row(11, 'Ann', 'Sample')], [])).toEqual([]);
    expect(run([stu(1, 'Ann', 'Sample', { graduatedAt: '2026-12-01' })], [row(11, 'Ann', 'Sample')])).toEqual([]);
    for (const x of [{ studentId: u(9), match: 'auto' }, { match: 'ignored' }, { kind: 'leader' }]) expect(run(s, [row(11, 'Ann', 'Sample', x)])).toEqual([]);
  });
});

describe('link.service: the list and the link', () => {
  const ADMIN = { id: u(900), role: 'admin' } as any, META = (h: number) => ({ takenAt: `2026-10-16T0${h}:00:00.000Z`, consoleId: u(901) });
  const setup = async () => {
    const link = new InMemoryLinkRepository({ now: () => new Date('2026-10-16T09:00:00.000Z') }), settings = new InMemorySettingsRepository(), students = new InMemoryStudentRepository();
    await settings.init(); await students.init();
    await settings.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, liveLink: true } } } as never);
    await students.save({ ...stu(1, 'Ann', 'Sample'), dateOfBirth: null, svcAttended: 1 } as never);
    const p = { personId: u(11), firstName: 'Ann', lastName: 'Sample', gender: 'female', grade: null, kind: 'student' } as any, q = { ...p, personId: u(12), firstName: 'Zed' };
    await link.replaceMirror('roster', [p, q], META(7)); await link.replaceMirror('roster', [q], META(8)); // Ann's row is now inactive
    const need = new Map([[u(1), { bucket: 'needsLink' }]]);
    return { link, need, p, q, svc: makeLinkService({ link, settings, students, now: () => new Date('2026-10-16T09:00:00.000Z'), dnc: { ncMap: async () => need } } as any) };
  };
  it('GET roster carries toLink; a proposed link is a manual match and leaves the list', async () => {
    const h = await setup();
    expect((await h.svc.rosterForMatching(ADMIN, {})).toLink).toEqual([{ studentId: u(1), name: 'Ann Sample', grade: 9, personId: u(11), elvantoName: 'Ann Sample', elvantoGrade: null }]);
    expect(await h.svc.setMatch(ADMIN, u(11), { studentId: u(1), proposed: true })).toEqual({ personId: u(11), studentId: u(1), match: 'manual' });
    expect((await h.svc.rosterForMatching(ADMIN, {})).toLink).toEqual([]);
    await expect(h.svc.rosterForMatching({ id: u(902), role: 'oversight' } as any, {})).rejects.toThrow();
  });
  it('a proposed link is checked again when it is sent: a Do not contact row or a change since the list was read refuses it', async () => {
    const h = await setup();
    await h.link.replaceMirror('roster', [h.q, { ...h.p, personId: u(13), consent: 'contact' }], META(9));
    await expect(h.svc.setMatch(ADMIN, u(11), { studentId: u(1), proposed: true })).rejects.toThrow('This changed since the list was read. Check it again.');
    const g = await setup(); g.need.clear(); // no longer in Needs linking
    await expect(g.svc.setMatch(ADMIN, u(11), { studentId: u(1), proposed: true })).rejects.toThrow('This changed');
    expect((await g.link.roster()).find((r) => r.personId === u(11))!.studentId).toBeNull();
  });
});

describe('the box on the Matching page', () => {
  const L = (n: number, x: any = {}) => ({ studentId: u(n), name: `Ann ${n} <b>`, grade: 9, personId: u(10 + n), elvantoName: `Anna ${n} <i>`, elvantoGrade: 8, ...x });
  const mk = (toLink: any[], post: (p: string, b: any) => Promise<any> = async () => ({}), yes = true) => {
    const E: any = { posts: [], toasts: [], asks: [], loads: 0 };
    (globalThis as any).__mlb = { E, post, yes };
    const f = loadFns(['esc', '_lkLinkSel', '_lkLinkBoxHtml', '_lkLinkTick', '_lkLinkAll'], `const { E, post, yes } = globalThis.__mlb; const LINK = { adm: { toLink: ${JSON.stringify(toLink)}, lkTick: {} } };
      const _gradeWord = () => 'Year'; const _lkAdmDraw = () => {}; const _lkAdmMatchHtml = () => ''; const Cache = { del() {} };
      const API = { post: (p, b) => { E.posts.push([p, b]); return post(p, b); } }; const toast = (m) => E.toasts.push(m);
      const _lkAsk = async (t) => { E.asks.push(t); return yes; }; const _lkAdmLoadRoster = async () => { E.loads++; }; const _lkStatusLoad = () => {};`) as any;
    return { f, E };
  };
  it('lists each student with the Elvanto name and grade in small grey text, ticked only when clear, all escaped', () => {
    const { f } = mk([L(1), L(2, { elvantoGrade: null, why: 'gender' })]), h = f._lkLinkBoxHtml();
    expect(h).toContain('YS students to link (2)');
    expect(h).toContain('<b>Ann 1 &lt;b&gt;</b> · Year 9<span class="lk-d">Elvanto: Anna 1 &lt;i&gt; · Year 8</span>');
    expect(h).toContain('Elvanto: Anna 2 &lt;i&gt; · no grade · Genders differ');
    expect(h.match(/ checked/g)).toHaveLength(1);
    expect(h).toContain('Link all (1)');
    expect(mk([]).f._lkLinkBoxHtml()).toBe('');
  });
  it('a tick on one unticks another row of the same student or the same Elvanto person', () => {
    const { f } = mk([L(1, { why: 'several' }), L(1, { personId: u(30), why: 'several' }), L(2, { personId: u(30), why: 'several' })]);
    const on = () => f._lkLinkSel().map((x: any) => [x.studentId, x.personId]);
    expect(on()).toEqual([]);
    expect(f._lkLinkBoxHtml()).toContain('disabled');
    f._lkLinkTick(0, true); f._lkLinkTick(1, true); expect(on()).toEqual([[u(1), u(30)]]);
    f._lkLinkTick(2, true); expect(on()).toEqual([[u(2), u(30)]]);
    f._lkLinkTick(2, false); expect(on()).toEqual([]);
  });
  it('Link all asks first, links the ticked ones, and says what did not go', async () => {
    const no = mk([L(1)], undefined, false); await no.f._lkLinkAll(); expect(no.E.posts).toEqual([]);
    const { f, E } = mk([L(1), L(2), L(3, { why: 'grade' })], async (p) => { if (p.endsWith(u(12))) throw new Error('This changed since the list was read. Check it again.'); return {}; });
    await f._lkLinkAll();
    expect(E.asks).toEqual(['Link 2 YS students to the Elvanto people shown under their names? To undo one: Set by hand, Clear.']);
    expect(E.posts).toEqual([1, 2].map((n) => [`/link/admin/roster/${u(10 + n)}`, { studentId: u(n), proposed: true }]));
    expect(E.toasts).toEqual(['Linked 1. 1 not linked: This changed since the list was read. Check it again.']);
    expect(E.loads).toBe(1);
  });
  it('stops at the first problem (no network, signed out)', async () => {
    const { f, E } = mk([L(1), L(2), L(3)], async () => { throw new Error('No connection.'); });
    await f._lkLinkAll();
    expect([E.posts.length, E.toasts]).toEqual([1, ['Linked 0. 3 not linked: No connection.']]);
  });
  it('at most 50 at a time, and a second tap while it runs does nothing', async () => {
    let go: () => void = () => {}; const gate = new Promise<void>((r) => { go = r; });
    const { f, E } = mk(Array.from({ length: 60 }, (_, i) => L(i + 1, { personId: u(100 + i) })), () => gate);
    expect(f._lkLinkBoxHtml()).toContain('Link all (50)');
    const first = f._lkLinkAll(); await new Promise((r) => setTimeout(r, 0)); await f._lkLinkAll();
    expect(f._lkLinkBoxHtml()).toContain('Linking'); go(); await first;
    expect([E.asks.length, E.posts.length]).toEqual([1, 50]);
  });
  it('the Matching card draws the box', () => {
    const html = loadIndexHtml();
    expect(extractFn(html, '_lkAdmMatchHtml')).toContain('_lkLinkBoxHtml()');
  });
});
