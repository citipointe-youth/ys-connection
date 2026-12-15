// L5 T9 (reviewed with T11: who receives a minor's first name by push): the three new person push kinds (L5-design 6.2).
import { describe, it, expect } from 'vitest';
import { InMemoryNoticePushRepository, InMemoryAlertSendRepository } from '../repositories/in-memory/in-memory.repositories';
import { InMemoryNewPersonRepository } from '../repositories/in-memory/new-person.repository';
import { ALWAYS_RUN_KINDS, makeAlertRun } from '../services/alert-run.service';
import { makeNewPersonKinds } from '../services/new-person-alerts';
import { nameKeyHash } from '../services/new-person-rules';
import { makeSyncController } from '../api/controllers/sync.controller';
import { LINK_CONTRACT_VERSION } from '../core/link-contract';
import { FLOW_OVERRIDDEN, type NewPerson } from '../core/entities/new-person';
import { MinistryConfigSchema } from '../core/ministry-config';

const VAPID = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:x@example.com' };
const NOW = new Date('2026-12-04T09:00:00Z'); // Fri 19:00 Brisbane
const ID = '00000000-0000-4000-8000-00000000000a', ID2 = '00000000-0000-4000-8000-00000000000b';
const users = [
  { id: 'u-q', role: 'quad', quad: 'g79' }, { id: 'u-qb', role: 'quad', quad: 'b79' }, { id: 'u-og', role: 'oversight', quad: 'g79' },
  { id: 'u-oall', role: 'oversight', quad: null }, { id: 'u-admin', role: 'admin', quad: null }, { id: 'u-jr', role: 'leader', quad: null, leaderId: 'L1' },
  { id: 'u-jr2', role: 'leader', quad: null, leaderId: 'L2' },
].map((u) => ({ displayName: 'X', status: 'active', ...u }));
const leaders = [{ id: 'L1', active: true, gender: 'female', grades: [7, 8, 9] }, { id: 'L2', active: true, gender: 'female', grades: [7, 8, 9] }];
/** One device per login; the quad device's "I am" is L1, a junior leader's its own leader. */
const subOf = (userId: string, leaderId: string | null) => ({ id: `d-${userId}`, userId, endpoint: `https://push.example.com/${userId}`, p256dh: 'p', auth: 'a',
  createdAt: NOW.toISOString(), leaderId, bdayOn: true, lgremOn: true });
const rec = (o: Partial<NewPerson> = {}): NewPerson => ({ id: ID, firstName: 'Avery', grade: 8, gender: 'female', nameKey: 'k', createdBy: 'u-q',
  createdAt: NOW.toISOString(), sentAt: NOW.toISOString(), personId: null, studentId: null, matchedAt: null, returning: false, nudgedAt: null, ...o });

