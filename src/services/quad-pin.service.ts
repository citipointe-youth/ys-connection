// The quad leader PIN (Dec 2026): 4 digits that open Leaders Discipleship inside a shared Junior/Senior login, on any phone
// (accepted by the operator, docs/areas/security.md). The guessing limit is the stored try count, so a try is counted BEFORE
// the PIN is compared. Nothing here logs, and no message or reply carries a PIN or its hash.
import { hashPassword, verifyPassword } from '../utils/crypto';
import { assertCan } from './access-control';
import { PIN_MAX_TRIES } from '../core/entities/quad-pin';
import type { Actor } from '../core/entities/user';
import type { IQuadPinRepository, ISettingsRepository, IUserRepository } from '../repositories/interfaces/entity-repositories';
import { AppError, BadRequestError, ConflictError, ForbiddenError, ModuleDisabledError, NotFoundError } from '../core/errors/app-error';

export interface QuadPinService {
  status(a: Actor): Promise<{ set: boolean; name?: string }>;
  /** The right PIN: its stored hash, for auth.pinToken. Never send it to the client. */
  open(a: Actor, body: unknown): Promise<string>;
  /** Proves the current PIN (same try count as open), stores the new one, and returns the new hash. */
  change(a: Actor, body: unknown): Promise<string>;
  /** { pin, name }: either or both. No `name` keeps the stored one, an empty one removes it. */
  adminSet(a: Actor, userId: string, body: unknown): Promise<void>;
  adminClear(a: Actor, userId: string): Promise<void>;
}

const field = (body: unknown, key: string): unknown => (body as Record<string, unknown> | null | undefined)?.[key];
function digits(v: unknown, message: string): string {
  if (typeof v !== 'string' || !/^[0-9]{4}$/.test(v)) throw new BadRequestError(message);
  return v;
}
function newPin(v: unknown): string {
  const pin = digits(v, 'The new PIN needs 4 digits.');
  const step = Number(pin[1]) - Number(pin[0]);
  if (Math.abs(step) <= 1 && [2, 3].every((i) => Number(pin[i]) - Number(pin[i - 1]) === step)) { // 1111, 1234, 4321
    throw new BadRequestError('Choose a PIN that is harder to guess.');
  }
  return pin;
}

function leaderName(v: unknown): string | null {
  const name = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : null;
  if (name === null || name.length > 60) throw new BadRequestError('The quad leader name can have up to 60 characters.');
  return name || null;
}

export function makeQuadPinService({ pins, users, settings }: {
  pins: IQuadPinRepository; users: Pick<IUserRepository, 'findById'>; settings: Pick<ISettingsRepository, 'getSettings'>;
}): QuadPinService {
  async function assertShared(a: Actor) {
    if ((await settings.getSettings()).ministryConfig.modules.idChecks !== 'on') throw new ModuleDisabledError('ID Checks');
    if (a.role !== 'quad') throw new ForbiddenError('Only a shared Junior/Senior login has a quad leader PIN.');
  }
  const locked = () => new AppError('PIN_LOCKED', `PIN locked after ${PIN_MAX_TRIES} wrong tries. Ask your admin for a new one.`, 400);
  /** Counts the try, then compares. Returns the hash the PIN matched. */
  async function prove(userId: string, pin: string): Promise<string> {
    const row = await pins.countTry(userId);
    if (!row) throw (await pins.find(userId)) ? locked() : new AppError('PIN_NOT_SET', 'No PIN is set. Ask your admin for one.', 400);
    if (await verifyPassword(pin, row.pinHash)) return row.pinHash;
    const triesLeft = PIN_MAX_TRIES - row.failed;
    if (triesLeft <= 0) throw locked();
    throw new AppError('PIN_WRONG', `Wrong PIN. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.`, 400, { triesLeft });
  }
  async function quadLogin(a: Actor, userId: string) {
    assertCan(a, 'admin:manage');
    const u = await users.findById(userId);
    if (!u) throw new NotFoundError('User not found');
    if (u.role !== 'quad') throw new BadRequestError('Only a shared Junior/Senior login has a quad leader PIN.');
  }

  return {
    async status(a) {
      await assertShared(a);
      const row = await pins.find(a.id);
      return { set: !!row, ...(row?.leaderName ? { name: row.leaderName } : {}) };
    },
    async open(a, body) {
      await assertShared(a);
      const hash = await prove(a.id, digits(field(body, 'pin'), 'Enter the 4-digit PIN.'));
      await pins.clearTries(a.id, hash);
      return hash;
    },
    async change(a, body) {
      await assertShared(a);
      const current = digits(field(body, 'current'), 'Enter the current 4-digit PIN.');
      const next = newPin(field(body, 'next'));
      const old = await prove(a.id, current);
      const hash = await hashPassword(next);
      if (!(await pins.change(a.id, old, hash))) throw new ConflictError('The PIN was just reset. Ask your admin for the new one.');
      return hash;
    },
    async adminSet(a, userId, body) {
      await quadLogin(a, userId);
      const pin = field(body, 'pin'), sent = field(body, 'name');
      const name = sent === undefined ? undefined : leaderName(sent);
      if (pin === undefined && name !== undefined) {
        if (!(await pins.setName(userId, name))) throw new BadRequestError('Set a PIN as well as the name.');
        return;
      }
      const hash = await hashPassword(newPin(pin));
      await pins.set(userId, hash, name === undefined ? (await pins.find(userId))?.leaderName ?? null : name);
    },
    async adminClear(a, userId) {
      await quadLogin(a, userId);
      await pins.clear(userId);
    },
  };
}
