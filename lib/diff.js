/**
 * Line diffing and selective hunk application.
 *
 * The implementation is deliberately dependency-free: it produces the compact
 * hunk model the Studio renders and the exact splice model the Host uses when a
 * person applies only some hunks.
 */

const LCS_CELL_LIMIT = 4_000_000;

/** Split text into lines while preserving an empty trailing line. */
export function splitLines(text) {
  return String(text ?? '').split('\n');
}

/** Compute a longest-common-subsequence edit script for two line arrays. */
function lcsOps(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];
  if (n === 0) return b.map((text) => ({ type: 'insert', text }));
  if (m === 0) return a.map((text) => ({ type: 'delete', text }));
  if (n * m > LCS_CELL_LIMIT) {
    return [
      ...a.map((text) => ({ type: 'delete', text })),
      ...b.map((text) => ({ type: 'insert', text })),
    ];
  }
  const width = m + 1;
  const dp = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i * width + j] = dp[(i + 1) * width + j + 1] + 1;
      else dp[i * width + j] = Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'equal', text: a[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      ops.push({ type: 'delete', text: a[i] });
      i++;
    } else {
      ops.push({ type: 'insert', text: b[j] });
      j++;
    }
  }
  while (i < n) ops.push({ type: 'delete', text: a[i++] });
  while (j < m) ops.push({ type: 'insert', text: b[j++] });
  return ops;
}

/**
 * Build unified hunks for two texts.
 * @returns {{hunks: Array, additions: number, deletions: number, changed: boolean}}
 */
export function diffLines(oldText, newText, context = 3) {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix++;

  const middleA = a.slice(prefix, a.length - suffix);
  const middleB = b.slice(prefix, b.length - suffix);
  const ops = [
    ...a.slice(0, prefix).map((text) => ({ type: 'equal', text })),
    ...lcsOps(middleA, middleB),
    ...a.slice(a.length - suffix).map((text) => ({ type: 'equal', text })),
  ];

  let oldLine = 0;
  let newLine = 0;
  for (const op of ops) {
    op.oldLine = oldLine;
    op.newLine = newLine;
    if (op.type === 'equal') {
      oldLine++;
      newLine++;
    } else if (op.type === 'delete') {
      oldLine++;
    } else {
      newLine++;
    }
  }

  const changeIndexes = [];
  for (let i = 0; i < ops.length; i++) if (ops[i].type !== 'equal') changeIndexes.push(i);
  if (changeIndexes.length === 0) {
    return { hunks: [], additions: 0, deletions: 0, changed: false };
  }

  const groups = [];
  let current = [changeIndexes[0]];
  for (let k = 1; k < changeIndexes.length; k++) {
    const index = changeIndexes[k];
    const previous = changeIndexes[k - 1];
    let equals = 0;
    for (let i = previous + 1; i < index; i++) if (ops[i].type === 'equal') equals++;
    if (equals > context * 2) {
      groups.push(current);
      current = [index];
    } else {
      current.push(index);
    }
  }
  groups.push(current);

  const hunks = groups.map((group, hunkIndex) => {
    const first = group[0];
    const last = group[group.length - 1];
    let start = first;
    let before = 0;
    while (start > 0 && before < context && ops[start - 1].type === 'equal') {
      start--;
      before++;
    }
    let end = last + 1;
    let after = 0;
    while (end < ops.length && after < context && ops[end].type === 'equal') {
      end++;
      after++;
    }
    const slice = ops.slice(start, end);
    const oldCount = slice.filter((op) => op.type !== 'insert').length;
    const newCount = slice.filter((op) => op.type !== 'delete').length;
    const oldIndex = slice[0]?.oldLine ?? 0;
    const newIndex = slice[0]?.newLine ?? 0;
    return {
      index: hunkIndex,
      oldIndex,
      oldCount,
      newIndex,
      newCount,
      oldStart: oldCount === 0 ? oldIndex : oldIndex + 1,
      newStart: newCount === 0 ? newIndex : newIndex + 1,
      lines: slice.map((op) => ({ type: op.type, text: op.text })),
    };
  });

  return {
    hunks,
    additions: ops.filter((op) => op.type === 'insert').length,
    deletions: ops.filter((op) => op.type === 'delete').length,
    changed: true,
  };
}

/** Render a hunk model as a conventional unified diff. */
export function unifiedDiff(oldText, newText, context = 3) {
  const result = diffLines(oldText, newText, context);
  if (!result.changed) return '';
  const out = [];
  for (const hunk of result.hunks) {
    out.push(`@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`);
    for (const line of hunk.lines) {
      const prefix = line.type === 'insert' ? '+' : line.type === 'delete' ? '-' : ' ';
      out.push(prefix + line.text);
    }
  }
  return out.join('\n');
}

/**
 * Apply selected hunks of `targetText` onto `currentText`.
 * Hunk indexes refer to a diff already computed against `currentText`.
 */
export function applyHunks(currentText, targetText, selectedIndexes, context = 3) {
  const model = diffLines(currentText, targetText, context);
  const selected = [...new Set(selectedIndexes)].sort((a, b) => b - a);
  const lines = splitLines(currentText);
  for (const index of selected) {
    const hunk = model.hunks.find((candidate) => candidate.index === index);
    if (hunk === undefined) throw new Error(`Unknown hunk ${index}`);
    const replacement = hunk.lines
      .filter((line) => line.type !== 'delete')
      .map((line) => line.text);
    const expected = hunk.lines.filter((line) => line.type !== 'insert').map((line) => line.text);
    const actual = lines.slice(hunk.oldIndex, hunk.oldIndex + hunk.oldCount);
    if (actual.length !== expected.length || actual.some((line, i) => line !== expected[i])) {
      throw new Error('The file changed after this diff was produced; regenerate the proposal');
    }
    lines.splice(hunk.oldIndex, hunk.oldCount, ...replacement);
  }
  return lines.join('\n');
}

/** True when two texts differ. */
export function textChanged(a, b) {
  return a !== b;
}