async function make(o: { notices?: 'on' | 'off'; env?: Record<string, string>; students?: Record<string, string>; dnc?: string[]; roster?: { personId?: string; firstName: string; lastName: string; consent: string }[]; assigned?: Record<string, string>; flow?: Record<string, unknown> } = {}) {
  const subs = new InMemoryNoticePushRepository(), repo = new InMemoryNewPersonRepository();
  for (const u of users) await subs.save(subOf(u.id, u.id === 'u-q' ? 'L1' : (u as { leaderId?: string }).leaderId ?? null));
  const sent: { to: string; payload: Record<string, unknown> }[] = [];
  const run = makeAlertRun({
    subs, users: { findAll: async () => users as never }, leaders: { findAll: async () => leaders as never },
    settings: { getSettings: async () => ({ ministryConfig: { modules: { notices: o.notices ?? 'on' }, structure: { timeZone: 'Australia/Brisbane', gradeLabel: 'Grade' } } }) } as never,
    claims: new InMemoryAlertSendRepository(), env: o.env ?? VAPID, errorLog: { record: async () => {} },
    sender: async (s, body) => { sent.push({ to: s.endpoint.split('/').pop()!, payload: JSON.parse(body as string) }); },
  }, makeNewPersonKinds({ repo, students: { findById: async (id) => (o.students?.[id] ? { firstName: o.students[id] } as never : null) },
    dnc: { ids: async () => new Set(o.dnc ?? []) }, roster: async () => (o.roster ?? []) as never,
    link: { flows: async () => Object.keys(o.assigned ?? {}).map((personId) => ({ personId, flowId: 'f', flowName: 'Test - New People 2026', stepName: 'Step 1 - Follow up', ...o.flow })) as never,
      flowAssignments: async () => Object.entries(o.assigned ?? {}).map(([personId, leaderId]) => ({ flowId: 'f', personId, leaderId })) as never },
    settings: { getSettings: async () => ({ ministryConfig: MinistryConfigSchema.parse({ elvanto: { peopleFlowPrefix: 'Test - New People' } }) }) as never } }));
  const to = () => sent.map((s) => s.to).sort();
  return { run, repo, sent, to };
}
const assignRow = (leaderId: string, o: Record<string, unknown> = {}) => ({ newPersonId: ID, leaderId, how: 'assign' as const, byUser: 'u-oall', byRole: 'oversight',
  createdAt: NOW.toISOString(), letGoAt: null, connectedAt: null, ...o });

describe('L5 T9 newp', () => {
  it('reaches the quad logins and quad oversight of the record\'s quad; admin and all-quad oversight never; junior leaders never', async () => {
    const m = await make();
    await m.repo.upsert(rec());
    expect((await m.run.run(NOW, ['newp'])).newp).toMatchObject({ sent: 2 });
    expect(m.to()).toEqual(['u-og', 'u-q']);
  });

  it('one push per key across two runs', async () => {
    const m = await make();
    await m.repo.upsert(rec());
    await m.run.run(NOW, ['newp']);
    await m.run.run(NOW, ['newp']);
    expect(m.sent).toHaveLength(2);
  });

  it('a changed quad pushes the new quad once and not the old one again', async () => {
    const m = await make();
    await m.repo.upsert(rec());
    await m.run.run(NOW, ['newp']);
    await m.repo.upsert(rec({ gender: 'male' }));
    await m.run.run(NOW, ['newp']);
    expect(m.to()).toEqual(['u-og', 'u-q', 'u-qb']);
  });

  it('push-off and module-off skip', async () => {
    const a = await make({ env: {} }), b = await make({ notices: 'off' });
    for (const m of [a, b]) await m.repo.upsert(rec());
    expect((await a.run.run(NOW, ['newp', 'newp_assign', 'newp_nudge'])).newp).toMatchObject({ skipped: 'push-off', sent: 0 });
    expect((await b.run.run(NOW, ['newp', 'newp_assign', 'newp_nudge'])).newp_assign).toMatchObject({ skipped: 'module-off', sent: 0 });
    expect(a.sent.length + b.sent.length).toBe(0);
  });

  it('payload keys are title, body, tag, screen, id; the body is first name + grade, no surname', async () => {
    const m = await make();
    await m.repo.upsert(rec());
    await m.run.run(NOW, ['newp']);
    const p = m.sent[0]!.payload;
    expect(Object.keys(p).sort()).toEqual(['body', 'id', 'screen', 'tag', 'title']);
    expect(p).toMatchObject({ title: 'New person', body: 'Avery, Grade 8', tag: `newp-${ID}`, screen: 'newp', id: ID });
    expect(p['body']).toMatch(/^[A-Z][a-z]+, \w+ \d+$/);
    expect(JSON.stringify(m.sent)).not.toContain('Sample');
  });

  it('a record matched inside 24 h pushes the student\'s first name', async () => {
    const m = await make({ students: { s1: 'Ava' } });
    await m.repo.upsert(rec({ firstName: null, nameKey: null, studentId: 's1' }));
    await m.run.run(NOW, ['newp']);
    expect(m.sent[0]!.payload['body']).toBe('Ava, Grade 8');
  });

  it('a record with no name anywhere is skipped and not claimed (the next run sends it)', async () => {
    const students: Record<string, string> = {};
    const m = await make({ students });
    await m.repo.upsert(rec({ firstName: null, nameKey: null, studentId: 's1' }));
    await m.run.run(NOW, ['newp']);
    expect(m.sent).toHaveLength(0);
    students['s1'] = 'Ava';
    await m.run.run(NOW, ['newp']);
    expect(m.sent).toHaveLength(2);
  });

  it('a matched Do Not Contact student gets no name by push', async () => {
    const m = await make({ students: { s1: 'Ava' }, dnc: ['s1'] });
    await m.repo.upsert(rec({ firstName: null, nameKey: null, studentId: 's1' }));
    await m.run.run(NOW, ['newp']);
    expect(m.sent).toHaveLength(0);
  });

  it('an unmatched record whose name key a DNC roster row holds (sticky inactive) is not pushed', async () => {
    const m = await make({ roster: [{ firstName: 'Avery', lastName: 'Sample', consent: 'contact' }] });
    await m.repo.upsert(rec({ nameKey: nameKeyHash('Avery', 'Sample') }));
    await m.run.run(NOW, ['newp']);
    expect(m.sent).toHaveLength(0);
  });

  it('a record whose matched roster person is Do Not Contact under another spelling is not pushed', async () => {
    const m = await make({ roster: [{ personId: 'p1', firstName: 'Averie', lastName: 'Sample', consent: 'all' }] });
    await m.repo.upsert(rec({ personId: 'p1', nameKey: nameKeyHash('Avery', 'Sample') }));
    await m.run.run(NOW, ['newp']);
    expect(m.sent).toHaveLength(0);
  });

  it('an expired early record and one older than 24 h are not pushed', async () => {
    const m = await make();
    await m.repo.upsert(rec({ sentAt: null, createdAt: '2026-12-03T09:00:00Z' }));
    await m.repo.upsert(rec({ id: ID2, createdAt: '2026-12-03T08:00:00Z' }));
    await m.run.run(NOW, ['newp']);
    expect(m.sent).toHaveLength(0);
  });
});

