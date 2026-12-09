import React, { useLayoutEffect, useRef } from 'react';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  highlightActiveLine,
  rectangularSelection,
  crosshairCursor,
} from '@codemirror/view';
import { EditorState, EditorSelection, Compartment } from '@codemirror/state';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  deleteLine,
  toggleLineComment,
  redo,
} from '@codemirror/commands';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
  HighlightStyle,
  StreamLanguage,
} from '@codemirror/language';
import {
  search,
  searchKeymap,
  searchPanelOpen,
  highlightSelectionMatches,
  gotoLine,
} from '@codemirror/search';
import { createSearchPanel, openReplace } from './search-panel.js';
import {
  autocompletion,
  completionKeymap,
  closeBrackets,
  closeBracketsKeymap,
} from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';
import { getTheme } from './themes.js';
import { stex } from '@codemirror/legacy-modes/mode/stex';

const latexHighlight = HighlightStyle.define([
  { tag: tags.tagName, color: 'var(--command)' },
  { tag: tags.bracket, color: 'var(--bracket)' },
  { tag: [tags.atom, tags.keyword, tags.typeName], color: 'var(--atom)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--string)' },
  { tag: tags.comment, color: 'var(--comment)', fontStyle: 'italic' },
  { tag: [tags.number, tags.bool], color: 'var(--number)' },
  { tag: tags.operator, color: 'var(--bracket)' },
  { tag: tags.invalid, color: 'var(--red)', textDecoration: 'underline wavy' },
]);
const commands = [
  'section',
  'subsection',
  'subsubsection',
  'paragraph',
  'textbf',
  'textit',
  'emph',
  'label',
  'ref',
  'eqref',
  'cite',
  'citep',
  'citet',
  'includegraphics',
  'input',
  'include',
  'frac',
  'sqrt',
  'sum',
  'int',
  'alpha',
  'beta',
  'gamma',
  'theta',
  'lambda',
  'sigma',
  'mathbb',
  'mathbf',
  'mathrm',
  'usepackage',
  'documentclass',
  'bibliography',
  'bibliographystyle',
  'begin',
  'end',
];

function format(view, kind) {
  const { from, to } = view.state.selection.main;
  const value = view.state.sliceDoc(from, to);
  view.dispatch(view.state.replaceSelection(`\\${kind}{${value}}`));
  view.focus();
  return true;
}
function changeCase(view, upper) {
  view.dispatch(
    view.state.changeByRange((range) => {
      const original = view.state.sliceDoc(range.from, range.to);
      const value = upper ? original.toUpperCase() : original.toLowerCase();
      return {
        changes: { from: range.from, to: range.to, insert: value },
        range: EditorSelection.range(range.from, range.from + value.length),
      };
    }),
  );
  return true;
}

