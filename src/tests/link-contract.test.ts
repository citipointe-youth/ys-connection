import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import * as C from '../core/link-contract';

// Step 0 contract test (spec docs/superpowers/specs/2026-10-11-elvanto-link-contract.md, section 9).
// The fixtures are the source of truth; Project 11.1 keeps a byte copy in spike/fixtures/ys-link/.
// After any fixture change: bump LINK_CONTRACT_VERSION if the shape changed, regenerate the manifest from the repo root
//   node -e 'const fs=require("fs"),c=require("crypto"),d="src/tests/fixtures/elvanto-link/";const files={};for(const f of fs.readdirSync(d).filter(f=>f.endsWith(".json")&&f!=="manifest.json").sort())files[f]=c.createHash("sha256").update(JSON.stringify(JSON.parse(fs.readFileSync(d+f,"utf8")))).digest("hex");fs.writeFileSync(d+"manifest.json",JSON.stringify({contractVersion:1,files},null,2)+"\n")'
// and copy all 11 files into 11.1 in the same session (spec section 9 has the cp command).
const ROOT = join(__dirname, '..', '..');
const DIR = join(__dirname, 'fixtures', 'elvanto-link');
// Rev 27 (2026-12-02): the two types 0059 adds; every older migration test lists the types as they were.
const REV27: string[] = ['unclearMark', 'consentApprove'];
// Rev 28 (2026-12-03): the type 0060 adds; every older migration test lists the types as they were.
const REV28: string[] = ['consentChoice'];
const REV29: string[] = ['phoneEdit'];
// Rev 36 (2026-12-25): the two types 0078 adds; every older migration test lists the types as they were.
const REV36: string[] = ['rosterRefresh', 'profileSet', 'consentClear']; // and rev 37's consentClear: no migration before 0078 names any of them
const load = (f: string): any => JSON.parse(readFileSync(join(DIR, f), 'utf8'));
// Hash the re-serialised JSON, never the raw bytes: core.autocrlf makes working copies CRLF while blobs are LF,
// and JSON.stringify(JSON.parse(x)) is identical for both.
const hash = (f: string) => createHash('sha256').update(JSON.stringify(load(f))).digest('hex');

describe('link contract: manifest', () => {
  const manifest = load('manifest.json');
  it('carries the contract version', () => expect(manifest.contractVersion).toBe(C.LINK_CONTRACT_VERSION));
  it('lists every fixture with its normalised sha256', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'manifest.json').sort();
    expect(Object.keys(manifest.files).sort()).toEqual(files);
    for (const f of files) expect(manifest.files[f], f).toBe(hash(f));
  });
});

describe('link contract: draft SQL', () => {
  // The draft now lives in supabase/migrations/ as NNNN_elvanto_link.sql (0017, spec app-design §2.5).
  const MIG = join(ROOT, 'supabase', 'migrations');
  const matches = readdirSync(MIG).filter((f) => /^\d{4}_elvanto_link\.sql$/.test(f));
  const sql = matches.length === 1 ? readFileSync(join(MIG, matches[0]!), 'utf8') : '';
  it('exists exactly once in supabase/migrations', () => expect(matches).toHaveLength(1));
  it('adds report_id and the link_log index', () => {
    expect(sql).toContain('add column if not exists report_id uuid');
    expect(sql).toContain('create index if not exists link_log_at_idx');
  });
  it('enables RLS on every table it creates (by rule)', () => {
    const tables = [...sql.matchAll(/create table (?:if not exists )?(\w+)/gi)].map((m) => m[1]!);
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) expect(sql, t).toMatch(new RegExp(String.raw`alter table\s+${t}\s+enable row level security`, 'i'));
  });
});

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const rejects = (schema: z.ZodTypeAny, v: unknown) => expect(schema.safeParse(v).success).toBe(false);

const FIXTURES: Record<string, z.ZodTypeAny> = {
  'claim-request.json': C.ClaimRequest,
  'claim-response.json': C.ClaimResponse,
  'result-request.json': C.ResultRequest,
  'result-response.json': C.ResultResponse,
  'push-roster.json': C.PUSH_SCHEMAS.roster,
  'push-services.json': C.PUSH_SCHEMAS.services,
  'push-groups.json': C.PUSH_SCHEMAS.groups,
  'push-flows.json': C.PUSH_SCHEMAS.flows,
  'push-response.json': z.array(C.PushResponse).min(1),
  'errors.json': z.array(z.object({ status: z.number().int(), body: C.ErrorBody })).min(1),
  // X19 (T4)
  'push-intake.json': C.PUSH_SCHEMAS.intakePlan,
  'push-consent.json': C.PUSH_SCHEMAS.consentPlan,
  'claim-response-rev4.json': C.ClaimResponse,
  'result-request-intake.json': C.ResultRequest,
  'batch-intake.json': z.object({ device: z.object({ id: z.string(), label: z.string() }), sentAt: z.string().datetime(),
    items: z.array(z.union([z.object({ kind: z.literal('cancel'), id: z.string() }).strict(),
      z.object({ kind: z.literal('action'), id: z.string(), type: z.enum(C.INTAKE_TYPES), payload: z.record(z.unknown()),
        note: z.string().max(1900).nullable(), leaderId: z.null() }).strict()])).min(1) }).strict(),
  // Rev 6 (run 2026-10-15 lane A)
  'claim-request-rev6.json': C.ClaimRequest,
  'claim-response-rev6.json': C.ClaimResponse,
  'push-roster-rev6.json': C.PUSH_SCHEMAS.roster,
  'push-roster-rev23.json': C.PUSH_SCHEMAS.roster, // rev 23: roster dob
  'push-flows-rev6.json': C.PUSH_SCHEMAS.flows,
  'push-consent-lookup-forms.json': C.PUSH_SCHEMAS.consentLookup,
  'push-consent-lookup-mismatches.json': C.PUSH_SCHEMAS.consentLookup,
  'push-consent-lookup-unlinked.json': C.PUSH_SCHEMAS.consentLookup,
  'result-request-rev6.json': C.ResultRequest,
  'push-progress.json': C.PUSH_SCHEMAS.progress, // S5 (run 2026-10-15b)
  // Rev 7 (B13, nav/save fix round 2026-10-16)
  'result-request-rev7.json': C.ResultRequest,
  'push-consent-lookup-mismatches-rev7.json': C.PUSH_SCHEMAS.consentLookup,
  // Rev 8 (Consents Other, 2026-10-16)
  'push-consent-lookup-other.json': C.PUSH_SCHEMAS.consentLookup,
  // Rev 9 (consents run 2026-10-17, R4)
  'claim-response-rev9.json': C.ClaimResponse,
  // Rev 10 (consents run 2026-10-17, R8)
  'push-flows-rev10.json': C.PUSH_SCHEMAS.flows,
  // Rev 13 (Service Visits, 2026-10-20)
  'push-flows-rev13.json': C.PUSH_SCHEMAS.flows,
  // Rev 14 (multi-location X1, 2026-10-20)
  'claim-response-rev14.json': C.ClaimResponse,
  // Rev 15 (L7 recheck, 2026-10-21)
  'claim-response-rev15.json': C.ClaimResponse,
  // Rev 15 (round 2026-10-21 L2, multi-name forms)
  'push-consent-lookup-unlinked-rev15.json': C.PUSH_SCHEMAS.consentLookup,
  // Rev 17 (console module alignment, 2026-10-22)
  'claim-response-rev17.json': C.ClaimResponse,
  'claim-response-rev18.json': C.ClaimResponse,
  'push-bus-consent-forms.json': C.BusConsentFormsPush,
  'push-bus-consent-forms-response.json': C.BusConsentFormsResponse,
  // Rev 16 (Connection Audit, 2026-10-22)
  'push-audit-service.json': C.PUSH_SCHEMAS.audit,
  'push-audit-group.json': C.PUSH_SCHEMAS.audit,
  'push-audit-team.json': C.PUSH_SCHEMAS.audit,
  'push-audit-connect.json': C.PUSH_SCHEMAS.audit,
  'push-audit-decision.json': C.PUSH_SCHEMAS.audit,
  'push-audit-failed.json': C.PUSH_SCHEMAS.audit,
  'push-audit-response.json': z.array(C.AuditPushResponse).min(1),
  'audit-form-headers.json': z.array(z.enum(C.AUDIT_FORM_HEADERS)).min(1),
  'push-consent-snapshot-rev19.json': C.PUSH_SCHEMAS.consentSnapshot, // rev 19 (consent hub)
  'claim-response-rev20.json': C.ClaimResponse, // rev 20 (door search)
  'push-door-search-rev20.json': C.PUSH_SCHEMAS.doorSearch,
  'claim-response-rev21.json': C.ClaimResponse, // rev 21 (round 2026-10-30)
  'push-flows-rev21.json': C.PUSH_SCHEMAS.flows,
  'claim-response-rev22.json': C.ClaimResponse, // rev 22 (2026-11-06, Reassign in Elvanto)
  'push-flows-rev22.json': C.PUSH_SCHEMAS.flows,
  'claim-response-rev24.json': C.ClaimResponse, // rev 24 (2026-11-14, intakeMark, declined rows, unclear name)
  'push-intake-rev24.json': C.PUSH_SCHEMAS.intakePlan,
  'result-request-rev24.json': C.ResultRequest,
  'push-intake-rev25.json': C.PUSH_SCHEMAS.intakePlan, // rev 25 (2026-11-21, consent automation: stuck keys)
  'alerts-request-rev25.json': C.AlertsRequest, // rev 25: the console's due prompts
  'claim-request-rev26.json': C.ClaimRequest, // rev 26 (2026-11-24): tolerant capabilities (one unknown type, completeStep missing)
  'claim-request-rev27.json': C.ClaimRequest, // rev 27 (2026-12-02, consent hub): unclearMark + consentApprove offered
  'claim-response-rev27.json': C.ClaimResponse,
  'push-consent-lookup-unlinked-rev27.json': C.PUSH_SCHEMAS.consentLookup, // blocks on an unlinked row
  'push-consent-rev27.json': C.PUSH_SCHEMAS.consentPlan, // outcome 'Consent on file'
  'claim-request-rev28.json': C.ClaimRequest, // rev 28 (2026-12-03, inactive consent buttons): consentChoice offered
  'claim-response-rev28.json': C.ClaimResponse,
  'push-consent-rev28.json': C.PUSH_SCHEMAS.consentPlan, // Inactive-held, Left as Visitor, and a 5-step row
  'push-roster-rev28.json': C.PUSH_SCHEMAS.roster, // consentOn / notReceivedOn
  'push-roster-rev30.json': C.PUSH_SCHEMAS.roster, // rev 30 (2026-12-07): category
  'push-roster-rev31.json': C.PUSH_SCHEMAS.roster, // rev 31 (2026-12-07): parentName
  'claim-request-rev32.json': C.ClaimRequest, // rev 32 (2026-12-08): health
  'claim-request-rev33.json': C.ClaimRequest, // rev 33 (2026-12-17): health.backup
  'texts-request-rev32.json': C.TextsRequest,
  'texts-response-rev32.json': C.TextsResponse,
  'consents-request-rev34.json': C.ConsentsRequest,
  'consents-response-rev34.json': C.ConsentsResponse,
  'consents-response-rev35.json': C.ConsentsResponse,
  'claim-request-rev29.json': C.ClaimRequest, // rev 29 (2026-12-05, phoneEdit): phoneEdit offered
  'claim-response-rev29.json': C.ClaimResponse,
  // rev 36 (2026-12-25): rosterRefresh + profileSet, push kind rosterRows, result reason value-differs
  'claim-response-rev36.json': C.ClaimResponse,
  'push-rosterRows.json': C.PUSH_SCHEMAS.rosterRows,
  'result-request-rev36.json': C.ResultRequest,
  // rev 37 (2026-12-25): consentClear, Mismatches rows for a profile whose own answers clash, health.formsShort
  'claim-request-rev37.json': C.ClaimRequest,
  'claim-response-rev37.json': C.ClaimResponse,
  'push-consent-lookup-mismatches-rev37.json': C.PUSH_SCHEMAS.consentLookup,
  'consents-response-rev37.json': C.ConsentsResponse, // dncOnly
  'idempotent-actions-rev25.json': z.tuple(C.IDEMPOTENT_ACTIONS.map((a) => z.literal(a)) as any), // rev 25: the writers safe to repeat, in order (11.1 sent-log IDEMPOTENT compares)
};

