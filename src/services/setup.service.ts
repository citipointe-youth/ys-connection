import { createHash, timingSafeEqual } from 'node:crypto';
import type { IUserRepository, ISettingsRepository } from '../repositories/interfaces/entity-repositories';
import { mergeMinistryConfig } from '../core/ministry-config';
import type { Actor, User, SafeUser } from '../core/entities/user';
import { type AuthService, sessionSecretConfigured, toSafeUser } from './auth.service';
import { CreateUserSchema } from './account.service';
import { can } from './access-control';
import { hashPassword, verifyPassword } from '../utils/crypto';
import { generateId } from '../utils/id';
import { isEncryptionKeyValid } from '../utils/field-crypto';
import { LATEST_MIGRATION } from '../core/schema-version';
import { googleConfigStatus, googleStatusText } from './routing/google-config';
import { readLinkSyncToken } from '../config/env';
import { peopleFlowName, brisbaneToday } from './link-rules';
import { BadRequestError, ConflictError, ForbiddenError, UnauthorizedError } from '../core/errors/app-error';

export interface SetupCheck {
  id: string; label: string; state: 'ok' | 'fix' | 'optional';
  fix?: string; generate?: 'hex32' | 'base64key' | 'setupCode'; link?: string;
  linkLabel?: string; // L9 Y1 (SU-Q8): the words on the row's link
}
export interface SetupStatus { needsAdmin: boolean; checks: SetupCheck[] }
export interface SetupService {
  needsAdmin(): Promise<boolean>;
  status(actor: Actor | null, requestOrigin: string | undefined): Promise<SetupStatus>;
  createFirstAdmin(input: unknown): Promise<{ token: string; user: SafeUser }>;
}

const GUIDE_GOOGLE = 'https://github.com/citipointe-youth/ys-connection/blob/master/docs/GOOGLE-SETUP.md';
const norm = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();
const digest = (s: string) => createHash('sha256').update(s).digest();
export function codeMatches(input: string, expected: string): boolean {
  return timingSafeEqual(digest(norm(input)), digest(norm(expected)));
}
const normOrigin = (s: string) => s.trim().replace(/\/+$/, '').toLowerCase();

// A read that gives up after 3 s (like probeDb), so the Database fix row always comes back.
function within3s<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), 3000); })])
    .finally(() => clearTimeout(timer));
}
// F5 (2026-10-22): the password the old seed gave every account. Operator ruling: no forced change at sign-in;
// the admin sees which accounts still use it (System check + Needs attention) and resets them by hand.
// Only flagged accounts (the seeded ones) are checked, on the server; the answer per hash is cached, as bcrypt is slow.
export const LEGACY_SEED_PASSWORD = 'demo1234';
const seedPwCache = new Map<string, Promise<boolean>>();
async function onSeedPassword(u: User): Promise<boolean> {
  if (!u.mustChangePassword || !u.passwordHash) return false;
  let p = seedPwCache.get(u.passwordHash);
  if (!p) { p = verifyPassword(LEGACY_SEED_PASSWORD, u.passwordHash).catch(() => false); seedPwCache.set(u.passwordHash, p); }
  return p;
}
// L9 Y2 (SU-B7): the fix lines name the console's setup block first (one instruction set with the console), then Generate.
const LINK_TOKEN_FIX = "In Vercel, add LINK_SYNC_TOKEN (Production): the value from the console's setup block. Then redeploy. If it is lost, type a new one of 32+ characters in both places: here in Vercel, and in the console's YS link token row.";
const blockFix = (name: string) => `In Vercel, add ${name}: the value from the console's setup block, or select Generate, then Copy. Then redeploy.`;

