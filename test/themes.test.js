import test from 'node:test';
import assert from 'node:assert/strict';
import { themes, getTheme, readTheme, saveTheme, themeVariables } from '../src/themes.js';

function contrast(a, b) {
  const luminance = (hex) => {
    const [r, g, b] = hex
      .slice(1)
      .match(/../g)
      .map((v) => parseInt(v, 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

test('all themes keep body, secondary text, LaTeX syntax and primary controls readable', () => {
  for (const theme of themes) {
    const vars = themeVariables(theme);
    assert.ok(vars['--activeLine-bg'].includes('transparent'), `${theme.id} translucent activeLine`);
    assert.ok(vars['--selection-focused'], `${theme.id} focused selection`);
    const c = theme.colors;
    const pairs = [
      ...['ink', 'muted'].flatMap((fg) =>
        ['paper', 'editor', 'sidebar', 'composer', 'panel'].map((bg) => [fg, bg]),
      ),
      ...['command', 'bracket', 'atom', 'string', 'comment', 'number'].map((fg) => [fg, 'editor']),
      ['onPrimary', 'primary'],
    ];
    for (const [fg, bg] of pairs)
      assert.ok(contrast(c[fg], c[bg]) >= 4.5, `${theme.id} ${fg}/${bg}`);
  }
});

test('theme choice persists and unavailable storage or obsolete choices fall back safely', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
  };
  assert.equal(readTheme(storage), 'prism');
  saveTheme('nord', storage);
  assert.equal(readTheme(storage), 'nord');
  storage.setItem('inleaf.theme.v1', 'removed-theme');
  assert.equal(readTheme(storage), 'prism');
  const blocked = {
    getItem() {
      throw new Error('disabled');
    },
    setItem() {
      throw new Error('disabled');
    },
  };
  assert.equal(readTheme(blocked), 'prism');
  assert.doesNotThrow(() => saveTheme('github', blocked));
  assert.equal(getTheme('invalid').id, 'prism');
});