describe('link contract: every fixture parses with its schema', () => {
  it('covers every fixture file', () => expect(Object.keys(FIXTURES).sort()).toEqual(Object.keys(load('manifest.json').files).sort()));
  for (const [f, schema] of Object.entries(FIXTURES)) it(f, () => { schema.parse(load(f)); });

  it('rev 37: the consents reply is the rev 35 one plus dncOnly, ids only', () => {
    const { dncOnly, ...rest } = C.ConsentsResponse.parse(load('consents-response-rev37.json')) as any;
    expect(rest).toEqual(load('consents-response-rev35.json'));
    expect(dncOnly).toEqual(['9e000000-0000-4000-8000-0000000000c8', '9e000000-0000-4000-8000-0000000000c9']);
  });

  it('claim-response (+ claim-response-rev4, X19) has one row per action type; each payload parses with its type schema', () => {
    const rows = [...C.ClaimResponse.parse(load('claim-response.json')).rows, ...C.ClaimResponse.parse(load('claim-response-rev4.json')).rows,
      ...C.ClaimResponse.parse(load('claim-response-rev6.json')).rows, ...C.ClaimResponse.parse(load('claim-response-rev15.json')).rows,
      ...C.ClaimResponse.parse(load('claim-response-rev18.json')).rows, ...C.ClaimResponse.parse(load('claim-response-rev20.json')).rows,
      ...C.ClaimResponse.parse(load('claim-response-rev22.json')).rows, ...C.ClaimResponse.parse(load('claim-response-rev24.json')).rows,
      ...C.ClaimResponse.parse(load('claim-response-rev27.json')).rows, ...C.ClaimResponse.parse(load('claim-response-rev28.json')).rows,
      ...C.ClaimResponse.parse(load('claim-response-rev29.json')).rows, ...C.ClaimResponse.parse(load('claim-response-rev36.json')).rows,
      ...C.ClaimResponse.parse(load('claim-response-rev37.json')).rows];
    expect([...new Set(rows.map((r) => r.type))].sort()).toEqual([...C.ACTION_TYPES].sort());
    for (const r of rows) (C.PAYLOAD_SCHEMAS[r.type] as z.ZodTypeAny).parse(r.payload);
  });
  it('result-request (+ result-request-intake, X19) has every outcome', () => {
    const outcomes = new Set([...C.ResultRequest.parse(load('result-request.json')).results,
      ...C.ResultRequest.parse(load('result-request-intake.json')).results].map((r) => r.outcome));
    expect([...outcomes].sort()).toEqual([...C.OUTCOMES].sort());
  });
  it('errors.json is the section 3.1 set', () => {
    const errs = load('errors.json') as { status: number; body: { code: string } }[];
    expect(errs.map((e) => `${e.status} ${e.body.code}`).sort()).toEqual(['400 VALIDATION_ERROR', '401 UNAUTHORIZED',
      '409 LINK_CONTRACT_MISMATCH', '503 LINK_OFF', '503 REQUEST_TIMEOUT', '503 SERVICE_UNAVAILABLE']);
    expect([...new Set(errs.map((e) => e.body.code))].sort()).toEqual([...C.SYNC_ERROR_CODES].sort());
  });
});

describe('link contract: bad requests are rejected', () => {
  const REQUESTS: [string, z.ZodTypeAny][] = [
    ['claim-request.json', C.ClaimRequest], ['result-request.json', C.ResultRequest],
    ['push-roster.json', C.PUSH_SCHEMAS.roster], ['push-services.json', C.PUSH_SCHEMAS.services],
    ['push-groups.json', C.PUSH_SCHEMAS.groups], ['push-flows.json', C.PUSH_SCHEMAS.flows],
    ['push-audit-service.json', C.PUSH_SCHEMAS.audit], ['push-audit-failed.json', C.PUSH_SCHEMAS.audit],
  ];
  for (const [f, schema] of REQUESTS) {
    it(`${f}: missing or other contractVersion, non-uuid or upper-case consoleId`, () => {
      const missing = clone(load(f)); delete missing.contractVersion; rejects(schema, missing);
      rejects(schema, { ...load(f), contractVersion: 2 });
      rejects(schema, { ...load(f), consoleId: 'not-a-uuid' });
      rejects(schema, { ...load(f), consoleId: load(f).consoleId.toUpperCase() });
    });
  }
  it('unknown types, outcomes and kinds are rejected; rev 26: an unknown capability is dropped, not rejected', () => {
    const claim = clone(load('claim-request.json')); claim.capabilities.bogus = 'live';
    expect(C.ClaimRequest.parse(claim).capabilities).not.toHaveProperty('bogus');
    const result = clone(load('result-request.json')); result.results[0].outcome = 'bogus'; rejects(C.ResultRequest, result);
    const rows = clone(load('claim-response.json')); rows.rows[0].type = 'bogus'; rejects(C.ClaimResponse, rows);
    const roster = clone(load('push-roster.json')); roster.rows[0].kind = 'bogus'; rejects(C.PUSH_SCHEMAS.roster, roster);
  });
  it('B16: a roster lastName is trimmed', () => {
    const roster = clone(load('push-roster.json'));
    roster.rows[0].lastName = '  Sample  ';
    expect(C.PUSH_SCHEMAS.roster.parse(roster).rows[0]!.lastName).toBe('Sample');
  });
  it('a push over 5,000 rows is rejected', () => {
    const roster = load('push-roster.json');
    rejects(C.PUSH_SCHEMAS.roster, { ...roster, rows: Array(5001).fill(roster.rows[0]) });
  });
  it('a payload with an extra field, or did-not-meet with attendees, is rejected', () => {
    const p = load('claim-response.json').rows.find((r: any) => r.type === 'submitReport').payload;
    rejects(C.PAYLOAD_SCHEMAS.submitReport, { ...p, phone: '0400 000 000' });
    rejects(C.PAYLOAD_SCHEMAS.submitReport, { ...p, didNotMeet: true });
  });
  it('a report payload must say which service (null = none), and did-not-meet means no service', () => {
    const rows = load('claim-response.json').rows;
    const p = rows.find((r: any) => r.type === 'submitReport').payload;
    const { serviceTimeId, ...noService } = p;
    expect(serviceTimeId).toMatch(/^[0-9a-f-]{36}$/);
    rejects(C.PAYLOAD_SCHEMAS.submitReport, noService);
    C.PAYLOAD_SCHEMAS.submitReport.parse({ ...p, serviceTimeId: null });
    C.PAYLOAD_SCHEMAS.submitReport.parse({ ...p, didNotMeet: true, attendees: [], serviceTimeId: null });
    rejects(C.PAYLOAD_SCHEMAS.submitReport, { ...p, didNotMeet: true, attendees: [] });
    const e = rows.find((r: any) => r.type === 'editReport').payload;
    const { serviceTimeId: _s, ...baseNoService } = e.base;
    rejects(C.PAYLOAD_SCHEMAS.editReport, { ...e, base: baseNoService });
  });
});

describe('link contract: decisions 2026-10-12', () => {
  it('the services push carries a recent past service (check-ins and reports may pick one)', () => {
    const push = C.PUSH_SCHEMAS.services.parse(load('push-services.json'));
    const today = push.takenAt.slice(0, 10);
    expect(push.rows.some((r) => r.ymd < today)).toBe(true);
  });
  it('check-out is on (live); X-2: locked is no longer a capability, the refused reason locked stays', () => {
    expect(C.ClaimRequest.parse(load('claim-request.json')).capabilities.checkOut).toBe('live');
    rejects(C.ClaimRequest, { ...load('claim-request.json'), capabilities: { ...load('claim-request.json').capabilities, checkOut: 'locked' } });
    expect(C.REASONS).toContain('locked');
    expect(C.REASONS).not.toContain('pick-service' as never);
  });
});

