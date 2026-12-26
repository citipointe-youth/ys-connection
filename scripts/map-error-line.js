// Item 11: turns an Error log "line L:C" from the live (minified) page back into the source line. The map is rebuilt from the
// commit that was live, so none is stored or served. Same esbuild as that build (package-lock).
// node scripts/map-error-line.js <line>:<col> [commit, default origin/master]
const path = require('path');
const { execFileSync } = require('child_process');
const { SourceMap } = require('module');
const { minifyPage } = require('./minify-page');

/** { line, col, text } in the source page (1-based), or null when the line is outside every script. */
function mapLine(source, line, col) {
  const { blocks } = minifyPage(source);
  const b = blocks.find((x) => line >= x.outLine && line < x.outLine + x.outLines);
  if (!b) return null;
  const e = new SourceMap(JSON.parse(b.map)).findEntry(line - b.outLine, Math.max(0, col - 1));
  if (e.originalLine === undefined) return null;
  const at = b.srcLine + e.originalLine;
  return { line: at, col: e.originalColumn + 1, text: source.split(/\r?\n/)[at - 1] };
}

module.exports = { mapLine };

if (require.main === module) {
  const m = /^(\d+):(\d+)$/.exec(process.argv[2] || '');
  if (!m) { console.error('usage: node scripts/map-error-line.js <line>:<col> [commit]'); process.exit(1); }
  const source = execFileSync('git', ['show', `${process.argv[3] || 'origin/master'}:public/index.html`],
    { cwd: path.join(__dirname, '..'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const r = mapLine(source, Number(m[1]), Number(m[2]));
  if (!r) { console.error('that line is not in a script of this build'); process.exit(1); }
  console.log(`public/index.html:${r.line}:${r.col}\n${r.text.slice(Math.max(0, r.col - 100), r.col + 100).trim()}`);
}
