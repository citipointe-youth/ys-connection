// Rev 28 SPA (inactive consent buttons, 2026-12-03), Task 4: the services line and the choice buttons on a consent row, the confirm,
// and the one consentChoice post. Plus the three Feature B buttons. Synthetic names only.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadIndexHtml, loadFns } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const STAGES = HTML.match(/^const HUB_STAGES = .*$/m)![0];
const CONSTS = [HTML.match(/^const HUB_CHOICE = [\s\S]*?^};$/m)![0], HTML.match(/^const HUB_INACT = .*$/m)![0], HTML.match(/^const HUB_LEFT_VISITOR = .*$/m)![0], HTML.match(/^const HUB_DEFAULT = .*$/m)![0]].join('\n');
const NAMES = ['esc', '_hubFold', '_hubAddDays', '_hubFriday', '_hubStage', '_hubStray', '_hubTextNext', '_hubReasons', '_hubNext', '_hubFamilies', '_hubModel',
  '_ikAct', '_ikOpenAct', '_ikChip', '_ikReasons', '_ikAnd', '_ikFormName', 'tidyName', '_ikFixText', '_hubChip', '_hubFamRow', '_icJs', '_hubDeclBtn',
  '_hubSaveTag', '_hubChoicePending', '_hubChoicesFor', '_hubChoiceOn', '_hubChoiceBtns', '_hubSvcLine', '_hubChoiceAsk', '_hubChoiceGo', '_hubMarkRow'];
