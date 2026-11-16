/// <reference types="node" />
// docs/legal/*.md를 웹에 올릴 정적 HTML로 만든다. `npm run build:legal-web` → site/
// 앱(src/components/LegalText.tsx)과 같은 줄 규칙을 쓴다. 글자는 md 그대로이고 꾸밈만 HTML로 바꾼다.
// support.html, delete-account.html은 site/에 손으로 쓴 파일이라 건드리지 않는다.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..');
const PAGES = [
  { md: '개인정보처리방침.md', out: 'privacy.html', title: '그래고 개인정보처리방침' },
  { md: '이용약관.md', out: 'terms.html', title: '그래고 이용약관' },
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s: string) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1">$1</a>');

export function mdToHtml(md: string): string {
  const out: string[] = [];
  let table: string[][] = [];
  let list: 'ol' | 'ul' | null = null;
  const flushTable = () => {
    if (!table.length) return;
    const [head, ...rows] = table;
    out.push('<div class="t"><table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>');
    for (const r of rows) out.push('<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>');
    out.push('</tbody></table></div>');
    table = [];
  };
  const flushList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (/^\|[\s:|-]+\|$/.test(line)) continue;
    if (line.startsWith('|')) {
      flushList();
      table.push(line.split('|').slice(1, -1).map((c) => c.trim()));
      continue;
    }
    flushTable();
    const ol = /^\s*\d+\.\s(.*)$/.exec(line);
    const ul = /^\s*-\s(.*)$/.exec(line);
    if (ol || ul) {
      const kind = ol ? 'ol' : 'ul';
      if (list !== kind) {
        flushList();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline((ol ?? ul)![1])}</li>`);
      continue;
    }
    flushList();
    if (!line.trim()) continue;
    const h = /^(#{1,4})\s(.*)$/.exec(line);
    if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    else if (line.startsWith('>')) out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
    else out.push(`<p>${inline(line.trim())}</p>`);
  }
  flushTable();
  flushList();
  return out.join('\n');
}

export function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

if (require.main === module) {
  for (const p of PAGES) {
    const md = readFileSync(join(ROOT, 'docs', 'legal', p.md), 'utf8');
    writeFileSync(join(ROOT, 'site', p.out), page(p.title, mdToHtml(md)));
    process.stdout.write(`build:legal-web site/${p.out}\n`);
  }
}
