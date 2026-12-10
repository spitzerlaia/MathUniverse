import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardElement, Page, Point } from '../types';
import { api } from '../api';
import { MathLiveBox, type MathLiveHandle } from './MathLiveBox';
import { RenderedText } from './RenderedText';

const COLORS = ['#e2e8f0', '#818cf8', '#22d3ee', '#34d399', '#fbbf24', '#fb7185'];

const MATRIX_SNIPPETS = [
  { label: '2×2', latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}' },
  { label: '3×3', latex: '\\begin{pmatrix} a & b & c \\\\ d & e & f \\\\ g & h & i \\end{pmatrix}' },
  { label: 'det', latex: '\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}' },
  { label: 'cases', latex: '\\begin{cases} x & x \\ge 0 \\\\ -x & x < 0 \\end{cases}' },
];
type Tool = 'pen' | 'eraser' | 'text' | 'pan';

function sanitize(value: string): BoardElement[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.filter((el): el is BoardElement => {
      if (el === null || typeof el !== 'object' ||
          typeof el.id !== 'string' || typeof el.type !== 'string') return false;
      if (seen.has(el.id)) return false;
      seen.add(el.id);
      return true;
    });
  } catch {
    return [];
  }
}

function asDelimitedLatex(value: string): string {
  const text = value.trim();
  if (!text) return '';
  if (text.startsWith('$$') && text.endsWith('$$') && text.length > 4) return text;
  return `$$${text}$$`;
}

interface Props { page: Page }

