import React, { useEffect, useMemo, useState } from 'react';
import katex from 'katex';
import katexCss from 'katex/dist/katex.min.css';
import { extractMath, mathContent } from '../lib/math.js';
const styles = katexCss.replace(/url\(fonts\//g, 'url(/plugins/dsh-inleaf/assets/fonts/');

export default function MathPanel({ text = '', path, selection, editorRef, disabled, notify }) {
  const formulas = useMemo(() => extractMath(text), [text]);
  const [source, setSource] = useState('');
  const [target, setTarget] = useState(null);
  useEffect(() => {
    setSource('');
    setTarget(null);
  }, [path]);
  useEffect(() => {
    const selected = selection?.text
      ? selection
      : formulas.find(
          (formula) => selection?.start >= formula.start && selection.start <= formula.end,
        );
    if (selected) {
      setSource(selected.text ?? selected.source);
      setTarget({ ...selected, path });
    }
  }, [selection, path]);
  const rendered = useMemo(() => {
    if (!source.trim()) return { html: '', error: '' };
    try {
      return {
        html: katex.renderToString(mathContent(source), {
          displayMode: true,
          throwOnError: true,
          trust: false,
          maxExpand: 1000,
          maxSize: 20,
          output: 'htmlAndMathml',
        }),
        error: '',
      };
    } catch (error) {
      return { html: '', error: error.message };
    }
  }, [source]);
  return (
    <div className="il-math-panel">
      <style>{styles}</style>
      <div className="il-panel-toolbar">
        <span>LaTeX</span>
        <select
          aria-label="选择文中公式"
          value={target?.start ?? ''}
          onChange={(event) => {
            const formula = formulas.find(
              (formula) => formula.start === Number(event.target.value),
            );
            if (formula) {
              setSource(formula.source);
              setTarget({ ...formula, path });
            }
          }}
        >
          <option value="">文中公式</option>
          {formulas.map((formula) => (
            <option key={formula.start} value={formula.start}>
              第 {formula.line} 行 · {mathContent(formula.source).slice(0, 40)}
            </option>
          ))}
        </select>
      </div>
      <textarea
        className="il-math-source"
        aria-label="公式 LaTeX 源码"
        value={source}
        onChange={(event) => setSource(event.target.value)}
        placeholder="输入 LaTeX 公式"
        spellCheck={false}
      />
      <div className="il-panel-toolbar">
        <span>渲染</span>
        <div className="il-actions">
          <button
            className="il-btn"
            disabled={disabled || !source.trim()}
            onClick={() => editorRef.current?.insert(`$${mathContent(source)}$`)}
          >
            插入行内
          </button>
          <button
            className="il-btn"
            disabled={disabled || !source.trim()}
            onClick={() =>
              editorRef.current?.insert(
                `\\begin{equation}\n${mathContent(source)}\n\\end{equation}`,
              )
            }
          >
            插入块级
          </button>
          <button
            className="il-btn primary"
            disabled={disabled || !target || !source.trim()}
            onClick={() => {
              try {
                editorRef.current?.replaceRange(
                  target.start,
                  target.end,
                  target.text ?? target.source,
                  source,
                );
                setTarget({ ...target, text: source, source, end: target.start + source.length });
              } catch (error) {
                notify(error.message);
              }
            }}
          >
            替换原公式
          </button>
        </div>
      </div>
      <div className="il-math-render" aria-label="公式渲染结果">
        {rendered.error ? (
          <div role="alert" className="il-notice error">
            {rendered.error}
          </div>
        ) : (
          <div dangerouslySetInnerHTML={{ __html: rendered.html }} />
        )}
      </div>
    </div>
  );
}
