import React, { useState } from 'react';

function CodeBlock({ language, code }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  return (
    <div className="il-md-codeblock">
      <div className="il-md-codehead">
        <span>{language || 'text'}</span>
        <button type="button" className="il-md-copy" onClick={handleCopy}>
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(text, { projectFiles, onOpenFile, keyPrefix = 'in' }) {
  const nodes = [];
  const tokenRe =
    /(`[^`\n]+`|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()]+)/g;
  let lastIndex = 0;
  let match;
  let partIndex = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${partIndex++}`;
    if (token.startsWith('`') && token.endsWith('`')) {
      const inner = token.slice(1, -1);
      if (projectFiles?.has(inner) && onOpenFile) {
        nodes.push(
          <button
            key={key}
            type="button"
            className="il-md-file"
            title={`打开 ${inner}`}
            onClick={() => onOpenFile(inner)}
          >
            {inner}
          </button>,
        );
      } else {
        nodes.push(
          <code key={key} className="il-md-code">
            {inner}
          </code>,
        );
      }
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a key={key} href={linkMatch[2]} target="_blank" rel="noopener noreferrer">
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else {
      const cleaned = token.replace(/[.,;:!?。，；：！？]+$/, '');
      const suffix = token.slice(cleaned.length);
      nodes.push(
        <a key={key} href={cleaned} target="_blank" rel="noopener noreferrer">
          {cleaned}
        </a>,
      );
      if (suffix) nodes.push(suffix);
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderLinesWithBreaks(lines, ctx, prefix) {
  return lines.map((line, index) => (
    <React.Fragment key={`${prefix}-l-${index}`}>
      {index > 0 && <br />}
      {renderInline(line, { ...ctx, keyPrefix: `${prefix}-${index}` })}
    </React.Fragment>
  ));
}

function parseBlocks(rawText) {
  const source = String(rawText || '').replace(/\r\n?/g, '\n');
  const lines = source.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*```/.test(line)) {
      const language = line.replace(/^\s*```/, '').trim();
      const codeLines = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }

    if (/^\s*(?:---+|===+|\*\*\*+)\s*$/.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      i++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'quote', lines: quoteLines });
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    const paraLines = [];
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]) &&
      !/^\s*```/.test(lines[i]) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^\s*(?:---+|===+|\*\*\*+)\s*$/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length) {
      blocks.push({ type: 'p', lines: paraLines });
    }
  }

  return blocks;
}

const ChatMarkdown = React.memo(function ChatMarkdown({ text, projectFiles, onOpenFile }) {
  const blocks = parseBlocks(text);
  const ctx = { projectFiles, onOpenFile };

  return (
    <div className="il-md">
      {blocks.map((block, index) => {
        const key = `b-${index}`;
        if (block.type === 'code') {
          return <CodeBlock key={key} language={block.language} code={block.code} />;
        }
        if (block.type === 'hr') {
          return <hr key={key} className="il-md-hr" />;
        }
        if (block.type === 'heading') {
          const Tag = `h${Math.min(4, Math.max(1, block.level))}`;
          return (
            <Tag key={key} className={`il-md-h il-md-h${block.level}`}>
              {renderInline(block.text, { ...ctx, keyPrefix: key })}
            </Tag>
          );
        }
        if (block.type === 'quote') {
          return (
            <blockquote key={key} className="il-md-quote">
              {renderLinesWithBreaks(block.lines, ctx, key)}
            </blockquote>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={key} className="il-md-list">
              {block.items.map((item, idx) => (
                <li key={`${key}-${idx}`}>
                  {renderInline(item, { ...ctx, keyPrefix: `${key}-${idx}` })}
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={key} className="il-md-list">
              {block.items.map((item, idx) => (
                <li key={`${key}-${idx}`}>
                  {renderInline(item, { ...ctx, keyPrefix: `${key}-${idx}` })}
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={key} className="il-md-p">
            {renderLinesWithBreaks(block.lines, ctx, key)}
          </p>
        );
      })}
    </div>
  );
});

export default ChatMarkdown;