describe('UX batch 2026-10-12 additions (T1): all optional, LINK_CONTRACT_VERSION stays 1', () => {
  it('LINK_REV is 4 (T1 made it 2, X18 3, X19 4) and the contract version is still 1 (old fixtures above still parse)', () => {
    expect(C.LINK_REV).toBe(37); // 2026-12-02: rev 27 = unclearMark + consentApprove + per-block unlinked rows + intakeMark block/later + Consent on file; 2026-11-24: rev 26 = tolerant claim capabilities; 2026-11-21: rev 25 = rows stuck + saves resend + alerts due; 2026-11-14: rev 24 = intakeMark; 2026-11-06: rev 23 = roster dob; rev 22 = flows steps admins + type reassignStep; 2026-10-30: rev 21 = flows steps offered + claim reply consentSnap.askedAt; 2026-10-25: rev 20 = doorSearch type + push kind; 2026-10-22: rev 18 = bus consent forms; rev 17 = claim reply modules; rev 16 = push kind audit (Connection Audit sources); 2026-10-21 L7: rev 15 = recheck type + L2 unlinked formName/linkedIds, consentLink adds; 2026-10-20 X1: rev 14 = claim reply site (MIN_CONSOLE_REV stays 12); 2026-10-20: rev 13 = flows serviceVisits (MIN_CONSOLE_REV stays 12); 2026-10-18 C01: rev 12 = own live leases re-handed; P4: rev 11 = consentLookup since; 2026-10-17 consents run R8: rev 10 = flows textedOn; R4: rev 9 = completeStep notReceived; 2026-10-16 Consents Other: rev 8 = consentLookup kind other; fix16 C-1: rev 7 = linked + note; 2026-10-14b: rev 5 = /sync/leaders + flows push steps; 2026-10-15: rev 6 = consent + 3 types
    expect(C.LINK_CONTRACT_VERSION).toBe(1);
  });
  it('claim: linkRev is an int >= 1 both ways', () => {
    expect(C.ClaimRequest.parse(load('claim-request.json')).linkRev).toBe(12); // X-1: the service refuses below 12 (409), not the schema
    expect(C.ClaimRequest.parse({ ...load('claim-request.json'), linkRev: 2 }).linkRev).toBe(2);
    rejects(C.ClaimRequest, { ...load('claim-request.json'), linkRev: 0 });
    rejects(C.ClaimRequest, { ...load('claim-request.json'), linkRev: 1.5 });
    expect(C.ClaimResponse.parse({ ...load('claim-response.json'), linkRev: 2 }).linkRev).toBe(2);
  });
  it('T2: grade is 6..12 (a grade-6 roster row no longer rejects the whole push)', () => {
    const roster = clone(load('push-roster.json'));
    roster.rows[0].grade = 6;
    expect(C.PUSH_SCHEMAS.roster.parse(roster).rows[0]!.grade).toBe(6);
    roster.rows[0].grade = 5; rejects(C.PUSH_SCHEMAS.roster, roster);
    roster.rows[0].grade = 13; rejects(C.PUSH_SCHEMAS.roster, roster);
  });
  it('T3: a checked-in item may carry firstName/lastName (<= 60), kept by the parse', () => {
    const svc = clone(load('push-services.json'));
    svc.rows[0].checkedIn[0] = { ...svc.rows[0].checkedIn[0], firstName: 'Jamie', lastName: 'Test' };
    expect(C.PUSH_SCHEMAS.services.parse(svc).rows[0]!.checkedIn[0]).toMatchObject({ firstName: 'Jamie', lastName: 'Test' });
    // too long: cut to 60 instead of refusing the whole push
    svc.rows[0].checkedIn[0].lastName = 'x'.repeat(61); svc.rows[0].checkedIn[0].firstName = 'y'.repeat(200);
    const cut = C.PUSH_SCHEMAS.services.parse(svc).rows[0]!.checkedIn[0]!;
    expect(cut.lastName).toBe('x'.repeat(60)); expect(cut.firstName).toBe('y'.repeat(60));
  });
  it('T8: a group may carry history, at most 8, each shaped like lastReport', () => {
    const groups = clone(load('push-groups.json'));
    const lr = groups.rows[0].lastReport;
    groups.rows[0].history = [lr, { ...lr, reportId: '7e000000-0000-4000-8000-000000000009', date: '2026-10-05' }];
    expect(C.PUSH_SCHEMAS.groups.parse(groups).rows[0]!.history).toHaveLength(2);
    // more than 8: the newest 8 (newest first) are kept instead of refusing the whole push
    groups.rows[0].history = Array.from({ length: 10 }, (_, i) => ({ ...lr, date: `2026-10-${String(20 - i).padStart(2, '0')}` }));
    const kept = C.PUSH_SCHEMAS.groups.parse(groups).rows[0]!.history!;
    expect(kept).toHaveLength(8); expect(kept[0]!.date).toBe('2026-10-20'); expect(kept[7]!.date).toBe('2026-10-13');
    groups.rows[0].history = [{ ...lr, editable: undefined }]; rejects(C.PUSH_SCHEMAS.groups, groups);
  });
  it('T4: a flow row may carry grade, gender, a bare-digit mobile and mobileIsParent', () => {
    const flows = clone(load('push-flows.json'));
    Object.assign(flows.rows[0], { grade: 6, gender: 'female', mobile: '0412345678', mobileIsParent: true });
    expect(C.PUSH_SCHEMAS.flows.parse(flows).rows[0]).toMatchObject({ grade: 6, gender: 'female', mobile: '0412345678', mobileIsParent: true });
    Object.assign(flows.rows[1], { grade: null, gender: null, mobile: null });
    C.PUSH_SCHEMAS.flows.parse(flows);
    flows.rows[0].mobile = '0412 345 678'; rejects(C.PUSH_SCHEMAS.flows, flows);
  });
});

describe('X18 (UX batch 2026-10-13 T6): lifegroup member changes, optional for an older console', () => {
  const CR = () => clone(load('claim-request.json'));
  it('an older console that lists neither member type still parses (missing = it cannot do them)', () => {
    const old = CR(); delete old.capabilities.addGroupMember; delete old.capabilities.removeGroupMember;
    const caps = C.ClaimRequest.parse(old).capabilities;
    expect(caps.addGroupMember).toBeUndefined(); expect(caps.removeGroupMember).toBeUndefined();
  });
  it('the new console lists both; a bad value is rejected', () => {
    expect(C.ClaimRequest.parse(CR()).capabilities).toMatchObject({ addGroupMember: 'live', removeGroupMember: 'live' });
    const bad = CR(); bad.capabilities.addGroupMember = 'maybe'; rejects(C.ClaimRequest, bad);
  });
  it('payload is exactly { groupId, personId } (lower-case uuids, nothing else)', () => {
    const rows = load('claim-response.json').rows;
    for (const t of ['addGroupMember', 'removeGroupMember'] as const) {
      const p = rows.find((r: any) => r.type === t).payload;
      expect(Object.keys(p).sort()).toEqual(['groupId', 'personId']);
      rejects(C.PAYLOAD_SCHEMAS[t], { ...p, name: 'Amy' });
      rejects(C.PAYLOAD_SCHEMAS[t], { ...p, personId: p.personId.toUpperCase() });
      rejects(C.PAYLOAD_SCHEMAS[t], { groupId: p.groupId });
    }
  });
  it('the two new refusal reasons parse in a result', () => {
    for (const reason of ['group-unknown', 'leader-member']) {
      C.ResultItem.parse({ id: '0a000000-0000-4000-8000-000000000007', outcome: 'refused', reason });
    }
  });
});

