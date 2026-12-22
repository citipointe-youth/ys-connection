// CI-A1 / CI-A2: the door login signs in only on youth nights from 4 pm (server clock, structure.timeZone) and its
// token ends at the next local midnight.
import { describe, it, expect } from 'vitest';
import { makeAuthService } from '../services/auth.service';
import { makeAccountService } from '../services/account.service';
import { InMemoryUserRepository, InMemorySettingsRepository } from '../repositories/in-memory';
import { MINISTRY_CONFIG_DEFAULTS, mergeMinistryConfig } from '../core/ministry-config';
import { hashPassword } from '../utils/crypto';
import type { User } from '../core/entities/user';

const PW = 'correcthorse1';
const T = '2026-01-01T00:00:00.000Z';

async function world(structure: { timeZone?: string; serviceDayOfWeek?: number } = {}) {
  const users = new InMemoryUserRepository(); const settings = new InMemorySettingsRepository();
  await Promise.all([users.init(), settings.init()]);
  await settings.updateSettings({ ministryConfig: mergeMinistryConfig(MINISTRY_CONFIG_DEFAULTS, { structure }) });
  const base = { grade: null, quad: null, status: 'active', passwordHash: await hashPassword(PW), mustChangePassword: false, createdAt: T, updatedAt: T } as const;
  await users.save({ ...base, id: 'u-door', displayName: 'Door', email: 'door', role: 'checkin' } as User);
  await users.save({ ...base, id: 'u-quad', displayName: 'Quad', email: 'quadlogin', role: 'oversight' } as User);
  let at = Date.parse('2026-10-09T08:00:00Z');
  const auth = makeAuthService(users, { userTtlMs: 0, now: () => at, settings });
  return { users, settings, auth, at: (iso: string) => { at = Date.parse(iso); } };
}
// Brisbane is UTC+10, no DST. 2026-10-09 is a Friday (the default service day).
const FRI_6PM = '2026-10-09T08:00:00Z', FRI_359PM = '2026-10-09T05:59:00Z', FRI_4PM = '2026-10-09T06:00:00Z', FRI_2359 = '2026-10-09T13:59:00Z';

describe('CI-A2 sign-in window', () => {
  it('I1: the login reply carries no device ids or sign-in times for the door login', async () => {
    const w = await world();
    w.at(FRI_6PM);
    await w.auth.login({ email: 'door', password: PW, deviceId: 'dev-1234567890' });
    const again = await w.auth.login({ email: 'door', password: PW, deviceId: 'dev-1234567890' });
    expect(again.user).not.toHaveProperty('loginDevices');
    expect(again.user).not.toHaveProperty('loginHistory');
  });

  it('right password: 15:59 refused CHECKIN_CLOSED, 16:00 and 23:59 in; Thursday refused', async () => {
    const w = await world();
    w.at(FRI_359PM);
    await expect(w.auth.login({ email: 'door', password: PW })).rejects.toMatchObject({ code: 'CHECKIN_CLOSED', statusCode: 403, message: 'Check-in opens on youth nights from 4 pm.' });
    w.at(FRI_4PM);
    expect((await w.auth.login({ email: 'door', password: PW })).token).toBeTruthy();
    w.at(FRI_2359);
    expect((await w.auth.login({ email: 'door', password: PW })).token).toBeTruthy();
    w.at('2026-10-08T08:00:00Z'); // Thursday 18:00 local
    await expect(w.auth.login({ email: 'door', password: PW })).rejects.toMatchObject({ code: 'CHECKIN_CLOSED' });
  });
  it('wrong password outside the window: the uniform login error, not CHECKIN_CLOSED', async () => {
    const w = await world();
    w.at('2026-10-08T08:00:00Z');
    const bad = await w.auth.login({ email: 'door', password: 'nope-nope-1' }).catch((e) => e);
    const unknown = await w.auth.login({ email: 'nobody', password: 'nope-nope-1' }).catch((e) => e);
    expect(bad.code).not.toBe('CHECKIN_CLOSED');
    expect([bad.code, bad.message]).toEqual([unknown.code, unknown.message]);
  });
  it('a refused sign-in leaves no login-history row', async () => {
    const w = await world();
    w.at(FRI_359PM);
    await w.auth.login({ email: 'door', password: PW }).catch(() => {});
    expect((await w.users.findById('u-door'))!.loginHistory ?? []).toEqual([]);
  });
  it('uses structure.timeZone and serviceDayOfWeek, not Brisbane: Sydney Sunday night', async () => {
    const w = await world({ timeZone: 'Australia/Sydney', serviceDayOfWeek: 0 });
    w.at('2026-10-04T05:59:00Z'); // Sun 16:59 AEDT (+11, DST began that morning)
    expect((await w.auth.login({ email: 'door', password: PW })).token).toBeTruthy();
    w.at('2026-10-04T04:59:00Z'); // Sun 15:59 AEDT
    await expect(w.auth.login({ email: 'door', password: PW })).rejects.toMatchObject({ code: 'CHECKIN_CLOSED' });
  });
  it('a non-checkin role is unchanged: signs in any time, token lasts 12 h', async () => {
    const w = await world();
    w.at('2026-10-08T03:00:00Z'); // Thursday 13:00 local
    const { token } = await w.auth.login({ email: 'quadlogin', password: PW });
    w.at('2026-10-08T14:59:00Z');
    expect(await w.auth.resolveToken(token)).toBeTruthy();
    w.at('2026-10-08T15:00:01Z');
    expect(await w.auth.resolveToken(token)).toBeNull();
  });
});

