import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as EF from '../services/elvanto-forms';
import { brisbaneElvanto } from './helpers/brisbane-elvanto';
const BRIS = brisbaneElvanto();
import { makeRef } from '../services/new-youth.service';
import { APP_REF_RE } from '../core/link-contract';

const studentHtml = readFileSync(join(__dirname, 'fixtures/elvanto-student-form.html'), 'utf8');
const parentHtml = readFileSync(join(__dirname, 'fixtures/elvanto-parent-form.html'), 'utf8');

const SAMPLE: EF.NewYouth = {
  host: 'Sam Host', firstName: 'Alex', lastName: 'Test', dob: '03/04/2012',
  gender: 'f', grade: '8', school: 'Citipointe Christian College', mobile: '0412345678',
  address: { street: '1 Test St', suburb: 'Carindale', state: 'QLD', postcode: '4152' },
  allergies: ['Nut Allergy', 'Asthmatic'], conditions: ['ADHD'], medicalNotes: 'Carries a puffer',
  parentFirst: 'Pat', parentLast: 'Test', parentMobile: '0498765432', parentGender: 'm',
};

describe('toAuMobile', () => {
  it.each([
    ['0412 345 678', '0412345678'], ['+61 412 345 678', '0412345678'], ['61412345678', '0412345678'],
    ['412345678', '0412345678'], ['(04) 1234-5678', '0412345678'], ['+61 0412 345 678', '0412345678'],
  ])('%s → %s', (raw, want) => expect(EF.toAuMobile(raw)).toBe(want));
  it.each(['', '12345', '0298765432', '04123456789', '0061412345678'])('refuses %s', (raw) => expect(EF.toAuMobile(raw)).toBeNull());
});

// Same results as 11.1's capName (youth-plan.js), so 11.1 never offers a capital fix on these forms.
describe('tidyName', () => {
  it.each([
    ['smith', 'Smith'], ['SMITH', 'Smith'], ["o'brien", "O'Brien"], ['o’brien', 'O’Brien'], ['mary-jane', 'Mary-Jane'],
    ['  van   der berg ', 'Van Der Berg'], ['McDonald', 'McDonald'], ['mcDonald', 'McDonald'], ['de Souza', 'De Souza'],
    ['j.d.', 'J.D.'], ['Jo', 'Jo'],
  ])('%s → %s', (raw, want) => expect(EF.tidyName(raw)).toBe(want));
});

describe('isoToDmy', () => {
  const today = new Date('2026-10-11T00:00:00Z');
  it('converts a real date', () => expect(EF.isoToDmy('2012-04-03', today)).toBe('03/04/2012'));
  it.each(['2012-02-30', '12-04-2012', '', '2026-10-01', '1990-01-01'])('refuses %s', (iso) => expect(EF.isoToDmy(iso, today)).toBeNull());
});

describe('T4 (X19): the app submission ref is never on the forms (2026-10-24)', () => {
  const HOST = 'submissions[0][forms_custom_field][70d2227e-1a78-47c0-be6d-4fd8ddc12735]';
  it('the host answer is the host only, on both forms; both bodies still match the real forms', () => {
    const s = EF.studentBody({ ...SAMPLE, ref: 'YS-7K2M9Q' }, EF.honeypotName(studentHtml)!, BRIS);
    expect(s.get(HOST)).toBe('Sam Host');
    expect(s.toString()).not.toContain('YS-7K2M9Q');
    expect(EF.shapeProblems(studentHtml, s, BRIS)).toEqual([]);
    const p = EF.parentBody({ ...SAMPLE, ref: 'YS-7K2M9Q' }, EF.honeypotName(parentHtml)!, BRIS);
    expect(p.toString()).not.toContain('YS-7K2M9Q');
    expect(EF.shapeProblems(parentHtml, p, BRIS)).toEqual([]);
    expect(EF.studentBody(SAMPLE, 'elvanto1', BRIS).get(HOST)).toBe('Sam Host'); // no ref: unchanged
  });
  it('makeRef: YS- + 6 Crockford base32, varied', () => {
    const refs = Array.from({ length: 200 }, () => makeRef());
    for (const r of refs) expect(r).toMatch(APP_REF_RE);
    expect(new Set(refs).size).toBeGreaterThan(190);
  });
});