describe('X19 (UX batch 2026-10-13 T4): intake + consents, optional for an older console', () => {
  const CR = () => clone(load('claim-request.json'));
  const PI = () => clone(load('push-intake.json'));
  const MIG = join(ROOT, 'supabase', 'migrations', '0021_link_intake.sql');
  it('a claim without the intake capability keys still parses; with them each must be a capability', () => {
    expect(C.ClaimRequest.parse(CR()).capabilities.intakeSave).toBeUndefined();
    const caps = { ...CR(), capabilities: { ...CR().capabilities, intakeAnswer: 'live', intakeSave: 'live', consentSave: 'live', intakeText: 'off' } };
    expect(C.ClaimRequest.parse(caps).capabilities).toMatchObject({ intakeAnswer: 'live', intakeText: 'off' });
    caps.capabilities.intakeSave = 'maybe'; rejects(C.ClaimRequest, caps);
  });
  it('the claim reply may carry the intake hint (mode off/on only, at most 4 refresh dates); without it an older reply parses', () => {
    const r = C.ClaimResponse.parse(load('claim-response-rev4.json'));
    expect(r.intake).toEqual({ mode: 'on', hurry: true, refresh: [{ mode: 'intake', date: '2026-10-16' }] });
    expect(C.ClaimResponse.parse(load('claim-response.json')).intake).toBeUndefined();
    rejects(C.ClaimResponse, { ...r, intake: { ...r.intake, mode: 'shadow' } });
    rejects(C.ClaimResponse, { ...r, intake: { ...r.intake, refresh: Array(5).fill(r.intake!.refresh[0]) } });
  });
  it('review fixes: a Suburb diff entry must be blank; row keys are unique within a push (400, not a 500)', () => {
    const sub = JSON.parse(JSON.stringify(PI()).replace('"label":"Suburb","a":""', '"label":"Suburb","a":"Carindale"'));
    expect(JSON.stringify(sub)).toContain('Carindale');
    rejects(C.PUSH_SCHEMAS.intakePlan, sub);
    const dupI = PI(); dupI.rows.push(clone(dupI.rows[0])); rejects(C.PUSH_SCHEMAS.intakePlan, dupI);
    const dupC = clone(load('push-consent.json')); dupC.rows.push(clone(dupC.rows[0])); rejects(C.PUSH_SCHEMAS.consentPlan, dupC);
  });
  it('intake push: strict, no suburb / address / email anywhere (an unknown key rejects the push)', () => {
    const raw = readFileSync(join(DIR, 'push-intake.json'), 'utf8') + readFileSync(join(DIR, 'push-consent.json'), 'utf8');
    expect(raw).not.toMatch(/suburb"\s*:|address|email/i);
    const bads: ((x: any) => void)[] = [
      (x) => { x.rows[0].forms.student.values.suburb = 'Carindale'; },
      (x) => { x.rows[0].forms.student.edits.suburb = 'Carindale'; },
      (x) => { x.rows[0].email = 'a@b.c'; },
      (x) => { x.rows[0].steps[0].extra = 1; },
      (x) => { x.rows[0].links[0][1] = 'http://evil.example'; },
      (x) => { x.rows[0].status = 'maybe'; },
    ];
    for (const bad of bads) { const x = PI(); bad(x); rejects(C.PUSH_SCHEMAS.intakePlan, x); }
    rejects(C.PUSH_SCHEMAS.intakePlan, { ...PI(), rows: Array(101).fill(PI().rows[0]) });
  });
  it('intake push: an over-long string is cut, not refused', () => {
    const x = PI(); x.rows[0].title = 'x'.repeat(500); x.rows[0].holds[0].text = 'y'.repeat(500);
    const row = C.PUSH_SCHEMAS.intakePlan.parse(x).rows[0]!;
    expect(row.title).toHaveLength(120); expect(row.holds[0]!.text).toHaveLength(200);
  });
  it('batch-intake: each action payload parses with its type schema; the answer note is an IntakeNote under 1,900', () => {
    const items = load('batch-intake.json').items.filter((i: any) => i.kind === 'action');
    expect(items.map((i: any) => i.type).sort()).toEqual(C.INTAKE_TYPES.filter((t) => t !== 'unclearMark' && t !== 'consentChoice').sort()); // rev 27: unclearMark is queued by the server, never in a batch; rev 28: consentChoice has its own fixture (claim-response-rev28)
    for (const it of items) {
      (C.PAYLOAD_SCHEMAS[it.type as 'intakeSave'] as z.ZodTypeAny).parse(it.payload);
      if (it.note) { expect(it.note.length).toBeLessThanOrEqual(1900); C.IntakeNote.parse(JSON.parse(it.note)); }
    }
  });
  it('payload rules: strict; intakeText key is the parent text; intakeSave one = exactly one key; family 1..2; fixes never suburb', () => {
    const rows = load('claim-response-rev4.json').rows;
    const p = (t: string) => clone(rows.find((r: any) => r.type === t).payload);
    rejects(C.PAYLOAD_SCHEMAS.intakeSave, { ...p('intakeSave'), phone: '0400' });
    rejects(C.PAYLOAD_SCHEMAS.intakeSave, { ...p('intakeSave'), one: true }); // two keys
    C.PAYLOAD_SCHEMAS.intakeSave.parse({ ...p('intakeSave'), one: true, confirmed: [p('intakeSave').confirmed[0]] });
    rejects(C.PAYLOAD_SCHEMAS.intakeText, { ...p('intakeText'), key: 'approve:student:x' });
    rejects(C.PAYLOAD_SCHEMAS.intakeAnswer, { ...p('intakeAnswer'), family: [] });
    rejects(C.PAYLOAD_SCHEMAS.consentSave, { ...p('consentSave'), confirmed: Array(7).fill('k') }); // rev 28: 6 is the cap
    rejects(C.IntakeNote, { fixes: { '5b000000-0000-4000-8000-000000000001': { suburb: 'Carindale' } }, keeps: {} });
  });
  it('results: steps/stop optional (an older result parses), planned has no extras, stop.text is cut to 200', () => {
    const items = C.ResultRequest.parse(load('result-request-intake.json')).results;
    expect(items.find((i) => i.outcome === 'planned')).toEqual({ id: '0a000000-0000-4000-8000-000000000101', outcome: 'planned' });
    const sent = clone(load('result-request-intake.json').results[1]);
    sent.stop.text = 'z'.repeat(300);
    expect((C.ResultItem.parse(sent) as any).stop.text).toHaveLength(200);
    sent.steps[0].outcome = 'bogus'; rejects(C.ResultItem, sent);
    for (const reason of ['needs-you', 'plan-changed', 'saved-before', 'chain-not-done', 'bad-answer']) {
      C.ResultItem.parse({ id: '0a000000-0000-4000-8000-000000000101', outcome: 'refused', reason });
    }
  });
  it('the app ref is YS- + 6 Crockford base32 characters', () => {
    expect(C.APP_REF_RE.test('YS-7K2M9Q')).toBe(true);
    for (const bad of ['YS-7K2M9', 'YS-7K2M9QQ', 'YS-ILOU00', 'ys-7k2m9q']) expect(C.APP_REF_RE.test(bad)).toBe(false);
  });
  it('0021: the type check lists every ACTION_TYPE; RLS on every table it creates; additive', () => {
    const sql = readFileSync(MIG, 'utf8');
    const check = sql.slice(sql.indexOf('add constraint link_outbox_type_check'), sql.indexOf('));') + 2);
    const REV6: string[] = ['removeFromFlowStep', 'consentLookup', 'consentFix', 'consentLink', 'recheck', 'busConsentCheck', 'doorSearch', 'reassignStep', 'intakeMark', ...REV27, ...REV28, ...REV29, ...REV36];
    expect([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(C.ACTION_TYPES.filter((t) => !REV6.includes(t)).sort());
    const sql27 = readFileSync(join(ROOT, 'supabase', 'migrations', '0027_link_rev6.sql'), 'utf8');
    const at27 = sql27.indexOf('add constraint link_outbox_type_check'), check27 = sql27.slice(at27, sql27.indexOf('));', at27) + 2);
    expect([...check27.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(C.ACTION_TYPES.filter((t) => t !== 'consentLink' && t !== 'recheck' && t !== 'busConsentCheck' && t !== 'doorSearch' && t !== 'reassignStep' && t !== 'intakeMark' && !REV27.includes(t) && !REV28.includes(t) && !REV29.includes(t) && !REV36.includes(t)).sort()); // 0027: every type then
    const sql31 = readFileSync(join(ROOT, 'supabase', 'migrations', '0031_link_consent_link.sql'), 'utf8');
    const at31 = sql31.indexOf('add constraint link_outbox_type_check'), check31 = sql31.slice(at31, sql31.indexOf('));', at31) + 2);
    expect([...check31.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(C.ACTION_TYPES.filter((t) => t !== 'recheck' && t !== 'busConsentCheck' && t !== 'doorSearch' && t !== 'reassignStep' && t !== 'intakeMark' && !REV27.includes(t) && !REV28.includes(t) && !REV29.includes(t) && !REV36.includes(t)).sort()); // 0031: every type then
    expect(sql31).toMatch(/kind in \('forms','mismatches','unlinked'\)/);
    expect(sql31).not.toMatch(/\b(drop table|rename|alter column)\b/i);
    expect(sql27).toMatch(/alter table link_consent_lookup enable row level security/);
    expect(sql27).not.toMatch(/\b(drop table|rename|alter column)\b/i);
    const tables = [...sql.matchAll(/create table if not exists (\w+)/g)].map((m) => m[1]!);
    expect(tables).toEqual(['link_intake_dates', 'link_intake_rows', 'link_intake_view']);
    for (const t of tables) expect(sql).toMatch(new RegExp(`alter table ${t} enable row level security`));
    expect(sql).not.toMatch(/\b(drop table|rename|alter column)\b/i);
  });
});

describe('UX batch 2026-10-14b (rev 5): optional only', () => {
  it('T12: the flows push takes an optional steps list (the old fixture still parses)', () => {
    const body = clone(load('push-flows.json'));
    expect(C.PUSH_SCHEMAS.flows.parse(body).steps).toBeUndefined();
    const s = { flowId: body.rows[0].flowId, flowName: 'F', stepId: body.rows[0].stepId, stepName: 'S', stepOrder: 0 };
    expect(C.PUSH_SCHEMAS.flows.parse({ ...body, steps: [s] }).steps).toEqual([s]);
    rejects(C.PUSH_SCHEMAS.flows, { ...body, steps: [{ ...s, stepId: 'x' }] });
  });
  it('T8: leaders request is the envelope; the reply is names', () => {
    expect(C.LeadersRequest.parse({ contractVersion: 1, consoleId: load('claim-request.json').consoleId }).contractVersion).toBe(1);
    expect(C.LeadersResponse.parse({ contractVersion: 1, names: ['Sam Lee'] }).names).toEqual(['Sam Lee']);
  });
});

describe('link contract: rev 6 (R1 consent, R4 remove, R2 consent lookup / fix)', () => {
  it('roster and flow rows carry an optional consent flag; an unknown value is refused', () => {
    expect(C.PUSH_SCHEMAS.roster.parse(load('push-roster-rev6.json')).rows.map((r) => r.consent)).toEqual(['ok', 'contact', 'all', 'unknown']);
    C.PUSH_SCHEMAS.roster.parse(load('push-roster.json')); // an older console sends none
    const bad = clone(load('push-roster-rev6.json')); bad.rows[0].consent = 'maybe'; rejects(C.PUSH_SCHEMAS.roster, bad);
    const badF = clone(load('push-flows-rev6.json')); badF.rows[0].consent = 'no'; rejects(C.PUSH_SCHEMAS.flows, badF);
  });
  it('isDnc is contact or all only', () => {
    expect(['ok', 'contact', 'all', 'unknown', null, undefined].map((c) => C.isDnc(c))).toEqual([false, true, true, false, false, false]);
  });
  it('the three new payloads are strict', () => {
    rejects(C.PAYLOAD_SCHEMAS.removeFromFlowStep, { rowId: load('claim-response-rev6.json').rows[0].payload.rowId });
    rejects(C.PAYLOAD_SCHEMAS.consentLookup, { kind: 'forms', page: 0, ref: '0a000000-0000-4000-8000-000000000202' });
    rejects(C.PAYLOAD_SCHEMAS.consentLookup, { kind: 'forms', page: 1, ref: '0a000000-0000-4000-8000-000000000202', q: 'a name' });
    rejects(C.PAYLOAD_SCHEMAS.consentFix, { personId: '9e000000-0000-4000-8000-000000000003' });
  });
  it('L6: consentLink and the unlinked lookup kind', () => {
    const sub = '5c000000-0000-4000-8000-000000000002', person = '9e000000-0000-4000-8000-000000000003';
    C.PAYLOAD_SCHEMAS.consentLink.parse({ subId: sub, personId: person });
    C.PAYLOAD_SCHEMAS.consentLink.parse({ subId: sub, personId: null });
    rejects(C.PAYLOAD_SCHEMAS.consentLink, { subId: sub });
    rejects(C.PAYLOAD_SCHEMAS.consentLink, { subId: sub, personId: person, note: 'x' });
    C.PAYLOAD_SCHEMAS.consentLookup.parse({ kind: 'unlinked', page: 1, ref: '0a000000-0000-4000-8000-000000000202' });
    const u = clone(load('push-consent-lookup-unlinked.json')); u.rows[0].personId = person; rejects(C.PUSH_SCHEMAS.consentLookup, u);
    const v = clone(load('push-consent-lookup-unlinked.json')); v.rows[0].names = ['a', 'b', 'c', 'd', 'e']; rejects(C.PUSH_SCHEMAS.consentLookup, v);
    const w = clone(load('push-consent-lookup-unlinked.json')); w.kind = 'forms'; rejects(C.PUSH_SCHEMAS.consentLookup, w);
  });
  it('Consents Other (rev 8): kind other, strict rows, date and source go together, display fields only', () => {
    C.PAYLOAD_SCHEMAS.consentLookup.parse({ kind: 'other', page: 1, ref: '0a000000-0000-4000-8000-000000000206' });
    const ok = C.PUSH_SCHEMAS.consentLookup.parse(load('push-consent-lookup-other.json'));
    expect(ok.kind).toBe('other');
    expect(C.CONSENT_LOOKUP_KINDS).toEqual(['forms', 'mismatches', 'unlinked', 'other']);
    const x = clone(load('push-consent-lookup-other.json')); x.rows[0].subId = x.rows[0].personId; rejects(C.PUSH_SCHEMAS.consentLookup, x); // strict
    const y = clone(load('push-consent-lookup-other.json')); y.rows[0].source = null; rejects(C.PUSH_SCHEMAS.consentLookup, y); // a date needs its source
    const z2 = clone(load('push-consent-lookup-other.json')); z2.rows[1].source = 'parent note'; rejects(C.PUSH_SCHEMAS.consentLookup, z2); // no date, no source
    const s = clone(load('push-consent-lookup-other.json')); s.rows[0].source = 'step due'; rejects(C.PUSH_SCHEMAS.consentLookup, s); // no step-0 due fallback
    const l = clone(load('push-consent-lookup-other.json')); l.rows[0].link = 'http://x.test/'; rejects(C.PUSH_SCHEMAS.consentLookup, l);
    const k = clone(load('push-consent-lookup-other.json')); k.kind = 'unlinked'; rejects(C.PUSH_SCHEMAS.consentLookup, k);
  });
  it('rev 9 (R4): a completeStep payload may carry notReceived: true only', () => {
    const row = C.ClaimResponse.parse(load('claim-response-rev9.json')).rows[0]!;
    expect(row.type).toBe('completeStep');
    expect(C.PAYLOAD_SCHEMAS.completeStep.parse(row.payload)).toMatchObject({ notReceived: true });
    const { notReceived: _n, ...plain } = row.payload as Record<string, unknown>;
    C.PAYLOAD_SCHEMAS.completeStep.parse(plain); // optional: a rev 8 row still parses
    rejects(C.PAYLOAD_SCHEMAS.completeStep, { ...plain, notReceived: false });
    rejects(C.PAYLOAD_SCHEMAS.completeStep, { ...plain, notReceived: 'yes' });
  });
  it('rev 10 (R8): a flows row may carry textedOn (a date or null); optional, so an older row still parses', () => {
    const p = C.PUSH_SCHEMAS.flows.parse(load('push-flows-rev10.json'));
    expect(p.rows.map((r) => r.textedOn)).toEqual(['2026-10-12', null]);
    expect(C.PUSH_SCHEMAS.flows.parse(load('push-flows-rev6.json')).rows.every((r) => r.textedOn === undefined)).toBe(true);
    const bad = clone(load('push-flows-rev10.json')); bad.rows[0].textedOn = '12/10/2026'; rejects(C.PUSH_SCHEMAS.flows, bad);
  });
  it('rev 13: a flows row may carry serviceVisits (int 0-999 or null); optional; MIN_CONSOLE_REV stays 12', () => {
    const p = C.PUSH_SCHEMAS.flows.parse(load('push-flows-rev13.json'));
    expect(p.rows.map((r) => r.serviceVisits)).toEqual([2, 0, null]);
    expect(C.PUSH_SCHEMAS.flows.parse(load('push-flows-rev10.json')).rows.every((r) => r.serviceVisits === undefined)).toBe(true);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    for (const v of [-1, 1.5, 1000, '2']) { const bad = clone(load('push-flows-rev13.json')); bad.rows[0].serviceVisits = v; rejects(C.PUSH_SCHEMAS.flows, bad); }
  });
  it('rev 14 (X1): a claim reply may carry site (the location facts); optional; MIN_CONSOLE_REV stays 12', () => {
    expect(C.ClaimResponse.parse(load('claim-response-rev14.json')).site).toEqual({ timeZone: 'Australia/Brisbane', serviceDay: 5,
      consentCutoff: '09:00', peopleFlowPrefix: 'Brisbane - Youth - New People', consentFlowPrefix: 'Brisbane - Youth - Parent Consent' });
    expect(C.ClaimResponse.parse(load('claim-response-rev9.json')).site).toBeUndefined(); // an older reply still parses
    expect(C.MIN_CONSOLE_REV).toBe(12);
    for (const [k, v] of [['serviceDay', 7], ['serviceDay', 1.5], ['consentCutoff', '9:00'], ['timeZone', 5], ['peopleFlowPrefix', null]] as const) {
      const bad = clone(load('claim-response-rev14.json')); bad.site[k] = v; rejects(C.ClaimResponse, bad);
    }
  });
  it('rev 15 (L7): the recheck type names an unclear row, its own type, payload and sent-log key; optional capability', () => {
    const row = C.ClaimResponse.parse(load('claim-response-rev15.json')).rows[0]!;
    expect(row.type).toBe('recheck');
    const p = C.PAYLOAD_SCHEMAS.recheck.parse(row.payload);
    (C.PAYLOAD_SCHEMAS[p.type] as z.ZodTypeAny).parse(p.payload); // the ref row's own payload, by its own type
    expect(C.LINK_REV).toBeGreaterThanOrEqual(15);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    const not: string[] = [...C.INTAKE_TYPES, 'consentLookup', 'consentLink', 'recheck', 'busConsentCheck', 'doorSearch', ...REV27, ...REV28, ...REV29, ...REV36];
    expect([...C.RECHECK_TYPES].sort()).toEqual(C.ACTION_TYPES.filter((t) => !not.includes(t)).sort());
    const req = load('claim-request.json');
    expect(C.ClaimRequest.parse({ ...req, capabilities: { ...req.capabilities, recheck: 'live' } }).capabilities.recheck).toBe('live');
    expect(C.ClaimRequest.parse(req).capabilities.recheck).toBeUndefined(); // an older console sends none
    for (const bad of [{ type: 'intakeSave' }, { type: 'recheck' }, { ref: 'X' }, { extra: 1 }, { sentLogKey: '' }]) {
      rejects(C.PAYLOAD_SCHEMAS.recheck, { ...row.payload, ...bad });
    }
  });
  it('0041: widens only the outbox type check, adding recheck (every other type kept)', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0041_link_recheck.sql'), 'utf8');
    const at = sql.indexOf('add constraint link_outbox_type_check'), check = sql.slice(at, sql.indexOf('));', at) + 2);
    expect([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(C.ACTION_TYPES.filter((t) => t !== 'busConsentCheck' && t !== 'doorSearch' && t !== 'reassignStep' && t !== 'intakeMark' && !REV27.includes(t) && !REV28.includes(t) && !REV29.includes(t) && !REV36.includes(t)).sort()); // 0041: every type then
    expect(sql).not.toMatch(/\b(drop table|rename|alter column|delete|truncate)\b/i);
  });
  it('rev 15 (L2): an unlinked row may carry formName and linkedIds (2-10 uuids); both optional; MIN_CONSOLE_REV stays 12', () => {
    const p = C.PUSH_SCHEMAS.consentLookup.parse(load('push-consent-lookup-unlinked-rev15.json')) as any;
    expect(p.rows.map((r: any) => r.formName)).toEqual(['Jamie, Riley & Morgan Sample', 'Casey Test']);
    expect(p.rows[1].linkedIds).toHaveLength(2);
    const old = C.PUSH_SCHEMAS.consentLookup.parse(load('push-consent-lookup-unlinked.json')) as any; // an older push still parses
    expect(old.rows.every((r: any) => r.formName === undefined && r.linkedIds === undefined)).toBe(true);
    expect(C.LINK_REV).toBeGreaterThanOrEqual(15);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    for (const v of [[], ['x', 'y'], ['9e000000-0000-4000-8000-000000000003']]) { const bad = clone(load('push-consent-lookup-unlinked-rev15.json')); bad.rows[1].linkedIds = v; rejects(C.PUSH_SCHEMAS.consentLookup, bad); }
    const bad = clone(load('push-consent-lookup-unlinked-rev15.json')); bad.rows[0].formName = 5; rejects(C.PUSH_SCHEMAS.consentLookup, bad);
  });
  it('0039: adds only link_flow_people.service_visits, additive', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0039_link_flow_service_visits.sql'), 'utf8');
    expect(sql).toMatch(/alter table link_flow_people add column if not exists service_visits int;/);
    expect(sql).not.toMatch(/(drop|delete|truncate)/i);
  });
  it('0037: adds only link_flow_people.texted_on, additive', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0037_link_flow_texted_on.sql'), 'utf8');
    expect(sql).toMatch(/alter table link_flow_people add column if not exists texted_on date;/);
    expect(sql).not.toMatch(/(drop |rename|alter column)/i);
  });
  it('0033: widens only the consentLookup kind check (same shape as 0031), additive', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0033_link_consent_other.sql'), 'utf8');
    expect(sql).toMatch(/alter table link_consent_lookup drop constraint if exists link_consent_lookup_kind_check;/);
    expect(sql).toMatch(/kind in \('forms','mismatches','unlinked','other'\)/);
    expect(sql).not.toMatch(/link_outbox/);
    expect(sql).not.toMatch(/(drop table|rename|alter column)/i);
  });
  it('a consentLookup push is strict: unknown keys and a mismatch row with no diff are refused', () => {
    const f = clone(load('push-consent-lookup-forms.json')); f.rows[0].email = 'x@example.com'; rejects(C.PUSH_SCHEMAS.consentLookup, f);
    const m = clone(load('push-consent-lookup-mismatches.json')); m.rows[0].diffs = []; rejects(C.PUSH_SCHEMAS.consentLookup, m);
    const k = clone(load('push-consent-lookup-forms.json')); k.kind = 'mismatches'; rejects(C.PUSH_SCHEMAS.consentLookup, k);
  });
});

describe('link contract: rev 17 (claim reply modules)', () => {
  it('rev 17 parses with and without modules; a bad value is rejected', () => {
    const r = C.ClaimResponse.parse(load('claim-response-rev17.json'));
    expect(r.linkRev).toBe(17);
    expect(r.modules).toEqual({ checkin: 'on', lifegroupReport: 'admin', flows: 'on', newYouthForms: 'on', intakeAdmin: 'on', lifegroups: true, connectionAudit: false });
    const none = clone(load('claim-response-rev17.json')); delete none.modules;
    expect(C.ClaimResponse.parse(none).modules).toBeUndefined();
    const bad = clone(load('claim-response-rev17.json')); bad.modules.checkin = 'shadow'; rejects(C.ClaimResponse, bad);
  });
});

describe('link contract: rev 16 (Connection Audit push, spec 2026-10-22 §3)', () => {
  const svc = () => clone(load('push-audit-service.json'));
  it('LINK_REV is 18, MIN_CONSOLE_REV stays 12; audit is a push kind, never a mirror kind', () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(C.PUSH_KINDS).toContain('audit');
    expect(C.MIRROR_KINDS as readonly string[]).not.toContain('audit');
    expect(C.PUSH_SCHEMAS.audit).toBe(C.AuditPush);
  });
  it('one ok fixture per source, a failed body, and a response with every status', () => {
    const srcs = ['service', 'group', 'team', 'connect', 'decision'].map((s) => C.AuditPush.parse(load(`push-audit-${s}.json`)).source);
    expect(srcs).toEqual([...C.AUDIT_SOURCES]);
    expect(C.AuditPush.parse(load('push-audit-failed.json'))).toMatchObject({ status: 'failed', reason: 'timeout' });
    expect(load('push-audit-response.json').map((r: any) => r.status).sort()).toEqual(['failed-recorded', 'shape', 'stale', 'stored']);
    // spec §3.4: applied is true only for stored (failed-recorded changes failure fields, never data)
    for (const r of load('push-audit-response.json')) expect(r.applied, r.status).toBe(r.status === 'stored');
  });
  it('audit-form-headers.json is exactly AUDIT_FORM_HEADERS, in order (the console filters with this file)', () => {
    expect(load('audit-form-headers.json')).toEqual([...C.AUDIT_FORM_HEADERS]);
  });
  it('400: a row whose length differs from the headers', () => {
    const b = svc(); b.rows[1].pop(); rejects(C.AuditPush, b);
    const g = clone(load('push-audit-group.json')); g.rows[0].push(''); rejects(C.AuditPush, g);
  });
  it('400: the row cap +1 (service 3000, team 1500, group 8000)', () => {
    for (const [f, cap] of [['push-audit-service.json', 3000], ['push-audit-team.json', 1500], ['push-audit-group.json', 8000]] as const) {
      const b = clone(load(f)); const row = b.rows[0];
      C.AuditPush.parse({ ...b, rows: Array(cap).fill(row) });
      rejects(C.AuditPush, { ...b, rows: Array(cap + 1).fill(row) });
    }
  });
  it('400: an unknown key, on an ok body and on a failed body', () => {
    rejects(C.AuditPush, { ...svc(), note: 'x' });
    rejects(C.AuditPush, { ...load('push-audit-failed.json'), rows: [] });
  });
  it('400: an unlisted form header (connect, decision); service headers stay free', () => {
    const c = clone(load('push-audit-connect.json')); c.headers[5] = 'Prayer Request'; rejects(C.AuditPush, c);
    const d = clone(load('push-audit-decision.json')); d.headers[1] = 'first name'; rejects(C.AuditPush, d); // exact spelling only
    // forms carry no phone (spec delta 35): the Decision form's own phone column and a Mobile column are refused
    const p = clone(load('push-audit-decision.json')); p.headers[2] = "What's your phone number?"; rejects(C.AuditPush, p);
    const m = clone(load('push-audit-connect.json')); m.headers[5] = 'Mobile'; rejects(C.AuditPush, m);
    const s = svc(); s.headers[7] = 'Prayer Request'; C.AuditPush.parse(s);
  });
  it('400: a non-Z exportedAt or takenAt', () => {
    rejects(C.AuditPush, { ...svc(), exportedAt: '2026-10-16T21:03:20+10:00' });
    rejects(C.AuditPush, { ...svc(), takenAt: '2026-10-16' });
  });
  it('a cell over 200 is cut (push tolerance); a header over 120 is refused; an empty header is allowed', () => {
    const b = svc(); b.rows[0][0] = 'x'.repeat(250);
    expect((C.AuditPush.parse(b) as { rows: string[][] }).rows[0]![0]).toBe('x'.repeat(200));
    const h = svc(); h.headers[7] = 'h'.repeat(121); rejects(C.AuditPush, h);
    expect((C.AuditPush.parse(load('push-audit-group.json')) as { headers: string[] }).headers[0]).toBe('');
  });
  it('a failed body names read/timeout/budget/empty (shape is YS-side only) and one of the five sources', () => {
    const f = load('push-audit-failed.json');
    for (const reason of C.AUDIT_FAIL) C.AuditPush.parse({ ...f, reason });
    rejects(C.AuditPush, { ...f, reason: 'shape' });
    rejects(C.AuditPush, { ...f, source: 'flows' });
  });
});

describe('link contract: rev 18 (bus consent forms, spec 2026-10-22 bus consent §7)', () => {
  it('LINK_REV 18, MIN_CONSOLE_REV 12; busConsentCheck is a type with an empty payload; busConsentForms is a push kind', () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(C.ACTION_TYPES).toContain('busConsentCheck');
    expect(C.PAYLOAD_SCHEMAS.busConsentCheck.parse({})).toEqual({});
    rejects(C.PAYLOAD_SCHEMAS.busConsentCheck, { x: 1 });
    expect(C.PUSH_KINDS).toContain('busConsentForms');
    expect(C.MIRROR_KINDS as readonly string[]).not.toContain('busConsentForms');
  });
  it('the rev 18 claim reply carries one busConsentCheck row; a claim may list the capability', () => {
    const r = C.ClaimResponse.parse(load('claim-response-rev18.json'));
    expect(r.linkRev).toBe(18);
    expect(r.rows.map((x) => x.type)).toEqual(['busConsentCheck']);
    const req = clone(load('claim-request.json')); req.capabilities.busConsentCheck = 'live';
    expect(C.ClaimRequest.parse(req).capabilities.busConsentCheck).toBe('live');
  });
  it('a 2-child push parses; strict rows; bad values refused', () => {
    const p = C.BusConsentFormsPush.parse(load('push-bus-consent-forms.json'));
    expect(p.rows.map((x) => [x.submissionId, x.childIndex])).toEqual([[p.rows[0]!.submissionId, 0], [p.rows[0]!.submissionId, 1]]);
    expect(p.rows[0]!.pickup).toBe(true);
    for (const bad of [{ email: 'x@example.com' }, { childIndex: 10 }, { first: '' }, { gender: 'm' }, { pickup: 'yes' }]) {
      const b = clone(load('push-bus-consent-forms.json')); Object.assign(b.rows[0], bad); rejects(C.BusConsentFormsPush, b);
    }
    const cut = clone(load('push-bus-consent-forms.json')); cut.rows[0].school = 'x'.repeat(500);
    expect(C.BusConsentFormsPush.parse(cut).rows[0]!.school).toHaveLength(80); // push tolerance: cut, not refused
    expect(C.BusConsentFormsResponse.parse(load('push-bus-consent-forms-response.json'))).toMatchObject({ applied: true });
  });
  it('0057 (the newest outbox type check, after 0049): it lists every ACTION_TYPES value', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0057_link_intake_mark.sql'), 'utf8');
    const at = sql.indexOf('add constraint link_outbox_type_check'), check = sql.slice(at, sql.indexOf('));', at) + 2);
    expect([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(C.ACTION_TYPES.filter((t) => !REV27.includes(t) && !REV28.includes(t) && !REV29.includes(t) && !REV36.includes(t)).sort());
  });
  it('0044: two new tables with RLS, unique (submission_id, child_index), drops bus_consents and nothing else', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0044_bus_consent_forms.sql'), 'utf8');
    for (const t of ['bus_consent_forms', 'bus_consent_submits']) {
      expect(sql).toContain(`create table if not exists ${t}`);
      expect(sql).toContain(`alter table ${t} enable row level security`);
    }
    expect(sql).toMatch(/unique \(submission_id, child_index\)/);
    expect([...sql.matchAll(/drop table[^;]*;/gi)].map((m) => m[0])).toEqual(['drop table if exists bus_consents;']);
    expect(sql).not.toMatch(/\b(rename|alter column|truncate)\b/i);
  });
});

describe('link contract: rev 20 (door search, 2026-10-25)', () => {
  it('doorSearch is a type (payload {ref} only) and a push kind, never a mirror kind; MIN_CONSOLE_REV stays 12', () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(C.ACTION_TYPES).toContain('doorSearch');
    rejects(C.PAYLOAD_SCHEMAS.doorSearch, { ref: 'd5000000-0000-4000-8000-000000000001', q: 'Sam' }); // the name rides in the note only
    expect(C.PUSH_KINDS).toContain('doorSearch');
    expect(C.MIRROR_KINDS as readonly string[]).not.toContain('doorSearch');
    const req = clone(load('claim-request.json')); req.capabilities.doorSearch = 'live';
    expect(C.ClaimRequest.parse(req).capabilities.doorSearch).toBe('live');
  });
  it('the push rows are names, grade and gender only (strict); 1-10 rows', () => {
    const p = C.DoorSearchPush.parse(load('push-door-search-rev20.json'));
    expect(p.rows.map((r) => r.firstName)).toEqual(['Sam', 'Samuel']);
    for (const bad of [{ mobile: '0400000000' }, { kind: 'student' }, { grade: 13 }, { firstName: '' }]) {
      const b = clone(load('push-door-search-rev20.json')); Object.assign(b.rows[0], bad); rejects(C.DoorSearchPush, b);
    }
    const none = clone(load('push-door-search-rev20.json')); none.rows = []; rejects(C.DoorSearchPush, none);
    const many = clone(load('push-door-search-rev20.json')); many.rows = Array.from({ length: 11 }, () => many.rows[0]); rejects(C.DoorSearchPush, many);
  });
  it('0049 only widens the outbox type CHECK (additive)', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0049_link_door_search.sql'), 'utf8');
    expect(sql).not.toMatch(/\b(drop table|drop column|rename|alter column|truncate)\b/i);
  });
});

describe('link contract: rev 22 (Reassign changes the leader in Elvanto, 2026-11-06)', () => {
  const R = '9e000000-0000-4000-8000-000000000021', A = '0b6f3a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
  const pay = { rowId: 'f7000000-0000-4000-8000-000000000021', flowId: 'f1000000-0000-4000-8000-000000000002', stepId: 'f5000000-0000-4000-8000-000000000002', personId: R, assignTo: A };
  it('reassignStep is a type; its payload is strict and always names the new assignee (never an unassign)', () => {
    expect(C.ACTION_TYPES).toContain('reassignStep');
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(C.PAYLOAD_SCHEMAS.reassignStep.parse(pay)).toEqual(pay);
    expect(C.PAYLOAD_SCHEMAS.reassignStep.parse({ ...pay, personId: null }).personId).toBeNull();
    for (const bad of [{ assignTo: undefined }, { assignTo: null }, { assignTo: '' }, { note: 'x' }, { assignTo: A.toUpperCase() }]) {
      rejects(C.PAYLOAD_SCHEMAS.reassignStep, { ...pay, ...bad });
    }
    expect((C.RECHECK_TYPES as readonly string[]).includes('reassignStep')).toBe(true); // an unclear one settles by Check again (the row's assignee uuid)
  });
  it('the rev 22 claim reply carries one reassignStep row; a claim may list the capability (optional: an older console omits it)', () => {
    const r = C.ClaimResponse.parse(load('claim-response-rev22.json'));
    expect(r.linkRev).toBe(22);
    expect(r.rows.map((x) => x.type)).toEqual(['reassignStep']);
    C.PAYLOAD_SCHEMAS.reassignStep.parse(r.rows[0]!.payload);
    const req = clone(load('claim-request.json')); req.capabilities.reassignStep = 'live';
    expect(C.ClaimRequest.parse(req).capabilities.reassignStep).toBe('live');
    expect(C.ClaimRequest.parse(load('claim-request.json')).capabilities.reassignStep).toBeUndefined();
  });
  it("a flows push step may carry admins (the CURRENT step's Re-assign list) beside offered; missing = unknown", () => {
    const f = C.PUSH_SCHEMAS.flows.parse(load('push-flows-rev22.json')) as { steps?: { admins?: string[]; offered?: string[] }[] };
    expect(f.steps![0]!.admins).toEqual([A, '9e000000-0000-4000-8000-000000000031']);
    expect(f.steps![0]!.offered).toHaveLength(2);
    expect((C.PUSH_SCHEMAS.flows.parse(load('push-flows-rev21.json')) as { steps?: { admins?: string[] }[] }).steps![0]!.admins).toBeUndefined();
    for (const v of [['self'], Array.from({ length: 501 }, () => A)]) { const b = clone(load('push-flows-rev22.json')); b.steps[0].admins = v; rejects(C.PUSH_SCHEMAS.flows, b); }
  });
  it('0055 only widens the outbox type CHECK (additive)', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0055_link_reassign_step.sql'), 'utf8');
    expect(sql).not.toMatch(/(drop table|drop column|rename|alter column|truncate)/i);
    expect(sql).toContain("'reassignStep'");
  });
});

