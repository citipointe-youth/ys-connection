// CI-R7 (server half): a check-in login's New person form carries "<door name> (check-in login)" as the host,
// whatever the body says. A leader's host is untouched.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeNewYouthService } from '../services/new-youth.service';
import * as EF from '../services/elvanto-forms';
import { brisbaneElvanto } from './helpers/brisbane-elvanto';
import { InMemorySettingsRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS } from '../core/ministry-config';
import type { Actor } from '../core/entities/user';

const BRIS = brisbaneElvanto();
const studentHtml = readFileSync(join(__dirname, 'fixtures/elvanto-student-form.html'), 'utf8');
const parentHtml = readFileSync(join(__dirname, 'fixtures/elvanto-parent-form.html'), 'utf8');
const HOST_FIELD = 'submissions[0][forms_custom_field][70d2227e-1a78-47c0-be6d-4fd8ddc12735]';
const DOOR: Actor = { id: 'a-door', role: 'checkin' as never, displayName: 'Sample T (check-in login)', grade: null as never, quad: null as never };
const LEADER: Actor = { id: 'a-leader', role: 'leader' as never, displayName: 'L', grade: null as never, quad: null as never };
const INPUT = {
  host: 'Real Leader', firstName: 'ALEX', lastName: 'sample', dob: '2012-04-03', gender: 'f', grade: '8', school: 'CCC', mobile: '+61 412 345 678',
  address: { street: '1 Test St', suburb: 'Dummyton', state: 'QLD', postcode: '4152' }, allergies: [], conditions: [], medicalNotes: '',
  parentFirst: 'pat', parentLast: 'sample', parentMobile: '0498 765 432',
};
const saved = { student: { ...EF.SUCCESS.student }, parent: { ...EF.SUCCESS.parent } };
beforeEach(() => { EF.SUCCESS.student.marker = 'OK-TEST'; EF.SUCCESS.parent.marker = 'OK-TEST';
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-11T00:00:00Z')); });
afterEach(() => { Object.assign(EF.SUCCESS.student, saved.student); Object.assign(EF.SUCCESS.parent, saved.parent); vi.useRealTimers(); });

async function posted(actor: Actor, input: object) {
  const calls: { method: string; url: string; body: string }[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url), method = init?.method ?? 'GET';
    calls.push({ method, url: u, body: init?.body ? String(init.body) : '' });
    return method === 'GET' ? new Response(u.includes(BRIS.studentFormId) ? studentHtml : parentHtml, { status: 200 }) : new Response('<p>OK-TEST</p>', { status: 200 });
  }) as unknown as typeof fetch;
  const repo = new InMemorySettingsRepository(); await repo.init();
  await repo.updateSettings({ ministryConfig: { ...MINISTRY_CONFIG_DEFAULTS, elvanto: BRIS, modules: { ...MINISTRY_CONFIG_DEFAULTS.modules, newYouthForms: 'on' } } } as never);
  await makeNewYouthService(repo, { fetchFn, live: true }).send(actor, input);
  return new URLSearchParams(calls.find((c) => c.method === 'POST')!.body);
}

describe('CI-R7 server stamps the new-person host', () => {
  it('a checkin actor: body host "Real Leader" is posted as the door name', async () => {
    expect((await posted(DOOR, INPUT)).get(HOST_FIELD)).toBe('Sample T (check-in login)');
  });
  it('a checkin actor with no host in the body still posts the door name', async () => {
    const { host: _h, ...rest } = INPUT;
    expect((await posted(DOOR, rest)).get(HOST_FIELD)).toBe('Sample T (check-in login)');
  });
  it('a leader actor: the host is unchanged', async () => {
    expect((await posted(LEADER, INPUT)).get(HOST_FIELD)).toBe('Real Leader');
  });
});
