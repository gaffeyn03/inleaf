import React, { useEffect, useRef, useState } from 'react';

export default function ImagePreview({ url, path, Icon }) {
  const viewport = useRef(null);
  const image = useRef(null);
  const drag = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [mode, setMode] = useState('fit');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [error, setError] = useState(false);
  const [panning, setPanning] = useState(false);
  const ready = size.width > 0 && box.width > 0 && !error;
  const fit = ready
    ? Math.min(
        1,
        Math.max(1, box.width - 48) / size.width,
        Math.max(1, box.height - 48) / size.height,
      )
    : 1;
  const scale = mode === 'fit' ? fit : zoom;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const fitRef = useRef(fit);
  fitRef.current = fit;

  useEffect(() => {
    const root = viewport.current;
    const observer = new ResizeObserver(() => {
      setBox({ width: root.clientWidth, height: root.clientHeight });
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  function constrainPan(point, atScale = scaleRef.current) {
    const root = viewport.current;
    const img = image.current;
    if (!root || !img?.naturalWidth) return { x: 0, y: 0 };
    const width = img.naturalWidth * atScale;
    const height = img.naturalHeight * atScale;
    const limitX = Math.max(0, (root.clientWidth + width) / 2 - Math.min(80, width));
    const limitY = Math.max(0, (root.clientHeight + height) / 2 - Math.min(80, height));
    return {
      x: Math.max(-limitX, Math.min(limitX, point.x)),
      y: Math.max(-limitY, Math.min(limitY, point.y)),
    };
  }

  function zoomAt(value, clientX, clientY) {
    const root = viewport.current;
    const img = image.current;
    if (!root || !img?.naturalWidth) return;
    const next = Math.max(Math.min(0.05, fitRef.current), Math.min(16, value));
    const view = root.getBoundingClientRect();
    const rect = img.getBoundingClientRect();
    if (!rect.width) return;
    const x = clientX ?? view.left + root.clientWidth / 2;
    const y = clientY ?? view.top + root.clientHeight / 2;
    const ratio = next / (rect.width / img.naturalWidth);
    const offsetX = x - view.left - root.clientWidth / 2;
    const offsetY = y - view.top - root.clientHeight / 2;
    const currentX = rect.left - view.left + (rect.width - root.clientWidth) / 2;
    const currentY = rect.top - view.top + (rect.height - root.clientHeight) / 2;
    setPan(
      constrainPan(
        {
          x: offsetX + (currentX - offsetX) * ratio,
          y: offsetY + (currentY - offsetY) * ratio,
        },
        next,
      ),
    );
    scaleRef.current = next;
    setZoom(next);
    setMode('manual');
  }

  useEffect(() => {
    const root = viewport.current;
    const wheel = (event) => {
      event.preventDefault();
      event.stopPropagation();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.clientHeight : 1;
      if (!event.ctrlKey && !event.metaKey) {
        setPan((current) =>
          constrainPan({
            x: current.x - (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * unit,
            y: current.y - (event.shiftKey && !event.deltaX ? 0 : event.deltaY) * unit,
          }),
        );
        return;
      }
      const delta = event.deltaY * unit;
      zoomAt(
        scaleRef.current * Math.exp(-Math.max(-100, Math.min(100, delta)) * 0.01),
        event.clientX,
        event.clientY,
      );
    };
    root.addEventListener('wheel', wheel, { passive: false });
    return () => root.removeEventListener('wheel', wheel);
  }, []);

  function fitWindow() {
    setMode('fit');
    setPan({ x: 0, y: 0 });
  }

  function stopDrag() {
    drag.current = null;
    setPanning(false);
  }

  return (
    <>
      <div className="il-pdf-tools il-image-tools" role="toolbar" aria-label="图片缩放">
        <button
          className="il-icon"
          title="缩小图片"
          disabled={!ready || scale <= Math.min(0.05, fit)}
          onClick={() => zoomAt(scale / 1.2)}
        >
          <Icon name="minus" size={14} />
        </button>
        <button
          className="il-btn text il-image-percent"
          title="原始大小（100%）"
          aria-label="图片原始大小"
          disabled={!ready}
          onClick={() => zoomAt(1)}
        >
          {scale < 0.01 ? (scale * 100).toFixed(1) : Math.round(scale * 100)}%
        </button>
        <button
          className="il-icon"
          title="放大图片"
          disabled={!ready || scale >= 16}
          onClick={() => zoomAt(scale * 1.2)}
        >
          <Icon name="plus" size={14} />
        </button>
        <button
          className={`il-icon${mode === 'fit' ? ' active' : ''}`}
          title="适应窗口（双击图片）"
          aria-label="图片适应窗口"
          aria-pressed={mode === 'fit'}
          disabled={!ready}
          onClick={fitWindow}
        >
          <Icon name="fit" size={14} />
        </button>
      </div>
      <div
        ref={viewport}
        className={`il-image-preview${panning ? ' panning' : ''}`}
        tabIndex={0}
        role="region"
        aria-label={`图片预览 ${path}`}
        title="⌘/Ctrl + 滚轮或双指捏合缩放 · 拖动查看 · 双击切换原始大小和适应窗口"
        onDoubleClick={() => (mode === 'fit' ? zoomAt(1) : fitWindow())}
        onKeyDown={(event) => {
          if (event.altKey || event.isComposing) return;
          if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            setPan((current) =>
              constrainPan({
                x:
                  current.x +
                  (event.key === 'ArrowLeft' ? 40 : event.key === 'ArrowRight' ? -40 : 0),
                y: current.y + (event.key === 'ArrowUp' ? 40 : event.key === 'ArrowDown' ? -40 : 0),
              }),
            );
            return;
          }
          if (['+', '=', '-', '0'].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            zoomAt(event.key === '0' ? 1 : scaleRef.current * (event.key === '-' ? 1 / 1.2 : 1.2));
          }
        }}
        onPointerDown={(event) => {
          if (event.pointerType !== 'mouse' || event.button !== 0 || !ready) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY };
          setPanning(true);
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          const dx = event.clientX - drag.current.x;
          const dy = event.clientY - drag.current.y;
          setPan((current) => constrainPan({ x: current.x + dx, y: current.y + dy }));
          drag.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
        onLostPointerCapture={stopDrag}
      >
        {!ready && (
          <div className="il-canvas-msg" role="status">
            {error ? '无法读取此图片，请检查文件或转换为 PNG、JPEG、WebP。' : '正在读取图片…'}
          </div>
        )}
        <img
          ref={image}
          src={url}
          alt={path}
          draggable={false}
          style={{
            width: size.width * scale,
            height: size.height * scale,
            left: `calc(50% + ${pan.x}px)`,
            top: `calc(50% + ${pan.y}px)`,
            visibility: ready ? 'visible' : 'hidden',
          }}
          onLoad={(event) =>
            setSize({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight,
            })
          }
          onError={() => setError(true)}
        />
      </div>
    </>
  );
}
