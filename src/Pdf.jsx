import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/build/pdf.mjs';
GlobalWorkerOptions.workerSrc = '/plugins/dsh-inleaf/assets/pdf.worker.mjs';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
const FIT_SCREEN_OVERSCAN = 1.08;
const clampZoom = (value) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

function alignPageTop(root, number) {
  const element = root.querySelector(`[data-pdf-page="${number}"]`);
  if (!element) return;
  const rootRect = root.getBoundingClientRect();
  const pageRect = element.getBoundingClientRect();
  const behavior = root.style.scrollBehavior;
  root.style.scrollBehavior = 'auto';
  root.scrollTop = Math.max(
    0,
    root.scrollTop + pageRect.top - rootRect.top + (pageRect.height - root.clientHeight) / 2,
  );
  root.scrollLeft = Math.max(
    0,
    root.scrollLeft + pageRect.left - rootRect.left + (pageRect.width - root.clientWidth) / 2,
  );
  root.style.scrollBehavior = behavior;
}

function Page({ document, number, scale, renderScale, gap, onReverse }) {
  const canvas = useRef(null);
  const wrapper = useRef(null);
  const pageSize = useRef({ width: 612, height: 792 });
  const shownScale = useRef(scale);
  shownScale.current = scale;
  const [box, setBox] = useState({ width: 612, height: 792 });
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: '600px' },
    );
    observer.observe(wrapper.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let task;
    let active = true;
    document.getPage(number).then((page) => {
      if (!active) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: renderScale });
      const element = canvas.current;
      const baseWidth = viewport.width / renderScale;
      const baseHeight = viewport.height / renderScale;
      pageSize.current = { width: baseWidth, height: baseHeight };
      setBox((previous) =>
        previous.width === baseWidth && previous.height === baseHeight
          ? previous
          : { width: baseWidth, height: baseHeight },
      );
      const shown = shownScale.current;
      element.width = Math.round(viewport.width * ratio);
      element.height = Math.round(viewport.height * ratio);
      element.style.width = Math.round(baseWidth * shown) + 'px';
      element.style.height = Math.round(baseHeight * shown) + 'px';
      task = page.render({
        canvasContext: element.getContext('2d'),
        viewport,
        transform: [ratio, 0, 0, ratio, 0, 0],
      });
      task.promise.catch((error) => {
        if (error.name !== 'RenderingCancelledException') console.error(error);
      });
    });
    return () => {
      active = false;
      task?.cancel();
    };
  }, [document, number, renderScale, visible]);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const { width: pageWidth, height: pageHeight } = pageSize.current;
    element.style.width = Math.round(pageWidth * scale) + 'px';
    element.style.height = Math.round(pageHeight * scale) + 'px';
  }, [scale]);
  return (
    <div
      ref={wrapper}
      data-pdf-page={number}
      style={{
        minHeight: Math.round(box.height * scale),
        minWidth: Math.round(box.width * scale),
        marginBottom: gap,
      }}
    >
      <canvas
        ref={canvas}
        className="il-pdf-page"
        aria-label={`PDF 第 ${number} 页`}
        onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey) return;
          const rect = event.currentTarget.getBoundingClientRect();
          onReverse?.(
            number,
            (event.clientX - rect.left) / scale,
            (event.clientY - rect.top) / scale,
          );
        }}
      />
    </div>
  );
}
export default function Pdf({ url, Icon, onReverse, targetPage }) {
  const [document, setDocument] = useState(null);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(0);
  const [fitMode, setFitMode] = useState('width');
  const [page, setPage] = useState(1);
  const [pageText, setPageText] = useState('1');
  const [width, setWidth] = useState(400);
  const [height, setHeight] = useState(600);
  const [naturalWidth, setNaturalWidth] = useState(612);
  const [naturalHeight, setNaturalHeight] = useState(792);
  const scroll = useRef(null);
  const scaleRef = useRef(0.5);
  const fitWidthRef = useRef(0.5);
  const fitScreenRef = useRef(0.5);
  const fitBaseRef = useRef(1);
  const fitModeRef = useRef('width');
  const pageRef = useRef(1);
  const pendingPageRef = useRef(null);
  const anchorRef = useRef(null);
  const pendingWheelRef = useRef(null);
  const frameRef = useRef(0);
  const scrollRafRef = useRef(0);
  const lastBaseUrlRef = useRef('');
  const activeDocTaskRef = useRef(null);
  const restoreScrollRef = useRef(null);
  useEffect(() => {
    if (!url) return;
    const baseUrl = url
      .replace(/([?&])v=[^&]*(&?)/, (_, p, s) => (s ? p : ''))
      .replace(/[?&]$/, '');
    const sameFile = !!baseUrl && baseUrl === lastBaseUrlRef.current;
    lastBaseUrlRef.current = baseUrl;
    setError('');
    if (!sameFile) {
      setDocument(null);
      setPage(1);
      restoreScrollRef.current = null;
      activeDocTaskRef.current?.destroy();
      activeDocTaskRef.current = null;
    } else if (scroll.current) {
      restoreScrollRef.current = {
        top: scroll.current.scrollTop,
        left: scroll.current.scrollLeft,
      };
    }
    const task = getDocument({ url });
    let active = true;
    task.promise
      .then(async (pdf) => {
        const first = await pdf.getPage(1);
        if (!active) {
          task.destroy();
          return;
        }
        const previousTask = activeDocTaskRef.current;
        activeDocTaskRef.current = task;
        const viewport = first.getViewport({ scale: 1 });
        setNaturalWidth(viewport.width);
        setNaturalHeight(viewport.height);
        setDocument(pdf);
        setPage((current) => (sameFile ? Math.min(current, pdf.numPages) : 1));
        if (previousTask && previousTask !== task) previousTask.destroy();
        if (sameFile && restoreScrollRef.current) {
          const saved = restoreScrollRef.current;
          restoreScrollRef.current = null;
          requestAnimationFrame(() => {
            const root = scroll.current;
            if (!root) return;
            const behavior = root.style.scrollBehavior;
            root.style.scrollBehavior = 'auto';
            root.scrollTop = saved.top;
            root.scrollLeft = saved.left;
            root.style.scrollBehavior = behavior;
          });
        }
      })
      .catch((error) => {
        if (active) setError(error.message);
      });
    return () => {
      active = false;
      if (activeDocTaskRef.current !== task) task.destroy();
    };
  }, [url]);
  useEffect(
    () => () => {
      activeDocTaskRef.current?.destroy();
      activeDocTaskRef.current = null;
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    },
    [],
  );
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const element = scroll.current;
      if (!element) return;
      const style = window.getComputedStyle(element);
      const padX =
        (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY =
        (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      setWidth(Math.max(0, element.clientWidth - padX));
      setHeight(Math.max(0, element.clientHeight - padY));
    });
    if (scroll.current) observer.observe(scroll.current);
    return () => observer.disconnect();
  }, []);
  const fitWidthScale = Math.max(MIN_ZOOM, (width - 1) / naturalWidth);
  const fitScreenScale = Math.max(
    MIN_ZOOM,
    Math.min((width - 1) / naturalWidth, (height - 1) / naturalHeight) *
      FIT_SCREEN_OVERSCAN,
  );
  const fitScale = fitMode === 'screen' ? fitScreenScale : fitWidthScale;
  const scale = zoom || fitScale;
  const zoomPercent = fitMode
    ? 100
    : Math.max(1, Math.round((scale / (fitBaseRef.current || scale)) * 100));
  fitWidthRef.current = fitWidthScale;
  fitScreenRef.current = fitScreenScale;
  fitModeRef.current = fitMode;
  pageRef.current = page;
  const [renderScale, setRenderScale] = useState(scale);
  useEffect(() => {
    const timer = window.setTimeout(() => setRenderScale(scale), 140);
    return () => window.clearTimeout(timer);
  }, [scale]);

  // Keep the point under the pointer stable while the pages grow or shrink.
  useLayoutEffect(() => {
    const previous = scaleRef.current;
    const root = scroll.current;
    scaleRef.current = scale;
    if (!root) return;
    if (pendingPageRef.current != null) {
      const target = pendingPageRef.current;
      pendingPageRef.current = null;
      anchorRef.current = null;
      alignPageTop(root, target);
      return;
    }
    const anchor = anchorRef.current;
    if (fitMode === 'screen' && !anchor) {
      alignPageTop(root, pageRef.current);
      return;
    }
    if (!anchor || anchor.from !== previous) return;
    anchorRef.current = null;
    const ratio = scale / previous;
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    const top = Math.max(0, (root.scrollTop + anchor.y) * ratio - anchor.y);
    const left = Math.max(0, (root.scrollLeft + anchor.x) * ratio - anchor.x);
    const behavior = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    root.scrollTop = top;
    root.scrollLeft = left;
    root.style.scrollBehavior = behavior;
  }, [scale, fitMode]);

  const zoomAt = useCallback((target, clientX, clientY) => {
    const root = scroll.current;
    const current = scaleRef.current;
    const next = clampZoom(target);
    if (!root || !Number.isFinite(next) || Math.abs(next - current) < 0.0005) return;
    const rect = root.getBoundingClientRect();
    const x =
      clientX == null ? rect.left + rect.width / 2 : Math.min(Math.max(clientX, rect.left), rect.right);
    const y =
      clientY == null ? rect.top + rect.height / 2 : Math.min(Math.max(clientY, rect.top), rect.bottom);
    anchorRef.current = { from: current, x: x - rect.left, y: y - rect.top };
    if (fitModeRef.current != null) fitBaseRef.current = current;
    pendingPageRef.current = null;
    setFitMode(null);
    setZoom(next);
  }, []);

  const fitWidth = useCallback(() => {
    const root = scroll.current;
    const current = scaleRef.current;
    const target = fitWidthRef.current;
    anchorRef.current = null;
    if (root && Math.abs(target - current) > 0.0005) {
      const rect = root.getBoundingClientRect();
      anchorRef.current = {
        from: current,
        x: rect.width / 2,
        y: rect.height / 2,
      };
    }
    fitBaseRef.current = target;
    pendingPageRef.current = null;
    setFitMode('width');
    setZoom(0);
  }, []);

  const fitScreen = useCallback(() => {
    const root = scroll.current;
    const current = scaleRef.current;
    const target = fitScreenRef.current;
    anchorRef.current = null;
    if (root && fitModeRef.current === 'screen' && Math.abs(target - current) < 0.0005) {
      alignPageTop(root, pageRef.current);
      return;
    }
    fitBaseRef.current = target;
    if (root) pendingPageRef.current = pageRef.current;
    setFitMode('screen');
    setZoom(0);
    if (!root) return;
    requestAnimationFrame(() => {
      if (pendingPageRef.current == null || !scroll.current) return;
      const pageNumber = pendingPageRef.current;
      pendingPageRef.current = null;
      alignPageTop(scroll.current, pageNumber);
    });
  }, []);

  const zoomByWheel = useCallback(
    (factor, clientX, clientY) => {
      const base = pendingWheelRef.current?.target ?? scaleRef.current;
      pendingWheelRef.current = { target: clampZoom(base * factor), clientX, clientY };
      if (frameRef.current) return;
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = 0;
        const pending = pendingWheelRef.current;
        pendingWheelRef.current = null;
        if (pending) zoomAt(pending.target, pending.clientX, pending.clientY);
      });
    },
    [zoomAt],
  );

  useEffect(() => {
    const root = scroll.current;
    if (!root) return undefined;
    function onWheel(event) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.clientHeight : 1;
      const delta = event.deltaY * unit;
      if (!delta) return;
      const factor = Math.min(1.8, Math.max(0.55, Math.exp(-delta * 0.0018)));
      zoomByWheel(factor, event.clientX, event.clientY);
    }
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      root.removeEventListener('wheel', onWheel);
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
      pendingWheelRef.current = null;
    };
  }, [zoomByWheel]);

  function jump(number) {
    const next = Math.max(1, Math.min(document?.numPages || 1, Number(number) || 1));
    setPage(next);
    scroll.current
      ?.querySelector(`[data-pdf-page="${next}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  useEffect(() => {
    setPageText(String(page));
  }, [page]);
  useEffect(() => {
    if (targetPage && document) jump(targetPage.page);
  }, [targetPage, document]);
  return (
    <>
      <div className="il-pdf-tools">
        <button className="il-icon" title="上一页" onClick={() => jump(page - 1)}>
          <Icon name="chevronLeft" size={12} />
        </button>
        <input
          aria-label="PDF 页码"
          inputMode="numeric"
          value={pageText}
          onChange={(event) => setPageText(event.target.value.replace(/\D/g, ''))}
          onBlur={() => {
            if (Number(pageText) !== page) jump(pageText);
            else setPageText(String(page));
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229 &&
              event.key !== 'Process'
            ) {
              jump(pageText);
            } else if (event.key === 'Escape') {
              setPageText(String(page));
            }
          }}
        />
        <span>/ {document?.numPages || '—'}</span>
        <button className="il-icon" title="下一页" onClick={() => jump(page + 1)}>
          <Icon name="chevronRight" size={12} />
        </button>
        <span style={{ margin: '0 5px', opacity: 0.4 }}>|</span>
        <button
          className="il-icon"
          title="缩小（⌘/Ctrl + 滚轮或双指捏合）"
          onClick={() => zoomAt(scaleRef.current / 1.2)}
        >
          <Icon name="minus" size={12} />
        </button>
        <button
          className={`il-btn text${fitMode === 'width' ? ' active' : ''}`}
          style={{ fontSize: 10, minHeight: 24, padding: '0 4px' }}
          title={
            fitMode
              ? '当前为适应视图 · 100%（双击 PDF 切换适应宽度/屏幕）'
              : '当前缩放（100% = 适应视图）；点击恢复适应宽度'
          }
          aria-pressed={fitMode === 'width'}
          onClick={fitWidth}
        >
          {zoomPercent}%
        </button>
        <button
          className="il-icon"
          title="放大（⌘/Ctrl + 滚轮或双指捏合）"
          onClick={() => zoomAt(scaleRef.current * 1.2)}
        >
          <Icon name="plus" size={12} />
        </button>
        <button
          className={`il-icon${fitMode === 'screen' ? ' active' : ''}`}
          title="适应屏幕（快捷键：双击 PDF）"
          aria-label="适应屏幕"
          aria-pressed={fitMode === 'screen'}
          onClick={fitScreen}
        >
          <Icon name="fit" size={13} />
        </button>
        <a className="il-icon" title="下载 PDF" href={url} download="paper.pdf">
          <Icon name="download" size={13} />
        </a>
      </div>
      <div
        className={`il-pdf-pages${fitMode === 'screen' ? ' fit-screen' : ''}`}
        ref={scroll}
        title="⌘/Ctrl + 滚轮或双指捏合缩放 · 双击切换适应屏幕和适应宽度"
        onDoubleClick={(event) => {
          if (event.metaKey || event.ctrlKey) return;
          if (fitMode === 'screen') fitWidth();
          else fitScreen();
        }}
        onScroll={() => {
          if (scrollRafRef.current) return;
          scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = 0;
            const root = scroll.current;
            if (!root) return;
            const top = root.getBoundingClientRect().top + Math.min(120, root.clientHeight * 0.3);
            const pages = [...root.querySelectorAll('[data-pdf-page]')];
            const current = pages.find((element) => element.getBoundingClientRect().bottom > top);
            if (current) setPage(Number(current.dataset.pdfPage));
          });
        }}
      >
        {error && <div className="il-notice error">PDF 加载失败 · {error}</div>}
        {!document && !error && <div className="il-canvas-msg">正在读取 PDF…</div>}
        {document &&
          Array.from({ length: document.numPages }, (_, index) => (
            <Page
              key={index}
              document={document}
              number={index + 1}
              scale={scale}
              renderScale={renderScale}
              gap={fitMode === 'screen' ? 0 : 22}
              onReverse={onReverse}
            />
          ))}
      </div>
    </>
  );
}