describe('bodies match the real forms', () => {
  it('student body: every name and option id exists on the real student form', () => {
    const hp = EF.honeypotName(studentHtml)!;
    expect(hp).toMatch(/^elvanto\d+$/);
    expect(EF.shapeProblems(studentHtml, EF.studentBody(SAMPLE, hp, BRIS), BRIS)).toEqual([]);
    expect(EF.shapeProblems(studentHtml, EF.studentBody({ ...SAMPLE, allergies: [], conditions: [] }, hp, BRIS), BRIS)).toEqual([]);
  });
  it('parent body: every name and option id exists on the real parent form', () => {
    const hp = EF.honeypotName(parentHtml)!;
    expect(EF.shapeProblems(parentHtml, EF.parentBody(SAMPLE, hp, BRIS), BRIS)).toEqual([]);
  });
  it('student body carries the fixed answers, the parent once, and empty honeypots', () => {
    const b = EF.studentBody(SAMPLE, 'elvanto1', BRIS);
    expect(b.get('submissions[0][people_custom_field][bab736a4-dbe8-4a0c-ae3e-7c2c5799f9a3]')).toBe('Pat Test');
    expect(b.get('submissions[0][people_custom_field][c184c020-76ce-11e5-9d36-06ba798128be]')).toBe('0498765432');
    expect(b.get('submissions[0][forms_custom_field][4c438bd3-d34e-4e21-bfa5-2ceeb60064bc]')).toBe('575602b7-2cfc-41be-a18a-4d37b9a006e4');
    expect(b.get('submissions[0][forms_custom_field][508f3b2c-58c9-4a96-b299-2666c706831b]')).toBe('a6004ba1-0199-4f77-b833-0fd99ab22d1f'); // always "regularly attend"
    expect(b.get('submissions[0][forms_custom_field][739c2f1d-19cb-442a-9d81-aa6b2de6e7a9]')).toBe('8270a2b8-76d3-426c-9ac7-a7ef632e07b0');
    expect(b.get('submissions[0][forms_custom_field][6da70308-7365-46d2-b30c-e91b275c1359]')).toBe('1c0d32b8-ef70-46e5-aa47-af4410c4219b');
    expect(b.get('submissions[0][school_grade]')).toBe('807cbbb6-3825-11e1-9229-ea942707ad51');
    expect(b.getAll('submissions[0][people_custom_field][de842f02-366b-11e1-9229-ea942707ad51][]')).toHaveLength(2);
    expect(b.get('submissions[0][email]')).toBe('');
    expect(b.get('elvanto1')).toBe('');
    expect(b.get('url')).toBe('');
  });
  it('no address: still "regularly attend", address fields posted empty', () => {
    const b = EF.studentBody({ ...SAMPLE, address: undefined }, 'elvanto1', BRIS);
    expect(b.get('submissions[0][forms_custom_field][508f3b2c-58c9-4a96-b299-2666c706831b]')).toBe('a6004ba1-0199-4f77-b833-0fd99ab22d1f');
    expect(b.get('submissions[0][mailing_address]')).toBe('');
  });
  it('parent body: name, mobile, Adults, Brisbane', () => {
    const b = EF.parentBody(SAMPLE, 'elvanto1', BRIS);
    expect(b.get('submissions[0][first_name]')).toBe('Pat');
    expect(b.get('submissions[0][mobile_number]')).toBe('0498765432');
    expect(b.get('submissions[0][demographic][]')).toBe('428c637c-090b-11e1-9229-ea942707ad51');
    expect(b.get('submissions[0][location][]')).toBe('33bec66a-20bb-11e1-9229-ea942707ad51');
  });
});

describe('shapeProblems', () => {
  it('names a removed field', () => {
    const hp = EF.honeypotName(studentHtml)!;
    const edited = studentHtml.replace('name="submissions[0][birthday]"', 'name="submissions[0][dob]"');
    expect(EF.shapeProblems(edited, EF.studentBody(SAMPLE, hp, BRIS), BRIS)).toContain('submissions[0][birthday]');
  });
  it('names a removed option id', () => {
    const hp = EF.honeypotName(studentHtml)!;
    const edited = studentHtml.replace('value="807cbbb6-3825-11e1-9229-ea942707ad51"', 'value="gone"');
    expect(EF.shapeProblems(edited, EF.studentBody(SAMPLE, hp, BRIS), BRIS)).toContain('submissions[0][school_grade]=807cbbb6-3825-11e1-9229-ea942707ad51');
  });
  it('names a field the church added (a new question or a second honeypot)', () => {
    const hp = EF.honeypotName(studentHtml)!;
    const edited = studentHtml.replace('<input type="hidden" name="save" value="1">', '<input type="hidden" name="save" value="1"><input type="text" name="submissions[0][new_question]">');
    expect(EF.shapeProblems(edited, EF.studentBody(SAMPLE, hp, BRIS), BRIS)).toContain('new:submissions[0][new_question]');
  });
});

