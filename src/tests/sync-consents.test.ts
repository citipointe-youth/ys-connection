// LINK_REV 34 (24 Dec 2026): POST /sync/consents, the contact state YS shows for each linked student, for the end-of-year audit's
// Consent match. Ids and states only. Fictional names.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { makeDnc } from '../services/dnc';
import { buildContainer } from '../container';
import { createApp } from '../api/http/express-adapter';
import { buildRoutes } from '../api/http/router';
import { ConsentsResponse } from '../core/link-contract';

const row = (personId: string, studentId: string | null, x: object = {}) => ({ personId, firstName: 'Pat', lastName: personId, gender: 'female', grade: 9, kind: 'student', active: true,
  studentId, match: studentId ? 'auto' : 'none', updatedAt: '2026-12-24T00:00:00.000Z', consent: 'unknown', consentOn: null, notReceivedOn: null, ...x });
const stu = (id: string, lastName: string, x: object = {}) => ({ id, firstName: 'Pat', lastName, gender: 'female', grade: 9, svcAttended: 0, grpAttended: 0, prevSvcAttended: 0, prevGrpAttended: 0, ...x });

describe('dnc.linkedStates', () => {
  it('gives each linked student its shown state and counts the unlinked, no names', async () => {
    const dnc = makeDnc({
      link: { roster: async () => [row('p1', 's1', { consent: 'ok', consentOn: '2026-02-01', notReceivedOn: '2026-01-01' }), row('p2', 's2', { notReceivedOn: '2026-01-01' }),
        row('p3', 's3', { consent: 'contact', notReceivedOn: '2026-01-01' }), row('p4', 's4', { active: false }), row('p5', null), row('p6', 'gone', { consent: 'all' }),
        row('p7', null, { kind: 'leader' }), row('p8', null, { kind: 'leader', active: false }), row('p9', null, { match: 'ignored' }), row('p10', 's6', { kind: 'leader' })] } as never,
      students: { findAll: async () => [stu('s1', 'A'), stu('s2', 'B'), stu('s3', 'C'), stu('s4', 'D'), stu('s5', 'E', { prevGrpAttended: 1 }), stu('s6', 'F')] } as never });
    const r = await dnc.linkedStates();
    expect(r).toEqual({ people: [{ personId: 'p1', state: 'ok' }, { personId: 'p2', state: 'assumed' }, { personId: 'p3', state: 'dnc' }, { personId: 'p4', state: 'unmarked' }, { personId: 'p6', state: 'dnc' }, { personId: 'p10', state: 'unmarked' }],
      unlinked: { attended: 1, other: 0 }, notLinked: [{ personId: 'p7', why: 'leader' }, { personId: 'p9', why: 'notInYs' }], dncOnly: [] }); // p6: graduated, still linked; p5: Unmatched, so no reason
  });
  it('rev 37 dncOnly: every do not contact roster person with no YS student, by id only; the other lists do not change', async () => {
    const roster = [row('d1', null, { consent: 'contact' }), row('d2', null, { consent: 'all' }), row('d3', null, { consent: 'all', active: false }), row('d4', null, { consent: 'contact', match: 'ignored' }),
      row('d5', null, { consent: 'contact', match: 'ambiguous' }), row('d6', null, { consent: 'all', kind: 'leader' }), row('n1', null, { consent: 'ok' }), row('n2', null), row('n3', 's1', { consent: 'all' })];
    const r = await makeDnc({ link: { roster: async () => roster } as never, students: { findAll: async () => [stu('s1', 'A')] } as never }).linkedStates();
    expect(r.dncOnly).toEqual(['d1', 'd2', 'd3', 'd4', 'd5', 'd6']);
    expect(r.people).toEqual([{ personId: 'n3', state: 'dnc' }]);
    expect(r.notLinked).toEqual([{ personId: 'd4', why: 'notInYs' }, { personId: 'd6', why: 'leader' }]);
  });
});

describe('POST /sync/consents', () => {
  const TOKEN = 'Sy' + 'n4'.repeat(20), CID = '8f5a1c2e-0000-4000-8000-000000000001', saved = process.env['LINK_SYNC_TOKEN'];
  let server: Server, base = '';
  const post = (body: unknown, token: string | null = TOKEN) => fetch(base + '/sync/consents', { method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  beforeAll(async () => {
    process.env['LINK_SYNC_TOKEN'] = TOKEN;
    const c = await buildContainer();
    server = createApp(buildRoutes(c.services), c.services.auth).listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); if (saved === undefined) delete process.env['LINK_SYNC_TOKEN']; else process.env['LINK_SYNC_TOKEN'] = saved; });
  it('needs the sync token, a good body and the contract version', async () => {
    expect((await post({ contractVersion: 1, consoleId: CID }, null)).status).toBe(401);
    expect((await post({ contractVersion: 1, consoleId: 'x' })).status).toBe(400);
    expect((await post({ contractVersion: 2, consoleId: CID })).status).toBe(409);
  });
  it('replies with ids, states and counts only', async () => {
    const r = await post({ contractVersion: 1, consoleId: CID });
    expect(r.status).toBe(200);
    const b = await r.json() as { people: object[]; unlinked: { attended: number; other: number } };
    expect(ConsentsResponse.safeParse(b).success).toBe(true);
    expect(Object.keys(b).sort()).toEqual(['dncOnly', 'notLinked', 'people', 'unlinked']); // dncOnly always, even empty: a missing one means "not read"
    expect((b as { dncOnly?: unknown }).dncOnly).toEqual([]);
    for (const p of b.people) expect(Object.keys(p).sort()).toEqual(['personId', 'state']);
  });
});