export default function Editor({
  path,
  text,
  disabled,
  onChange,
  onSelection,
  onGoToLine,
  onCompile,
  symbols,
  editorRef,
  theme = getTheme(),
  fontSize = 16,
  wrap = true,
  lineHeight = 'normal',
}) {
  const container = useRef(null);
  const view = useRef(null);
  const states = useRef(new Map());
  const currentPath = useRef(null);
  const programmatic = useRef(false);
  const lastEmittedText = useRef(text);
  const lastSelectionKey = useRef('');
  const dragging = useRef(false);
  const latest = useRef({});
  latest.current = { onChange, onSelection, onGoToLine, onCompile, symbols };
  const emitSelection = (state, force = false) => {
    if (!state) return;
    const { from, to } = state.selection.main;
    const searching = searchPanelOpen(state);
    const startLine = state.doc.lineAt(from).number;
    const endLine = state.doc.lineAt(to).number;
    const selKey = `${currentPath.current}:${from === to ? 'c' : 'r'}:${from === to ? '' : `${from}:${to}`}:${searching ? 1 : 0}:${dragging.current ? 1 : 0}:${startLine}:${endLine}`;
    if (force || selKey !== lastSelectionKey.current) {
      lastSelectionKey.current = selKey;
      latest.current.onSelection({
        path: currentPath.current,
        start: from,
        end: to,
        text: from === to ? '' : state.sliceDoc(from, to),
        searching,
        dragging: dragging.current,
        startLine,
        endLine,
      });
    }
  };
  const editable = useRef(new Compartment());
  const appearance = useRef(new Compartment());
  const settings = () => [
    wrap ? EditorView.lineWrapping : [],
    EditorView.theme({}, { dark: theme.dark }),
  ];
  const create = (content) =>
    EditorState.create({
      doc: content,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        rectangularSelection(),
        crosshairCursor(),
        bracketMatching(),
        foldGutter(),
        indentOnInput(),
        syntaxHighlighting(latexHighlight),
        StreamLanguage.define(stex),
        closeBrackets(),
        highlightSelectionMatches(),
        search({ top: true, createPanel: createSearchPanel }),
        appearance.current.of(settings()),
        editable.current.of(EditorView.editable.of(!disabled)),
        EditorView.contentAttributes.of({ 'aria-label': 'LaTeX 源码编辑器', spellcheck: 'false' }),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              latest.current.onCompile();
              return true;
            },
          },
          {
            key: 'Mod-Enter',
            run: () => {
              latest.current.onCompile();
              return true;
            },
          },
          {
            key: 'Mod-Shift-l',
            run: gotoLine,
          },
          { key: 'Mod-/', run: toggleLineComment },
          { key: 'Mod-d', run: deleteLine },
          { key: 'Mod-y', run: redo },
          { key: 'Mod-b', run: (view) => format(view, 'textbf') },
          { key: 'Mod-i', run: (view) => format(view, 'textit') },
          { key: 'Mod-u', run: (view) => changeCase(view, true) },
          { key: 'Mod-Shift-u', run: (view) => changeCase(view, false) },
          { key: 'Mod-h', mac: 'Mod-Alt-f', run: openReplace },
          indentWithTab,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...foldKeymap,
          ...completionKeymap,
        ]),
        autocompletion({
          override: [
            (context) => {
              const citation = context.matchBefore(/\\cite\w*\{[^}]*$/);
              if (citation) {
                const word = context.matchBefore(/[\w:.-]*$/);
                return {
                  from: word.from,
                  options: (latest.current.symbols?.citations ?? []).map((item) => ({
                    label: item.key,
                    detail: item.title?.slice(0, 55),
                    type: 'variable',
                  })),
                  validFor: /^[\w:.-]*$/,
                };
              }
              const reference = context.matchBefore(/\\(?:eqref|ref|autoref)\{[^}]*$/);
              if (reference) {
                const word = context.matchBefore(/[\w:.-]*$/);
                return {
                  from: word.from,
                  options: (latest.current.symbols?.labels ?? []).map((item) => ({
                    label: item.key,
                    type: 'variable',
                  })),
                  validFor: /^[\w:.-]*$/,
                };
              }
              const command = context.matchBefore(/\\\w*/);
              if (!command) return null;
              return {
                from: command.from + 1,
                options: commands.map((label) => ({ label, type: 'keyword' })),
                validFor: /^\w*$/,
              };
            },
          ],
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !programmatic.current) {
            const nextText = update.state.doc.toString();
            lastEmittedText.current = nextText;
            latest.current.onChange(nextText);
          }
          const searchingChanged =
            searchPanelOpen(update.state) !== searchPanelOpen(update.startState);
          if (update.selectionSet || update.docChanged || searchingChanged) {
            const { from, to } = update.state.selection.main;
            emitSelection(update.state, update.docChanged && from !== to);
          }
        }),
      ],
    });
  useLayoutEffect(() => {
    const instance = new EditorView({ state: create(text), parent: container.current });
    view.current = instance;
    currentPath.current = path;
    const stopDragging = () => {
      if (!dragging.current) return;
      dragging.current = false;
      window.removeEventListener('pointerup', stopDragging, true);
      window.removeEventListener('pointercancel', stopDragging, true);
      window.removeEventListener('blur', stopDragging);
      if (view.current === instance) emitSelection(instance.state);
    };
    const onPointerDown = (event) => {
      if (event.button !== 0) return;
      dragging.current = true;
      window.addEventListener('pointerup', stopDragging, true);
      window.addEventListener('pointercancel', stopDragging, true);
      window.addEventListener('blur', stopDragging);
    };
    instance.contentDOM.addEventListener('pointerdown', onPointerDown);
    editorRef.current = {
      jump(line) {
        const target = instance.state.doc.line(
          Math.min(Math.max(1, line), instance.state.doc.lines),
        );
        instance.dispatch({
          selection: { anchor: target.from },
          effects: EditorView.scrollIntoView(target.from, { y: 'center' }),
        });
        instance.focus();
      },
      insert(value) {
        instance.dispatch(instance.state.replaceSelection(value));
        instance.focus();
      },
      format(kind) {
        format(instance, kind);
      },
      replaceRange(from, to, expected, replacement) {
        if (instance.state.sliceDoc(from, to) !== expected)
          throw new Error('原公式已变化，请重新选择');
        instance.dispatch({ changes: { from, to, insert: replacement } });
        instance.focus();
      },
    };
    return () => {
      dragging.current = false;
      instance.contentDOM.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', stopDragging, true);
      window.removeEventListener('pointercancel', stopDragging, true);
      window.removeEventListener('blur', stopDragging);
      states.current.clear();
      instance.destroy();
      editorRef.current = null;
      latest.current.onSelection(null);
    };
  }, []);
  useLayoutEffect(() => {
    const instance = view.current;
    if (!instance) return;
    if (currentPath.current !== path) {
      states.current.set(currentPath.current, instance.state);
      const previous = states.current.get(path);
      lastEmittedText.current = text;
      lastSelectionKey.current = '';
      instance.setState(previous?.doc.toString() === text ? previous : create(text));
      currentPath.current = path;
      latest.current.onSelection(null);
    } else if (text !== lastEmittedText.current && instance.state.doc.toString() !== text) {
      const { scrollTop, scrollLeft } = instance.scrollDOM;
      const sel = instance.state.selection.main;
      const anchor = Math.min(sel.anchor, text.length);
      const head = Math.min(sel.head, text.length);
      programmatic.current = true;
      lastEmittedText.current = text;
      try {
        instance.dispatch({
          changes: { from: 0, to: instance.state.doc.length, insert: text },
          selection: { anchor, head },
        });
      } finally {
        programmatic.current = false;
      }
      requestAnimationFrame(() => {
        if (view.current === instance) {
          instance.scrollDOM.scrollTop = scrollTop;
          instance.scrollDOM.scrollLeft = scrollLeft;
        }
      });
    } else {
      lastEmittedText.current = text;
    }
  }, [path, text]);
  useLayoutEffect(() => {
    view.current?.dispatch({
      effects: [
        editable.current.reconfigure(EditorView.editable.of(!disabled)),
        appearance.current.reconfigure(settings()),
      ],
    });
  }, [disabled, wrap, path, theme.id]);
  return (
    <div
      className="il-editor"
      ref={container}
      style={{
        '--il-editor-font-size': `${fontSize}px`,
        '--il-editor-line-height': { compact: '1.5', normal: '1.75', wide: '2.1' }[lineHeight],
      }}
    />
  );
}