describe('classifyPost', () => {
  const saved = { student: { ...EF.SUCCESS.student }, parent: { ...EF.SUCCESS.parent } };
  afterEach(() => { Object.assign(EF.SUCCESS.student, saved.student); Object.assign(EF.SUCCESS.parent, saved.parent); });
  it('4xx is failed; 5xx is unconfirmed (Elvanto may have saved it before erroring)', () => {
    expect(EF.classifyPost('student', { status: 403, location: null, body: '' })).toBe('failed');
    expect(EF.classifyPost('student', { status: 500, location: null, body: '' })).toBe('unconfirmed');
  });
  it('the form came back (Elvanto refused it) is failed', () => {
    expect(EF.classifyPost('student', { status: 200, location: null, body: studentHtml })).toBe('failed');
  });
  it('the success marker wins, even if the page also holds a form', () => {
    EF.SUCCESS.student.marker = 'Thanks-TEST';
    expect(EF.classifyPost('student', { status: 200, location: null, body: `<p>Thanks-TEST</p>${studentHtml}` })).toBe('sent');
  });
  it('a 3xx is sent only when it matches that form\'s success redirect', () => {
    EF.SUCCESS.student.redirect = /\?success/;
    expect(EF.classifyPost('student', { status: 302, location: '/form/x/?success', body: '' })).toBe('sent');
    expect(EF.classifyPost('student', { status: 302, location: '/login', body: '' })).toBe('unconfirmed');
    expect(EF.classifyPost('parent', { status: 302, location: '/form/x/?success', body: '' })).toBe('sent');
  });
  it('with no success rule, a redirect or a 200 that is not the form is sent', () => {
    expect(EF.classifyPost('student', { status: 200, location: null, body: '<p>hello</p>' })).toBe('sent');
    expect(EF.classifyPost('student', { status: 302, location: '/x', body: '' })).toBe('sent');
  });
});

const BUS_HTML = readFileSync(join(__dirname, 'fixtures', 'elvanto-bus-consent-form.html'), 'utf8');
const BUS_IDS = { busConsentFormId: '8c9f0929-5b36-4ab7-b9bd-8b4082b013dc' };
const busIn: EF.BusConsentIn = { first: 'Jamie', last: 'Sample', grade: '8', gender: 'f', mobile: '0400000001', school: 'Example High',
  address: { line1: '1 Test St', line2: '', postcode: '4000', city: 'Brisbane City', state: '' }, parentName: 'Alex Sample', parentPhone: '0400000003', pickup: false, pickupBy: 'Grandparent' };

const BUS_OK = '<div class="alert"><p>Thank you   so much for\ncompleting this form! We will be in touch with Sample Family.</p></div>';

describe('bus consent success rule', () => {
  it('the marker is case and space tolerant; drop-off is always null', () => {
    expect(EF.classifyPost('busConsent', { status: 200, location: null, body: BUS_OK })).toBe('sent');
    expect(EF.classifyPost('busConsent', { status: 200, location: null, body: BUS_OK.toUpperCase() })).toBe('sent');
    expect(EF.dropoffOf(BUS_OK)).toBeNull();
  });
  it('a 200 without the marker is unconfirmed, a returned form is failed', () => {
    expect(EF.classifyPost('busConsent', { status: 200, location: null, body: '<p>Something else</p>' })).toBe('unconfirmed');
    expect(EF.classifyPost('busConsent', { status: 200, location: null, body: '<input name="save">' })).toBe('failed');
  });
});

