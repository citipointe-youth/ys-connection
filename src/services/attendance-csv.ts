// X2: a copy of the Import screen's attendance file reader (`_csvLines`, `splitCSVLine`, `_extractHeaderDate`, `parseCSV`,
// `parseGroupCSV` in public/index.html), for a file the console sends over the link. Change both together:
// attendance-csv.test.ts compares them. The one difference: the year of a "30/01" header comes from `today`, not the clock.

interface GroupMember { first_name: string; last_name: string; attendance: (boolean | null)[] }
interface Group { name: string; meetings: string[]; members: GroupMember[] }
export type AttendanceFile =
  | { type: 'service'; rows: Record<string, unknown>[] }
  | { type: 'groups'; groups: Group[] };

/** today = the site's date, YYYY-MM-DD. null = neither kind of export. */
export function readAttendanceCsv(text: string, today: string): AttendanceFile | null {
  const groups = parseGroupCsv(text);
  if (groups) return { type: 'groups', groups };
  const rows = parseServiceCsv(text, today);
  // Through JSON, as the page's request goes: an unreadable grade (NaN) becomes null, or that student would be skipped.
  return rows.length ? { type: 'service', rows: JSON.parse(JSON.stringify(rows)) as Record<string, unknown>[] } : null;
}

const unquote = (v: string) => v.replace(/^"|"$/g, '');

// A quoted cell may hold a line break: that break is a space, not a new row. A quote opens a cell only at its start, and only if a
// later quote can close it. trim() also drops a byte order mark, which would hide the first column.
function csvLines(csv: string): string[] {
  const s = csv.trim(), lines: string[] = [];
  let cur = '', inQ = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const br = c === '\n' ? 1 : c === '\r' && s[i + 1] === '\n' ? 2 : 0;
    if (br) { i += br - 1; if (inQ) cur += ' '; else { lines.push(cur); cur = ''; } continue; }
    if (inQ && c === '"' && s[i + 1] === '"') { cur += '""'; i++; continue; }
    if (inQ && c === '"') inQ = false;
    else if (!inQ && c === '"' && (!cur || cur.endsWith(',')) && s.indexOf('"', i + 1) !== -1) inQ = true;
    cur += c;
  }
  lines.push(cur);
  return lines;
}

function splitLine(line: string): string[] {
  const vals: string[] = [];
  let cur = '', inQ = false, atStart = true;
  for (let i = 0; i < line.length; i++) {
    const c = line[i], start = atStart;
    atStart = false;
    if (inQ) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') inQ = false; else cur += c; }
    else if (c === '"' && start && line.indexOf('"', i + 1) !== -1) inQ = true;
    else if (c === ',') { vals.push(cur.trim()); cur = ''; atStart = true; }
    else cur += c;
  }
  vals.push(cur.trim());
  return vals.map(unquote);
}

const FIELD_MAP: Record<string, string> = {
  'first name': 'first_name', 'first_name': 'first_name',
  'last name': 'last_name', 'last_name': 'last_name',
  'gender': 'gender',
  'school grade': 'grade', 'grade': 'grade',
  'mobile number': 'mobile', 'mobile': 'mobile',
  'phone': 'phone',
  'youth parent phone number': 'parent_phone', 'parent_phone': 'parent_phone',
  'guardian phone': 'guardian_phone', 'guardian_phone': 'guardian_phone',
  'date of birth': 'date_of_birth', 'date_of_birth': 'date_of_birth',
  'birthday': 'birthday',
};
const SKIP = new Set(['attended', 'absent']);

function headerDate(h: string, today: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(h)) return h;
  const full = h.match(/\b(\d{1,2})\/(\d{2})\/(\d{4})\b/);
  if (full) return `${full[3]}-${full[2]}-${full[1]!.padStart(2, '0')}`;
  const short = h.match(/\b(\d{1,2})\/(\d{2})\b/);
  if (!short) return null;
  const monthDay = `${short[2]}-${short[1]!.padStart(2, '0')}`;
  let year = Number(today.slice(0, 4));
  if (new Date(`${year}-${monthDay}`).getTime() - Date.parse(today) > 60 * 24 * 3600000) year--; // far ahead = last year's
  return `${year}-${monthDay}`;
}

function parseServiceCsv(csv: string, today: string): Record<string, unknown>[] {
  const lines = csvLines(csv);
  if (lines.length < 2) return [];
  const headers = splitLine(lines[0]!).map((h) => {
    const lo = h.toLowerCase().trim();
    if (SKIP.has(lo)) return null;
    if (FIELD_MAP[lo]) return { date: false, key: FIELD_MAP[lo] };
    const d = headerDate(h, today);
    return d ? { date: true, key: d } : null;
  });
  return lines.slice(1).map((line) => {
    const vals = splitLine(line);
    const row: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      if (!h) return;
      const v = vals[i] || '';
      if (h.date) row[h.key] = ['true', '1', 'yes', 'y'].includes(v.toLowerCase());
      else if (h.key === 'grade') row[h.key] = v ? parseInt(v, 10) : null;
      else row[h.key] = v;
    });
    return row;
  }).filter((row) => row['first_name']);
}

function parseGroupCsv(csv: string): Group[] | null {
  const lines = csvLines(csv);
  if (lines.length < 2) return null;
  const dateCols: { index: number; iso: string }[] = [];
  splitLine(lines[0]!).forEach((h, index) => {
    const m = h.match(/^(\d{1,2})\/(\d{2})\/(\d{4})$/);
    if (m) dateCols.push({ index, iso: `${m[3]}-${m[2]}-${m[1]!.padStart(2, '0')}` });
  });
  if (!dateCols.length) return null;
  const meetings = dateCols.map((d) => d.iso);
  const groups: Group[] = [];
  for (const line of lines.slice(1)) {
    const vals = splitLine(line);
    const name = (vals[0] ?? '').trim();
    if (!name) continue;
    // A group's own row has every date column empty.
    if (dateCols.every((d) => !(vals[d.index] ?? '').trim())) { groups.push({ name, meetings, members: [] }); continue; }
    const group = groups[groups.length - 1];
    if (!group) continue;
    // "Lastname, Firstname"; with no comma the last word is the last name.
    const comma = name.indexOf(',');
    const words = name.split(' ');
    const first_name = comma >= 0 ? name.slice(comma + 1).trim() : words.slice(0, -1).join(' ');
    const last_name = comma >= 0 ? name.slice(0, comma).trim() : words[words.length - 1] ?? '';
    if (!first_name || !last_name) continue;
    // null = not on the roll that week ('-' or blank)
    const attendance = dateCols.map((d) => {
      const v = (vals[d.index] ?? '').trim();
      return !v || v === '-' ? null : ['y', 'yes', 'true', '1'].includes(v.toLowerCase());
    });
    if (attendance.some((a) => a !== null)) group.members.push({ first_name, last_name, attendance });
  }
  return groups.length ? groups : null;
}