const P = (n: number) => `9e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DATE = '2026-11-27';
const HELD = 'Profile is Inactive: leave it, or pick Visitor, Leave inactive but update or Church member';
const row = (o: any = {}) => ({ key: P(1), status: 'needs-you', title: 'Ava Sample', reason: HELD, outcome: '', hasText: false, personId: P(1), family: null, actions: [], declined: false, svc6m: 2, ...o });
const CUT = (y: string) => Date.parse(y + 'T06:30:00+10:00');

function env(o: { caps?: any; detail?: any; post?: (b: any) => any } = {}) {
  const calls = { posts: [] as any[], toasts: [] as string[], modals: [] as string[], opened: [] as any[], draws: 0 };
  (globalThis as any).__d = { calls, post: o.post, detail: o.detail ?? { detail: { consent: null, consentNote: '' } }, caps: o.caps === undefined ? { consentChoice: 'live' } : o.caps };
  const F = loadFns(NAMES, `${STAGES}\n${CONSTS}
    const __d = globalThis.__d; const __I = { decl: {}, mk: {}, fixes: {} }; const _ik = () => __I; const _ikSt = () => ({ console: { capabilities: __d.caps } });
    const _lkDay = (x) => x; const icS = () => ''; const _ikDraw = () => { __d.calls.draws++; }; const _hubLoad = () => {};
    const toast = (m) => __d.calls.toasts.push(m); const _lkUuid = () => 'id-' + (__d.calls.posts.length + 1); const _ikQFind = () => null;
    const modal = (h) => __d.calls.modals.push(h); const closeModal = () => {}; const _hubOpen = (fi, ci) => __d.calls.opened.push([fi, ci]);
    const _ikOutcome = (rs, id) => (rs || []).find((r) => r.id === id) || null;
    const _ikPost = (items) => { __d.calls.posts.push(items); return Promise.resolve(__d.post ? __d.post(items) : items.map((i) => ({ kind: 'action', id: i.id, outcome: 'saved' }))); };
    const API = { fresh: () => Promise.resolve(__d.detail) };`,
    ['_hubModel', '_hubFamRow', '_hubDeclBtn', '_hubChoiceBtns', '_hubChoiceAsk', '_hubChoiceGo', '_hubMarkRow', '_ik']);
  return { F, calls };
}
const card = (F: any, cons: any, intake: any = null) => {
  const lists: any = { ['consent|' + DATE]: { date: DATE, rows: cons ? [cons] : [] } };
  if (intake) lists['intake|' + DATE] = { date: DATE, rows: [intake] };
  const M = F._hubModel({ lists, flows: [], mis: [] }, 0, CUT, {}, {});
  return F._hubFamRow(M.fams[0], 0);
};
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe('Inactive-held consent row', () => {
  it('shows the services line and Visitor | Leave inactive but update | Church member | Decline last', () => {
    const { F } = env();
    const html = card(F, row());
    expect(html).toContain('2 services in 6 months');
    expect(buttons(html)).toEqual(['Visitor', 'Leave inactive but update', 'Church member', 'Decline']);
  });
  it('1 is singular; null reads Services: not known', () => {
    const { F } = env();
    expect(card(F, row({ svc6m: 1 }))).toContain('1 service in 6 months');
    expect(card(F, row({ svc6m: null }))).toContain('Services: not known');
  });
  it('the buttons carry aria-labels that name the student', () => {
    const { F } = env();
    const html = card(F, row());
    for (const w of ['Move Ava Sample to Visitors', 'Leave inactive but update: Ava Sample', 'Move Ava Sample to Church Members']) expect(html).toContain(`aria-label="${w}"`);
  });
  it('capability off (or missing): only Decline shows', () => {
    for (const caps of [{ consentChoice: 'off' }, {}, null]) {
      const { F } = env({ caps });
      expect(buttons(card(F, row()))).toEqual(['Decline']);
    }
  });
  it('a row with another hold has no services line and no choice button', () => {
    const { F } = env();
    const html = card(F, row({ reason: 'Check the match', svc6m: undefined }));
    expect(html).not.toMatch(/services in 6 months|Services: not known/);
    expect(buttons(html)).toEqual(['Decline']);
  });
  it('"Left as Visitor, tap again" is the state line, with no Decline and no choice button', () => {
    const { F } = env();
    const html = card(F, row({ status: 'ready', reason: '', outcome: 'Left as Visitor, tap again', svc6m: undefined }));
    expect(html).toContain('Left as Visitor, tap again');
    expect(buttons(html)).toEqual([]);
  });
});

describe('3 Dec follow-up: the Leave-inactive default row (Ready, no hold)', () => {
  const dflt = (o: any = {}) => row({ status: 'ready', reason: 'Stays Inactive after the save', outcome: 'Contact allowed', ...o });
  it('names the default, shows the services, and offers Visitor | Church member | Decline as overrides', () => {
    const { F } = env();
    const html = card(F, dflt());
    expect(html).toContain('Stays Inactive after the save');
    expect(html).toContain('2 services in 6 months');
    expect(buttons(html)).toEqual(['Visitor', 'Church member', 'Decline']);
  });
  it('review M5: no svc6m key still names the default; null reads Services: not known', () => {
    const { F } = env();
    const html = card(F, dflt({ svc6m: undefined }));
    expect(html).toContain('Stays Inactive after the save');
    expect(html).not.toContain('services in 6 months');
    expect(card(F, dflt({ svc6m: null }))).toContain('Stays Inactive after the save · Services: not known');
  });
  it('0 services reads "0 services in 6 months"', () => {
    const { F } = env();
    expect(card(F, dflt({ svc6m: 0 }))).toContain('0 services in 6 months');
  });
  it('a choice already open: no override buttons', () => {
    const { F } = env();
    expect(buttons(card(F, dflt({ actions: [{ id: 'a', type: 'consentChoice', status: 'pending', createdAt: '2026-12-03T00:00:00Z' }] })))).toEqual([]);
  });
});

describe('compact tiles (3 Dec follow-up)', () => {
  it('the hub action row uses the compact class, and the CSS keeps >= 32 px and a focus ring', () => {
    const { F } = env();
    expect(card(F, row())).toContain('class="hub-acts"');
    const css = HTML.match(/^\.hub-acts \.btn-sm\{[^}]*\}/m)![0];
    expect(css).toMatch(/min-height:32px/);
    // L3 DS-B7: one shared focus-ring rule lists .btn.
    expect(HTML).toMatch(/\.btn:focus-visible[^{]*\{outline:2px/);
  });
});

describe('the confirm and the post', () => {
  it('names the result for each of the three buttons', async () => {
    const { F, calls } = env();
    for (const [choice, title] of [['visitor', 'Move to Visitors and record consent?'], ['keepInactive', 'Move to Visitors, record consent, then back to Inactive?'], ['churchMember', 'Move to Church Members and record consent?']]) {
      await F._hubChoiceAsk(DATE, P(1), 'Ava Sample', choice);
      expect(calls.modals.at(-1), choice).toContain(title);
    }
    expect(calls.posts).toHaveLength(0); // nothing is sent before the confirm
  });
  it('says consent is assumed when the row has no consent and no note, and recorded from the form when it has', async () => {
    const none = env();
    await none.F._hubChoiceAsk(DATE, P(1), 'Ava Sample', 'visitor');
    expect(none.calls.modals[0]).toMatch(/No reply: consent is assumed/);
    const form = env({ detail: { detail: { consent: { ymd: '2026-11-20', contact: true, total: '' }, consentNote: '' } } });
    await form.F._hubChoiceAsk(DATE, P(1), 'Ava Sample', 'visitor');
    expect(form.calls.modals[0]).toMatch(/recorded from the form/);
    const note = env({ detail: { detail: { consent: null, consentNote: 'Replied by text' } } });
    await note.F._hubChoiceAsk(DATE, P(1), 'Ava Sample', 'visitor');
    expect(note.calls.modals[0]).toMatch(/recorded from the form/);
  });
  it('confirming posts one consentChoice {date, row, choice}; a double tap posts one', async () => {
    const { F, calls } = env();
    await F._hubChoiceAsk(DATE, P(1), 'Ava Sample', 'keepInactive');
    await Promise.all([F._hubChoiceGo(), F._hubChoiceGo()]);
    expect(calls.posts).toHaveLength(1);
    expect(calls.posts[0]).toHaveLength(1);
    expect(calls.posts[0][0]).toMatchObject({ type: 'consentChoice', payload: { date: DATE, row: P(1), choice: 'keepInactive' } });
    expect(Object.keys(calls.posts[0][0].payload).sort()).toEqual(['choice', 'date', 'row']);
  });
  it('a duplicate answer (an earlier choice is still open) is not reported as sent', async () => {
    const { F, calls } = env({ post: (items: any[]) => items.map((i) => ({ kind: 'action', id: i.id, outcome: 'duplicate', existingId: 'x' })) });
    await F._hubChoiceAsk(DATE, P(1), 'Ava Sample', 'churchMember');
    await F._hubChoiceGo();
    expect(calls.toasts.at(-1)).toMatch(/already being saved/);
    expect(calls.toasts.at(-1)).not.toMatch(/Sent/);
  });
  it('a refused post says why and does not mark the row declined', async () => {
    const { F, calls } = env({ post: (items: any[]) => items.map((i) => ({ kind: 'action', id: i.id, outcome: 'refused', message: 'Refresh first.' })) });
    await F._hubChoiceAsk(DATE, P(1), 'Ava Sample', 'visitor');
    await F._hubChoiceGo();
    expect(calls.toasts.at(-1)).toBe('Refresh first.');
    expect(F._ik().decl).toEqual({});
  });
});

describe('an open choice', () => {
  const open = (status: string, type = 'consentChoice') => [{ id: 'a1', type, status, createdAt: '2026-12-03T00:00:00.000Z' }];
  it('while a consentChoice is pending or claimed the card reads Saving your choice, with no choice buttons and no Decline; a finished one shows them again', () => {
    const { F } = env();
    for (const status of ['pending', 'claimed']) {
      const html = card(F, row({ actions: open(status) }));
      expect(buttons(html), status).toEqual([]);
      expect(html).toContain('Saving your choice');
      expect(html).not.toContain('Profile is Inactive');
    }
    for (const status of ['sent', 'refused', 'cancelled']) expect(buttons(card(F, row({ actions: open(status) }))), status).toEqual(['Visitor', 'Leave inactive but update', 'Church member', 'Decline']);
  });
  it('another open type (a Save) does not hide them', () => {
    const { F } = env();
    expect(buttons(card(F, row({ actions: open('pending', 'consentSave') })))).toContain('Visitor');
  });
});

describe('Feature B buttons', () => {
  it('"No parent form yet": Pick parent form opens the family (no post); capability off hides it', () => {
    const { F, calls } = env();
    const ir = { key: P(1), status: 'needs-you', title: 'Ava Sample', reason: 'Waiting for parent form', outcome: '', hasText: false, personId: P(1), family: null, actions: [], declined: false };
    const html = card(F, null, ir);
    expect(buttons(html)).toContain('Pick parent form');
    expect(html).toContain('aria-label="Pick parent form for Ava Sample"');
    expect(html).toMatch(/_hubOpen\(0,\s?0\)/);
    expect(calls.posts).toHaveLength(0);
    expect(buttons(card(env({ caps: {} }).F, null, ir))).not.toContain('Pick parent form');
  });
  it('"Not found in consent step": Add to New People step 0 asks, then posts addToStep0', async () => {
    const { F, calls } = env();
    const html = card(F, row({ reason: 'Not found in consent step', svc6m: undefined }));
    expect(buttons(html)).toEqual(['Add to New People step 0', 'Decline']);
    await F._hubChoiceAsk(DATE, P(1), 'Ava Sample', 'addToStep0');
    expect(calls.modals[0]).toContain('Add to New People step 0?');
    await F._hubChoiceGo();
    expect(calls.posts[0][0]).toMatchObject({ type: 'consentChoice', payload: { date: DATE, row: P(1), choice: 'addToStep0' } });
  });
  it('"Parent texted? No dated record": Parent was texted: assume consent, on that hold only, with a confirm, then posts assume', async () => {
    const { F, calls } = env();
    const html = card(F, row({ reason: 'Parent texted? No dated record. Check in Elvanto', svc6m: undefined }));
    expect(buttons(html)).toEqual(['Parent was texted: assume consent', 'Decline']);
    expect(buttons(card(F, row({ reason: 'Parent texted late (20/11/2026)? Check in Elvanto', svc6m: undefined })))).toEqual(['Decline']);
    await F._hubChoiceAsk(DATE, P(1), 'Ava Sample', 'assume');
    expect(calls.posts).toHaveLength(0);
    expect(calls.modals[0]).toContain('Assume consent for Ava Sample?');
    await F._hubChoiceGo();
    expect(calls.posts[0][0]).toMatchObject({ type: 'consentChoice', payload: { date: DATE, row: P(1), choice: 'assume' } });
  });
  it('capability off: none of the three shows', () => {
    const { F } = env({ caps: {} });
    for (const reason of ['Not found in consent step', 'Parent texted? No dated record. Check in Elvanto']) expect(buttons(card(F, row({ reason, svc6m: undefined })))).toEqual(['Decline']);
  });
});

describe('words and the kept queue', () => {
  it('_lkVerb and the kept-queue slot know consentChoice', () => {
    expect(HTML).toMatch(/consentChoice: 'Consent choice'/);
    expect(HTML).toMatch(/_ikQSlot[\s\S]{0,200}'consentChoice'/);
  });
});

describe('hold wording and the student-sheet consent line', () => {
  it('the Inactive hold sentence uses the button names exactly (the shared rev 28 fixture)', () => {
    const fx = readFileSync(join(__dirname, 'fixtures', 'elvanto-link', 'push-consent-rev28.json'), 'utf8');
    for (const name of ['Visitor', 'Leave inactive but update', 'Church member']) { expect(fx).toContain(name); expect(CONSTS).toContain(`['${name}'`); }
  });
  const line = (c: any) => loadFns(['esc', 'fmtDay', 'consentLine'], '')['consentLine']({ consentStatus: c });
  it('shows the consent status with its as-of day', () => {
    const asOf = '2026-12-03T02:00:00.000Z';
    expect(line({ state: 'on-file', consentOn: '2025-03-12', notReceivedOn: null, asOf, stale: false })).toMatch(/Consent: on file [A-Z][a-z]{2} 12 Mar 2025, as of [A-Z][a-z]{2} 3 Dec/);
    expect(line({ state: 'not-received', consentOn: null, notReceivedOn: '2025-04-01', asOf, stale: false })).toContain('Consent: not received (marked Tue 1 Apr 2025)');
    expect(line({ state: 'none', consentOn: null, notReceivedOn: null, asOf, stale: true })).toMatch(/none on file, as of [A-Z][a-z]{2} 3 Dec \(may be out of date\)/);
    expect(line({ state: 'unknown', consentOn: null, notReceivedOn: null, asOf, stale: false })).toContain('Consent: not known');
  });
  it('shows nothing when there is no roster row (no asOf) or no status', () => {
    expect(line({ state: 'unknown', consentOn: null, notReceivedOn: null, asOf: null, stale: false })).toBe('');
    expect(loadFns(['esc', 'fmtDay', 'consentLine'], '')['consentLine']({})).toBe('');
  });
  it('the student sheet places the line under the chips', () => {
    expect(HTML).toMatch(/Born \$\{fmtBday\(s\.dateOfBirth\)\}[\s\S]{0,120}\$\{consentLine\(s\)\}/);
  });
});
