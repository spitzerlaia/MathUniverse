import katex from 'katex';

interface Props {
  text: string;
  className?: string;
  fontSize?: number;
}

// KaTeX no implementa \displaylines, pero MathLive lo usa para guardar
// bloques de varias líneas. Se traduce a "gathered" (filas centradas), que
// KaTeX sí admite y produce el mismo resultado visual.
function findClosingBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') { i += 1; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function displayLinesToGathered(latex: string): string {
  const token = '\\displaylines';
  let result = '';
  let index = 0;
  while (index < latex.length) {
    const at = latex.indexOf(token, index);
    if (at === -1) { result += latex.slice(index); break; }
    const next = latex[at + token.length] ?? '';
    if (/[a-zA-Z]/.test(next)) {
      result += latex.slice(index, at + token.length);
      index = at + token.length;
      continue;
    }
    let open = at + token.length;
    while (open < latex.length && /\s/.test(latex[open])) open += 1;
    if (latex[open] !== '{') {
      result += latex.slice(index, at + token.length);
      index = at + token.length;
      continue;
    }
    const close = findClosingBrace(latex, open);
    if (close === -1) {
      result += latex.slice(index, at + token.length);
      index = at + token.length;
      continue;
    }
    result += latex.slice(index, at);
    result += `\\begin{gathered}${latex.slice(open + 1, close)}\\end{gathered}`;
    index = close + 1;
  }
  return result;
}

export function RenderedText({ text, className = '', fontSize }: Props) {
  if (!text.trim()) return <span className="text-slate-500">Click to edit</span>;

  return (
    <div className={`rendered-text ${className}`} style={fontSize ? { fontSize } : undefined}>
      {text.split(/(\$\$[\s\S]*?\$\$)/g).map((part, i) => {
        if (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) {
          const latex = displayLinesToGathered(part.slice(2, -2));
          let html: string;
          try {
            html = katex.renderToString(latex, { throwOnError: false, displayMode: false, output: 'html' });
          } catch {
            html = latex;
          }
          return <span key={i} dangerouslySetInnerHTML={{ __html: html }} />;
        }
        return <span key={i} className="whitespace-pre-wrap">{part}</span>;
      })}
    </div>
  );
}
