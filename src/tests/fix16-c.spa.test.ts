// Fix round 16 Oct 2026, lane C (Home / More / Admin / Bus). Extract-and-run against public/index.html.
import { describe, it, expect } from 'vitest';
import { loadIndexHtml, extractFn } from './helpers/extract-fn';

const HTML = loadIndexHtml();
const fn = (n: string) => extractFn(HTML, n);

describe('fix16 lane C', () => {
  it('F-24(a): menu and setup say "New youth & consent", not "Form Approve & Consent"', () => {
    expect(fn('moreItems')).toContain("label:'New youth & consent'");
    for (const n of ['moreItems', '_setupIntakeHtml', '_setupFlowHiddenHtml']) expect(fn(n), n).not.toContain('Form Approve');
    expect(HTML).not.toContain('Form Approve');
  });

  it('F-31: setup help no longer mentions the Practice or Live switch', () => {
    expect(fn('_setupIntakeHtml')).not.toContain('Practice or Live');
  });

  it('F-43 (L6 AD-Q1): Preview comes first; Deactivate and Delete moved to the Edit sheet', () => {
    const src = fn('_accRowHtml');
    const eye = src.indexOf('confirmEnterPreview('), edit = src.indexOf('showEditUser('), key = src.indexOf('showSetPassword(');
    expect(eye).toBeGreaterThan(0);
    expect(eye).toBeLessThan(edit);
    expect(edit).toBeLessThan(key);
    const d = fn('_accDangerHtml');
    expect(d.indexOf('toggleUserStatus(')).toBeLessThan(d.indexOf('confirmDelUser('));
  });

  it('F-46(a): preview confirm reads "Preview as X?" with Cancel on the left', () => {
    let html = '';
    const run = new Function('modal', 'esc', '_adminData', `${fn('confirmEnterPreview')}; confirmEnterPreview('a1');`);
    run((h: string) => { html = h; }, (s: string) => s, { users: [{ id: 'a1', displayName: 'Junior Guys' }] });
    expect(html).toContain('Preview as <strong>Junior Guys</strong>?');
    expect(html).not.toContain('Preview Account');
    expect(html.indexOf('Cancel')).toBeLessThan(html.indexOf('>Preview<'));
  });

  it('F-46(a) / L4-14: one name for the console machine', () => {
    expect(HTML).not.toContain('the console computer has not picked them up');
    // The pending-24h text moved to src/services/error-log-text.ts (error log rework 2026-10-17); the SPA keeps no help table.
    expect(HTML).not.toContain("console PC hasn't picked them up");
  });

  it('F-47(b): Home no longer shows a permanent "All students are connected!"', () => {
    expect(fn('_renderHomeInner')).not.toContain('All students are connected');
  });

  it('F-48(e): Bus "I am" never wraps', () => {
    const src = fn('_busMyCarHtml');
    expect(src.match(/<span class="fl">Who are you\?<\/span>/g)?.length).toBe(2);
    expect(loadIndexHtml()).toMatch(/\.mycar-id > \.fl\{[^}]*white-space:nowrap/); // R19-U14 #16 label style
  });

  describe('GAP-1: Check-in tile on Home on a service day', () => {
    const tile = (on: boolean, today: string, dow = 5, nav: any[] = []) => new Function('_linkOn', '_lkSvcDay', '_serviceDow', 'icN', 'esc', 'bottomNavItems',
      `${fn('_homeCheckinTile')}; return _homeCheckinTile();`)(
      (f: string) => on && f === 'checkin', () => today, () => dow, (k: string) => `<i ${k}>`, (s: string) => s, () => nav);
    it('shows on the service day when check-in is allowed', () => {
      const h = tile(true, '2026-10-16'); // a Friday
      expect(h).toContain("go('link-checkin')");
      expect(h).toContain('Check-in');
    });
    it('hidden on other days or when check-in is off', () => {
      expect(tile(true, '2026-10-15')).toBe('');
      expect(tile(false, '2026-10-16')).toBe('');
      expect(tile(true, '2026-10-15', 4)).toContain('Check-in'); // follows serviceDayOfWeek
    });
    it('T8: gone when the bottom nav already has Check-in', () => {
      expect(tile(true, '2026-10-16', 5, [{ id: 'link-checkin' }])).toBe('');
      expect(tile(true, '2026-10-16', 5, [{ id: 'home' }])).toContain('Check-in');
    });
    it('T7: Home draws the 3-column tiles row (Lifegroup report, Flow steps not for a leader)', () => {
      expect(fn('_homeTilesRow')).toContain('_homeCheckinTile()');
      expect(fn('_renderHomeInner')).toContain('_homeTilesRow(u)');
      expect(fn('renderLeaderHome')).toContain('_homeTilesRow(u)');
      const row = (role: string, on: string[]) => new Function('_busHomeTile', '_linkOn', '_homeCheckinTile', 'icN', 'esc', 'L',
        `${fn('_homeTilesRow')}; return _homeTilesRow({ role: '${role}' });`)(
        () => '<div data-home="bus"></div>', (f: string) => on.includes(f), () => '', () => '', (s: string) => s, () => 'Lifegroup');
      const a = row('admin', ['lifegroupReport', 'flows']);
      expect(a).toContain("go('link-groups')"); expect(a).toContain("go('link-flows')"); expect(a).toContain('data-home="bus"');
      const l = row('leader', ['lifegroupReport', 'flows']);
      expect(l).toContain("go('link-groups')"); expect(l).not.toContain("go('link-flows')");
    });
  });
  describe('OP-1: Setup "Inactive leaders" fold-out keeps its open state across repaints', () => {
    const mk = () => new Function(`
      let _inactiveLdrsLoading = false; const S = { page: 'leaders' };
      const Cache = { getStale() { return [{ id: 'a', fullName: 'Amy', grades: [] }]; } };
      const API = { get() { return new Promise(() => {}); } };
      function esc(s) { return String(s); } function icS() { return ''; } function renderConnectView() {}
      ${fn('_inactiveLeadersHtml')}; return _inactiveLeadersHtml;`)();
    it('closed by default, toggling records the state', () => {
      const f = mk();
      const h = f();
      expect(h).not.toMatch(/<details[^>]* open/);
      expect(h).toContain('ontoggle="_inactiveLeadersHtml.open = this.open"');
    });
    it('a re-render after opening renders it open, and closed again after closing', () => {
      const f = mk();
      f.open = true;
      expect(f()).toMatch(/<details class="card" id="inactive-leaders" open/);
      expect(f()).toMatch(/id="inactive-leaders" open/); // survives a second repaint
      f.open = false;
      expect(f()).not.toMatch(/<details[^>]* open/);
    });
  });
});
