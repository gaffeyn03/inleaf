/** Read balanced BibTeX braced or quoted field values, including nested braces. */
function bibValue(text, start) {
  const open = text[start];
  if (open !== '{' && open !== '"') {
    const match = /^[^,\s#})]+/.exec(text.slice(start));
    return { value: match?.[0] ?? '', end: start + (match?.[0].length ?? 0) };
  }
  let depth = 1;
  let cursor = start + 1;
  for (; cursor < text.length; cursor++) {
    if (text[cursor] === '\\') {
      cursor++;
      continue;
    }
    if (open === '"' && text[cursor] === '"') break;
    if (open === '{') {
      if (text[cursor] === '{') depth++;
      if (text[cursor] === '}') {
        depth--;
        if (depth === 0) break;
      }
    }
  }
  return { value: text.slice(start + 1, cursor), end: cursor + 1 };
}
export function parseBib(text) {
  const entries = [];
  const pattern = /@(\w+)\s*[({]\s*([^,\s]+)\s*,/g;
  let match;
  while ((match = pattern.exec(text))) {
    if (['comment', 'string', 'preamble'].includes(match[1].toLowerCase())) continue;
    const entry = { type: match[1], key: match[2] };
    let cursor = pattern.lastIndex;
    while (cursor < text.length) {
      const skipped = /^(?:(?:\s|,)+|%[^\n]*(?:\n|$))*/.exec(text.slice(cursor))[0];
      cursor += skipped.length;
      const field = /^(\w+)\s*=\s*/.exec(text.slice(cursor));
      if (!field) break;
      let value = bibValue(text, cursor + field[0].length);
      let combined = value.value;
      cursor = value.end;
      let concatenate;
      while ((concatenate = /^\s*#\s*/.exec(text.slice(cursor)))) {
        value = bibValue(text, cursor + concatenate[0].length);
        combined += value.value;
        cursor = value.end;
      }
      entry[field[1].toLowerCase()] = combined.replace(/[{}]/g, '');
    }
    entries.push(entry);
    pattern.lastIndex = cursor;
  }
  return entries;
}
