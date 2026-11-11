/** Extract TeX math while retaining exact source offsets for explicit replacement. */
export function extractMath(text) {
  const pattern =
    /\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|displaymath|math)\}[\s\S]*?\\end\{\1\}|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(?<!\\)\$\$[\s\S]*?(?<!\\)\$\$|(?<!\\)\$(?!\$)(?:\\.|[^$\n])+(?<!\\)\$/g;
  return [...text.matchAll(pattern)].map((match, index) => ({
    index,
    source: match[0],
    start: match.index,
    end: match.index + match[0].length,
    line: text.slice(0, match.index).split('\n').length,
  }));
}
export function mathContent(source) {
  let text = source.trim();
  const environment = /^\\begin\{([^}]+)\}([\s\S]*)\\end\{\1\}$/.exec(text);
  if (environment) {
    text = environment[2];
    if (/^(align|gather|multline)/.test(environment[1])) {
      text = `\\begin{${environment[1].startsWith('gather') ? 'gathered' : 'aligned'}}${text}\\end{${environment[1].startsWith('gather') ? 'gathered' : 'aligned'}}`;
    }
  } else if (
    (text.startsWith('\\[') && text.endsWith('\\]')) ||
    (text.startsWith('\\(') && text.endsWith('\\)'))
  ) {
    text = text.slice(2, -2);
  } else if (text.startsWith('$$') && text.endsWith('$$')) {
    text = text.slice(2, -2);
  } else if (text.startsWith('$') && text.endsWith('$')) {
    text = text.slice(1, -1);
  }
  return text
    .replace(/(?<!\\)%[^\n]*/g, '')
    .replace(/\\label\{[^}]*\}/g, '')
    .trim();
}