describe('L5 T9 newp_assign', () => {
  it('reaches the assigned leader\'s "I am" devices and its junior leader login only', async () => {
    const m = await make();
    await m.repo.upsert(rec());
    await m.repo.saveLeader(assignRow('L1'));
    expect((await m.run.run(NOW, ['newp_assign'])).newp_assign).toMatchObject({ sent: 2 });
    expect(m.to()).toEqual(['u-jr', 'u-q']);
    expect(m.sent[0]!.payload).toMatchObject({ title: 'New person for you', body: 'Avery, Grade 8', tag: `newp-${ID}`, screen: 'newp', id: ID });
    await m.run.run(NOW, ['newp_assign']);
    expect(m.sent).toHaveLength(2);
  });

  it('an accept row, a let-go row and an assign older than 24 h push nothing', async () => {
    const m = await make();
    await m.repo.upsert(rec({ createdAt: '2026-12-01T09:00:00Z' }));
    await m.repo.saveLeader({ ...assignRow('L1'), how: 'accept' });
    await m.repo.saveLeader(assignRow('L2', { letGoAt: NOW.toISOString() }));
    await m.run.run(NOW, ['newp_assign']);
    await m.repo.saveLeader(assignRow('L2', { createdAt: '2026-12-03T08:00:00Z' }));
    await m.run.run(NOW, ['newp_assign']);
    expect(m.sent).toHaveLength(0);
  });
});