describe('drop home consent form', () => {
  const chk = EF.checkBusForm(BUS_HTML, [7, 8, 9, 10, 11, 12]);
  const e = { ...BRIS, ...BUS_IDS, fields: { ...BRIS.fields, ...chk.fields }, options: { ...BRIS.options, ...chk.options } };
  const struct = { gradeMin: 7, gradeMax: 12 };
  it('Check forms maps every bus key by label from the snapshot form', () => {
    expect(chk.missing).toEqual([]);
    expect(chk.fields.bcParentPhone).toBe('submissions[0][people_custom_field][c184c020-76ce-11e5-9d36-06ba798128be]');
    expect([chk.options.bcPickupYes, chk.options.bcPickupNo, chk.options.bcGrade8]).toEqual(['414b4a65-e135-4b54-9325-6fd99e86b101', '840ad9f3-7775-4c01-a6e7-00238a8b5233', '807cbbb6-3825-11e1-9229-ea942707ad51']);
  });
  it('the body matches the live form both ways (shapeProblems empty); line 2 "-" when blank; state QLD by default; grade and pickup ids', () => {
    const b = EF.busConsentBody(busIn, 'elvanto1234567890123', e);
    expect(EF.shapeProblems(BUS_HTML, b, e)).toEqual([]);
    expect(b.get('submissions[0][home_address2]')).toBe('-');
    expect(b.get('submissions[0][home_state]')).toBe('QLD');
    expect(b.get('submissions[0][school_grade]')).toBe('807cbbb6-3825-11e1-9229-ea942707ad51');
    expect(b.get(e.fields.bcPickup!)).toBe('840ad9f3-7775-4c01-a6e7-00238a8b5233');
    expect(b.get(e.fields.bcPickupBy!)).toBe('Grandparent');
    expect([b.get('save'), b.get('url'), b.get('elvanto1234567890123')]).toEqual(['1', '', '']);
  });
  it('pickupBy is sent only when pickup is No', () => {
    expect(EF.busConsentBody({ ...busIn, pickup: true }, 'elvanto1234567890123', e).get(e.fields.bcPickupBy!)).toBe('');
  });
  it('a grade option id that is not on the form makes shapeProblems name it', () => {
    const b = EF.busConsentBody(busIn, 'elvanto1234567890123', { ...e, options: { ...e.options, bcGrade8: '11111111-1111-1111-1111-111111111111' } });
    expect(EF.shapeProblems(BUS_HTML, b, e).length).toBeGreaterThan(0);
  });
  it('elvantoBusReady needs the form id, every bus key and every grade option', () => {
    expect(EF.elvantoBusReady({ elvanto: e, structure: struct } as never)).toBe(true);
    expect(EF.elvantoBusReady({ elvanto: { ...e, busConsentFormId: '' }, structure: struct } as never)).toBe(false);
    expect(EF.elvantoBusReady({ elvanto: { ...e, options: { ...e.options, bcGrade8: '' } }, structure: struct } as never)).toBe(false);
  });
  it('dropoffOf never throws and finds nothing on an unrelated page', () => {
    expect(EF.dropoffOf('<html>thanks</html>')).toBeNull();
    expect(() => EF.dropoffOf(undefined as unknown as string)).not.toThrow();
  });
});

describe('L3-5 (C9): refusalDetail, the first error text of a refused form', () => {
  const page = (inner: string) => inner + '<form><input type="hidden" name="save" value="1"></form>';
  it('takes the text of the error block, tags and entities stripped', () => {
    expect(EF.refusalDetail(page('<div class="alert alert-danger"><b>Sample Dummyton</b> already exists&nbsp;in Elvanto.</div>'))).toBe('Sample Dummyton already exists in Elvanto.');
    expect(EF.refusalDetail(page('<p class="error-message">Mobile is not valid</p>'))).toBe('Mobile is not valid');
  });
  it('G-seam 7: an escaped entity is decoded once (&amp;lt; stays the text "&lt;")', () => {
    expect(EF.refusalDetail(page('<div class="alert-danger">Error: use &amp;lt;b&amp;gt; and A &amp;amp; B &lt;ok&gt;</div>'))).toBe('Error: use &lt;b&gt; and A &amp; B <ok>');
  });
  it('is at most 120 characters', () => {
    expect(EF.refusalDetail(page('<div class="alert-danger">' + 'x'.repeat(300) + '</div>'))!.length).toBe(120);
  });
  it('null when there is no error block: the plain form, an empty alert container, a tip', () => {
    expect(EF.refusalDetail(studentHtml)).toBeNull();
    expect(EF.refusalDetail(page('<div class="alert alert-danger">  </div>'))).toBeNull();
    expect(EF.refusalDetail('')).toBeNull();
    // M2: wrappers that merely contain an error class, and a bare field label, are not an Elvanto reason
    expect(EF.refusalDetail(page('<ul class="errors"><li>Mobile is not valid</li></ul>'))).toBeNull();
    expect(EF.refusalDetail(page('<div class="has-error">Mobile</div>'))).toBeNull();
    expect(EF.refusalDetail(page('<div class="alert-danger">Mob</div>'))).toBeNull();
  });
  it('classifyPost is unchanged: still the plain outcome word', () => {
    expect(EF.classifyPost('student', { status: 200, location: null, body: page('<div class="alert alert-danger">Nope</div>') })).toBe('failed');
  });
});
