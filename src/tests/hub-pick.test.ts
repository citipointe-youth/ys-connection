// Auto run, Task 1: the server port of the SPA's bulk row picker (src/services/hub-pick.ts). Fictional names only.
import { describe, it, expect } from 'vitest';
import { candidates, dncTest, gate, needALook, type HubList, type HubRow, type PickKind, type RowDetail } from '../services/hub-pick';
import { STEPS_LEFT_TABLE } from './helpers/steps-left-table';
import type { IntakeActionView } from '../services/link-intake.service';
import type { LinkRosterRow } from '../core/link-types';

const D1 = '2026-12-04', D2 = '2026-12-11';
const act = (type: string, status: string, over: Partial<IntakeActionView> = {}): IntakeActionView =>
  ({ id: 'a-' + Math.random(), type: type as never, status: status as never, reason: null, detail: null, steps: null, stop: null,
    createdAt: '2026-12-11T08:00:00.000Z', resultAt: null, ...over });
const row = (key: string, title: string, over: Partial<HubRow> = {}): HubRow =>
  ({ key, status: 'ready', title, reason: '', outcome: '', hasText: false, declined: false, personId: null, family: null, actions: [], ...over });
const list = (date: string, rows: HubRow[], over: Partial<HubList> = {}): HubList => ({ date, takenAt: '2026-12-11T08:00:00.000Z', stale: false, rows, ...over });
const rosterRow = (personId: string, firstName: string, lastName: string, consent: LinkRosterRow['consent']): LinkRosterRow =>
  ({ personId, firstName, lastName, gender: null, grade: null, kind: 'student', active: true, studentId: null, match: 'none', updatedAt: '2026-12-11T00:00:00.000Z', consent });
const NONE = dncTest([]);
const keys = (lists: Record<string, HubList>, kind: PickKind, dnc = NONE) => candidates(lists, kind, dnc).map((c) => c.row.key).sort();

const P1 = 'p-sample', P2 = 'p-dummyton', P3 = 'p-codeman';