describe('L5 T9 newp_nudge', () => {
  const SAT0800 = new Date('2026-12-04T22:00:00Z');
  it('outside 08:00-11:59: window skip; inside: the quad oversight login of that quad only, a count and no name', async () => {
    const m = await make();
    await m.repo.upsert(rec({ nudgedAt: SAT0800.toISOString() }));
    await m.repo.upsert(rec({ id: ID2, nudgedAt: SAT0800.toISOString() }));
    expect((await m.run.run(new Date('2026-12-04T21:59:00Z'), ['newp_nudge'])).newp_nudge).toMatchObject({ skipped: 'window' });
    await m.run.run(SAT0800, ['newp_nudge']);
    await m.run.run(new Date('2026-12-04T23:00:00Z'), ['newp_nudge']);
    expect(m.to()).toEqual(['u-og']);
    expect(m.sent[0]!.payload).toEqual({ title: 'New people', body: '2 were not connected last night.', tag: 'newp-nudge', screen: 'newp' });
  });
});

describe('L5 T9 run list', () => {
  it('the three kinds are in ALWAYS_RUN_KINDS', () => {
    expect(ALWAYS_RUN_KINDS).toEqual(expect.arrayContaining(['newp', 'newp_assign', 'newp_nudge']));
  });

  it('F-05: POST /sync/alerts (sync token) after an assign sends one newp_assign push per device', async () => {
    const m = await make();
    const t = new Date().toISOString(); // the controller runs at the real now
    await m.repo.upsert(rec({ createdAt: t, sentAt: t }));
    await m.repo.saveLeader(assignRow('L2', { createdAt: t }));
    const ctl = makeSyncController({ sync: { housekeep: async () => {} } as never, reconcile: {} as never, nightSummary: {} as never, autoRun: { tick: async () => {}, promptHold: async () => "pass" as const }, alerts: m.run });
    const out = await ctl.alerts({ body: { contractVersion: LINK_CONTRACT_VERSION, consoleId: '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a' } } as never) as Record<string, { sent: number }>;
    expect(out['newp_assign']).toMatchObject({ sent: 1 });
    expect(m.sent.filter((s) => s.payload['title'] === 'New person for you').map((s) => s.to)).toEqual(['u-jr2']);
  });
});

describe('L5 fixer IA-114', () => {
  it('an early record is pushed with the grade only (no first name before the Send and its DNC check)', async () => {
    const m = await make();
    await m.repo.upsert(rec({ sentAt: null, nameKey: null }));
    await m.run.run(NOW, ['newp']);
    expect(m.sent.map((s) => s.payload.body)).toEqual(['Grade 8', 'Grade 8']);
  });
});