describe('link contract: rev 23 (roster dob, birthday alerts)', () => {
  it('LINK_REV is 24 now (23 at that rev), MIN_CONSOLE_REV stays 12; the rev 23 roster parses with dob on two student rows', () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(C.PUSH_SCHEMAS.roster.parse(load('push-roster-rev23.json')).rows.map((r) => r.dob))
      .toEqual(['2012-03-16', undefined, '16/03/2012', undefined]); // an odd string is kept here; dobFixes drops it
    expect(C.PUSH_SCHEMAS.roster.parse(load('push-roster.json')).rows[0]!.dob).toBeUndefined(); // a rev 22 console sends none
  });
  it('A6: an odd dob never rejects the push (a non-string is dropped; a string is checked by dobFixes)', () => {
    for (const v of [12345, null, { y: 1 }, ['2010-01-01']]) {
      const b = clone(load('push-roster-rev23.json')); b.rows[0].dob = v;
      expect(C.PUSH_SCHEMAS.roster.parse(b).rows[0]!.dob).toBeUndefined();
    }
    const b = clone(load('push-roster-rev23.json')); b.rows[0].dob = 'x';
    expect(C.PUSH_SCHEMAS.roster.parse(b).rows[0]!.dob).toBe('x'); // spec 6.1: no format check here
  });
  it('the manifest lists the rev 23 fixture', () => expect(Object.keys(load('manifest.json').files)).toContain('push-roster-rev23.json'));
});

