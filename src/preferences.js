export const editorDefaults = { fontSize: 16, wrap: true, lineHeight: 'normal' };
export function readEditorPreferences(storage) {
  try {
    const value = JSON.parse(
      (storage ?? globalThis.localStorage).getItem('inleaf.editor.v1') || '{}',
    );
    return {
      fontSize: Number.isFinite(value.fontSize)
        ? Math.min(
            24,
            Math.max(10, !value.appearanceVersion && value.fontSize <= 13 ? 16 : value.fontSize),
          )
        : 16,
      wrap: typeof value.wrap === 'boolean' ? value.wrap : true,
      lineHeight: ['compact', 'normal', 'wide'].includes(value.lineHeight)
        ? value.lineHeight
        : 'normal',
    };
  } catch {
    return { ...editorDefaults };
  }
}
export function saveEditorPreferences(value, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(
      'inleaf.editor.v1',
      JSON.stringify({ ...value, appearanceVersion: 2 }),
    );
  } catch {}
}
