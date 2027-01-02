// L6 T8 (CI-X3): the Tonight list (what went to Elvanto tonight) for admin (Is it working?) and oversight (More).
import { describe, expect, it } from 'vitest';
import { extractFn, loadFns, loadIndexHtml } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const f = loadFns(['_tnRows', '_tonightHtml'], `var esc = (s) => String(s).replace(/</g, '&lt;');`);
const g = (n = 0, problems: unknown[] = [], more = 0, waiting = 0) => ({ n, waiting, problems, more });
const view = (over: Record<string, unknown> = {}) => ({ checkins: g(5), reports: g(2), flows: g(1), ...over });
const row = (name: string | null, reason: string | null = 'No reply') => ({ id: 'a', type: 'checkIn', status: 'unclear', name, reason, createdAt: '' });

describe('L6 Tonight', () => {
  it('no problems: four rows, each All in, none open', () => {
    const h = f._tonightHtml(view(), { n: 2, names: ['Sample', 'Casey'] });
    expect(h.match(/class="tn-grp"/g)).toHaveLength(4);
    for (const l of ['Check-ins · 5', 'New people · 2', 'Reports · 2', 'Flow steps · 1']) expect(h).toContain(l);
    expect(h.indexOf('Check-ins')).toBeLessThan(h.indexOf('New people'));
    expect(h.indexOf('Reports')).toBeLessThan(h.indexOf('Flow steps'));
    expect(h.match(/All in/g)).toHaveLength(3);
    expect(h).not.toMatch(/<details[^>]* open/);
  });
  it('an unclear check-in opens Check-ins with the name and reason; a null reason reads Not landed yet', () => {
    const h = f._tonightHtml(view({ checkins: g(5, [row('Sample Dummyton'), row('Casey Codeman', null)]) }), null);
    expect(h).toMatch(/<details class="tn-grp" open><summary>Check-ins · 5/);
    expect(h).toContain('Sample Dummyton · No reply');
    expect(h).toContain('Casey Codeman · Not landed yet');
  });
  it('more adds "and N more"; np null drops New people; names are escaped', () => {
    const h = f._tonightHtml(view({ flows: g(9, [row('<b>x')], 3) }), null);
    expect(h).toContain('and 3 more');
    expect(h).not.toContain('New people');
    expect(h.match(/class="tn-grp"/g)).toHaveLength(3);
    expect(h).toContain('&lt;b>x');
  });
  it('2 Jan 2027: not All in while something waits; nothing at all for an empty group', () => {
    const h = f._tonightHtml(view({ reports: g(2, [], 0, 1), flows: g(0) }), null);
    expect(h).toContain('Reports · 2<span>1 waiting</span>');
    expect(h).toContain('Flow steps · 0<span></span>');
    expect(h.match(/All in/g)).toHaveLength(1);
  });
  it('render() dispatches tonight; the load fetches both; a failure shows Try again', () => {
    expect(extractFn(HTML, 'render')).toContain("p==='tonight'");
    const l = extractFn(HTML, '_tonightLoad');
    expect(l).toContain("'/link/tonight'");
    expect(l).toContain("'/intake/new-people'");
    expect(l).toContain('Could not load Tonight. Try again.');
    expect(extractFn(HTML, 'renderTonight')).toContain('Tonight');
  });
});
