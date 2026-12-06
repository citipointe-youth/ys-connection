// L6 T1: shared hunks (Admin CSS, Tonight entry for oversight, role sheet Prayers line, debug Screen line gone).
import { describe, expect, it } from 'vitest';
import { extractFn, extractFnRaw, loadIndexHtml } from './helpers/extract-fn';

const html = loadIndexHtml();
const block = (html.match(/\/\* L6 START \*\/[\s\S]*?\/\* L6 END \*\//) ?? [''])[0];

describe('L6 shared', () => {
  it('no _vp diagnostic and no Screen: line (HC-B3)', () => {
    expect(html).not.toContain('globalThis._vp');
    expect(html).not.toContain('_vpSnap');
    expect(html).not.toContain('Screen: ');
  });

  it('AD-B3: the Prayers line only when Prayers is on', () => {
    const run = (on: boolean) => {
      let out = '';
      const f = new Function('__cap', `
        var S = { user: { role: 'oversight', quad: null } };
        const modal = (h) => __cap(h), esc = (s) => String(s), roleBadgeInner = () => 'Oversight', _roleDesc = () => 'x';
        const _prayersOn = () => ${on};
        ${extractFn(html, 'showScopeInfo')}
        return showScopeInfo;`)((h: string) => { out = h; });
      f();
      return out;
    };
    expect(run(false)).not.toContain('Prayers follow the same limits.');
    expect(run(true)).toContain('Prayers follow the same limits.');
    for (const on of [true, false]) expect(run(on)).toContain('Notices reach only the groups they are sent to.');
  });

  it('Tonight in More for oversight only, when a link screen is on', () => {
    const ids = (role: string, on: string[]) => new Function(`
      var S = { user: { role: '${role}' }, settings: { ministryConfig: { modules: {} } } };
      const _prayersOn = () => false, _busOn = () => false, _nyOn = () => false, _canImport = () => false, L = (k) => k;
      const _linkOn = (k) => ${JSON.stringify(on)}.includes(k);
      ${extractFnRaw(html, 'moreItems')}
      return moreItems().map((m) => m.id);`)() as string[];
    expect(ids('oversight', ['checkin'])).toContain('tonight');
    expect(ids('oversight', ['flows'])).toContain('tonight');
    expect(ids('oversight', [])).not.toContain('tonight');
    expect(ids('admin', ['checkin'])).not.toContain('tonight');
    expect(ids('quad', ['checkin'])).not.toContain('tonight');
  });

  it('render() lets tonight through for admin and oversight only', () => {
    const r = extractFn(html, 'render');
    expect(r).toContain("p === 'tonight' && S.user.role !== 'admin' && S.user.role !== 'oversight'");
    expect(extractFn(html, '_updateNavActive')).toContain("cur === 'tonight'");
  });

  it('CSS block: the L6 classes, 600/1024/1366 only', () => {
    for (const c of ['.adm-tabs', '.acc-row', '.setup-bar', '.soy-row', '.tn-grp', '.tn-row']) expect(block).toContain(c);
    const widths = [...block.matchAll(/@media[^{]*?(?:min|max)-width:\s*([\d.]+)px/g)].map((m) => m[1]);
    expect(widths.length).toBeGreaterThan(0);
    for (const w of widths) expect(['600', '1024', '1366', '599.98', '1023.98', '1365.98']).toContain(w);
  });
});
