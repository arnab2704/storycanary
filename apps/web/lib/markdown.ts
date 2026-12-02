/**
 * A small Markdown reader for the legal pages (content/*.md): headings, paragraphs, lists, rules, bold, italics,
 * inline code and links. It returns plain data, rendered by React as text, so HTML in the file is never run.
 * Links are limited to https:, http:, mailto: and paths on this site.
 */
export type Span = { t: 'text' | 'strong' | 'em' | 'code'; v: string } | { t: 'link'; v: string; href: string };
export type Block =
  | { type: 'h1' | 'h2' | 'h3' | 'p'; text: Span[] }
  | { type: 'ul' | 'ol'; items: Span[][] }
  | { type: 'hr' };

const SAFE_HREF = /^(https?:\/\/|mailto:|\/(?!\/))/i;

export function parseInline(src: string): Span[] {
  const out: Span[] = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|_(.+?)_|`(.+?)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  const text = (v: string) => {
    if (!v) return;
    const prev = out[out.length - 1];
    if (prev?.t === 'text') prev.v += v;
    else out.push({ t: 'text', v });
  };
  for (let m = re.exec(src); m; m = re.exec(src)) {
    text(src.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] !== undefined) out.push({ t: 'strong', v: m[1] });
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ t: 'em', v: (m[2] ?? m[3])! });
    else if (m[4] !== undefined) out.push({ t: 'code', v: m[4] });
    else if (SAFE_HREF.test(m[6])) out.push({ t: 'link', v: m[5], href: m[6] });
    else text(m[0]);
  }
  text(src.slice(last));
  return out;
}

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { type: 'ul' | 'ol'; items: Span[][] } | null = null;
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', text: parseInline(para.join(' ')) });
    if (list) blocks.push(list);
    para = [];
    list = null;
  };
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const ul = /^[-*+]\s+(.*)$/.exec(line);
    const ol = /^\d+[.)]\s+(.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({ type: `h${h[1].length}` as 'h1' | 'h2' | 'h3', text: parseInline(h[2]) });
    } else if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flush();
      blocks.push({ type: 'hr' });
    } else if (ul || ol) {
      const type = ul ? 'ul' : 'ol';
      if (para.length || (list && list.type !== type)) flush();
      list ??= { type, items: [] };
      list.items.push(parseInline((ul ?? ol)![1]));
    } else if (list) {
      // A wrapped line continues the last list item.
      list.items[list.items.length - 1].push({ t: 'text', v: ' ' }, ...parseInline(line));
    } else {
      para.push(line);
    }
  }
  flush();
  return blocks;
}