describe('CI-A1 midnight expiry', () => {
  it('login at 18:00 local resolves at 23:59 and at 24:00, never after', async () => {
    const w = await world();
    w.at(FRI_6PM);
    const { token } = await w.auth.login({ email: 'door', password: PW });
    w.at(FRI_2359);
    expect((await w.auth.resolveToken(token))?.role).toBe('checkin');
    w.at('2026-10-09T14:00:00Z'); // 24:00 local
    expect(await w.auth.resolveToken(token)).toBeTruthy();
    w.at('2026-10-09T14:00:00.001Z');
    expect(await w.auth.resolveToken(token)).toBeNull();
  });
  it('spring-forward day (Sydney, 23 h): ends at local midnight 13:00Z, not 14:00Z', async () => {
    const w = await world({ timeZone: 'Australia/Sydney', serviceDayOfWeek: 0 });
    w.at('2026-10-04T07:00:00Z'); // Sun 18:00 AEDT
    const { token } = await w.auth.login({ email: 'door', password: PW });
    w.at('2026-10-04T12:59:00Z'); // 23:59 AEDT
    expect(await w.auth.resolveToken(token)).toBeTruthy();
    w.at('2026-10-04T13:00:00.001Z'); // just past 24:00 AEDT
    expect(await w.auth.resolveToken(token)).toBeNull();
  });
  it('fall-back day (Sydney, 25 h): ends at local midnight 14:00Z', async () => {
    const w = await world({ timeZone: 'Australia/Sydney', serviceDayOfWeek: 0 });
    w.at('2026-04-05T08:00:00Z'); // Sun 18:00 AEST (DST ended 03:00 AEDT that morning)
    const { token } = await w.auth.login({ email: 'door', password: PW });
    w.at('2026-04-05T13:59:00Z'); // 23:59 AEST
    expect(await w.auth.resolveToken(token)).toBeTruthy();
    w.at('2026-04-05T14:00:00.001Z');
    expect(await w.auth.resolveToken(token)).toBeNull();
  });
});

