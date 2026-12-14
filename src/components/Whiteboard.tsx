import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { BoardElement, Page, Point } from '../types';
import { api } from '../api';
import { MathLiveBox, type MathLiveHandle } from './MathLiveBox';
import { RenderedText } from './RenderedText';
import { compileEquation, plotEquation } from './graphMath';

const COLORS = ['#e2e8f0', '#818cf8', '#22d3ee', '#34d399', '#fbbf24', '#fb7185'];
const GRAPH_COLORS = ['#22d3ee', '#fbbf24', '#f472b6', '#34d399', '#818cf8', '#fb7185'];
const GRAPH_EXAMPLES = ['y = x^2', 'y = sin(x)', 'y = 1/x', 'x^2 + y^2 = 9', 'y = e^x', 'x = 3'];

function niceStep(raw: number): number {
  const power = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-6))));
  for (const mult of [1, 2, 5, 10]) {
    if (mult * power >= raw - 1e-9) return mult * power;
  }
  return 10 * power;
}

const MATRIX_SNIPPETS = [
  { label: '2×2', latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}' },
  { label: '3×3', latex: '\\begin{pmatrix} a & b & c \\\\ d & e & f \\\\ g & h & i \\end{pmatrix}' },
  { label: 'det', latex: '\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}' },
  { label: 'cases', latex: '\\begin{cases} x & x \\ge 0 \\\\ -x & x < 0 \\end{cases}' },
];
type Tool = 'select' | 'pen' | 'eraser' | 'text';