describe('link contract: rev 24 (intakeMark, declined plan rows, unclear name)', () => {
  const R = 'f1000000-0000-4000-8000-000000000001';
  const mark = { mode: 'intake', date: '2026-10-16', row: R, mark: 'decline' };
  it('LINK_REV 24, MIN_CONSOLE_REV stays 12; intakeMark is an intake type with a capability key', () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(C.INTAKE_TYPES).toContain('intakeMark');
    const req = load('claim-request.json');
    expect(C.ClaimRequest.parse({ ...req, capabilities: { ...req.capabilities, intakeMark: 'live' } }).capabilities.intakeMark).toBe('live');
  });
  it('intakeMark accepts decline / undo in either mode and rejects anything else (strict)', () => {
    const P = C.PAYLOAD_SCHEMAS.intakeMark;
    expect(P.safeParse(mark).success).toBe(true);
    expect(P.safeParse({ ...mark, mode: 'consent', mark: 'undo' }).success).toBe(true);
    for (const bad of [{ ...mark, mark: 'maybe' }, { ...mark, mode: 'bus' }, { ...mark, row: 'x' }, { ...mark, date: '16/10/2026' },
      { ...mark, extra: 1 }, { mode: 'intake', date: mark.date, row: R }]) expect(P.safeParse(bad).success).toBe(false);
  });
  it('a pushed row may carry declined: true (and only true); the fixture shows one', () => {
    const f = load('push-intake-rev24.json');
    expect(C.PUSH_SCHEMAS.intakePlan.parse(f).rows.map((r) => r.declined)).toEqual([true, undefined]);
    const bad = clone(f); bad.rows[0].declined = false;
    expect(C.PUSH_SCHEMAS.intakePlan.safeParse(bad).success).toBe(false);
    expect(C.PUSH_SCHEMAS.intakePlan.parse(load('push-intake.json')).rows[0]!.declined).toBeUndefined();
  });
  it('an unclear result may carry name (max 120); sent results are unchanged', () => {
    const r = C.ResultRequest.parse(load('result-request-rev24.json')).results;
    expect(r.find((x) => x.outcome === 'unclear')).toMatchObject({ name: 'Ava Sample' });
    const bad = clone(load('result-request-rev24.json')); bad.results[1].name = 'x'.repeat(121);
    expect(C.ResultRequest.safeParse(bad).success).toBe(false);
  });
  it('0057 widens the type check with intakeMark only (every type listed)', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0057_link_intake_mark.sql'), 'utf8');
    const at = sql.indexOf('add constraint link_outbox_type_check'), check = sql.slice(at, sql.indexOf('));', at) + 2);
    expect([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(C.ACTION_TYPES.filter((t) => !REV27.includes(t) && !REV28.includes(t) && !REV29.includes(t) && !REV36.includes(t)).sort());
    expect(sql).not.toMatch(/(drop table|rename|alter column)/i);
  });
});

