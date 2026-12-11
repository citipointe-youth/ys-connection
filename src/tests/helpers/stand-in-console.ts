// B7: a stand-in for the 11.1 console, in-process: plays /sync/claim, /sync/push/:kind, /sync/result and /sync/texts over HTTP with the
// sync token and the fixtures' shapes. No network beyond the test server, no timers; the caller's fake Date is the only clock.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const fx = (f: string): any => JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'elvanto-link', f), 'utf8'));
export const CONSOLE_ID: string = fx('claim-request-rev32.json').consoleId;
export type Claimed = { id: string; type: string; payload: any };

export function standInConsole(base: string, token: string, caps: Record<string, string>) {
  const post = async (path: string, body: unknown) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const text = await r.text();
    if (r.status !== 200) throw new Error(`${path}: ${r.status} ${text}`);
    return JSON.parse(text);
  };
  return {
    /** The console's own plan push (intakePlan, flows, ...): same console id, taken "now". */
    push: (kind: string, body: Record<string, unknown>) => post(`/sync/push/${kind}`, { contractVersion: 1, consoleId: CONSOLE_ID, takenAt: new Date().toISOString(), ...body }),
    claim: async (max = 6): Promise<Claimed[]> => (await post('/sync/claim', { ...fx('claim-request-rev32.json'), capabilities: { ...fx('claim-request-rev32.json').capabilities, ...caps }, max })).rows,
    /** An answer for one claimed action: 'sent' with one confirmed step. */
    sent: (id: string, key: string) => post('/sync/result', { contractVersion: 1, consoleId: CONSOLE_ID, results: [{ id, outcome: 'sent', sentLogKey: key,
      steps: [{ key, action: 'approveNew', role: 'student', outcome: 'confirmed', at: new Date().toISOString() }], stop: { code: 'finished', text: 'Done.' } }] }),
    /** An intakeMark answer as the real console gives it: a local mark, so 'already', no steps (console ys-intake.js). */
    already: (id: string) => post('/sync/result', { contractVersion: 1, consoleId: CONSOLE_ID, results: [{ id, outcome: 'already' }] }),
    texts: async (): Promise<{ row: string; ymd: string }[]> => (await post('/sync/texts', { contractVersion: 1, consoleId: CONSOLE_ID })).texts,
  };
}
