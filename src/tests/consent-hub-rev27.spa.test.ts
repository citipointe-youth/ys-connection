// Consent hub round (LINK_REV 27, 2026-12-02): the SPA half. Pure functions pulled from the shipped index.html.
import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();

describe('2a: the unclear card says to mark it in the console while the claim lacks unclearMark', () => {
  const { _lkUmNote } = loadFns(['_lkUmNote']);
  it('an intake or consent row, console without the cap: the note; with the cap, or another type: none', () => {
    expect(_lkUmNote('intakeSave', { unclearMark: 'off' })).toContain('Also mark it in the console');
    expect(_lkUmNote('consentSave', {})).toContain("console's Unclear saves");
    expect(_lkUmNote('intakeSave', { unclearMark: 'live' })).toBe('');
    expect(_lkUmNote('checkIn', {})).toBe('');
  });
  it('the Status card paints it', () => expect(HTML).toMatch(/\$\{_lkUmNote\(a\.type, caps\)\}/));
});

describe('2c: an open answer on an unclear-held row says to check the unclear save first', () => {
  const env = loadFns(['_ikSaveBlock', '_ikOpenOf', '_ikOpenAct'], `
    const _ikRev = () => 4; const _ik = () => ({ resend: {}, debT: 0 }); const _ikOldConsole = () => 'old';
    const _ikHoldReason = () => 'Check the unclear save first.'; const _ikTodo = () => [1];`);
  const det = (status: string, holds: string[]) => ({ row: { key: 'k', status }, detail: { holds: holds.map((text) => ({ text })) },
    actions: [{ type: 'intakeAnswer', status: 'pending' }] });
  const list = { takenAt: '2026-12-02T00:00:00Z', stale: false };
  it('unclear hold + open answer: the hold reason, never "Updating plan"', () => {
    expect(env._ikSaveBlock(det('ready', ['Unclear save — check in Elvanto']), list, {})).toBe('Check the unclear save first.');
  });
  it('another row with an open answer still says Updating plan', () => {
    expect(env._ikSaveBlock(det('ready', []), list, {})).toBe('Updating plan…');
  });
  it('a needs-you row gives its hold reason first', () => {
    expect(env._ikSaveBlock(det('needs-you', ['Unclear save — check in Elvanto']), list, {})).toBe('Check the unclear save first.');
  });
});