describe('link contract: rev 26 (tolerant claim capabilities, 2026-11-24)', () => {
  const CR = () => clone(load('claim-request.json'));
  const caps = (c: unknown) => C.ClaimRequest.safeParse({ ...CR(), capabilities: c });
  it('LINK_REV 26; MIN_CONSOLE_REV stays 12; LINK_CONTRACT_VERSION stays 1', () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(C.LINK_CONTRACT_VERSION).toBe(1);
  });
  it('the rev 26 fixture parses: the unknown type is dropped, the missing base key stays missing (= off)', () => {
    const c = C.ClaimRequest.parse(load('claim-request-rev26.json')).capabilities;
    expect(c).not.toHaveProperty('futureType');
    expect(c).not.toHaveProperty('completeStep');
    expect(c.checkIn).toBe('off');
    expect(Object.keys(c).sort()).toEqual(['checkIn', 'checkOut', 'editReport', 'firstTimerCheckIn', 'submitReport']);
  });
  it('more than 64 keys is rejected; 64 is fine', () => {
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}`, 'live']));
    expect(caps(many(64)).success).toBe(true);
    expect(caps(many(65)).success).toBe(false);
  });
  it('a known key with a bad value is still rejected', () => {
    expect(caps({ checkOut: 'locked' }).success).toBe(false);
    expect(caps({ addGroupMember: 'maybe' }).success).toBe(false);
    expect(caps({ futureType: 'whatever', checkIn: 'live' }).success).toBe(true); // an unknown key's value is never read
  });
  it('Review Focus 3: null, an array or a string is rejected; __proto__ / constructor keys are dropped and Object.prototype is untouched', () => {
    for (const bad of [null, [], ['checkIn'], 'x', 1]) expect(caps(bad).success, JSON.stringify(bad)).toBe(false);
    const r = caps(JSON.parse('{"__proto__":"live","constructor":"live","checkIn":"live"}'));
    expect(r.success).toBe(true);
    const c = r.success ? r.data.capabilities : {};
    expect(Object.keys(c)).toEqual(['checkIn']);
    expect(Object.getPrototypeOf(c)).toBe(Object.prototype);
    expect(({} as any).live).toBeUndefined();
    expect(typeof ({} as any).constructor).toBe('function');
  });
  it('Y2-10 (pin): an IntakeNote keep may hold an empty parentPhone', () => {
    C.IntakeNote.parse({ fixes: {}, keeps: { '5b000000-0000-4000-8000-000000000001': { parentPhone: '' } } });
  });
  it('the manifest lists the rev 26 fixture', () => expect(Object.keys(load('manifest.json').files)).toContain('claim-request-rev26.json'));
});

describe('link contract: rev 27 (consent hub, 2026-12-02)', () => {
  const U = (n: number) => `5b000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  it('unclearMark: the server-built shape only (ref, landed, key, push); strict', () => {
    const ok = { ref: U(1), landed: true, sentLogKey: 'complete:parent:' + U(2), push: { mode: 'intake', date: '2026-11-27' } };
    expect(C.PAYLOAD_SCHEMAS.unclearMark.safeParse(ok).success).toBe(true);
    expect(C.PAYLOAD_SCHEMAS.unclearMark.safeParse({ ...ok, push: null }).success).toBe(true);
    for (const bad of [{ ...ok, extra: 1 }, { ...ok, ref: 'x' }, { ...ok, landed: 'yes' }, { ...ok, push: { mode: 'form', date: '2026-11-27' } }, { ...ok, sentLogKey: '' }])
      expect(C.PAYLOAD_SCHEMAS.unclearMark.safeParse(bad).success).toBe(false);
  });
  it('consentApprove: block 0-9; approve needs a person, decline may not have one', () => {
    const ok = { subId: U(1), block: 1, personId: U(2), decision: 'approve' };
    expect(C.PAYLOAD_SCHEMAS.consentApprove.safeParse(ok).success).toBe(true);
    expect(C.PAYLOAD_SCHEMAS.consentApprove.safeParse({ ...ok, personId: null, decision: 'decline' }).success).toBe(true);
    for (const bad of [{ ...ok, personId: null }, { ...ok, block: 10 }, { ...ok, block: -1 }, { ...ok, decision: 'later' }, { ...ok, x: 1 }])
      expect(C.PAYLOAD_SCHEMAS.consentApprove.safeParse(bad).success).toBe(false);
  });
  it('intakeMark: a block row (uuid:digit) needs mode form; later only on a block row', () => {
    const p = { mode: 'form', date: '2026-11-27', row: U(1) + ':2', mark: 'later' };
    expect(C.PAYLOAD_SCHEMAS.intakeMark.safeParse(p).success).toBe(true);
    expect(C.PAYLOAD_SCHEMAS.intakeMark.safeParse({ ...p, mark: 'decline' }).success).toBe(true);
    expect(C.PAYLOAD_SCHEMAS.intakeMark.safeParse({ ...p, mode: 'intake' }).success).toBe(false);
    expect(C.PAYLOAD_SCHEMAS.intakeMark.safeParse({ ...p, row: U(1) }).success).toBe(false); // later on a whole form
    expect(C.PAYLOAD_SCHEMAS.intakeMark.safeParse({ ...p, row: U(1), mark: 'undo' }).success).toBe(true);
    expect(C.PAYLOAD_SCHEMAS.intakeMark.safeParse({ ...p, row: U(1) + ':12' }).success).toBe(false);
  });
  it('the types sit in the right gates; the hub row and the Consent on file outcome parse', () => {
    expect(C.CONSENT_TYPES).toContain('consentApprove');
    expect(C.INTAKE_TYPES).toContain('unclearMark');
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    const row = load('push-consent-lookup-unlinked-rev27.json').rows[0];
    expect(row.blocks).toHaveLength(3);
    expect(C.ConsentUnlinkedRow.safeParse({ ...row, blocks: [] }).success).toBe(false);
    expect(C.ConsentUnlinkedRow.safeParse({ ...row, blocks: [{ ...row.blocks[0], extra: 1 }] }).success).toBe(false);
    expect(load('push-consent-rev27.json').rows[0].outcome).toBe('Consent on file');
  });
  it('0059 widens the type check with the two new types only (every type listed, additive)', () => {
    const sql = readFileSync(join(ROOT, 'supabase', 'migrations', '0059_link_rev27.sql'), 'utf8');
    const at = sql.indexOf('add constraint link_outbox_type_check'), check = sql.slice(at, sql.indexOf('));', at) + 2);
    expect([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(C.ACTION_TYPES.filter((t) => !REV28.includes(t) && !REV29.includes(t) && !REV36.includes(t)).sort()); // 0060 (rev 28) adds consentChoice
    expect(sql).not.toMatch(/(drop table|rename|alter column)/i);
  });
});

describe('link contract: rev 28 fixtures (2026-12-03)', () => {
  it('the claim request offers consentChoice; the response leases one consentChoice row', () => {
    expect(C.ClaimRequest.parse(load('claim-request-rev28.json'))).toMatchObject({ linkRev: 28, capabilities: { consentChoice: 'live' } });
    const rows = C.ClaimResponse.parse(load('claim-response-rev28.json')).rows;
    expect(rows.map((r) => r.type)).toEqual(['consentChoice']);
    expect(rows[0]!.payload).toMatchObject({ choice: 'keepInactive' });
  });
  it('the consent push holds an Inactive-held row, a Left-as-Visitor row (category + inactivate steps) and a 5-step row', () => {
    const rows = C.ConsentPush.parse(load('push-consent-rev28.json')).rows;
    expect(rows).toHaveLength(3);
    expect(rows[0]!.holds[0]!.text).toMatch(/^Profile is Inactive/);
    expect(rows[1]!.outcome).toBe('Left as Visitor, tap again');
    expect(rows[1]!.steps.map((s) => s.action)).toEqual(expect.arrayContaining(['category', 'inactivate']));
    expect(rows[2]!.steps.map((s) => s.action)).toEqual(['category', 'approveForm', 'complete', 'category', 'inactivate']);
  });
  it('the roster push has a student row with both dates and a leader row with neither', () => {
    const rows = C.PUSH_SCHEMAS.roster.parse(load('push-roster-rev28.json')).rows as any[];
    expect(rows.find((r) => r.kind === 'student')).toMatchObject({ consentOn: '2026-03-12', notReceivedOn: '2026-04-01' });
    const leader = rows.find((r) => r.kind === 'leader');
    expect(leader.consentOn).toBeUndefined();
    expect(leader.notReceivedOn).toBeUndefined();
  });
  it('every URL host in the fixtures is the placeholder, loopback or a reserved example domain (a whole-directory scan)', () => {
    const OK = /^(your-org\.elvanto\.com\.au|localhost|127\.0\.0\.1|\[::1\]|(?:[a-z0-9-]+\.)*example\.(?:com|org|net)|(?:[a-z0-9-]+\.)*[a-z0-9-]+\.(?:test|invalid|example))$/i;
    const hosts = new Map<string, string>();
    for (const f of readdirSync(DIR)) for (const m of readFileSync(join(DIR, f), 'utf8').matchAll(/https?:\/\/(\[::1\]|[^/"\s:?#]+)/gi)) hosts.set(m[1]!, f);
    const bad = [...hosts].filter(([h]) => !OK.test(h)).map(([, f]) => f); // names the file, never prints the host
    expect(bad).toEqual([]);
    expect([...hosts.keys()].some((h) => h === 'your-org.elvanto.com.au')).toBe(true); // at least one placeholder host, so a regex that matches nothing cannot pass
  });
});

describe('link contract: rev 29 (2026-12-05, phoneEdit)', () => {
  it('LINK_REV 29; MIN_CONSOLE_REV stays 12; phoneEdit is a type but not a recheck or intake type', () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(C.ACTION_TYPES).toContain('phoneEdit');
    expect(C.RECHECK_TYPES as readonly string[]).not.toContain('phoneEdit');
    expect(C.INTAKE_TYPES as readonly string[]).not.toContain('phoneEdit');
  });
  it('the phoneEdit payload is a person and a field; nothing else', () => {
    const ok = { personId: '9e000000-0000-4000-8000-000000000041', field: 'parentPhone' };
    expect(C.PAYLOAD_SCHEMAS.phoneEdit.safeParse(ok).success).toBe(true);
    expect(C.PAYLOAD_SCHEMAS.phoneEdit.safeParse({ ...ok, field: 'mobile' }).success).toBe(true);
    expect(C.PAYLOAD_SCHEMAS.phoneEdit.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(C.PAYLOAD_SCHEMAS.phoneEdit.safeParse({ ...ok, field: 'email' }).success).toBe(false);
    expect(C.PAYLOAD_SCHEMAS.phoneEdit.safeParse({ ...ok, personId: 'not-a-uuid' }).success).toBe(false);
  });
  it('the claim request offers phoneEdit; the response leases one phoneEdit row whose note is the number', () => {
    expect(C.ClaimRequest.parse(load('claim-request-rev29.json'))).toMatchObject({ linkRev: 29, capabilities: { phoneEdit: 'live' } });
    const rows = C.ClaimResponse.parse(load('claim-response-rev29.json')).rows;
    expect(rows.map((r) => r.type)).toEqual(['phoneEdit']);
    expect(rows[0]!.note).toBe('0400000011');
  });
});

describe('link contract: rev 30 roster category', () => {
  const stuRow = { personId: '9e000000-0000-4000-8000-0000000000a1', firstName: 'Sample', lastName: 'Codeman', gender: null, grade: 9, kind: 'student' };
  const base = { contractVersion: 1, consoleId: '8f5a1c2e-0000-4000-8000-000000000001', takenAt: '2026-12-07T08:30:00.000Z' };
  const row = (c: unknown) => C.PUSH_SCHEMAS.roster.parse({ ...base, rows: [{ ...stuRow, category: c }] }).rows[0] as any;
  it('trims, keeps null, treats a missing key as absent, drops a bad value without rejecting the push', () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(row('  Church Member ').category).toBe('Church Member');
    expect(row(null).category).toBeNull();
    expect(row(undefined).category).toBeUndefined();
    for (const bad of ['', '   ', 'x'.repeat(81), 42, {}]) expect(row(bad).category).toBeUndefined();
  });
  it('the rev 30 fixture parses and carries a string, a null and an absent category', () => {
    const rows = C.PUSH_SCHEMAS.roster.parse(load('push-roster-rev30.json')).rows as any[];
    expect(rows.some((r) => typeof r.category === 'string')).toBe(true);
    expect(rows.some((r) => r.category === null)).toBe(true);
    expect(rows.some((r) => !('category' in r) || r.category === undefined)).toBe(true);
    C.PUSH_SCHEMAS.roster.parse(load('push-roster-rev28.json'));
  });
});

describe('link contract: rev 31 roster parentName', () => {
  const stuRow = { personId: '9e000000-0000-4000-8000-0000000000a1', firstName: 'Sample', lastName: 'Codeman', gender: null, grade: 9, kind: 'student' };
  const base = { contractVersion: 1, consoleId: '8f5a1c2e-0000-4000-8000-000000000001', takenAt: '2026-12-07T02:30:00.000Z' };
  const row = (c: unknown) => C.PUSH_SCHEMAS.roster.parse({ ...base, rows: [{ ...stuRow, parentName: c }] }).rows[0] as any;
  it('trims, strips hidden characters, keeps null, treats a missing key as absent, drops a bad value without rejecting the push', () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
    expect(row('  Pat Sample ').parentName).toBe('Pat Sample');
    expect(row('Pat​ Sample').parentName).toBe('Pat Sample');
    expect(row(null).parentName).toBeNull();
    expect(row(undefined).parentName).toBeUndefined();
    for (const bad of ['', '   ', '​​', ' ​ ', 'x'.repeat(121), 42, {}]) expect(row(bad).parentName).toBeUndefined();
  });
  it('the rev 31 fixture parses and carries a string, a null and an absent parentName', () => {
    const rows = C.PUSH_SCHEMAS.roster.parse(load('push-roster-rev31.json')).rows as any[];
    expect(rows.some((r) => typeof r.parentName === 'string')).toBe(true);
    expect(rows.some((r) => r.parentName === null)).toBe(true);
    expect(rows.some((r) => !('parentName' in r) || r.parentName === undefined)).toBe(true);
  });
});

describe("link contract: rev 32 claim health + /sync/texts", () => {
  const claim = (extra: Record<string, unknown>) => C.ClaimRequest.parse({ ...load("claim-request-rev32.json"), ...extra }) as any;
  const full = () => load("claim-request-rev32.json").health;
  it("LINK_REV is 33, MIN_CONSOLE_REV stays 12", () => {
    expect(C.LINK_REV).toBe(37);
    expect(C.MIN_CONSOLE_REV).toBe(12);
  });
  it("claim parses with no health and linkRev 31 (old console)", () => {
    const old = load("claim-request.json");
    const r = C.ClaimRequest.parse({ ...old, linkRev: 31 }) as any;
    expect(r.health).toBeUndefined();
  });
  it("claim parses with full health (equals the fixture content)", () => {
    expect(claim({}).health).toEqual(full());
  });
  it("malformed health block: claim parses, health undefined", () => {
    for (const bad of ["x", 7, []]) expect(claim({ health: bad }).health).toBeUndefined();
  });
  it("one bad member: that member dropped, other three kept", () => {
    const h = full();
    const r = claim({ health: { ...h, update: { ...h.update, at: undefined } } });
    expect(r.health.update).toBeUndefined();
    expect(r.health.lastFriday).toEqual(h.lastFriday);
    expect(r.health.digest).toEqual(h.digest);
    expect(r.health.mail).toEqual(h.mail);
    expect(claim({ health: { ...h, lastFriday: { ...h.lastFriday, code: "SIGTERM" } } }).health.lastFriday.code).toBe("SIGTERM");
    for (const code of ["x".repeat(41), "has space", ""]) expect(claim({ health: { ...h, lastFriday: { ...h.lastFriday, code } } }).health.lastFriday).toBeUndefined();
    expect(claim({ health: { ...h, mail: { ...h.mail, since: "yesterday" } } }).health.mail).toBeUndefined();
  });
  it("rev 33: health.backup parses, null stays null, a bad one is dropped alone", () => {
    const h = load("claim-request-rev33.json").health;
    const b = (backup: unknown) => claim({ health: { ...h, backup } }).health;
    expect(claim({ health: h }).health).toEqual(h);
    expect(b(null).backup).toBeNull();
    expect(b({ ok: true, at: null, lastOkAt: null, code: null }).backup).toEqual({ ok: true, at: null, lastOkAt: null, code: null });
    for (const bad of [{ ...h.backup, ok: "yes" }, { ...h.backup, lastOkAt: "monday" }, { ...h.backup, code: "has space" }]) {
      expect(b(bad).backup).toBeUndefined();
      expect(b(bad).mail).toEqual(h.mail);
    }
  });
  it("health.formsShort: a refused form list parses, counts only; absent on an older console; a bad one is dropped alone", () => {
    const h = load("claim-request-rev33.json").health;
    const f = (formsShort: unknown) => claim({ health: { ...h, formsShort } }).health;
    expect(claim({ health: h }).health).toEqual(h);
    expect(f(null).formsShort).toBeNull();
    for (const kind of ["consent", "child", "parent"]) expect(f({ kind, n: 2, last: 25 }).formsShort).toEqual({ kind, n: 2, last: 25 });
    for (const bad of [{ kind: "other", n: 2, last: 25 }, { kind: "child", n: -1, last: 25 }, { kind: "child", n: 2 }]) {
      expect(f(bad).formsShort).toBeUndefined();
      expect(f(bad).mail).toEqual(h.mail);
    }
  });
  it("null members stay null (a fresh console sends four nulls)", () => {
    const r = claim({ health: { lastFriday: null, digest: null, mail: null, update: null } });
    expect(r.health).toEqual({ lastFriday: null, digest: null, mail: null, update: null });
  });
  it("the three rev-32 fixtures parse", () => {
    C.ClaimRequest.parse(load("claim-request-rev32.json"));
    C.TextsRequest.parse(load("texts-request-rev32.json"));
    C.TextsResponse.parse(load("texts-response-rev32.json"));
  });
  it("texts reply has no name fields (keys are exactly row and ymd)", () => {
    const t = load("texts-response-rev32.json");
    for (const x of t.texts) expect(Object.keys(x).sort()).toEqual(["row", "ymd"]);
    expect(Object.keys(C.TextsResponse.parse({ texts: [{ row: "r", ymd: "2026-12-05", name: "Sample Dummyton" }], truncated: false }).texts[0]!).sort()).toEqual(["row", "ymd"]);
  });
});

describe('link contract: rev 36 (2026-12-25, Matching refresh + grade / gender)', () => {
  const P = '9e000000-0000-4000-8000-000000000051';
  it('rosterRefresh names 1 to 25 people', () => {
    const ids = (n: number) => ({ ref: P, personIds: Array.from({ length: n }, () => P) });
    C.PAYLOAD_SCHEMAS.rosterRefresh.parse(ids(25));
    rejects(C.PAYLOAD_SCHEMAS.rosterRefresh, ids(26));
    rejects(C.PAYLOAD_SCHEMAS.rosterRefresh, ids(0));
  });
  it('profileSet takes only a value of its field, and always says what was seen', () => {
    const set = (field: string, value: string) => ({ personId: P, field, value, seen: null });
    for (const [f, v] of [['grade', '6'], ['grade', '12'], ['gender', 'male'], ['gender', 'female']]) C.PAYLOAD_SCHEMAS.profileSet.parse(set(f!, v!));
    for (const [f, v] of [['grade', '5'], ['grade', '13'], ['grade', 'male'], ['gender', 'other'], ['gender', '9']]) rejects(C.PAYLOAD_SCHEMAS.profileSet, set(f!, v!));
    rejects(C.PAYLOAD_SCHEMAS.profileSet, { personId: P, field: 'grade', value: '9' });
    rejects(C.PAYLOAD_SCHEMAS.profileSet, { ...set('grade', '9'), seen: '' });
  });
  it('the value-differs result carries Elvanto’s own label', () => {
    const r = C.ResultRequest.parse(load('result-request-rev36.json')).results;
    expect(r.find((x) => x.outcome === 'refused')).toMatchObject({ reason: 'value-differs', detail: 'Year 8' });
  });
});

describe('link contract: rev 37 (2026-12-25, a profile whose own consent answers clash)', () => {
  const P = '9e000000-0000-4000-8000-000000000061';
  const rows = () => clone(load('push-consent-lookup-mismatches-rev37.json').rows);
  it('a Mismatches row needs a difference or a clash; Clear (seen) needs its date', () => {
    const [assumed, both] = rows();
    C.ConsentMismatchRow.parse(assumed); C.ConsentMismatchRow.parse(both);
    const { notReceived: _n, seen: _s, ...bare } = assumed;
    rejects(C.ConsentMismatchRow, bare);
    rejects(C.ConsentMismatchRow, { ...bare, seen: assumed.seen, bothDates: true });
    rejects(C.ConsentMismatchRow, { ...assumed, notReceived: 'last week' }); // no Clear for a date the console cannot read
    C.ConsentMismatchRow.parse({ ...bare, notReceived: 'last week' });
  });
  it('consentClear always says which date and which answers the admin saw', () => {
    const ok = { personId: P, date: '07/10/2026', seen: '0123456789abcdef' };
    C.PAYLOAD_SCHEMAS.consentClear.parse(ok);
    for (const bad of [{ date: '2026-10-07' }, { date: undefined }, { seen: undefined }, { seen: '' }, { extra: 1 }]) rejects(C.PAYLOAD_SCHEMAS.consentClear, { ...ok, ...bad });
  });
});
