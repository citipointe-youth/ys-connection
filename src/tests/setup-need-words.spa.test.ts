import { describe, it, expect } from 'vitest';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

// Step-6 screenshot #1: Connection Audit said "Needs undefined." when Flow steps was off.
describe('_setupNeed names every prerequisite', () => {
  const html = loadIndexHtml();
  const needs = html.match(/const _SETUP_NEEDS = (\{[^\n]*\});/)![1];
  const { _setupNeed } = loadFns(['_setupNeed'], `const _SETUP_NEEDS = ${needs}; const MINISTRY_CONFIG_DEFAULTS_CLIENT = { modules: {} };`);
  it('no "undefined" for any module with every prerequisite off', () => {
    for (const k of Object.keys(eval(`(${needs})`))) expect(_setupNeed({}, k)).not.toContain('undefined');
    expect(_setupNeed({ liveLink: true, lifegroupReport: true, newYouthForms: true }, 'connectionAudit')).toBe('Needs Flow steps. Turn Flow steps on first.');
  });
});