describe('End of night: newp_follow', () => {
  const BNE = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00+10:00`);
  const NEXT = '2026-12-11'; // the record is Friday 4 Dec
  const picked = (o: Record<string, unknown> = {}) => ({ ...assignRow('L1'), how: 'pick' as const, flowAt: BNE(NEXT, '09:10').toISOString(), ...o });
  const go = async (o: Parameters<typeof make>[0] = {}, row = picked(), r = rec({ personId: 'p1' })) => {
    const assigned: Record<string, string> = o.assigned ?? { p1: 'L1' };
    const m = await make({ ...o, assigned });
    await m.repo.upsert(r); await m.repo.saveLeader(row);
    const at = async (ymd: string, hm: string) => { const n = m.sent.length; await m.run.run(BNE(ymd, hm), ['newp_follow']); return m.sent.slice(n).map((s) => s.to).sort(); };
    return { ...m, at, assigned };
  };
  it('opens at the Friday cut-off, reaches that leader\'s phones only, and goes out once', async () => {
    const m = await go();
    expect(await m.at(NEXT, '08:59')).toEqual([]);
    expect(await m.at(NEXT, '09:00')).toEqual(['u-jr', 'u-q']);
    expect(m.sent[0]!.payload).toMatchObject({ title: 'New person to follow up', body: 'Avery, Grade 8', screen: 'home' });
    expect(await m.at(NEXT, '09:15')).toEqual([]);
    expect(await m.at('2026-12-12', '10:00')).toEqual([]);
  });
  it('a late move: up to 20:59 that day, else from 09:00 the next', async () => {
    expect(await (await go()).at(NEXT, '20:59')).toHaveLength(2);
    const m = await go();
    expect(await m.at(NEXT, '21:00')).toEqual([]);
    expect(await m.at('2026-12-12', '09:00')).toHaveLength(2);
  });
  it('never before the next Friday, and never before the pick reached the flow', async () => {
    expect(await (await go()).at('2026-12-10', '10:00')).toEqual([]);
    expect(await (await go({}, picked({ flowAt: null }))).at(NEXT, '10:00')).toEqual([]);
  });
  it('changed before the push: the new leader gets it, the first one never', async () => {
    const m = await go();
    m.assigned['p1'] = 'L2';
    expect(await m.at(NEXT, '09:00')).toEqual(['u-jr2']);
    m.assigned['p1'] = 'L1';
    expect(await m.at(NEXT, '09:15')).toEqual([]);
  });
  it('a pick overridden by hand still counts as carried: whoever holds the row is told', async () => {
    const m = await go({ assigned: { p1: 'L2' } }, picked({ flowAt: FLOW_OVERRIDDEN }));
    expect(await m.at(NEXT, '09:00')).toEqual(['u-jr2']);
  });
  it('none for a do-not-contact person, a cleared pick, nobody assigned, or a claim', async () => {
    expect(await (await go({ dnc: ['s1'], students: { s1: 'Avery' } }, picked(), rec({ personId: 'p1', studentId: 's1' }))).at(NEXT, '10:00')).toEqual([]);
    expect(await (await go({ roster: [{ firstName: 'Avery', lastName: 'Sample', consent: 'all' }] }, picked(), rec({ personId: 'p1', nameKey: nameKeyHash('Avery', 'Sample') }))).at(NEXT, '10:00')).toEqual([]);
    expect(await (await go({}, picked({ letGoAt: NOW.toISOString() }))).at(NEXT, '10:00')).toEqual([]);
    expect(await (await go({ assigned: {} })).at(NEXT, '10:00')).toEqual([]);
    expect(await (await go({}, { ...picked(), how: 'assign' as never })).at(NEXT, '10:00')).toEqual([]);
  });
  it('none once the matched person or their flow row is do-not-contact, whatever their name is now, nor back on the consent step', async () => {
    expect(await (await go({ roster: [{ personId: 'p1', firstName: 'Avie', lastName: 'Codeman', consent: 'contact' }] })).at(NEXT, '10:00')).toEqual([]);
    expect(await (await go({ flow: { consent: 'all' } })).at(NEXT, '10:00')).toEqual([]);
    expect(await (await go({ flow: { stepName: 'Step 0 - Parent consent' } })).at(NEXT, '10:00')).toEqual([]);
  });
  it('two forms for one person: one push, whichever pick reached the flow first', async () => {
    const m = await go({ students: { s1: 'Avery' } }, picked({ flowAt: null }));
    await m.repo.patch(ID, { studentId: 's1' }); // one unmatched record per person
    await m.repo.upsert(rec({ id: ID2, personId: 'p1' })); await m.repo.saveLeader(picked({ newPersonId: ID2, leaderId: 'L2' }) as never);
    expect(await m.at(NEXT, '09:00')).toEqual(['u-jr', 'u-q']);
    await m.repo.patchLeader(ID, 'L1', { flowAt: NOW.toISOString() });
    expect(await m.at(NEXT, '09:15')).toEqual([]);
  });
  it('two live picks on one record (a crash): the newest one decides', async () => {
    const m = await go({}, picked());
    await m.repo.saveLeader(picked({ leaderId: 'L2', createdAt: new Date(NOW.getTime() + 60_000).toISOString(), flowAt: null }) as never);
    expect(await m.at(NEXT, '09:00')).toEqual([]);
  });
});
