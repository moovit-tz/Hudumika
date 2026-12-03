/**
 * The table of contents for a CMS page: every `<h2 id="…">Label</h2>` in its
 * HTML, as [id, label] pairs.
 *
 * Parsed without the DOM (it used to build a detached <div>) so the pages
 * that show it — Terms, Privacy, Why Custodia — can render on the Next
 * server too. The label is the heading's text: inner tags dropped, the
 * common entities decoded, whitespace collapsed, as textContent would give.
 */
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

export function extractTOC(html: string): [string, string][] {
  const out: [string, string][] = [];
  const re = /<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const id = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[1]);
    const value = id ? (id[1] ?? id[2]) : '';
    if (!value) continue;
    out.push([decodeEntities(value), decodeEntities(m[2].replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()]);
  }
  return out;
}
