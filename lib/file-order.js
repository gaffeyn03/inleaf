// Use the same order in the explorer, local Host and connected clients.
const names = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

export function compareNames(first, second) {
  // Keep distinct case-sensitive paths deterministic when the collator considers them equal.
  return names.compare(first, second) || (first < second ? -1 : first > second ? 1 : 0);
}

export function compareProjectEntries(a, b) {
  const first = a.path.split('/');
  const second = b.path.split('/');
  for (let i = 0; i < Math.min(first.length, second.length); i++) {
    if (first[i] === second[i]) continue;
    const aFolder = i < first.length - 1 || !!a.folder;
    const bFolder = i < second.length - 1 || !!b.folder;
    return Number(bFolder) - Number(aFolder) || compareNames(first[i], second[i]);
  }
  // A folder precedes its children, and children stay together before the next sibling.
  return first.length - second.length;
}