describe('Y15 the normal session', () => {
  type W = Awaited<ReturnType<typeof world>>;
  const signIn = async (w: W) => (await w.auth.login({ email: 'quadlogin', password: PW })).token;
  const endsAt = async (w: W, token: string | null, end: string) => {
    w.at(new Date(Date.parse(end) - 1000).toISOString()); expect(await w.auth.resolveToken(token!)).not.toBeNull();
    w.at(new Date(Date.parse(end) + 1000).toISOString()); expect(await w.auth.resolveToken(token!)).toBeNull();
  };
  const ends = async (at: string, end: string, structure = {}) => {
    const w = await world(structure); w.at(at);
    await endsAt(w, await signIn(w), end);
  };
  const FRI_9AM = '2026-10-08T23:00:00Z', FRI_MIDNIGHT = '2026-10-09T14:00:00Z';
  it('Friday 9 am: midnight', () => ends(FRI_9AM, FRI_MIDNIGHT));
  it('Friday 3 pm: 12 h, so 3 am', () => ends('2026-10-09T05:00:00Z', '2026-10-09T17:00:00Z'));
  it('Friday 12:10 am: midnight, the longest session', () => ends('2026-10-08T14:10:00Z', FRI_MIDNIGHT));
  it('Thursday 11:50 pm and Saturday 12:10 am: 12 h', async () => {
    await ends('2026-10-08T13:50:00Z', '2026-10-09T01:50:00Z');
    await ends('2026-10-09T14:10:00Z', '2026-10-10T02:10:00Z');
  });
  it('Tuesday: 12 h', () => ends('2026-10-05T23:00:00Z', '2026-10-06T11:00:00Z'));
  it('another zone and service day', () => ends('2026-10-09T20:00:00Z', '2026-10-10T11:00:00Z', { timeZone: 'Pacific/Auckland', serviceDayOfWeek: 6 })); // Sat 9 am NZDT (+13)
  it('daylight-saving Sundays in Sydney end at the wall-clock midnight (a 23 h and a 25 h day)', async () => {
    const syd = { timeZone: 'Australia/Sydney', serviceDayOfWeek: 0 };
    await ends('2026-10-03T14:10:00Z', '2026-10-04T13:00:00Z', syd); // 00:10 AEST, midnight AEDT
    await ends('2026-04-04T13:10:00Z', '2026-04-05T14:00:00Z', syd); // 00:10 AEDT, midnight AEST
  });
  it('issueTokenFor without ttlMs follows the same rule', async () => {
    const w = await world(); w.at(FRI_9AM);
    await endsAt(w, await w.auth.issueTokenFor('u-quad'), FRI_MIDNIGHT);
    w.at('2026-10-05T23:00:00Z');
    await endsAt(w, await w.auth.issueTokenFor('u-quad'), '2026-10-06T11:00:00Z');
  });
  it('a 60 s preview token on a Friday still ends after 60 s', async () => {
    const w = await world(); w.at(FRI_9AM);
    await endsAt(w, await w.auth.issueTokenFor('u-quad', undefined, 60_000), '2026-10-08T23:01:00Z');
  });
  it('settings.getSettings throwing gives 12 h and the sign-in succeeds', async () => {
    const w = await world(); w.at(FRI_9AM);
    w.settings.getSettings = async () => { throw new Error('unreadable'); };
    await endsAt(w, await signIn(w), '2026-10-09T11:00:00Z');
  });
  it('an account turned off while the settings are read stays off (the sign-in saves the whole row)', async () => {
    const w = await world(); w.at(FRI_9AM);
    const real = w.settings.getSettings.bind(w.settings);
    w.settings.getSettings = async () => {
      await w.users.save({ ...(await w.users.findById('u-quad'))!, status: 'inactive' });
      return real();
    };
    await expect(signIn(w)).rejects.toMatchObject({ statusCode: 401 });
    expect((await w.users.findById('u-quad'))!.status).toBe('inactive');
  });
});

describe('CI-A3 no self password change', () => {
  it.each([false, true])('changeOwnPassword for a checkin actor (mustChangePassword %s) throws SHARED_PASSWORD and changes nothing', async (must) => {
    const w = await world();
    const u = (await w.users.findById('u-door'))!;
    await w.users.save({ ...u, mustChangePassword: must });
    const svc = makeAccountService(w.users, w.settings);
    const actor = { id: 'u-door', role: 'checkin', displayName: 'Door', grade: null, quad: null, mustChangePassword: must } as never;
    await expect(svc.changeOwnPassword(actor, PW, 'brand-new-pass-9')).rejects.toMatchObject({ code: 'SHARED_PASSWORD', statusCode: 403 });
    const after = (await w.users.findById('u-door'))!;
    expect([after.passwordHash, after.mustChangePassword]).toEqual([u.passwordHash, must]);
  });
});
