/**
 * The legal pages (/privacy, /terms) render apps/web/content/<name>.md, read on the server at request time,
 * so pasting new text into the file updates the page without a code change.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { REPO_ROOT } from './config';
import { parseMarkdown, type Span } from './markdown';

export const LEGAL_DIR = path.join(REPO_ROOT, 'apps', 'web', 'content');

function Inline({ spans }: { spans: Span[] }) {
  return (
    <>
      {spans.map((s, i) =>
        s.t === 'link' ? (
          <a key={i} href={s.href} {...(/^https?:/i.test(s.href) ? { rel: 'noopener noreferrer' } : {})}>
            {s.v}
          </a>
        ) : s.t === 'strong' ? (
          <strong key={i}>{s.v}</strong>
        ) : s.t === 'em' ? (
          <em key={i}>{s.v}</em>
        ) : s.t === 'code' ? (
          <code key={i}>{s.v}</code>
        ) : (
          <span key={i}>{s.v}</span>
        ),
      )}
    </>
  );
}

export async function LegalPage({ name, fallbackTitle }: { name: 'privacy' | 'terms'; fallbackTitle: string }) {
  const md = await readFile(path.join(LEGAL_DIR, `${name}.md`), 'utf8').catch(() => '');
  const blocks = parseMarkdown(md);
  return (
    <article className="legal">
      {blocks[0]?.type !== 'h1' && <h1>{fallbackTitle}</h1>}
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'h1':
            return <h1 key={i}><Inline spans={b.text} /></h1>;
          case 'h2':
            return <h2 key={i}><Inline spans={b.text} /></h2>;
          case 'h3':
            return <h3 key={i}><Inline spans={b.text} /></h3>;
          case 'p':
            return <p key={i}><Inline spans={b.text} /></p>;
          case 'hr':
            return <hr key={i} />;
          case 'ul':
          case 'ol': {
            const List = b.type;
            return (
              <List key={i}>
                {b.items.map((it, j) => (
                  <li key={j}><Inline spans={it} /></li>
                ))}
              </List>
            );
          }
        }
      })}
      {!blocks.length && <p>This page is not available yet.</p>}
    </article>
  );
}