export function Whiteboard({ page }: Props) {
  const [elements, setElements] = useState<BoardElement[]>(() => sanitize(page.elements));
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('#818cf8');
  const [size, setSize] = useState(4);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 900, h: 600 });
  const [styleOpen, setStyleOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [matrixOpen, setMatrixOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches,
  );

  const canvasRef = useRef<HTMLDivElement>(null);
  const drawingRef = useRef<BoardElement | null>(null);
  const erasingRef = useRef(false);
  const draggingRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const resizingRef = useRef<{ id: string; x: number; y: number; w: number; h: number } | null>(null);
  const panningRef = useRef<{ clientX: number; clientY: number; x: number; y: number } | null>(null);
  const mathRefs = useRef<Record<string, MathLiveHandle | null>>({});
  const firstRender = useRef(true);
  const holdDelay = useRef<number | null>(null);
  const holdTimer = useRef<number | null>(null);
  const [history, setHistory] = useState<BoardElement[][]>([]);
  const [redo, setRedo] = useState<BoardElement[][]>([]);

  useEffect(() => {
    setElements(sanitize(page.elements));
    setPan({ x: 0, y: 0 });
    setHistory([]);
    setRedo([]);
    firstRender.current = true;
  }, [page.id, page.elements]);

  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    setSaved(false);
    const timer = window.setTimeout(async () => {
      try {
        await api.savePageElements(page.id, JSON.stringify(elements));
        setSaved(true);
      } catch (error) {
        console.error(error);
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [elements, page.id]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setCanvasSize({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 760px)');
    const onChange = () => setIsMobile(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const stopHold = useCallback(() => {
    if (holdDelay.current) { window.clearTimeout(holdDelay.current); holdDelay.current = null; }
    if (holdTimer.current) { window.clearInterval(holdTimer.current); holdTimer.current = null; }
  }, []);

  useEffect(() => stopHold, [stopHold]);

  // A+/A− con repetición al mantener pulsado: subir el tamaño en móvil
  // requiere un solo toque largo en vez de muchos toques.
  const startHold = (action: () => void) => {
    stopHold();
    action();
    holdDelay.current = window.setTimeout(() => {
      holdTimer.current = window.setInterval(action, 80);
    }, 400);
  };

  const pointFrom = (e: React.PointerEvent): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left - pan.x, y: e.clientY - rect.top - pan.y };
  };

  const pushHistory = (current: BoardElement[]) => {
    setHistory((prev) => [...prev.slice(-40), current]);
    setRedo([]);
  };

  const commit = (next: BoardElement[]) => {
    pushHistory(elements);
    setElements(next);
  };

  const eraseAt = (p: Point) => {
    const radius = Math.max(12, size * 2);
    let changed = false;
    const kept: BoardElement[] = [];
    for (const el of elements) {
      if (el.type !== 'stroke') { kept.push(el); continue; }
      const points = el.points ?? [];
      let run: Point[] = [];
      let fragment = 0;
      const flush = () => {
        if (run.length >= 2) {
          // Cada fragmento necesita su propia clave: si no, React avisa de
          // keys duplicadas y puede omitir trazos al repintar.
          kept.push({ ...el, id: fragment === 0 ? el.id : crypto.randomUUID(), points: run });
          fragment += 1;
        }
        run = [];
      };
      for (const pt of points) {
        if (Math.hypot(pt.x - p.x, pt.y - p.y) < radius) { changed = true; flush(); }
        else run.push(pt);
      }
      flush();
    }
    if (changed) setElements(kept);
  };

  function onDown(e: React.PointerEvent<HTMLDivElement>) {
    // El pan nunca cierra el cuadro en edición: se puede mover la vista
    // mientras se sigue escribiendo. Cualquier otro toque fuera del cuadro
    // sí quita el foco, y no dibuja para evitar trazos accidentales.
    if (tool === 'pan') {
      panningRef.current = { clientX: e.clientX, clientY: e.clientY, x: pan.x, y: pan.y };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignored */ }
      return;
    }
    if (editingId) {
      setEditingId(null);
      setPaletteOpen(false);
      setMatrixOpen(false);
      return;
    }
    const p = pointFrom(e);
    if (tool === 'pen') {
      setCursor(p);
      pushHistory(elements);
      drawingRef.current = { id: crypto.randomUUID(), type: 'stroke', x: 0, y: 0, points: [p], color, width: size };
      return;
    }
    if (tool === 'eraser') {
      setCursor(p);
      pushHistory(elements);
      erasingRef.current = true;
      eraseAt(p);
      return;
    }
    if (tool === 'text') {
      const id = crypto.randomUUID();
      const boxW = Math.min(340, Math.max(180, canvasSize.w - 80));
      commit([...elements, {
        id, type: 'text', x: p.x, y: p.y,
        text: '',
        mode: 'latex', fontSize: 15, fontFamily: 'Inter, sans-serif', textColor: '#e8edf8',
        boxW, boxH: 140,
      }]);
      setEditingId(id);
    }
  }

  function onMove(e: React.PointerEvent<HTMLDivElement>) {
    const p = pointFrom(e);
    if (tool === 'pen' || tool === 'eraser') setCursor(p);
    if (panningRef.current) {
      const p = panningRef.current;
      setPan({ x: p.x + e.clientX - p.clientX, y: p.y + e.clientY - p.clientY });
      return;
    }
    if (resizingRef.current) {
      const r = resizingRef.current;
      setElements((prev) => prev.map((el) => el.id === r.id
        ? { ...el, boxW: Math.max(160, r.w + p.x - r.x), boxH: Math.max(70, r.h + p.y - r.y) }
        : el));
      return;
    }
    if (erasingRef.current) { eraseAt(p); return; }
    if (draggingRef.current) {
      const d = draggingRef.current;
      setElements((prev) => prev.map((el) => el.id === d.id
        ? { ...el, x: p.x - d.dx, y: p.y - d.dy }
        : el));
      return;
    }
    if (drawingRef.current) {
      const stroke = drawingRef.current;
      stroke.points?.push(p);
      setElements((prev) => [...prev.filter((x) => x.id !== stroke.id), { ...stroke }]);
    }
  }

  function onUp() {
    if (drawingRef.current) {
      const stroke = drawingRef.current;
      drawingRef.current = null;
      setElements((prev) => [...prev.filter((x) => x.id !== stroke.id), stroke]);
    }
    erasingRef.current = false;
    draggingRef.current = null;
    resizingRef.current = null;
    panningRef.current = null;
  }

  const undo = useCallback(() => {
    if (!history.length) return;
    const previous = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    setRedo((prev) => [...prev, elements]);
    setElements(previous);
  }, [history, elements]);

  const redoAction = useCallback(() => {
    if (!redo.length) return;
    const next = redo[redo.length - 1];
    setRedo((prev) => prev.slice(0, -1));
    setHistory((prev) => [...prev, elements]);
    setElements(next);
  }, [redo, elements]);

  const contentBounds = () => {
    if (!elements.length) return { minX: 0, minY: 0, maxX: 600, maxY: 400 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const el of elements) {
      if (el.type === 'stroke') {
        for (const p of el.points ?? []) {
          minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
          maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
        }
      } else {
        minX = Math.min(minX, el.x); minY = Math.min(minY, el.y);
        maxX = Math.max(maxX, el.x + (el.boxW ?? 340)); maxY = Math.max(maxY, el.y + (el.boxH ?? 140));
      }
    }
    if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 600, maxY: 400 };
    return { minX, minY, maxX, maxY };
  };

  const fitContent = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const b = contentBounds();
    setPan({
      x: rect.width / 2 - (b.minX + b.maxX) / 2,
      y: rect.height / 2 - (b.minY + b.maxY) / 2,
    });
  };

  const strokes = elements.filter((el) => el.type === 'stroke');
  const boxes = elements.filter((el) => el.type === 'text');

  const content = contentBounds();
  const viewBounds = { minX: -pan.x, minY: -pan.y, maxX: -pan.x + canvasSize.w, maxY: -pan.y + canvasSize.h };
  const mini = {
    minX: Math.min(content.minX, viewBounds.minX),
    minY: Math.min(content.minY, viewBounds.minY),
    maxX: Math.max(content.maxX, viewBounds.maxX),
    maxY: Math.max(content.maxY, viewBounds.maxY),
  };
  const miniScale = Math.min(160 / Math.max(1, mini.maxX - mini.minX), 100 / Math.max(1, mini.maxY - mini.minY));
  const miniPoint = (x: number, y: number) => ({ x: (x - mini.minX) * miniScale, y: (y - mini.minY) * miniScale });

  const editingEl = editingId ? elements.find((el) => el.id === editingId) ?? null : null;
  const editMode = editingEl?.mode ?? 'latex';
  const editFontSize = editingEl?.fontSize ?? 15;
  const editFontFamily = editingEl?.fontFamily ?? 'Inter, sans-serif';
  const editTextColor = editingEl?.textColor ?? '#e8edf8';
  const patchEditing = (data: Partial<BoardElement>) => {
    if (!editingId) return;
    setElements((prev) => prev.map((x) => (x.id === editingId ? { ...x, ...data } : x)));
  };
  const finishEditing = () => {
    setEditingId(null);
    setPaletteOpen(false);
    setMatrixOpen(false);
  };
  const bumpFontSize = (delta: number) => {
    if (!editingId) return;
    setElements((prev) => prev.map((x) => x.id === editingId
      ? { ...x, fontSize: Math.min(120, Math.max(8, (x.fontSize ?? 15) + delta)) }
      : x));
  };

  // Coloca los toggles de MathLive (teclado y menú) fuera de la caja morada.
  const toggleLayout = editingEl ? (() => {
    const w = editingEl.boxW ?? 340;
    const h = editingEl.boxH ?? 140;
    const size = 36;
    const gap = 6;
    const pad = 8;
    const rightSpace = canvasSize.w - (editingEl.x + w + pan.x);
    const leftSpace = editingEl.x + pan.x;
    if (rightSpace >= size + pad) {
      const x = editingEl.x + w + pad;
      return { kb: { x, y: editingEl.y }, menu: { x, y: editingEl.y + size + gap } };
    }
    if (leftSpace >= size + pad) {
      const x = editingEl.x - size - pad;
      return { kb: { x, y: editingEl.y }, menu: { x, y: editingEl.y + size + gap } };
    }
    const y = editingEl.y + h + pad;
    return { kb: { x: editingEl.x, y }, menu: { x: editingEl.x + size + gap, y } };
  })() : undefined;

  return (
    <div className="whiteboard-wrap">
      <div className="toolbar desktop-toolbar">
        <button className={tool === 'pen' ? 'active' : ''} onClick={() => setTool('pen')}>✎ Draw</button>
        <button className={tool === 'eraser' ? 'active' : ''} onClick={() => setTool('eraser')}>◇ Erase</button>
        <button className={tool === 'text' ? 'active' : ''} onClick={() => setTool('text')}>T Text</button>
        <button className={tool === 'pan' ? 'active' : ''} onClick={() => setTool('pan')} title="Pan (move canvas without editing)">✋ Pan</button>
        <span className="separator" />
        {COLORS.map((c) => (
          <button key={c} className="color" style={{ background: c, outlineColor: color === c ? '#fff' : 'transparent' }} onClick={() => setColor(c)} aria-label={`Color ${c}`} />
        ))}
        <input type="range" min={1} max={16} value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Thickness" />
        <span className="separator" />
        <button onClick={undo} title="Undo" disabled={!history.length}>↶</button>
        <button onClick={redoAction} title="Redo" disabled={!redo.length}>↷</button>
        <button onClick={fitContent} title="Fit all content in view">⤢ Fit</button>
        <button className="danger" onClick={() => commit([])} title="Clear page">Clear</button>
        <span className="save-state">{saved ? 'Saved' : 'Saving…'}</span>
      </div>

      {isMobile && editingEl && (
        <div
          className="edit-bar"
          onPointerDown={(e) => {
            // Mantiene el foco del editor al usar la barra, salvo en el
            // desplegable de fuente (necesita abrirse con normalidad).
            if ((e.target as HTMLElement).tagName !== 'SELECT') e.preventDefault();
          }}
        >
          <div className="edit-row">
            <button
              className={editMode === 'latex' ? 'on' : ''}
              title="LaTeX mode"
              onClick={() => patchEditing({ mode: 'latex' })}
            >ƒ</button>
            <button
              className={editMode === 'text' ? 'on' : ''}
              title="Plain text mode"
              onClick={() => patchEditing({ mode: 'text' })}
            >T</button>
            <span className="mini-sep" />
            <button
              className="step"
              aria-label="Decrease text size"
              onPointerDown={(e) => { e.preventDefault(); startHold(() => bumpFontSize(-2)); }}
              onPointerUp={stopHold}
              onPointerLeave={stopHold}
              onPointerCancel={stopHold}
            >A−</button>
            <span className="size-value">{editFontSize}</span>
            <button
              className="step"
              aria-label="Increase text size"
              onPointerDown={(e) => { e.preventDefault(); startHold(() => bumpFontSize(2)); }}
              onPointerUp={stopHold}
              onPointerLeave={stopHold}
              onPointerCancel={stopHold}
            >A+</button>
            <span className="mini-sep" />
            <button
              className="swatch-btn"
              style={{ background: editTextColor }}
              aria-label="Text color"
              onClick={() => { setPaletteOpen((v) => !v); setMatrixOpen(false); }}
            />
            <button
              className={matrixOpen ? 'on' : ''}
              title="Insert matrix / cases"
              onClick={() => { setMatrixOpen((v) => !v); setPaletteOpen(false); }}
            >☰</button>
            <select
              className="edit-font"
              value={editFontFamily}
              onChange={(e) => patchEditing({ fontFamily: e.target.value })}
              title="Font family"
            >
              <option value="Inter, sans-serif">Inter</option>
              <option value="Georgia, serif">Georgia</option>
              <option value="'Times New Roman', serif">Times</option>
              <option value="'Courier New', monospace">Courier</option>
            </select>
            <button className="done" title="Done editing" onClick={finishEditing}>✓</button>
          </div>
          {paletteOpen && (
            <div className="edit-popover colors">
              {COLORS.map((c) => (
                <button
                  key={c}
                  className={`color-swatch ${editTextColor === c ? 'on' : ''}`}
                  style={{ background: c }}
                  aria-label={`Text color ${c}`}
                  onClick={() => { patchEditing({ textColor: c }); setPaletteOpen(false); }}
                />
              ))}
            </div>
          )}
          {matrixOpen && (
            <div className="edit-popover matrix">
              {MATRIX_SNIPPETS.map((snippet) => (
                <button
                  key={snippet.label}
                  title={`Insert ${snippet.label}`}
                  onClick={() => {
                    mathRefs.current[editingEl.id]?.insert(snippet.latex);
                    setMatrixOpen(false);
                  }}
                >{snippet.label}</button>
              ))}
            </div>
          )}
        </div>
      )}

      <div
        ref={canvasRef}
        className="canvas"
        style={{
          height: '100%',
          cursor: tool === 'pan' ? 'grab' : tool === 'pen' || tool === 'eraser' ? 'none' : 'crosshair',
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => { onUp(); setCursor(null); }}
      >
        <div className="canvas-content" style={{ transform: `translate(${pan.x}px, ${pan.y}px)` }}>
        <svg className="strokes" aria-hidden="true">
          {strokes.map((stroke) => (
            <polyline
              key={stroke.id}
              points={(stroke.points ?? []).map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              stroke={stroke.color}
              strokeWidth={stroke.width}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </svg>

        {(tool === 'pen' || tool === 'eraser') && cursor && (
          <div
            className="brush-cursor"
            style={{
              left: cursor.x, top: cursor.y,
              width: tool === 'eraser' ? Math.max(12, size * 2) * 2 : Math.max(4, size),
              height: tool === 'eraser' ? Math.max(12, size * 2) * 2 : Math.max(4, size),
            }}
          />
        )}

        {boxes.map((el) => {
          const editing = editingId === el.id;
          const mode = el.mode ?? 'latex';
          const fontSize = el.fontSize ?? 15;
          const fontFamily = el.fontFamily ?? 'Inter, sans-serif';
          const textColor = el.textColor ?? '#e8edf8';
          const patch = (data: Partial<BoardElement>) =>
            setElements((prev) => prev.map((x) => x.id === el.id ? { ...x, ...data } : x));
          const boxStyle = { left: el.x, top: el.y, width: el.boxW ?? 340, minHeight: el.boxH ?? 140 };
          const controls = (
            <div className="box-tools" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
              <button
                className="drag"
                title="Drag"
                onPointerDown={(e) => {
                  e.preventDefault();
                  const p = pointFrom(e);
                  pushHistory(elements);
                  draggingRef.current = { id: el.id, dx: p.x - el.x, dy: p.y - el.y };
                  try { canvasRef.current?.setPointerCapture(e.pointerId); } catch { /* ignored */ }
                }}
              >⠿</button>
              <button
                title="Delete box"
                className="danger"
                onClick={() => commit(elements.filter((x) => x.id !== el.id))}
              >×</button>
            </div>
          );
          const resizeHandle = (
            <div
              className="resize-handle"
              title="Resize"
              onPointerDown={(e) => {
                e.preventDefault();
                const p = pointFrom(e);
                pushHistory(elements);
                resizingRef.current = {
                  id: el.id,
                  x: p.x,
                  y: p.y,
                  w: el.boxW ?? 340,
                  h: el.boxH ?? 140,
                };
                try { canvasRef.current?.setPointerCapture(e.pointerId); } catch { /* ignored */ }
              }}
            />
          );

          if (!editing) {
            return (
              <div
                key={el.id}
                className="text-content"
                style={{ ...boxStyle, color: textColor }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => { pushHistory(elements); setEditingId(el.id); }}
                title="Click to edit"
              >
                {mode === 'text' ? (
                  <div className="whitespace-pre-wrap" style={{ fontFamily, fontSize, color: textColor }}>
                    {el.text || 'Click to edit'}
                  </div>
                ) : (
                  <RenderedText text={asDelimitedLatex(el.text ?? '')} fontSize={fontSize} />
                )}
                {controls}
              </div>
            );
          }

          return (
            <div key={el.id} className="editing-stack" style={{ left: el.x, top: isMobile ? el.y : el.y - 34 }}>
              <div className="box-format" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
                <button className={mode === 'latex' ? 'on' : ''} title="LaTeX mode" onClick={() => patch({ mode: 'latex' })}>ƒ LaTeX</button>
                <button className={mode === 'text' ? 'on' : ''} title="Plain text mode" onClick={() => patch({ mode: 'text' })}>T Text</button>
                <select value={fontFamily} onChange={(e) => patch({ fontFamily: e.target.value })} title="Font family">
                  <option value="Inter, sans-serif">Inter</option>
                  <option value="Georgia, serif">Georgia</option>
                  <option value="'Times New Roman', serif">Times</option>
                  <option value="'Courier New', monospace">Courier</option>
                </select>
                <div className="size-control" title="Text size">
                  <button onClick={() => patch({ fontSize: Math.max(8, fontSize - 2) })} aria-label="Decrease text size">A−</button>
                  <span>{fontSize}</span>
                  <button onClick={() => patch({ fontSize: Math.min(72, fontSize + 2) })} aria-label="Increase text size">A+</button>
                </div>
                <button
                  className={menuFor === el.id ? 'on' : ''}
                  title="Insert matrix / cases"
                  onClick={() => setMenuFor(menuFor === el.id ? null : el.id)}
                >☰</button>
                {COLORS.map((c) => (
                  <button
                    key={c}
                    className={`color-swatch ${textColor === c ? 'on' : ''}`}
                    style={{ background: c }}
                    title={`Text color ${c}`}
                    onClick={() => patch({ textColor: c })}
                  />
                ))}
              </div>
              {menuFor === el.id && (
                <div className="matrix-menu" onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }}>
                  {MATRIX_SNIPPETS.map((snippet) => (
                    <button
                      key={snippet.label}
                      title={`Insert ${snippet.label}`}
                      onClick={() => {
                        mathRefs.current[el.id]?.insert(snippet.latex);
                        setMenuFor(null);
                      }}
                    >{snippet.label}</button>
                  ))}
                </div>
              )}
              <div
                className="text-box editing paint-box"
                style={{ width: el.boxW ?? 340, height: el.boxH ?? 140 }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {controls}
                {mode === 'latex' ? (
                  <MathLiveBox
                    ref={(handle) => { mathRefs.current[el.id] = handle; }}
                    value={el.text ?? ''}
                    color={textColor}
                    fontSize={fontSize}
                    toggles={toggleLayout}
                    onChange={(text) => patch({ text })}
                  />
                ) : (
                  <textarea
                    className="plain-text-editor"
                    style={{ fontFamily, fontSize, color: textColor }}
                    value={el.text ?? ''}
                    placeholder="Type text here…"
                    onChange={(e) => patch({ text: e.target.value })}
                  />
                )}
                {resizeHandle}
              </div>
            </div>
          );
        })}

        {elements.length === 0 && (
          <p className="empty-hint">Choose a tool and tap the canvas to begin.</p>
        )}
        </div>

        <div className="minimap" title="Minimap — click to navigate">
          <svg
            width={160}
            height={100}
            onPointerDown={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const worldX = mini.minX + (e.clientX - rect.left) / miniScale;
              const worldY = mini.minY + (e.clientY - rect.top) / miniScale;
              setPan({ x: canvasSize.w / 2 - worldX, y: canvasSize.h / 2 - worldY });
            }}
          >
            <rect width={160} height={100} fill="#0b1220" />
            {boxes.map((el) => {
              const p = miniPoint(el.x, el.y);
              return <rect key={el.id} x={p.x} y={p.y} width={(el.boxW ?? 340) * miniScale} height={(el.boxH ?? 140) * miniScale} fill="#6366f1" fillOpacity={0.35} stroke="#818cf8" strokeWidth={0.5} />;
            })}
            {strokes.map((stroke) => (
              <polyline
                key={stroke.id}
                points={(stroke.points ?? []).map((p) => { const m = miniPoint(p.x, p.y); return `${m.x},${m.y}`; }).join(' ')}
                fill="none"
                stroke={stroke.color}
                strokeWidth={0.8}
              />
            ))}
            <rect
              x={miniPoint(viewBounds.minX, viewBounds.minY).x}
              y={miniPoint(viewBounds.minX, viewBounds.minY).y}
              width={canvasSize.w * miniScale}
              height={canvasSize.h * miniScale}
              fill="none"
              stroke="#fbbf24"
              strokeWidth={1}
            />
          </svg>
        </div>
      </div>

      {isMobile && (
        <div className="mobile-dock">
          {styleOpen && (
            <div className="dock-options">
              <div className="dock-colors">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    className="color"
                    style={{ background: c, outlineColor: color === c ? '#fff' : 'transparent' }}
                    onClick={() => setColor(c)}
                    aria-label={`Color ${c}`}
                  />
                ))}
              </div>
              <input
                type="range"
                min={1}
                max={16}
                value={size}
                onChange={(e) => setSize(Number(e.target.value))}
                aria-label="Thickness"
              />
              <div className="dock-actions">
                <button onClick={undo} disabled={!history.length} title="Undo">↶</button>
                <button onClick={redoAction} disabled={!redo.length} title="Redo">↷</button>
                <button onClick={fitContent} title="Fit all content">⤢</button>
                <button className="danger" onClick={() => commit([])} title="Clear page">Clear</button>
              </div>
            </div>
          )}
          <div className="dock-row">
            <button className={tool === 'pen' ? 'active' : ''} onClick={() => setTool('pen')}>
              <span>✎</span><small>Draw</small>
            </button>
            <button className={tool === 'eraser' ? 'active' : ''} onClick={() => setTool('eraser')}>
              <span>◇</span><small>Erase</small>
            </button>
            <button className={tool === 'text' ? 'active' : ''} onClick={() => setTool('text')}>
              <span>T</span><small>Text</small>
            </button>
            <button className={tool === 'pan' ? 'active' : ''} onClick={() => setTool('pan')}>
              <span>✋</span><small>Pan</small>
            </button>
            <button className={styleOpen ? 'active' : ''} onClick={() => setStyleOpen((v) => !v)}>
              <span className="dock-swatch" style={{ background: color }} />
              <small>Style</small>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
