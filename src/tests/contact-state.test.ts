// L2 T14 (design 1.1, 1.2): the pure contact state and the phone gate table.
import { describe, it, expect } from 'vitest';
import { contactState, phonesVisible, type ContactState, type PhoneClass } from '../services/dnc';
import { MinistryConfigSchema as MinistryConfig } from '../core/ministry-config';

const base = { flag: null, nameDnc: false, notReceivedOn: null, pending: false, newWaiting: false } as const;

describe('contactState precedence (dnc > ok > assumed > waiting > unmarked)', () => {
  const cases: Array<[string, Partial<Parameters<typeof contactState>[0]>, ContactState]> = [
    ['no roster row, nothing else', {}, 'unmarked'],
    ['flag contact', { flag: 'contact' }, 'dnc'],
    ['flag all', { flag: 'all' }, 'dnc'],
    ['flag all beats every other input', { flag: 'all', notReceivedOn: '2026-11-01', pending: true, newWaiting: true }, 'dnc'],
    ['name hit with no matched row', { nameDnc: true }, 'dnc'],
    ['name hit beats pending and newWaiting', { nameDnc: true, pending: true, newWaiting: true }, 'dnc'],
    ['name hit ignored when the student has a matched row (ok)', { flag: 'ok', nameDnc: true }, 'ok'],
    ['name hit ignored when the student has a matched row (unknown)', { flag: 'unknown', nameDnc: true }, 'unmarked'],
    ['flag ok', { flag: 'ok' }, 'ok'],
    ['ok beats pending and newWaiting', { flag: 'ok', pending: true, newWaiting: true }, 'ok'],
    ['unknown + Not Received date = assumed', { flag: 'unknown', notReceivedOn: '2026-11-01' }, 'assumed'],
    ['assumed beats pending and newWaiting', { flag: 'unknown', notReceivedOn: '2026-11-01', pending: true, newWaiting: true }, 'assumed'],
    ['unknown + pending = waiting', { flag: 'unknown', pending: true }, 'waiting'],
    ['no row + pending = waiting', { pending: true }, 'waiting'],
    ['newWaiting = waiting', { newWaiting: true }, 'waiting'],
    ['unknown alone = unmarked', { flag: 'unknown' }, 'unmarked'],
  ];
  for (const [name, i, want] of cases) it(name, () => expect(contactState({ ...base, ...i })).toBe(want));
});

describe('phonesVisible: the design 1.2 table, all 5 x 3 x 2 cells', () => {
  // [state][class] = [hideUnmarked off, hideUnmarked on]
  const TABLE: Record<ContactState, Record<PhoneClass, [boolean, boolean]>> = {
    dnc: { keep: [true, true], scoped: [false, false], none: [false, false] },
    ok: { keep: [true, true], scoped: [true, true], none: [false, false] },
    assumed: { keep: [true, true], scoped: [true, true], none: [false, false] },
    waiting: { keep: [true, true], scoped: [false, false], none: [false, false] },
    unmarked: { keep: [true, true], scoped: [true, false], none: [false, false] },
  };
  for (const [state, row] of Object.entries(TABLE) as Array<[ContactState, Record<PhoneClass, [boolean, boolean]>]>) {
    for (const [cls, [off, on]] of Object.entries(row) as Array<[PhoneClass, [boolean, boolean]]>) {
      it(`${state} / ${cls}`, () => {
        expect(phonesVisible(state, cls, false)).toBe(off);
        expect(phonesVisible(state, cls, true)).toBe(on);
      });
    }
  }
});

describe('MinistryConfig hideUnmarkedPhones', () => {
  it('defaults to false', () => expect(MinistryConfig.parse({}).hideUnmarkedPhones).toBe(false));
  it('reads true', () => expect(MinistryConfig.parse({ hideUnmarkedPhones: true }).hideUnmarkedPhones).toBe(true));
});
