// X2 Y1: the server's attendance reader gives exactly what the Import screen's own functions give. Made-up people only.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readAttendanceCsv } from '../services/attendance-csv';
import { loadFns, loadIndexHtml } from './helpers/extract-fn';

const src = loadIndexHtml();
const page = loadFns(['_csvLines', 'splitCSVLine', '_extractHeaderDate', 'parseCSV', 'parseGroupCSV'],
  src.match(/^const _CSV_FIELD_MAP = \{[\s\S]*?^\};/m)![0] + '\n' + src.match(/^const _CSV_SKIP = .*$/m)![0]);

/** What the page would send: groups first, then service (detectAndPreview), through JSON as the request body is. */
function browser(text: string) {
  const g = page.parseGroupCSV(text);
  const rows = g ? [] : page.parseCSV(text);
  return JSON.parse(JSON.stringify(g ? { type: 'groups', groups: g.groups } : rows.length ? { type: 'service', rows } : null));
}

const TODAY = '2027-02-06';
const at = (when: string | Date) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(when); };
afterEach(() => { vi.useRealTimers(); });

const HEAD = 'First Name,Last Name,Gender,School Grade,Mobile Number,Attended,Absent';
const service: Record<string, string> = {
  'ISO headers': `${HEAD},2027-01-29,2027-02-05\nAva,Sample,Female,9,,1,1,Y,N\nBen,Dummyton,Male,10,,2,0,yes,1\n`,
  'DD/MM/YYYY header inside a session name': `${HEAD},Youth 30/01/2027\nAva,Sample,Female,9,,1,0,Y\n`,
  'day and month header': `${HEAD},Brisbane - Youth - Fri 30/01 6:50 PM,Youth - Fri 27/11 6:50 PM\nAva,Sample,Female,9,,1,0,Y,N\n`,
  'quoted comma': `${HEAD},2027-02-05\n"Ava","Sample, Jr",Female,9,,1,0,Y\n`,
  'quoted line break': `${HEAD},2027-02-05\n"Ava\nRose",Sample,Female,9,,1,0,Y\nBen,Dummyton,Male,9,,0,1,N\n`,
  'doubled quotes': `${HEAD},2027-02-05\n"Ava ""Avie""",Sample,Female,9,,1,0,Y\n`,
  'stray quote': `${HEAD},2027-02-05\n"Ava","O"Sample","Female",9,,1,0,Y\nBen,"Dummyton,Male,9,,0,1,N\n`,
  CRLF: `${HEAD},2027-02-05\r\nAva,Sample,Female,9,,1,0,Y\r\nBen,Dummyton,Male,9,,0,1,N\r\n`,
  'blank first name': `${HEAD},2027-02-05\n,Sample,Female,9,,1,0,Y\nBen,Dummyton,Male,9,,0,1,N\n`,
  'grades Year 7, blank and 12': `${HEAD},2027-02-05\nAva,Sample,Female,Year 7,,1,0,Y\nBen,Dummyton,Male,,,0,1,N\nCal,Codeman,Male,12,,0,1,N\n`,
  'short row': `${HEAD},2027-02-05\nAva,Sample\n`,
};
const GROUPS = 'Name,29/01/2027,05/02/2027\nGrade 9 Girls,,\n"Sample, Ava",Y,N\n"Codeman (leader), Cass",Y,Y\nBen Dummyton,-,Y\nMononym,Y,Y\n'
  + 'Grade 10 Guys,,\n"Dummyton, Dan",-,-\n"Dummyton, Eli",N,Y\n';
const neither: Record<string, string> = {
  'empty text': '', 'header only': `${HEAD},2027-02-05\n`, 'another kind of file': 'Item,Price\nTea,3\n', 'group dates with no group': 'Name,05/02/2027\n"Sample, Ava",Y\n',
};

describe('readAttendanceCsv matches the page', () => {
  it.each(Object.entries(service))('service: %s', (_n, text) => {
    at(new Date(`${TODAY}T12:00:00`));
    const got = readAttendanceCsv(text, TODAY);
    expect(got?.type).toBe('service');
    expect(got).toStrictEqual(browser(text));
  });
  it('groups: two groups, Y / N / -, a leader row, a name with no comma', () => {
    at(new Date(`${TODAY}T12:00:00`));
    const got = readAttendanceCsv(GROUPS, TODAY);
    expect(got).toMatchObject({ type: 'groups', groups: [{ name: 'Grade 9 Girls', members: [{}, {}, { first_name: 'Ben', last_name: 'Dummyton', attendance: [null, true] }] }, { members: [{}] }] });
    expect(got).toStrictEqual(browser(GROUPS));
  });
  it.each(Object.entries(neither))('neither: %s', (_n, text) => {
    at(new Date(`${TODAY}T12:00:00`));
    expect(readAttendanceCsv(text, TODAY)).toBeNull();
    expect(browser(text)).toBeNull();
  });
});

describe('readAttendanceCsv pinned', () => {
  const rows = (text: string, today = TODAY) => {
    const f = readAttendanceCsv(text, today);
    if (f?.type !== 'service') throw new Error('not a service file');
    return f.rows;
  };
  it('grade "Year 7" becomes null, not NaN', () => {
    expect(rows(service['grades Year 7, blank and 12']!).map((r) => r['grade'])).toEqual([null, null, 12]);
  });
  it('a leading BOM does not hide the first column', () => {
    for (const text of [service['ISO headers']!, GROUPS]) {
      expect(readAttendanceCsv('\uFEFF' + text, TODAY)).toStrictEqual(readAttendanceCsv(text, TODAY));
    }
    expect(rows('\uFEFF' + service['ISO headers'])[0]!['first_name']).toBe('Ava');
  });
  it('a header 20/12 read on 2027-01-02 is 2026-12-20', () => {
    expect(rows(`${HEAD},Fri 20/12\nAva,Sample,Female,9,,1,0,Y\n`, '2027-01-02')[0]).toHaveProperty('2026-12-20', true);
  });
  it('the year follows today, not the server clock', () => {
    at('2026-12-31T20:00:00Z');
    expect(rows(`${HEAD},Fri 01/01\nAva,Sample,Female,9,,1,0,Y\n`, '2027-01-01')[0]).toHaveProperty('2027-01-01', true);
  });
});
