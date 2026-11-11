import { diffLines } from './diff.js';

/** Merge non-overlapping base-relative edits. Overlaps remain explicit conflicts. */
export function mergeText(base, local, remote) {
  if (local === remote) return local;
  if (local === base) return remote;
  if (remote === base) return local;
  const edits = (text) =>
    diffLines(base, text, 0).hunks.map((hunk) => ({
      start: hunk.oldIndex,
      end: hunk.oldIndex + hunk.oldCount,
      lines: hunk.lines.filter((line) => line.type !== 'delete').map((line) => line.text),
    }));
  const left = edits(local);
  const right = edits(remote);
  const combined = [...left];
  for (const next of right) {
    let duplicate = false;
    for (const previous of left) {
      if (
        next.start === previous.start &&
        next.end === previous.end &&
        JSON.stringify(next.lines) === JSON.stringify(previous.lines)
      ) {
        duplicate = true;
        break;
      }
      if (next.start <= previous.end && previous.start <= next.end) return null;
    }
    if (!duplicate) combined.push(next);
  }
  const lines = base.split('\n');
  for (const edit of combined.sort((a, b) => b.start - a.start))
    lines.splice(edit.start, edit.end - edit.start, ...edit.lines);
  return lines.join('\n');
}