function sanitize(value: string): BoardElement[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.filter((el): el is BoardElement => {
      if (el === null || typeof el !== 'object' ||
          typeof el.id !== 'string' || typeof el.type !== 'string') return false;
      if (el.type === 'graph' && typeof el.expression !== 'string') return false;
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
  const [selection, setSelection] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 900, h: 600 });
  const [showGrid, setShowGrid] = useState(true);
  const [graphPanelOpen, setGraphPanelOpen] = useState(false);
  const [scale, setScale] = useState(40); // pixels per math unit
  // Text is stored at the reference zoom (40 px/u) and scaled with the graph.
  const textZoom = scale / 40;
  const [draft, setDraft] = useState('');
  const [graphError, setGraphError] = useState('');
  const [styleOpen, setStyleOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [matrixOpen, setMatrixOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches,
  );

  const canvasRef = useRef<HTMLDivElement>(null);
  const drawingRef = useRef<BoardElement | null>(null);
  const erasingRef = useRef(false);
  const selectionDragRef = useRef<{ start: Point; originals: BoardElement[] } | null>(null);
  const marqueeRef = useRef<{ start: Point; current: Point } | null>(null);
  const [marquee, setMarquee] = useState<{ start: Point; current: Point } | null>(null);
  const resizingRef = useRef<{ id: string; x: number; y: number; w: number; h: number } | null>(null);
  const panningRef = useRef<{ clientX: number; clientY: number; x: number; y: number } | null>(null);
  const pointersRef = useRef(new Map<number, Point>());
  const pinchRef = useRef<{ dist: number; center: Point; scale: number; pan: Point } | null>(null);
  const gestureHistoryRef = useRef(false);
  const textCreatedRef = useRef<string | null>(null);
  const mathRefs = useRef<Record<string, MathLiveHandle | null>>({});
  const firstRender = useRef(true);
  const centeredFor = useRef<string | null>(null);
  const viewLoadedFor = useRef<string | null>(null);
  const holdDelay = useRef<number | null>(null);
  const holdTimer = useRef<number | null>(null);
  const [history, setHistory] = useState<BoardElement[][]>([]);
  const [redo, setRedo] = useState<BoardElement[][]>([]);

  useEffect(() => {
    setElements(sanitize(page.elements));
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

  // Graph view settings are per page (equations themselves live in page.elements).
  useEffect(() => {
    viewLoadedFor.current = null;
    try {
      const raw = localStorage.getItem(`mu_graph_view_${page.id}`);
      if (raw) {
        const saved = JSON.parse(raw) as { scale?: number; showGrid?: boolean };
        if (typeof saved.scale === 'number' && Number.isFinite(saved.scale)) {
          setScale(Math.min(400, Math.max(5, saved.scale)));
        }
        if (typeof saved.showGrid === 'boolean') setShowGrid(saved.showGrid);
      }
    } catch { /* ignored */ }
    viewLoadedFor.current = page.id;
  }, [page.id]);

  useEffect(() => {
    if (viewLoadedFor.current !== page.id) return;
    try {
      localStorage.setItem(`mu_graph_view_${page.id}`, JSON.stringify({ scale, showGrid }));
    } catch { /* ignored */ }
  }, [page.id, scale, showGrid]);

  useEffect(() => {
    if (!graphPanelOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setGraphPanelOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [graphPanelOpen]);

  // Start with the origin in the middle of the canvas so the axes are visible.
  // Read the laid-out size directly: the ResizeObserver state may still be the
  // default placeholder when effects first run (and StrictMode runs them twice).
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !el.clientWidth || !el.clientHeight || centeredFor.current === page.id) return;
    centeredFor.current = page.id;
    setPan({ x: el.clientWidth / 2, y: el.clientHeight / 2 });
  }, [page.id]);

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

  const screenPoint = (e: React.PointerEvent): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const hitTest = (p: Point): BoardElement | null => {
    for (let i = elements.length - 1; i >= 0; i -= 1) {
      const el = elements[i];
      if (el.type === 'text') {
        const x = el.x * textZoom;
        const y = el.y * textZoom;
        const w = (el.boxW ?? 340) * textZoom;
        const h = (el.boxH ?? 140) * textZoom;
        if (p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h) return el;
      } else if (el.type === 'stroke') {
        const k = scale / (el.zoom ?? 40);
        const radius = Math.max(10, ((el.width ?? 4) * k) / 2 + 6);
        const pts = el.points ?? [];
        for (let j = 1; j < pts.length; j += 1) {
          const a = { x: pts[j - 1].x * k, y: pts[j - 1].y * k };
          const b = { x: pts[j].x * k, y: pts[j].y * k };
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len2 = dx * dx + dy * dy;
          const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
          if (Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)) <= radius) return el;
        }
      }
    }
    return null;
  };

  const elementBounds = (el: BoardElement) => {
    if (el.type === 'text') {
      return {
        x: el.x * textZoom, y: el.y * textZoom,
        w: (el.boxW ?? 340) * textZoom, h: (el.boxH ?? 140) * textZoom,
      };
    }
    const k = scale / (el.zoom ?? 40);
    const pts = (el.points ?? []).map((pt) => ({ x: pt.x * k, y: pt.y * k }));
    if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
    const pad = Math.max(6, ((el.width ?? 4) * k) / 2 + 4);
    const minX = Math.min(...pts.map((pt) => pt.x)) - pad;
    const minY = Math.min(...pts.map((pt) => pt.y)) - pad;
    return {
      x: minX, y: minY,
      w: Math.max(...pts.map((pt) => pt.x)) - minX + pad,
      h: Math.max(...pts.map((pt) => pt.y)) - minY + pad,
    };
  };

  const selectIds = (ids: string[]): string[] => {
    const groups = new Set(ids.map((id) => elements.find((el) => el.id === id)?.groupId)
      .filter((g): g is string => !!g));
    const result = groups.size
      ? elements.filter((el) => el.groupId && groups.has(el.groupId)).map((el) => el.id)
      : ids;
    setSelection(result);
    return result;
  };

  // Two fingers cancel whatever single-finger gesture had started, then zoom
  // around the midpoint while keeping that point anchored to the graph.
  const beginPinch = () => {
    const pts = [...pointersRef.current.values()];
    if (pts.length < 2) return;
    const [a, b] = pts;
    if (gestureHistoryRef.current) {
      setHistory((prev) => prev.slice(0, -1));
      gestureHistoryRef.current = false;
    }
    if (drawingRef.current) {
      const id = drawingRef.current.id;
      drawingRef.current = null;
      setElements((prev) => prev.filter((x) => x.id !== id));
    }
    if (textCreatedRef.current) {
      const id = textCreatedRef.current;
      textCreatedRef.current = null;
      setElements((prev) => prev.filter((x) => x.id !== id || (x.text ?? '').length > 0));
      setEditingId(null);
    }
    erasingRef.current = false;
    selectionDragRef.current = null;
    resizingRef.current = null;
    panningRef.current = null;
    stopHold();
    setCursor(null);
    pinchRef.current = {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      scale,
      pan,
    };
  };

  const updatePinch = () => {
    const start = pinchRef.current;
    if (!start || pointersRef.current.size < 2) return;
    const [a, b] = [...pointersRef.current.values()];
    const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const next = Math.min(400, Math.max(5, start.scale * (dist / start.dist)));
    const worldX = start.center.x - start.pan.x;
    const worldY = start.center.y - start.pan.y;
    setPan({ x: center.x - (worldX * next) / start.scale, y: center.y - (worldY * next) / start.scale });
    setScale(next);
  };

  const pushHistory = (current: BoardElement[]) => {
    setHistory((prev) => [...prev.slice(-40), current]);
    setRedo([]);
  };

  const commit = (next: BoardElement[]) => {
    pushHistory(elements);
    setElements(next);
  };

  useEffect(() => {
    if (!selection.length || editingId) return;
    const onKey = (event: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable)) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'g') {
        event.preventDefault();
        if (event.shiftKey) {
          commit(elements.map((el) => selection.includes(el.id) ? { ...el, groupId: undefined } : el));
        } else if (selection.length >= 2) {
          const groupId = crypto.randomUUID();
          commit(elements.map((el) => selection.includes(el.id) ? { ...el, groupId } : el));
        }
        return;
      }
      if (event.key !== 'Delete' && event.key !== 'Backspace') return;
      event.preventDefault();
      commit(elements.filter((el) => !selection.includes(el.id)));
      setSelection([]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, editingId, elements]);

  const eraseAt = (p: Point) => {
    let changed = false;
    const kept: BoardElement[] = [];
    for (const el of elements) {
      if (el.type !== 'stroke') { kept.push(el); continue; }
      const k = scale / (el.zoom ?? 40);
      const center = { x: p.x / k, y: p.y / k };
      const radius = Math.max(12, size * 2) / k;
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
        if (Math.hypot(pt.x - center.x, pt.y - center.y) < radius) { changed = true; flush(); }
        else run.push(pt);
      }
      flush();
    }
    if (changed) setElements(kept);
  };

  function onDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'touch') {
      pointersRef.current.set(e.pointerId, screenPoint(e));
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignored */ }
      if (pointersRef.current.size === 2) { beginPinch(); return; }
      if (pointersRef.current.size > 2) return;
    }
    // El desplazamiento ya no es una herramienta: botón central del ratón
    // o arrastrar con dos dedos (el pellizco controla el zoom).
    if (e.button === 1) {
      e.preventDefault();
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
    if (tool === 'select') {
      const hit = hitTest(p);
      if (hit) {
        const ids = selectIds(selection.includes(hit.id) ? selection : [hit.id]);
        pushHistory(elements);
        gestureHistoryRef.current = true;
        selectionDragRef.current = {
          start: p,
          originals: elements.filter((el) => ids.includes(el.id)),
        };
      } else {
        setSelection([]);
        marqueeRef.current = { start: p, current: p };
        setMarquee({ start: p, current: p });
      }
      return;
    }
    if (tool === 'pen') {
      setCursor(p);
      pushHistory(elements);
      gestureHistoryRef.current = true;
      drawingRef.current = {
        id: crypto.randomUUID(), type: 'stroke', x: 0, y: 0,
        points: [p], color, width: size, zoom: scale,
      };
      return;
    }
    if (tool === 'eraser') {
      setCursor(p);
      pushHistory(elements);
      gestureHistoryRef.current = true;
      erasingRef.current = true;
      eraseAt(p);
      return;
    }
    if (tool === 'text') {
      const id = crypto.randomUUID();
      const boxW = Math.min(340, Math.max(180, canvasSize.w - 80)) / textZoom;
      commit([...elements, {
        id, type: 'text', x: p.x / textZoom, y: p.y / textZoom,
        text: '',
        mode: 'latex', fontSize: 15, fontFamily: 'Inter, sans-serif', textColor: '#e8edf8',
        boxW, boxH: 140,
      }]);
      textCreatedRef.current = id;
      setEditingId(id);
    }
  }

  function onMove(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === 'touch' && pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, screenPoint(e));
    }
    if (pinchRef.current) { updatePinch(); return; }
    const p = pointFrom(e);
    if (tool === 'pen' || tool === 'eraser') setCursor(p);
    if (panningRef.current) {
      const p = panningRef.current;
      setPan({ x: p.x + e.clientX - p.clientX, y: p.y + e.clientY - p.clientY });
      return;
    }
    if (marqueeRef.current) {
      const next = { start: marqueeRef.current.start, current: p };
      marqueeRef.current = next;
      setMarquee(next);
      return;
    }
    if (selectionDragRef.current) {
      const d = selectionDragRef.current;
      const dx = p.x - d.start.x;
      const dy = p.y - d.start.y;
      const moved = new Map(d.originals.map((el) => [el.id, el]));
      setElements((prev) => prev.map((el) => {
        const original = moved.get(el.id);
        if (!original) return el;
        if (el.type === 'text') {
          return { ...el, x: original.x + dx / textZoom, y: original.y + dy / textZoom };
        }
        const k = scale / (original.zoom ?? 40);
        return {
          ...el,
          points: (original.points ?? []).map((pt) => ({
            x: pt.x + dx / k, y: pt.y + dy / k,
          })),
        };
      }));
      return;
    }
    if (resizingRef.current) {
      const r = resizingRef.current;
      setElements((prev) => prev.map((el) => el.id === r.id
        ? { ...el, boxW: Math.max(160, r.w + (p.x - r.x) / textZoom), boxH: Math.max(70, r.h + (p.y - r.y) / textZoom) }
        : el));
      return;
    }
    if (erasingRef.current) { eraseAt(p); return; }
    if (drawingRef.current) {
      const stroke = drawingRef.current;
      stroke.points?.push(p);
      setElements((prev) => [...prev.filter((x) => x.id !== stroke.id), { ...stroke }]);
    }
  }

  function onUp(e?: React.PointerEvent<HTMLDivElement>) {
    if (e && pointersRef.current.has(e.pointerId)) pointersRef.current.delete(e.pointerId);
    if (pinchRef.current) {
      if (pointersRef.current.size < 2) pinchRef.current = null;
      drawingRef.current = null;
      erasingRef.current = false;
        selectionDragRef.current = null;
      resizingRef.current = null;
      panningRef.current = null;
      marqueeRef.current = null;
      setMarquee(null);
      gestureHistoryRef.current = false;
      textCreatedRef.current = null;
      return;
    }
    if (marqueeRef.current) {
      const { start, current } = marqueeRef.current;
      marqueeRef.current = null;
      setMarquee(null);
      const box = {
        x: Math.min(start.x, current.x), y: Math.min(start.y, current.y),
        w: Math.abs(current.x - start.x), h: Math.abs(current.y - start.y),
      };
      if (box.w > 4 || box.h > 4) {
        selectIds(elements.filter((el) => {
          const b = elementBounds(el);
          return b.x < box.x + box.w && b.x + b.w > box.x &&
            b.y < box.y + box.h && b.y + b.h > box.y;
        }).map((el) => el.id));
      }
    }
    gestureHistoryRef.current = false;
    textCreatedRef.current = null;
    if (drawingRef.current) {
      const stroke = drawingRef.current;
      drawingRef.current = null;
      setElements((prev) => [...prev.filter((x) => x.id !== stroke.id), stroke]);
    }
    erasingRef.current = false;
    selectionDragRef.current = null;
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
      if (el.type === 'graph') continue;
      if (el.type === 'stroke') {
        const k = scale / (el.zoom ?? 40);
        for (const p of el.points ?? []) {
          minX = Math.min(minX, p.x * k); minY = Math.min(minY, p.y * k);
          maxX = Math.max(maxX, p.x * k); maxY = Math.max(maxY, p.y * k);
        }
      } else {
        minX = Math.min(minX, el.x * textZoom); minY = Math.min(minY, el.y * textZoom);
        maxX = Math.max(maxX, (el.x + (el.boxW ?? 340)) * textZoom);
        maxY = Math.max(maxY, (el.y + (el.boxH ?? 140)) * textZoom);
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

  const selectedEls = elements.filter((el) => selection.includes(el.id));
  const selectionBounds = (() => {
    if (!selectedEls.length) return null;
    const parts = selectedEls.map(elementBounds);
    const x = Math.min(...parts.map((b) => b.x));
    const y = Math.min(...parts.map((b) => b.y));
    return {
      x, y,
      w: Math.max(...parts.map((b) => b.x + b.w)) - x,
      h: Math.max(...parts.map((b) => b.y + b.h)) - y,
    };
  })();
  const groupedSelection = selectedEls.length > 1 &&
    selectedEls.every((el) => el.groupId && el.groupId === selectedEls[0].groupId);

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

  // Coordinate system: math (0,0) sits at world (0,0); y grows upward on screen.
  const mathView = {
    minX: viewBounds.minX / scale,
    maxX: viewBounds.maxX / scale,
    minY: -viewBounds.maxY / scale,
    maxY: -viewBounds.minY / scale,
  };
  const gridStep = niceStep(80 / scale);
  const gridPx = gridStep * scale;
  const gridX: number[] = [];
  const gridY: number[] = [];
  for (let v = Math.ceil(mathView.minX / gridStep) * gridStep; v <= mathView.maxX + gridStep * 1e-6; v += gridStep) gridX.push(v);
  for (let v = Math.ceil(mathView.minY / gridStep) * gridStep; v <= mathView.maxY + gridStep * 1e-6; v += gridStep) gridY.push(v);
  const axisXVisible = viewBounds.minY <= 0 && viewBounds.maxY >= 0;
  const axisYVisible = viewBounds.minX <= 0 && viewBounds.maxX >= 0;
  const xLabelY = axisXVisible ? -6 : Math.min(viewBounds.minY + 16, viewBounds.maxY - 4);
  const yLabelX = axisYVisible ? 6 : Math.min(viewBounds.minX + 6, viewBounds.maxX - 30);

  const plotted = useMemo(() => {
    const options = { scale, view: viewBounds };
    const result: { id: string; color: string; d: string }[] = [];
    for (const el of elements) {
      if (el.type !== 'graph' || el.visible === false || typeof el.expression !== 'string') continue;
      const compiled = compileEquation(el.expression);
      if (!compiled.ok) continue;
      for (const d of plotEquation(compiled.equation, options)) {
        result.push({ id: el.id, color: el.color ?? '#22d3ee', d });
      }
    }
    return result;
  }, [elements, pan, canvasSize, scale]);

  const editingEl = editingId ? elements.find((el) => el.id === editingId) ?? null : null;
  const editMode = editingEl?.mode ?? 'latex';
  const editFontSize = (editingEl?.fontSize ?? 15) * textZoom;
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

  const graphs = elements.filter((el): el is BoardElement & { expression: string } =>
    el.type === 'graph' && typeof el.expression === 'string');

  const addEquation = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const result = compileEquation(draft);
    if (!result.ok) { setGraphError(result.error); return; }
    commit([...elements, {
      id: crypto.randomUUID(), type: 'graph', x: 0, y: 0,
      expression: draft.trim(),
      color: GRAPH_COLORS[graphs.length % GRAPH_COLORS.length],
      visible: true,
    }]);
    setDraft('');
    setGraphError('');
  };

  const patchGraph = (id: string, data: Partial<BoardElement>) => {
    commit(elements.map((el) => (el.id === id ? { ...el, ...data } : el)));
  };

  const removeGraph = (id: string) => commit(elements.filter((el) => el.id !== id));

  const zoomBy = (factor: number, center?: Point) => {
    const next = Math.min(400, Math.max(5, scale * factor));
    if (next === scale) return;
    const cx = center?.x ?? canvasSize.w / 2;
    const cy = center?.y ?? canvasSize.h / 2;
    const worldX = cx - pan.x;
    const worldY = cy - pan.y;
    setPan({ x: cx - (worldX * next) / scale, y: cy - (worldY * next) / scale });
    setScale(next);
  };

  const resetView = () => {
    setScale(40);
    setPan({ x: canvasSize.w / 2, y: canvasSize.h / 2 });
  };

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12, {
        x: event.clientX - rect.left, y: event.clientY - rect.top,
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy]);

  // Coloca los toggles de MathLive (teclado y menú) fuera de la caja morada.
  const toggleLayout = editingEl ? (() => {
    const ex = editingEl.x * textZoom;
    const ey = editingEl.y * textZoom;
    const w = (editingEl.boxW ?? 340) * textZoom;
    const h = (editingEl.boxH ?? 140) * textZoom;
    const size = 36;
    const gap = 6;
    const pad = 8;
    const rightSpace = canvasSize.w - (ex + w + pan.x);
    const leftSpace = ex + pan.x;
    if (rightSpace >= size + pad) {
      const x = ex + w + pad;
      return { kb: { x, y: ey }, menu: { x, y: ey + size + gap } };
    }
    if (leftSpace >= size + pad) {
      const x = ex - size - pad;
      return { kb: { x, y: ey }, menu: { x, y: ey + size + gap } };
    }
    const y = ey + h + pad;
    return { kb: { x: ex, y }, menu: { x: ex + size + gap, y } };
  })() : undefined;

  return (
    <div className="whiteboard-wrap">
      <div className="toolbar desktop-toolbar">
        <button className={tool === 'select' ? 'active' : ''} onClick={() => setTool('select')} title="Select, move and resize elements">▣ Select</button>
        <button className={tool === 'pen' ? 'active' : ''} onClick={() => setTool('pen')}>✎ Draw</button>
        <button className={tool === 'eraser' ? 'active' : ''} onClick={() => setTool('eraser')}>◇ Erase</button>
        <button className={tool === 'text' ? 'active' : ''} onClick={() => setTool('text')}>T Text</button>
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

      {graphPanelOpen && (
        <>
          <div className="graph-popup-backdrop" onClick={() => setGraphPanelOpen(false)} />
          <div className="graph-popup" role="dialog" aria-label="Graph equations">
            <div className="eq-head">
              <span className="eq-title">▦ Graph equations</span>
              <span className="eq-spacer" />
              <button className="eq-close" title="Close" onClick={() => setGraphPanelOpen(false)}>×</button>
            </div>

            <div className="eq-chips">
              {graphs.length === 0 && (
                <span className="eq-hint">Write an equation below to draw it on the canvas.</span>
              )}
              {graphs.map((g) => (
                <div className="eq-chip" key={g.id}>
                  <button
                    className="eq-color"
                    style={{ background: g.color ?? '#22d3ee' }}
                    title="Change color"
                    onClick={() => patchGraph(g.id, {
                      color: GRAPH_COLORS[(GRAPH_COLORS.indexOf(g.color ?? '') + 1) % GRAPH_COLORS.length],
                    })}
                  />
                  <span className="eq-expr">{g.expression}</span>
                  <button
                    className="eq-eye"
                    title={g.visible === false ? 'Show graph' : 'Hide graph'}
                    onClick={() => patchGraph(g.id, { visible: g.visible === false })}
                  >{g.visible === false ? '◌' : '◉'}</button>
                  <button className="eq-del" title="Remove graph" onClick={() => removeGraph(g.id)}>×</button>
                </div>
              ))}
            </div>

            <form className="eq-entry" onSubmit={addEquation}>
              <input
                value={draft}
                onChange={(e) => { setDraft(e.target.value); setGraphError(''); }}
                placeholder="y = x^2   ·   y = sin(x)   ·   x^2 + y^2 = 9"
                spellCheck={false}
                aria-label="Equation"
              />
              <button type="submit" className="eq-plot">Plot</button>
            </form>
            {graphError && <div className="eq-error">{graphError}</div>}
            <div className="eq-examples">
              <span>Try:</span>
              {GRAPH_EXAMPLES.map((example) => (
                <button key={example} onClick={() => { setDraft(example); setGraphError(''); }}>{example}</button>
              ))}
            </div>

            <div className="eq-footer">
              <button
                className={showGrid ? 'on' : ''}
                onClick={() => setShowGrid((v) => !v)}
                title="Show or hide the coordinate grid"
              >Grid</button>
              <span className="eq-spacer" />
              <div className="eq-zoom">
                <button onClick={() => zoomBy(1 / 1.25)} title="Zoom out">−</button>
                <span title="Pixels per unit">{Math.round(scale)} px/u</span>
                <button onClick={() => zoomBy(1.25)} title="Zoom in">+</button>
                <button onClick={resetView} title="Reset view">⌖</button>
              </div>
            </div>
          </div>
        </>
      )}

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
          cursor: tool === 'pen' || tool === 'eraser' ? 'none' : tool === 'select' ? 'default' : 'crosshair',
        }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={(e) => { onUp(e); setCursor(null); }}
        onAuxClick={(e) => e.preventDefault()}
      >
        <button
          className="graph-launch"
          title="Graph equations"
          aria-label="Graph equations"
          aria-haspopup="dialog"
          aria-expanded={graphPanelOpen}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setGraphPanelOpen(true)}
        >
          <span>▦</span>
          {graphs.length > 0 && <span className="graph-launch-count">{graphs.length}</span>}
        </button>
        <div className="canvas-content" style={{ transform: `translate(${pan.x}px, ${pan.y}px)` }}>
        {showGrid && (
          <svg className="graph-grid" aria-hidden="true">
            <defs>
              {/* 4 dots between each pair of grid lines; none on the lines themselves */}
              <pattern id="graph-dot-pattern" width={gridPx} height={gridPx} patternUnits="userSpaceOnUse">
                {[1, 2, 3, 4].flatMap((i) => [1, 2, 3, 4].map((j) => (
                  <circle key={`${i}-${j}`} cx={(i * gridPx) / 5} cy={(j * gridPx) / 5}
                    r={1.4} fill="#3a4a70" />
                )))}
              </pattern>
            </defs>
            <rect x={viewBounds.minX} y={viewBounds.minY}
              width={canvasSize.w} height={canvasSize.h} fill="url(#graph-dot-pattern)" />
            {gridX.map((v) => {
              const wx = v * scale;
              const major = Math.abs(v / gridStep % 5) < 1e-6;
              return (
                <g key={`gx-${v}`}>
                  <line x1={wx} y1={viewBounds.minY} x2={wx} y2={viewBounds.maxY}
                    stroke={major ? '#35436a' : '#1d2840'} strokeWidth={1} />
                  {Math.abs(v) > 1e-9 && (
                    <text x={wx + 4} y={xLabelY} fill="#6b7a99" fontSize={11}>{Number(v.toPrecision(6))}</text>
                  )}
                </g>
              );
            })}
            {gridY.map((v) => {
              const wy = -v * scale;
              const major = Math.abs(v / gridStep % 5) < 1e-6;
              return (
                <g key={`gy-${v}`}>
                  <line x1={viewBounds.minX} y1={wy} x2={viewBounds.maxX} y2={wy}
                    stroke={major ? '#35436a' : '#1d2840'} strokeWidth={1} />
                  {Math.abs(v) > 1e-9 && (
                    <text x={yLabelX} y={wy - 4} fill="#6b7a99" fontSize={11}>{Number(v.toPrecision(6))}</text>
                  )}
                </g>
              );
            })}
            <line x1={0} y1={viewBounds.minY} x2={0} y2={viewBounds.maxY} stroke="#8b9bc0" strokeWidth={1.4} />
            <line x1={viewBounds.minX} y1={0} x2={viewBounds.maxX} y2={0} stroke="#8b9bc0" strokeWidth={1.4} />
            {axisXVisible && axisYVisible && (
              <text x={8} y={-8} fill="#a5b4d4" fontSize={11}>0</text>
            )}
          </svg>
        )}
        <svg className="graph-curves" aria-hidden="true">
          {plotted.map(({ id, color, d }, index) => (
            <path key={`${id}-${index}`} d={d} fill="none" stroke={color}
              strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </svg>
        <svg className="strokes" aria-hidden="true">
          {strokes.map((stroke) => {
            const k = scale / (stroke.zoom ?? 40);
            return (
              <polyline
                key={stroke.id}
                points={(stroke.points ?? []).map((p) => `${p.x * k},${p.y * k}`).join(' ')}
                fill="none"
                stroke={stroke.color}
                strokeWidth={(stroke.width ?? 4) * k}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}
        </svg>

        {tool === 'select' && selectedEls.length > 0 && selectionBounds && (
          <div
            className={groupedSelection ? 'selection-box grouped' : 'selection-box'}
            style={{
              left: selectionBounds.x, top: selectionBounds.y,
              width: selectionBounds.w, height: selectionBounds.h,
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="selection-actions">
              {selection.length >= 2 && !groupedSelection && (
                <button
                  title="Group (Ctrl+G)"
                  onClick={() => {
                    const groupId = crypto.randomUUID();
                    commit(elements.map((el) => selection.includes(el.id) ? { ...el, groupId } : el));
                  }}
                >▣ Group</button>
              )}
              {groupedSelection && (
                <button
                  title="Ungroup (Ctrl+Shift+G)"
                  onClick={() => {
                    commit(elements.map((el) => selection.includes(el.id) ? { ...el, groupId: undefined } : el));
                  }}
                >▢ Ungroup</button>
              )}
              <button
                className="selection-delete"
                title="Delete selected (Del)"
                onClick={() => { commit(elements.filter((el) => !selection.includes(el.id))); setSelection([]); }}
              >×</button>
            </div>
            {selectedEls.length === 1 && selectedEls[0].type === 'text' && (
              <div
                className="resize-handle"
                title="Resize"
                onPointerDown={(e) => {
                  e.preventDefault();
                  const p = pointFrom(e);
                  pushHistory(elements);
                  gestureHistoryRef.current = true;
                  resizingRef.current = {
                    id: selectedEls[0].id, x: p.x, y: p.y,
                    w: selectedEls[0].boxW ?? 340, h: selectedEls[0].boxH ?? 140,
                  };
                  try { canvasRef.current?.setPointerCapture(e.pointerId); } catch { /* ignored */ }
                }}
              />
            )}
          </div>
        )}

        {tool === 'select' && marquee && (
          <div
            className="marquee"
            style={{
              left: Math.min(marquee.start.x, marquee.current.x),
              top: Math.min(marquee.start.y, marquee.current.y),
              width: Math.abs(marquee.current.x - marquee.start.x),
              height: Math.abs(marquee.current.y - marquee.start.y),
            }}
          />
        )}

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
          const baseFontSize = el.fontSize ?? 15;
          const fontSize = baseFontSize * textZoom;
          const fontFamily = el.fontFamily ?? 'Inter, sans-serif';
          const textColor = el.textColor ?? '#e8edf8';
          const patch = (data: Partial<BoardElement>) =>
            setElements((prev) => prev.map((x) => x.id === el.id ? { ...x, ...data } : x));
          const boxStyle = {
            left: el.x * textZoom, top: el.y * textZoom,
            width: (el.boxW ?? 340) * textZoom, minHeight: (el.boxH ?? 140) * textZoom,
          };
          const resizeHandle = (
            <div
              className="resize-handle"
              title="Resize"
              onPointerDown={(e) => {
                e.preventDefault();
                const p = pointFrom(e);
                pushHistory(elements);
                gestureHistoryRef.current = true;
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
                onPointerDown={(e) => { if (tool !== 'select') e.stopPropagation(); }}
                onClick={() => { if (tool !== 'select') { pushHistory(elements); setEditingId(el.id); } }}
                onDoubleClick={() => {
                  if (tool === 'select') { pushHistory(elements); setEditingId(el.id); setSelection([]); }
                }}
                title={tool === 'select' ? 'Double click to edit' : 'Click to edit'}
              >
                {mode === 'text' ? (
                  <div className="whitespace-pre-wrap" style={{ fontFamily, fontSize, color: textColor }}>
                    {el.text || 'Click to edit'}
                  </div>
                ) : (
                  <RenderedText text={asDelimitedLatex(el.text ?? '')} fontSize={fontSize} />
                )}
              </div>
            );
          }

          return (
            <div
              key={el.id}
              className="editing-stack"
              style={{ left: el.x * textZoom, top: el.y * textZoom - (isMobile ? 0 : 34) }}
            >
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
                  <button onClick={() => patch({ fontSize: Math.max(8, baseFontSize - 2) })} aria-label="Decrease text size">A−</button>
                  <span>{baseFontSize}</span>
                  <button onClick={() => patch({ fontSize: Math.min(72, baseFontSize + 2) })} aria-label="Increase text size">A+</button>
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
                style={{ width: (el.boxW ?? 340) * textZoom, height: (el.boxH ?? 140) * textZoom }}
                onPointerDown={(e) => e.stopPropagation()}
              >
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
          <p className="empty-hint">Plot a function above, or choose a tool and tap the canvas.</p>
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
              const p = miniPoint(el.x * textZoom, el.y * textZoom);
              return <rect key={el.id} x={p.x} y={p.y} width={(el.boxW ?? 340) * textZoom * miniScale} height={(el.boxH ?? 140) * textZoom * miniScale} fill="#6366f1" fillOpacity={0.35} stroke="#818cf8" strokeWidth={0.5} />;
            })}
            {strokes.map((stroke) => {
              const k = scale / (stroke.zoom ?? 40);
              return (
                <polyline
                  key={stroke.id}
                  points={(stroke.points ?? []).map((p) => { const m = miniPoint(p.x * k, p.y * k); return `${m.x},${m.y}`; }).join(' ')}
                  fill="none"
                  stroke={stroke.color}
                  strokeWidth={0.8}
                />
              );
            })}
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
            <button className={tool === 'select' ? 'active' : ''} onClick={() => setTool('select')}>
              <span>▣</span><small>Select</small>
            </button>
            <button className={tool === 'pen' ? 'active' : ''} onClick={() => setTool('pen')}>
              <span>✎</span><small>Draw</small>
            </button>
            <button className={tool === 'eraser' ? 'active' : ''} onClick={() => setTool('eraser')}>
              <span>◇</span><small>Erase</small>
            </button>
            <button className={tool === 'text' ? 'active' : ''} onClick={() => setTool('text')}>
              <span>T</span><small>Text</small>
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