export function makeSetupService(deps: {
  users: IUserRepository;
  auth: AuthService;
  env: Record<string, string | undefined>;
  /** `select 1` with a 3 s timeout; false on any error. */
  probeDb: () => Promise<boolean>;
  /** max(schema_migrations.version), or null when unknown. */
  schemaVersion: () => Promise<string | null>;
  sessionSecretOk?: () => boolean;
  /** Optional: when given, a new install starts with Simple (Junior/Senior) logins on. */
  settings?: ISettingsRepository;
  /** Y2a: the pushed flow rows (link mirror); with `settings`, adds the "New People flow" row once an admin exists. */
  flows?: () => Promise<{ flowName: string }[]>;
}): SetupService {
  const { users, auth, env } = deps;
  const secretOk = deps.sessionSecretOk ?? (() => sessionSecretConfigured(env));

  // Once an admin exists it stays so for this instance: cache the "false" so GET /settings
  // does not add a DB query to every page load. "true" is never cached.
  let adminSeen = false;
  async function needsAdmin(): Promise<boolean> {
    if (adminSeen) return false;
    try { const n = await users.countActiveAdmins(); if (n > 0) adminSeen = true; return n === 0; } catch { return true; }
  }

  return {
    needsAdmin,

    async status(actor, requestOrigin) {
      const needs = await needsAdmin();
      if (!needs) {
        if (!actor) throw new UnauthorizedError();
        if (!can(actor, 'admin:manage')) throw new ForbiddenError();
      }
      const ok = (id: string, label: string): SetupCheck => ({ id, label, state: 'ok' });
      const fix = (id: string, label: string, text: string, generate?: SetupCheck['generate']): SetupCheck =>
        ({ id, label, state: 'fix', fix: text, ...(generate ? { generate } : {}) });
      const url = env['DATABASE_URL'];
      let port: string | null = null;
      try { if (url) port = new URL(url).port || '5432'; } catch { port = null; }
      const [dbOk, version] = await Promise.all([deps.probeDb(), deps.schemaVersion().catch(() => null)]);
      const origin = requestOrigin ?? '';
      const checks: SetupCheck[] = [
        env['PERSISTENCE'] === 'supabase' ? ok('persistence', 'Storage') :
          fix('persistence', 'Storage', 'In Vercel, set PERSISTENCE to supabase. Then redeploy.'),
        dbOk ? ok('database', 'Database connection') :
          fix('database', 'Database connection', 'The app cannot reach the database. Copy the Session pooler connection string from Supabase again. Paste it as DATABASE_URL in Vercel. Then redeploy.'),
        port === '5432' ? ok('databasePort', 'Database port') :
          fix('databasePort', 'Database port', 'The connection string must use port 5432. Copy the Session pooler string. Do not use the Transaction pooler string (port 6543). Then redeploy.'),
        version !== null && version >= LATEST_MIGRATION ? ok('schema', 'Database version') :
          fix('schema', 'Database version', 'The database is not up to date. In Vercel, open Deployments. Select Redeploy on the top row.'),
        secretOk() && (env['SESSION_SECRET'] ?? '').length >= 32 ? ok('sessionSecret', 'SESSION_SECRET') :
          fix('sessionSecret', 'SESSION_SECRET', blockFix('SESSION_SECRET'), 'hex32'),
        isEncryptionKeyValid(env) ? ok('encryptionKey', 'FIELD_ENCRYPTION_KEY') :
          fix('encryptionKey', 'FIELD_ENCRYPTION_KEY', blockFix('FIELD_ENCRYPTION_KEY') + '\nWARNING: Save this key in a safe place. If you lose it, the app cannot read phone numbers. If the app already has data, do not replace this key.', 'base64key'),
        env['APP_ORIGIN'] && origin && normOrigin(env['APP_ORIGIN']) === normOrigin(origin) ? ok('appOrigin', 'APP_ORIGIN') :
          fix('appOrigin', 'APP_ORIGIN', `In Vercel, set APP_ORIGIN to ${normOrigin(origin) || 'the address of this page'}. Then redeploy.`),
      ];
      if (needs) {
        checks.push(norm(env['SETUP_CODE'] ?? '').length >= 16 ? ok('setupCode', 'SETUP_CODE') :
          fix('setupCode', 'SETUP_CODE', blockFix('SETUP_CODE'), 'setupCode'));
      }
      if (!needs && dbOk) {
        const all = await within3s(users.findAll()).catch(() => null);
        const hits = (await Promise.all((all ?? []).map(async (u) => ((await onSeedPassword(u)) ? u : null)))).filter((u): u is User => !!u);
        if (all) checks.push(!hits.length ? ok('defaultPasswords', 'Default passwords') : fix('defaultPasswords', 'Default passwords',
          'These accounts still use the old default password: '
          + hits.map((u) => `${u.displayName} (${u.email}${u.status === 'active' ? '' : ', inactive'})`).join(', ')
          + '. In Admin > Accounts, tap the key button on each one and set a new password.'));
      }
      checks.push({ id: 'google', label: googleStatusText(googleConfigStatus(env as NodeJS.ProcessEnv)), state: 'optional', link: GUIDE_GOOGLE, linkLabel: 'Bus maps setup guide (optional, 30 min)' });
      // Elvanto link (spec §10.1): never the value. readLinkSyncToken is the one rule (APP-39).
      const linkSet = readLinkSyncToken(env) !== undefined;
      const linkBlank = (env['LINK_SYNC_TOKEN'] ?? '').trim() === '';
      const linkText = `Elvanto link token: ${linkSet ? 'set' : linkBlank ? 'not set' : 'too short (32+ characters)'}`;
      // Y6c: New person, Check-in, Flows, Lifegroup report and New youth & consent (R4a#2) cannot work without the token, so with one on the row is ok or fix.
      // Not known (no settings source, DB down or slow): optional, as before.
      const mods = dbOk && deps.settings
        ? await within3s(deps.settings.getSettings()).then((s) => s.ministryConfig.modules, () => undefined) : undefined;
      const linkNeeded = !!mods && ([mods.newYouthForms, mods.checkin, mods.flows, mods.lifegroupReport, mods.intakeAdmin].some((m) => m !== 'off') || mods.busConsentForm);
      checks.push(!linkNeeded ? { id: 'link', state: 'optional', label: linkText }
        : linkSet ? ok('link', linkText) : fix('link', linkText, LINK_TOKEN_FIX));
      // Y2a: step-0 Complete refuses while this is unknown. Not on the first-admin page (no flows yet; it would block the create).
      // Skipped with the DB down; its reads are bounded (3 s, like probeDb) so the Database fix row always comes back.
      // Modular setup (lane 2.5): only a location with Flows on needs it; modules not known = shown.
      if (!needs && dbOk && deps.settings && deps.flows && mods?.flows !== 'off') {
        const { settings, flows } = deps;
        const read = async () => {
          const [s, f] = await Promise.all([settings.getSettings(), flows()]);
          const mc = s.ministryConfig;
          return peopleFlowName(f.map((x) => x.flowName), brisbaneToday(new Date(), mc.structure.timeZone), mc.elvanto?.peopleFlowPrefix ?? '');
        };
        const name = await within3s(read()).catch(() => undefined);
        if (name === undefined) checks.push(fix('peopleFlow', 'New People flow', 'The app could not read the flows. Select Check again.'));
        else checks.push(name ? ok('peopleFlow', `New People flow: ${name}`) : fix('peopleFlow', 'New People flow',
          'In Youth Setup, check the New People flow name. It must match Elvanto, and the console must be sending flows.'));
      }
      return { needsAdmin: needs, checks };
    },

    async createFirstAdmin(input) {
      const body = (input ?? {}) as { code?: unknown; displayName?: unknown; password?: unknown };
      if (!(await needsAdmin())) throw new ConflictError('An admin already exists. Log in.');
      const expected = env['SETUP_CODE'] ?? '';
      if (norm(expected).length < 16) throw new BadRequestError('SETUP_CODE is missing or too short. In Vercel, add a SETUP_CODE of 16 or more characters. Then redeploy.');
      if (typeof body.code !== 'string' || !codeMatches(body.code, expected))
        throw new ForbiddenError('The setup code is wrong. In Vercel, open Settings > Environment Variables. Copy SETUP_CODE again.');
      if (!secretOk()) throw new BadRequestError('The app is missing SESSION_SECRET. In Vercel, add SESSION_SECRET. Then redeploy.');
      const displayName = typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : 'Admin';
      const data = CreateUserSchema.parse({ displayName, email: 'admin', password: body.password, role: 'admin' });
      const now = new Date().toISOString();
      const user: User = {
        id: generateId(), displayName: data.displayName, email: 'admin', role: 'admin',
        grade: null, grades: null, gender: null, quad: null, leaderId: null,
        status: 'active', passwordHash: await hashPassword(data.password), mustChangePassword: false,
        loginHistory: [], loginDevices: [],
        createdAt: now, updatedAt: now,
      };
      // New installs default to Simple logins (and no hidden flow steps). Written BEFORE the admin so a failed create
      // leaves only a harmless config behind and a retry still goes through.
      if (deps.settings) {
        const current = await deps.settings.getSettings();
        await deps.settings.updateSettings({
          ministryConfig: mergeMinistryConfig(current.ministryConfig, {
            logins: { simple: true }, roles: { enabled: { grade: false } },
            modules: { flowHiddenStep: { '*': [] } }, // ruling B (2026-10-27): a new location hides no flow step until it ticks one
          }),
        });
      }
      const saved = await users.createFirstAdmin(user);
      if (!saved) throw new ConflictError('An admin already exists. Log in.');
      const token = await auth.issueTokenFor(saved.id);
      if (!token) throw new ConflictError('An admin already exists. Log in.');
      return { token, user: toSafeUser(saved) };
    },
  };
}
