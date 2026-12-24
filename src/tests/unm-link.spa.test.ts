// Item 4 (25 Dec 2026): a drop home form that matched nobody opens in Elvanto.
import { describe, it, expect } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const paint = (unm: any[], baseUrl: string) => {
  const el = { innerHTML: '' };
  const f = loadFns(['_unmPaint'], `var S = { settings: { ministryConfig: { elvanto: { baseUrl: ${JSON.stringify(baseUrl)} } } } };
    var _aw = { unm: ${JSON.stringify(unm)} }; var document = { getElementById: () => EL };
    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); } function fmtDay() { return '5 Oct'; }`
    .replace('=> EL', '=> globalThis.__unmEl'));
  (globalThis as any).__unmEl = el;
  f._unmPaint();
  return el.innerHTML;
};
const one = { name: 'Sam <Sample>', submittedAt: '2026-10-05T01:00:00.000Z', submissionId: 'a b&1' };

describe('unmatched drop home forms', () => {
  it('links each row to its form submission, escaped', () => {
    const h = paint([one], 'https://demo.elvanto.com.au/');
    expect(h).toContain('<a class="tn-row" href="https://demo.elvanto.com.au/admin/forms/form_submission/?id=a%20b%261" target="_blank" rel="noopener"><span>Sam &lt;Sample> · <span style="white-space:nowrap">5 Oct ›</span></span></a>');
  });
  it('is a plain row with no id (old server), no address, or a non-https address', () => {
    for (const h of [paint([{ ...one, submissionId: undefined }], 'https://demo.elvanto.com.au'), paint([one], ''), paint([one], 'http://demo.elvanto.com.au')]) {
      expect(h).toContain('<div class="tn-row">');
      expect(h).not.toContain('<a ');
    }
  });
});