describe('candidates parity table', () => {
  const sentSave = [act('intakeSave', 'sent')];
  const cases: [string, Record<string, HubList>, Record<PickKind, string[]>][] = [
    ['ready intake row', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { personId: P1 })]) }, { save: ['r1'], text: [], consent: [], approve: [] }],
    ['held needs-you', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { status: 'needs-you', reason: 'Same person?' })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['waiting for replies', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { status: 'needs-you', reason: 'Waiting for replies until Fri 6 pm' })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['unclear save', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { actions: [act('intakeSave', 'unclear')] })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['refused save is re-picked', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { actions: [act('intakeSave', 'refused')] })]) }, { save: ['r1'], text: [], consent: [], approve: [] }],
    ['open save blocks', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { actions: [act('intakeSave', 'pending')] })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['sent save awaiting the text', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { hasText: true, actions: sentSave })]) }, { save: [], text: ['r1'], consent: [], approve: [] }],
    ['sent intakeText is not texted again (2.1(2))', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { hasText: true, actions: [act('intakeText', 'sent'), ...sentSave] })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['unclear intakeText is not texted again', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { hasText: true, actions: [act('intakeText', 'unclear'), ...sentSave] })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['open intakeText blocks the text', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { hasText: true, actions: [act('intakeText', 'pending'), ...sentSave] })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['stray consent form is approve only', { [`consent|${D2}`]: list(D2, [row('c1', 'Dummyton, Dummyton', { personId: 'c1' })]) }, { save: [], text: [], consent: [], approve: ['c1'] }],
    ['consent row with an outcome is consent only', { [`consent|${D2}`]: list(D2, [row('c1', 'Dummyton, Dummyton', { personId: 'c1', outcome: 'Contact allowed' })]) }, { save: [], text: [], consent: ['c1'], approve: [] }],
    ['consent row done is out', { [`consent|${D2}`]: list(D2, [row('c1', 'Dummyton, Dummyton', { status: 'done', outcome: 'Contact allowed' })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['the same person on two dates: the newer date wins', {
      [`intake|${D1}`]: list(D1, [row('old', 'Sample, Codeman', { personId: P1 })]), [`intake|${D2}`]: list(D2, [row('new', 'Sample, Codeman', { personId: P1 })]) },
      { save: ['new'], text: [], consent: [], approve: [] }],
    ['declined row is out', { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { declined: true })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['person declined on another date is out (2.1(1))', {
      [`intake|${D1}`]: list(D1, [row('old', 'Sample, Codeman', { personId: P1, declined: true })]), [`intake|${D2}`]: list(D2, [row('new', 'Sample, Codeman', { personId: P1 })]) },
      { save: [], text: [], consent: [], approve: [] }],
    ['person declined in the other mode is out (2.1(1))', {
      [`consent|${D2}`]: list(D2, [row(P1, 'Sample, Codeman', { personId: P1, declined: true, outcome: 'Contact allowed' })]),
      [`intake|${D2}`]: list(D2, [row('new', 'Sample, Codeman', { personId: P1 })]) }, { save: [], text: [], consent: [], approve: [] }],
    ['an old declined done row does not block', {
      [`consent|${D1}`]: list(D1, [row(P1, 'Sample, Codeman', { personId: P1, declined: true, status: 'done' })]),
      [`intake|${D2}`]: list(D2, [row('new', 'Sample, Codeman', { personId: P1 })]) }, { save: ['new'], text: [], consent: [], approve: [] }],
    ['intake needs-you keeps its consent row out', {
      [`intake|${D2}`]: list(D2, [row('i1', 'Codeman, Codeman', { personId: P3, status: 'needs-you', reason: 'Fix the flagged items' })]),
      [`consent|${D2}`]: list(D2, [row(P3, 'Codeman, Codeman', { personId: P3, outcome: 'Contact allowed' })]) }, { save: [], text: [], consent: [], approve: [] }],
  ];
  it.each(cases)('%s', (_n, lists, want) => {
    for (const k of ['save', 'text', 'consent', 'approve'] as const) expect(keys(lists, k)).toEqual(want[k]);
  });

  it('a consent-only person on two dates is picked once, the newer date only (I-1)', () => {
    const lists = { [`consent|${D1}`]: list(D1, [row(P2, 'Dummyton, Dummyton', { outcome: 'Contact allowed' })]),
      [`consent|${D2}`]: list(D2, [row(P2, 'Dummyton, Dummyton', { outcome: 'Contact allowed' })]) };
    for (const k of ['consent', 'approve'] as const) expect(candidates(lists, k, NONE).map((c) => [c.row.key, c.date])).toEqual(k === 'consent' ? [[P2, D2]] : []);
  });
  it('DNC by personId leaves the text out only', () => {
    const lists = { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { personId: P1, hasText: true, actions: sentSave })]) };
    const dnc = dncTest([rosterRow(P1, 'Codeman', 'Sample', 'contact')]);
    expect(keys(lists, 'text', dnc)).toEqual([]);
    expect(keys(lists, 'text')).toEqual(['r1']);
    const ready = { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { personId: P1 })]) };
    expect(keys(ready, 'save', dnc)).toEqual(['r1']);
  });
  it('DNC by title name key with no personId leaves the text out; a sibling pair title counts too', () => {
    const dnc = dncTest([rosterRow('x1', 'Dummyton', 'Sample', 'all')]);
    const one = { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Dummyton', { hasText: true, actions: sentSave })]) };
    const sib = { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Sample, Sample, Dummyton', { hasText: true, actions: sentSave })]) };
    const other = { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Sample', { hasText: true, actions: sentSave })]) };
    expect(keys(one, 'text', dnc)).toEqual([]);
    expect(keys(sib, 'text', dnc)).toEqual([]);
    expect(keys(other, 'text', dnc)).toEqual(['r1']);
    expect(dncTest([rosterRow('x2', 'Sample', 'Sample', 'ok')])(row('r', 'Sample, Sample'))).toBe(false);
  });
});

describe('stepsLeft: one rule for Save all / Text all (25 Dec 2026)', () => {
  it.each(STEPS_LEFT_TABLE)('stepsLeft %s, newest save %s: save %s, text %s', (stepsLeft, s, wantSave, wantText, over) => {
    const lists = { [`intake|${D2}`]: list(D2, [row('r1', 'Sample, Codeman', { hasText: true, stepsLeft, actions: s ? [act('intakeSave', s)] : [], ...over } as Partial<HubRow>)]) };
    expect([keys(lists, 'save'), keys(lists, 'text')]).toEqual([wantSave ? ['r1'] : [], wantText ? ['r1'] : []]);
  });
  const ready = (over: Partial<HubRow> = {}) => row('r1', 'Sample, Codeman', { hasText: true, stepsLeft: false, personId: P1, ...over });
  it.each(['sent', 'unclear', 'pending', 'claimed'])('an intakeText that is %s is never picked again', (st) => {
    expect(keys({ [`intake|${D2}`]: list(D2, [ready({ actions: [act('intakeText', st)] })]) }, 'text')).toEqual([]);
  });
  it('do not contact by id or by name, or declined on another date: not picked', () => {
    const one = { [`intake|${D2}`]: list(D2, [ready()]) };
    expect(keys(one, 'text')).toEqual(['r1']);
    expect(keys(one, 'text', dncTest([rosterRow(P1, 'Other', 'Name', 'contact')]))).toEqual([]);
    expect(keys(one, 'text', dncTest([rosterRow('x', 'Codeman', 'Sample', 'all')]))).toEqual([]);
    expect(keys({ ...one, [`intake|${D1}`]: list(D1, [row('old', 'Sample, Codeman', { personId: P1, declined: true })]) }, 'text')).toEqual([]);
  });
  it('a do-not-contact brother or sister (same parent form, or same parent in another week, declined too) stops the text', () => {
    const dnc = dncTest([rosterRow(P2, 'Dummyton', 'Sample', 'contact')]), sib = (o: Partial<HubRow>) => row('r2', 'Sample, Dummyton', { personId: P2, ...o });
    expect(keys({ [`intake|${D2}`]: list(D2, [ready({ family: 'f1' }), sib({ family: 'f1' })]) }, 'text', dnc)).toEqual([]);
    expect(keys({ [`intake|${D2}`]: list(D2, [ready({ parentId: 'par' })]), [`intake|${D1}`]: list(D1, [sib({ parentId: 'par', status: 'done' })]) }, 'text', dnc)).toEqual([]);
    expect(keys({ [`intake|${D2}`]: list(D2, [ready({ parentId: 'par' })]), [`intake|${D1}`]: list(D1, [sib({ parentId: 'par', declined: true })]) }, 'text', dnc)).toEqual([]);
    expect(keys({ [`intake|${D2}`]: list(D2, [ready({ family: null, parentId: null }), sib({ family: null, parentId: null })]) }, 'text', dnc)).toEqual(['r1']); // no shared id = another family
  });
});

describe('Text all counts a parent once (two week lists)', () => {
  const D3 = '2099-01-01';
  const r = (key: string, o: Partial<HubRow> = {}) => row(key, 'Sample, ' + key, { hasText: true, stepsLeft: false, parentId: 'par', ...o });
  const two = (a: Partial<HubRow>, b: Partial<HubRow> = {}, stale = false) => ({ [`intake|${D2}`]: list(D2, [r('r1', a)]), [`intake|${D3}`]: { ...list(D3, [r('r2', b)]), stale } });
  const texted = (status: string, resultAt: string | null) => ({ ...act('intakeText', status), resultAt } as IntakeActionView);
  it('the newest list that is not over 2 hours old gives the row, so nobody is left behind a stale one', () => {
    expect(keys(two({}), 'text')).toEqual(['r2']);
    expect(keys(two({}, {}, true), 'text')).toEqual(['r1']);
    expect(keys(two({ parentId: 'other' }), 'text')).toEqual(['r1', 'r2']);
    expect(keys(two({ parentId: null }, { parentId: null }), 'text')).toEqual(['r1', 'r2']); // not known: the pick goes by the step key
  });
  it.each(['pending', 'claimed', 'unclear'])('a %s text on the other week stops it', (st) => {
    expect(keys(two({ actions: [texted(st, null)] }), 'text')).toEqual([]);
  });
  it('a sent one stops it until this list is read again: a text still to do after that is a new step', () => {
    const at = Date.parse(list(D3, []).takenAt!);
    expect(keys(two({ actions: [texted('sent', new Date(at + 1000).toISOString())] }), 'text')).toEqual([]);
    expect(keys(two({ actions: [texted('sent', new Date(at - 1000).toISOString())] }), 'text')).toEqual(['r2']);
    expect(keys(two({ actions: [texted('refused', null)] }), 'text')).toEqual(['r2']);
  });
});

describe('needALook', () => {
  it('counts held and unclear intake rows of the date, not waiting, declined, DNC, done or ready', () => {
    const lists = { [`intake|${D2}`]: list(D2, [
      row('a', 'Sample, Codeman', { status: 'needs-you', reason: 'Same person?' }),
      row('b', 'Dummyton, Dummyton', { status: 'needs-you', reason: 'Waiting for replies until Fri 6 pm' }),
      row('c', 'Codeman, Codeman', { actions: [act('intakeSave', 'unclear')] }),
      row('d', 'Sample, Dee', { status: 'needs-you', reason: 'Profile archived', declined: true }),
      row('e', 'Sample, Dummyton', { status: 'needs-you', reason: 'Profile archived', personId: P2 }),
      row('f', 'Sample, Fay', { status: 'done' }),
      row('g', 'Sample, Gus'),
      row('h', 'Sample, Hal', { hasText: true, actions: [act('intakeSave', 'sent')] }),
    ]), [`intake|${D1}`]: list(D1, [row('z', 'Sample, Zed', { status: 'needs-you', reason: 'Profile archived' })]) };
    expect(needALook(lists, D2, dncTest([rosterRow(P2, 'Dummyton', 'Sample', 'contact')]))).toBe(2);
    expect(needALook(lists, D2, NONE)).toBe(3);
    expect(needALook(lists, '2000-01-01', NONE)).toBe(0);
  });
});

describe('gate', () => {
  const step = (key: string, role: string, state = 'todo', over: object = {}) => ({ key, role, state, text: 'Step ' + key, ...over });
  const det = (r: HubRow, detail: unknown, actions: IntakeActionView[] = r.actions, unreadable = false): RowDetail => ({ row: r, detail, unreadable, actions });
  const r1 = row('r1', 'Sample, Codeman', { personId: P1 });
  const plan = { holds: [], steps: [step('s1', 'student'), step('s2', 'parent'), step('complete:parent:1', 'parent', 'todo', { sms: { name: 'Codeman Sample', last3: '123' } })], outcome: '' };
  const L = list(D2, [r1]);

  it('a stale or unread list skips with the over-2-hours label', () => {
    expect(gate(det(r1, plan), list(D2, [r1], { stale: true }), 'save')).toEqual({ skip: { title: 'Sample, Codeman', why: 'over 2 hours old (tap Refresh)' } });
    expect(gate(det(r1, plan), list(D2, [r1], { takenAt: null }), 'text')).toMatchObject({ skip: { why: 'save first' } }); // todo steps come first, as the SPA
    const textOnly = { holds: [], steps: [plan.steps[2]] };
    expect(gate(det(r1, textOnly), list(D2, [r1], { stale: true }), 'text')).toMatchObject({ skip: { why: 'over 2 hours old (tap Refresh)' } });
  });
  it('an open intakeAnswer, an open save and a held row skip', () => {
    expect(gate(det(r1, plan, [act('intakeAnswer', 'pending')]), L, 'save')).toMatchObject({ skip: { why: 'updating plan' } });
    expect(gate(det(r1, plan, [act('intakeSave', 'claimed')]), L, 'save')).toMatchObject({ skip: { why: 'waiting for the console' } });
    const held = row('r1', 'Sample, Codeman', { status: 'needs-you' });
    expect(gate(det(held, { ...plan, holds: [{ text: 'Same person?' }] }), L, 'save')).toMatchObject({ skip: { why: 'need a choice' } });
    expect(gate(det(r1, null), L, 'save')).toMatchObject({ skip: { why: 'nothing to save' } });
    expect(gate(det(r1, null, [], true), L, 'save')).toMatchObject({ skip: { why: 'unreadable: refresh' } });
  });
  it('held only by Waiting for parent form: the student-role steps only', () => {
    const held = row('r1', 'Sample, Codeman', { status: 'needs-you', reason: 'Waiting for parent form' });
    const r = gate(det(held, { ...plan, holds: [{ text: 'Waiting for parent form' }] }), L, 'save') as unknown as { item: { payload: { confirmed: string[] } } };
    expect(r.item.payload.confirmed).toEqual(['s1']);
  });
  it('save payload, consent payload (assume flag), approve outcome and text payload', () => {
    expect(gate(det(r1, plan), L, 'save')).toEqual({ item: { key: 'r1', title: 'Sample, Codeman', outcome: '', assume: false,
      payload: { date: D2, row: 'r1', confirmed: ['s1', 's2'], one: false } } });
    const c1 = row('c1', 'Dummyton, Dummyton', { outcome: 'No reply: assume consent' });
    const cd = { holds: [], steps: [step('k1', 'consent')], outcome: 'No reply: assume consent' };
    expect(gate(det(c1, cd), L, 'consent')).toEqual({ item: { key: 'c1', title: 'Dummyton, Dummyton', outcome: 'No reply: assume consent', assume: true,
      payload: { date: D2, row: 'c1', confirmed: ['k1'] } } });
    expect(gate(det(c1, cd), L, 'approve')).toMatchObject({ item: { outcome: 'Approve to profile' } });
    const sent = [act('intakeSave', 'sent')], t1 = row('r1', 'Sample, Codeman', { hasText: true, actions: sent });
    expect(gate(det(t1, { holds: [], steps: [step('s1', 'student', 'done'), plan.steps[2]] }), L, 'text')).toEqual({ item: { key: 'r1', title: 'Sample, Codeman', outcome: '',
      stepText: 'Step complete:parent:1', sendTo: 'Text Codeman Sample (…123)', payload: { date: D2, row: 'r1', key: 'complete:parent:1' } } });
    expect(gate(det(t1, plan), L, 'text')).toMatchObject({ skip: { why: 'save first' } });
  });
  it('the list says no steps are left but the stored plan has one: save first', () => {
    const t1 = row('r1', 'Sample, Codeman', { hasText: true, stepsLeft: false });
    expect(gate(det(t1, plan), L, 'text')).toMatchObject({ skip: { why: 'save first' } });
  });
  it('a text already sent or unclear in the detail actions is never sent again', () => {
    const t1 = row('r1', 'Sample, Codeman', { hasText: true, actions: [act('intakeSave', 'sent')] }), textOnly = { holds: [], steps: [plan.steps[2]] };
    for (const st of ['sent', 'unclear']) expect(gate(det(t1, textOnly, [act('intakeText', st), act('intakeSave', 'sent')]), L, 'text')).toEqual({ skip: { title: 'Sample, Codeman', why: 'done' } });
    expect(gate(det(t1, textOnly, [act('intakeText', 'refused'), act('intakeSave', 'sent')]), L, 'text')).toHaveProperty('item');
  });
});
