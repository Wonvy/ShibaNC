import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalJustifyCenter,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  CheckCircle2,
  Copy,
  CopyMinus,
  Crosshair,
  FlipHorizontal2,
  FlipVertical2,
  Group,
  Hand,
  Layers,
  LayoutGrid,
  Link2,
  Maximize2,
  MousePointer2,
  Move,
  RotateCw,
  Ruler,
  Trash2,
  Undo2,
  Ungroup,
  Unlink2,
  Waypoints,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  CamOperation,
  CamPreviewPolyline,
  CamProject,
} from "../../cam/types";
import {
  AlignMode,
  AutoCadQuickMeasure,
  LayerTransformAction,
  QuickMeasureInfo,
  SnapPoint,
  analyzeOpenPaths,
  computeAutoCadQuickMeasure,
  distPointToPolyline,
  doesPathIntersectRect,
  findNearestSnapPoint,
  inspectPathAtPoint,
  isPathInsideRect,
  makePathKey,
} from "../../cam/vectorTools";
import { useI18n } from "../../i18n/I18nContext";

interface CamCanvas2DProps {
  project: CamProject;
  selectedOpId: string;
  selectedLayerId: string;
  selectedPathKeys: string[];
  previewPaths: CamPreviewPolyline[];
  showGrid: boolean;
  showToolpaths: boolean;
  showOrder?: boolean;
  darkMode: boolean;
  canUndo?: boolean;
  onSelectOp: (id: string) => void;
  onSelectLayer: (id: string) => void;
  onChangeSelectedPaths: (keys: string[]) => void;
  onMoveOpCenter: (id: string, cx: number, cy: number) => void;
  onTranslatePolylines?: (id: string, dx: number, dy: number) => void;
  onTranslateLayerPaths?: (layerId: string, dx: number, dy: number) => void;
  onTranslateSelectedPaths?: (
    keys: string[],
    dx: number,
    dy: number,
    recordUndo?: boolean
  ) => void;
  onTranslateSelectedVertices?: (
    vertexKeys: string[],
    dx: number,
    dy: number,
    recordUndo?: boolean
  ) => void;
  onDeleteSelectedVertices?: (vertexKeys: string[]) => void;
  onMoveOpToLayer?: (opId: string, layerId: string) => void;
  onMoveLayerPathsToLayer?: (fromLayerId: string, toLayerId: string) => void;
  onMoveSelectedPathsToLayer?: (keys: string[], toLayerId: string) => void;
  onGroupSelectedPaths?: (keys: string[]) => void;
  onUngroupSelectedPaths?: (keys: string[]) => void;
  onDeleteSelectedPaths?: (keys: string[]) => void;
  onDuplicateOp?: (opId: string) => void;
  onDeleteOp?: (opId: string) => void;
  onTransformSelectedLayer?: (action: LayerTransformAction) => void;
  onAlignSelectedLayer?: (mode: AlignMode) => void;
  onDistributeSelectedLayer?: (axis: "x" | "y") => void;
  onArraySelectedLayer?: (cols: number, rows: number, gapX: number, gapY: number) => void;
  onAutoCloseOpenPaths?: () => void;
  onRemoveDuplicates?: () => void;
  onSetSelectedBounds?: (
    keys: string[],
    target: { x?: number; y?: number; w?: number; h?: number }
  ) => void;
  onUndo?: () => void;
}

export const CamCanvas2D: React.FC<CamCanvas2DProps> = ({
  project,
  selectedOpId,
  selectedLayerId,
  selectedPathKeys,
  previewPaths,
  showGrid,
  showToolpaths,
  showOrder = true,
  darkMode,
  canUndo = false,
  onSelectOp,
  onSelectLayer,
  onChangeSelectedPaths,
  onMoveOpCenter,
  onTranslatePolylines,
  onTranslateLayerPaths,
  onTranslateSelectedPaths,
  onTranslateSelectedVertices,
  onDeleteSelectedVertices,
  onMoveOpToLayer,
  onMoveLayerPathsToLayer,
  onMoveSelectedPathsToLayer,
  onGroupSelectedPaths,
  onUngroupSelectedPaths,
  onDeleteSelectedPaths,
  onDuplicateOp,
  onDeleteOp,
  onTransformSelectedLayer,
  onAlignSelectedLayer,
  onDistributeSelectedLayer,
  onArraySelectedLayer,
  onAutoCloseOpenPaths,
  onRemoveDuplicates,
  onSetSelectedBounds,
  onUndo,
}) => {
  const { t } = useI18n();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hmCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());

  const [zoom, setZoom] = useState<number>(1.0);
  const [pan, setPan] = useState<[number, number]>([0, 0]);
  const [cursorWorld, setCursorWorld] = useState<[number, number] | null>(null);
  const [toolMode, setToolMode] = useState<"select" | "vertex" | "move" | "pan" | "measure">("select");
  const [selectedVertexKeys, setSelectedVertexKeys] = useState<string[]>([]);
  const [hoveredVertexKey, setHoveredVertexKey] = useState<string | null>(null);
  const selectedVertexSet = useMemo(() => new Set(selectedVertexKeys), [selectedVertexKeys]);
  const [isDraggingCanvas, setIsDraggingCanvas] = useState<boolean>(false);
  const [hoverOnPath, setHoverOnPath] = useState<boolean>(false);
  const [nudgeStepMm, setNudgeStepMm] = useState<number>(1);
  const [nudgeDraft, setNudgeDraft] = useState<string>("1");
  const [moveDxDraft, setMoveDxDraft] = useState<string>("0");
  const [moveDyDraft, setMoveDyDraft] = useState<string>("0");
  const [dragDelta, setDragDelta] = useState<{ dx: number; dy: number } | null>(null);
  const [measureStart, setMeasureStart] = useState<[number, number] | null>(null);
  const [measureEnd, setMeasureEnd] = useState<[number, number] | null>(null);
  const [measureLocked, setMeasureLocked] = useState<boolean>(false);
  const [activeSnap, setActiveSnap] = useState<SnapPoint | null>(null);
  const [hoverMeasure, setHoverMeasure] = useState<QuickMeasureInfo | null>(null);
  const [quickMeasure, setQuickMeasure] = useState<AutoCadQuickMeasure | null>(null);
  const [marquee, setMarquee] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    addMode: boolean;
  } | null>(null);
  const [showClosureCheck, setShowClosureCheck] = useState<boolean>(false);
  const [toolPopover, setToolPopover] = useState<"move" | "align" | "array" | null>(null);
  const [arrayCols, setArrayCols] = useState<number>(2);
  const [arrayRows, setArrayRows] = useState<number>(2);
  const [arrayGapX, setArrayGapX] = useState<number>(10);
  const [arrayGapY, setArrayGapY] = useState<number>(10);
  const [lockAspect, setLockAspect] = useState<boolean>(true);
  const [boundsDraft, setBoundsDraft] = useState<{
    x: string;
    y: string;
    w: string;
    h: string;
  }>({ x: "0", y: "0", w: "0", h: "0" });

  const selectedBounds = useMemo(() => {
    if (selectedPathKeys.length === 0) return null;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const k of selectedPathKeys) {
      const [lid, idxStr] = k.split("::");
      const idx = parseInt(idxStr, 10);
      const layer = project.layers.find((l) => l.id === lid);
      const pts = layer?.paths[idx];
      if (!pts) continue;
      for (const [px, py] of pts) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
    if (!Number.isFinite(minX)) return null;
    return { x: minX, y: minY, w: Math.max(maxX - minX, 0), h: Math.max(maxY - minY, 0) };
  }, [project.layers, selectedPathKeys]);

  useEffect(() => {
    if (selectedBounds) {
      setBoundsDraft({
        x: selectedBounds.x.toFixed(2),
        y: selectedBounds.y.toFixed(2),
        w: selectedBounds.w.toFixed(2),
        h: selectedBounds.h.toFixed(2),
      });
    }
  }, [selectedBounds]);

  const selectedKeySet = useMemo(() => new Set(selectedPathKeys), [selectedPathKeys]);

  // Expand any path key list so selecting a member of a CAD Group selects the entire group
  const expandKeysWithGroups = useCallback(
    (keys: string[]): string[] => {
      if (keys.length === 0) return keys;
      const gids = new Set<string>();
      for (const k of keys) {
        const [lid, idxStr] = k.split("::");
        const idx = parseInt(idxStr, 10);
        const layer = project.layers.find((l) => l.id === lid);
        const g = layer?.pathGroups?.[idx];
        if (g) gids.add(g);
      }
      if (gids.size === 0) return keys;
      const out = new Set<string>(keys);
      for (const l of project.layers) {
        if (!l.visible || !l.pathGroups) continue;
        for (let pi = 0; pi < l.paths.length; pi++) {
          const g = l.pathGroups[pi];
          if (g && gids.has(g)) {
            out.add(makePathKey(l.id, pi));
          }
        }
      }
      return Array.from(out);
    },
    [project.layers]
  );

  const hasGroupedSelection = useMemo(() => {
    for (const k of selectedPathKeys) {
      const [lid, idxStr] = k.split("::");
      const idx = parseInt(idxStr, 10);
      const layer = project.layers.find((l) => l.id === lid);
      if (layer?.pathGroups?.[idx]) return true;
    }
    return false;
  }, [project.layers, selectedPathKeys]);

  const openIssues = useMemo(
    () => (showClosureCheck ? analyzeOpenPaths(project.layers) : []),
    [showClosureCheck, project.layers]
  );

  // Resolve keys to move: selected contours, or all contours in active layer if in Move mode
  const getMovableKeys = useCallback((): string[] => {
    if (selectedPathKeys.length > 0) return selectedPathKeys;
    const layer =
      project.layers.find((l) => l.id === selectedLayerId && l.visible && !l.locked) ??
      project.layers.find((l) => l.visible && !l.locked && l.paths.length > 0);
    if (!layer) return [];
    return layer.paths.map((_, pi) => makePathKey(layer.id, pi));
  }, [project.layers, selectedLayerId, selectedPathKeys]);

  // CAD Keyboard Shortcuts: Arrow Nudge, V/G/H/M Tools, Esc, Ctrl+A, Delete, Ctrl+Z
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") {
        if (measureStart || measureEnd) {
          setMeasureStart(null);
          setMeasureEnd(null);
          setMeasureLocked(false);
          return;
        }
        if (toolMode === "measure") {
          setToolMode("select");
          setActiveSnap(null);
          setHoverMeasure(null);
          setQuickMeasure(null);
          return;
        }
        if (toolMode === "vertex" && selectedVertexKeys.length > 0) {
          setSelectedVertexKeys([]);
          return;
        }
        onChangeSelectedPaths([]);
        setToolPopover(null);
        setCtxMenu(null);
      } else if (
        e.key === "ArrowUp" ||
        e.key === "ArrowDown" ||
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight"
      ) {
        const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
        const step = Math.max(nudgeStepMm, 0.001) * mult;
        const dx = e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0;
        const dy = e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0;
        if (toolMode === "vertex" && selectedVertexKeys.length > 0 && onTranslateSelectedVertices) {
          e.preventDefault();
          onTranslateSelectedVertices(selectedVertexKeys, dx, dy, true);
          return;
        }
        const keysToMove =
          selectedPathKeys.length > 0
            ? selectedPathKeys
            : toolMode === "move"
            ? getMovableKeys()
            : [];
        if (keysToMove.length > 0 && onTranslateSelectedPaths) {
          e.preventDefault();
          onTranslateSelectedPaths(keysToMove, dx, dy, true);
        }
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "v") {
        setToolMode("select");
        setToolPopover(null);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "a") {
        setToolMode("vertex");
        setToolPopover(null);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "g") {
        setToolMode("move");
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "h") {
        setToolMode("pan");
        setToolPopover(null);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "m") {
        setToolMode("measure");
        setToolPopover(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
        e.preventDefault();
        if (e.shiftKey) {
          if (hasGroupedSelection) onUngroupSelectedPaths?.(selectedPathKeys);
        } else {
          if (selectedPathKeys.length >= 2) onGroupSelectedPaths?.(selectedPathKeys);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        if (project.layers.length > 0) {
          e.preventDefault();
          const all: string[] = [];
          for (const l of project.layers) {
            if (!l.visible) continue;
            for (let pi = 0; pi < l.paths.length; pi++) {
              all.push(makePathKey(l.id, pi));
            }
          }
          onChangeSelectedPaths(all);
        }
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (toolMode === "vertex" && selectedVertexKeys.length > 0 && onDeleteSelectedVertices) {
          e.preventDefault();
          onDeleteSelectedVertices(selectedVertexKeys);
          setSelectedVertexKeys([]);
        } else if (selectedPathKeys.length > 0) {
          e.preventDefault();
          onDeleteSelectedPaths?.(selectedPathKeys);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && canUndo) {
        e.preventDefault();
        onUndo?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    canUndo,
    getMovableKeys,
    hasGroupedSelection,
    measureEnd,
    measureStart,
    nudgeStepMm,
    onChangeSelectedPaths,
    onDeleteSelectedPaths,
    onDeleteSelectedVertices,
    onGroupSelectedPaths,
    onTranslateSelectedPaths,
    onTranslateSelectedVertices,
    onUndo,
    onUngroupSelectedPaths,
    project.layers,
    selectedPathKeys,
    selectedVertexKeys,
    toolMode,
  ]);

  // Auto-reset 2D viewport framing whenever a new CAD file is imported
  useEffect(() => {
    setZoom(1.0);
    setPan([0, 0]);
  }, [project.project_name]);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    opId?: string;
    layerId?: string;
  } | null>(null);

  const rightDownPosRef = useRef<{ x: number; y: number } | null>(null);

  const dragRef = useRef<{
    mode:
      | "pan"
      | "move-op"
      | "move-layer"
      | "move-selected"
      | "move-vertices"
      | "marquee"
      | "vertex-marquee"
      | null;
    startX: number;
    startY: number;
    originWorldX: number;
    originWorldY: number;
    startPan: [number, number];
    opId: string;
    layerId: string;
    moveKeys: string[];
    undoRecorded: boolean;
    startOpCenter: [number, number];
    addMode?: boolean;
  }>({
    mode: null,
    startX: 0,
    startY: 0,
    originWorldX: 0,
    originWorldY: 0,
    startPan: [0, 0],
    opId: "",
    layerId: "",
    moveKeys: [],
    undoRecorded: false,
    startOpCenter: [0, 0],
  });

  const stockMin = project.stock.min;
  const stockMax = project.stock.max;
  const stockW = Math.max(stockMax[0] - stockMin[0], 1);
  const stockH = Math.max(stockMax[1] - stockMin[1], 1);
  const stockCx = 0.5 * (stockMin[0] + stockMax[0]);
  const stockCy = 0.5 * (stockMin[1] + stockMax[1]);

  const getScaleAndOrigin = useCallback(
    (cssW: number, cssH: number) => {
      const pad = 64;
      const baseScale = Math.min(
        Math.max(cssW - pad * 2, 80) / stockW,
        Math.max(cssH - pad * 2, 80) / stockH
      );
      const scale = Math.max(baseScale * zoom, 0.25);
      const ox = cssW * 0.5 + pan[0] - stockCx * scale;
      const oy = cssH * 0.5 + pan[1] + stockCy * scale;
      return { scale, ox, oy };
    },
    [pan, stockCx, stockCy, stockH, stockW, zoom]
  );

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): [number, number] => {
      const el = canvasRef.current;
      if (!el) return [0, 0];
      const rect = el.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const { scale, ox, oy } = getScaleAndOrigin(rect.width, rect.height);
      return [(sx - ox) / scale, (oy - sy) / scale];
    },
    [getScaleAndOrigin]
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const rect = wrap.getBoundingClientRect();
    const cssW = Math.max(Math.floor(rect.width), 1);
    const cssH = Math.max(Math.floor(rect.height), 1);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = darkMode ? "#09090b" : "#f4f4f6";
    ctx.fillRect(0, 0, cssW, cssH);

    const { scale, ox, oy } = getScaleAndOrigin(cssW, cssH);
    const toSx = (wx: number) => ox + wx * scale;
    const toSy = (wy: number) => oy - wy * scale;

    // Metric grid
    if (showGrid) {
      const worldLeft = (0 - ox) / scale;
      const worldRight = (cssW - ox) / scale;
      const worldTop = (oy - 0) / scale;
      const worldBottom = (oy - cssH) / scale;

      let step = 10;
      if (scale < 1.5) step = 50;
      else if (scale < 3) step = 20;
      else if (scale > 12) step = 5;

      const x0 = Math.floor(worldLeft / step) * step;
      const y0 = Math.floor(worldBottom / step) * step;

      ctx.lineWidth = 1;
      ctx.strokeStyle = darkMode
        ? "rgba(255, 255, 255, 0.05)"
        : "rgba(9, 9, 11, 0.06)";
      ctx.beginPath();
      for (let x = x0; x <= worldRight; x += step) {
        const sx = Math.round(toSx(x)) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, cssH);
      }
      for (let y = y0; y <= worldTop; y += step) {
        const sy = Math.round(toSy(y)) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(cssW, sy);
      }
      ctx.stroke();

      // World X/Y origin lines
      ctx.strokeStyle = darkMode
        ? "rgba(239, 68, 68, 0.32)"
        : "rgba(220, 38, 38, 0.28)";
      ctx.beginPath();
      ctx.moveTo(0, toSy(0));
      ctx.lineTo(cssW, toSy(0));
      ctx.stroke();

      ctx.strokeStyle = darkMode
        ? "rgba(34, 197, 94, 0.32)"
        : "rgba(22, 163, 74, 0.28)";
      ctx.beginPath();
      ctx.moveTo(toSx(0), 0);
      ctx.lineTo(toSx(0), cssH);
      ctx.stroke();
    }

    // Stock rectangle
    const stLeft = toSx(stockMin[0]);
    const stTop = toSy(stockMax[1]);
    const stWpx = stockW * scale;
    const stHpx = stockH * scale;

    ctx.fillStyle = darkMode
      ? "rgba(39, 39, 42, 0.55)"
      : "rgba(255, 255, 255, 0.92)";
    ctx.fillRect(stLeft, stTop, stWpx, stHpx);

    ctx.strokeStyle = darkMode
      ? "rgba(161, 161, 170, 0.55)"
      : "rgba(82, 82, 91, 0.45)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(stLeft, stTop, stWpx, stHpx);

    // Stock dimension labels
    ctx.fillStyle = darkMode ? "#a1a1aa" : "#52525b";
    ctx.font = "11px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      `X ${stockW.toFixed(1)} mm`,
      stLeft + stWpx * 0.5,
      stTop - 8
    );
    ctx.save();
    ctx.translate(stLeft - 10, stTop + stHpx * 0.5);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`Y ${stockH.toFixed(1)} mm`, 0, 0);
    ctx.restore();

    // Build layer lookup map
    const layerMap = new Map(project.layers.map((l) => [l.id, l]));

    // 1. Draw all imported CAD Layer vectors directly (with per-contour CAD selection highlight & blue grips!)
    let selMinX = Infinity,
      selMaxX = -Infinity,
      selMinY = Infinity,
      selMaxY = -Infinity;

    for (const layer of project.layers) {
      if (!layer.visible || layer.paths.length === 0) continue;
      for (let pi = 0; pi < layer.paths.length; pi++) {
        const path = layer.paths[pi];
        if (path.length < 2) continue;
        const pKey = makePathKey(layer.id, pi);
        const isPathSel = selectedKeySet.has(pKey);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(toSx(path[0][0]), toSy(path[0][1]));
        for (let i = 0; i < path.length; i++) {
          const [px, py] = path[i];
          if (isPathSel) {
            if (px < selMinX) selMinX = px;
            if (px > selMaxX) selMaxX = px;
            if (py < selMinY) selMinY = py;
            if (py > selMaxY) selMaxY = py;
          }
          if (i > 0) ctx.lineTo(toSx(px), toSy(py));
        }

        if (isPathSel) {
          // Crisp CAD selection halo + bright cyan stroke
          ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
          ctx.lineWidth = 5;
          ctx.stroke();
          ctx.strokeStyle = "#38bdf8";
          ctx.lineWidth = 2.1;
          ctx.setLineDash([6, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = layer.color || "#0ea5e9";
          ctx.lineWidth = 1.25;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Draw AutoCAD-style selection bounding box + corner grips (violet frame + badge when grouped!)
    if (selectedPathKeys.length > 0 && Number.isFinite(selMinX)) {
      const bx0 = toSx(selMinX);
      const by0 = toSy(selMaxY);
      const bw = (selMaxX - selMinX) * scale;
      const bh = (selMaxY - selMinY) * scale;
      const accent = hasGroupedSelection ? "#8b5cf6" : "#0ea5e9";
      ctx.save();
      ctx.strokeStyle = hasGroupedSelection
        ? "rgba(139, 92, 246, 0.85)"
        : "rgba(56, 189, 248, 0.65)";
      ctx.lineWidth = hasGroupedSelection ? 1.4 : 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(bx0, by0, bw, bh);
      ctx.setLineDash([]);
      const grips: [number, number][] = [
        [bx0, by0],
        [bx0 + bw, by0],
        [bx0, by0 + bh],
        [bx0 + bw, by0 + bh],
        [bx0 + bw * 0.5, by0 + bh * 0.5],
      ];
      ctx.fillStyle = accent;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.2;
      for (const [gx, gy] of grips) {
        ctx.fillRect(gx - 3.5, gy - 3.5, 7, 7);
        ctx.strokeRect(gx - 3.5, gy - 3.5, 7, 7);
      }
      if (hasGroupedSelection) {
        ctx.font = "600 10px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
        const tagText = t("cam.group.badge");
        const tw = ctx.measureText(tagText).width + 10;
        ctx.fillStyle = "#8b5cf6";
        ctx.beginPath();
        ctx.roundRect(bx0, by0 - 18, tw, 15, 4);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(tagText, bx0 + 5, by0 - 10);
      }
      ctx.restore();
    }

    // 2. Draw heightmap / non-layer operation shapes (e.g. Relief heightmaps)
    for (const op of project.operations) {
      const layer = layerMap.get(op.layer_id);
      if (layer && !layer.visible) continue;
      if (op.shape.kind === "polylines" && layer && layer.paths.length > 0) {
        // Already rendered cleanly via its CAD Layer above
        continue;
      }

      const isSelected = op.id === selectedOpId;
      const alpha = op.enabled ? 1.0 : 0.32;
      ctx.save();
      ctx.globalAlpha = alpha;

      const layerColor = layer?.color || "#0ea5e9";
      const strokeColor = layerColor;
      const fillColor = isSelected
        ? `${layerColor}2e`
        : `${layerColor}14`;

      const s = op.shape;
      if (s.kind === "heightmap" && s.pixels.length >= s.width * s.height) {
        const cacheKey = `${op.id}:${s.width}x${s.height}:${s.invert}:${s.pixels[0]}:${s.pixels[Math.floor(s.pixels.length / 2)]}`;
        let off = hmCacheRef.current.get(cacheKey);
        if (!off) {
          off = document.createElement("canvas");
          off.width = s.width;
          off.height = s.height;
          const octx = off.getContext("2d");
          if (octx) {
            const imgData = octx.createImageData(s.width, s.height);
            for (let i = 0; i < s.width * s.height; i++) {
              const raw = s.pixels[i] ?? 0;
              const v = s.invert ? 255 - raw : raw;
              imgData.data[i * 4] = v;
              imgData.data[i * 4 + 1] = v;
              imgData.data[i * 4 + 2] = v;
              imgData.data[i * 4 + 3] = 230;
            }
            octx.putImageData(imgData, 0, 0);
          }
          if (hmCacheRef.current.size > 16) hmCacheRef.current.clear();
          hmCacheRef.current.set(cacheKey, off);
        }
        const x = toSx(s.center_x - s.size_x * 0.5);
        const y = toSy(s.center_y + s.size_y * 0.5);
        const w = s.size_x * scale;
        const h = s.size_y * scale;
        ctx.drawImage(off, x, y, w, h);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isSelected ? 2 : 1;
        ctx.strokeRect(x, y, w, h);
      } else if (s.kind === "rect") {
        const x = toSx(s.center_x - s.width * 0.5);
        const y = toSy(s.center_y + s.height * 0.5);
        const w = s.width * scale;
        const h = s.height * scale;
        const r = Math.min(s.corner_radius * scale, w * 0.5, h * 0.5);
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, Math.max(r, 0));
        ctx.fillStyle = fillColor;
        ctx.fill();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isSelected ? 2 : 1.25;
        ctx.stroke();
      } else if (s.kind === "circle") {
        const cx = toSx(s.center_x);
        const cy = toSy(s.center_y);
        const rad = Math.max(s.diameter * 0.5 * scale, 1);
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.fillStyle = fillColor;
        ctx.fill();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isSelected ? 2 : 1.25;
        ctx.stroke();
      } else if (s.kind === "hole_grid") {
        const c = Math.max(1, Math.min(32, s.cols));
        const r = Math.max(1, Math.min(32, s.rows));
        const tx = (c - 1) * s.spacing_x;
        const ty = (r - 1) * s.spacing_y;
        const holeR = Math.max(op.tool.diameter * 0.5 * scale, 3);
        ctx.fillStyle = fillColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isSelected ? 1.8 : 1.2;
        for (let ri = 0; ri < r; ri++) {
          for (let ci = 0; ci < c; ci++) {
            const hx = toSx(s.center_x - tx * 0.5 + ci * s.spacing_x);
            const hy = toSy(s.center_y - ty * 0.5 + ri * s.spacing_y);
            ctx.beginPath();
            ctx.arc(hx, hy, holeR, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(hx - holeR - 3, hy);
            ctx.lineTo(hx + holeR + 3, hy);
            ctx.moveTo(hx, hy - holeR - 3);
            ctx.lineTo(hx, hy + holeR + 3);
            ctx.stroke();
          }
        }
      } else if (s.kind === "polylines") {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isSelected ? 2 : 1.25;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const path of s.paths) {
          if (path.length < 2) continue;
          ctx.beginPath();
          ctx.moveTo(toSx(path[0][0]), toSy(path[0][1]));
          for (let i = 0; i < path.length; i++) {
            const [px, py] = path[i];
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
            if (i > 0) ctx.lineTo(toSx(px), toSy(py));
          }
          if (s.closed) ctx.closePath();
          ctx.stroke();
        }
        if (isSelected && Number.isFinite(minX)) {
          ctx.save();
          ctx.strokeStyle = "rgba(14, 165, 233, 0.55)";
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(
            toSx(minX),
            toSy(maxY),
            (maxX - minX) * scale,
            (maxY - minY) * scale
          );
          ctx.restore();
        }
      }

      // Center handle for selected op
      if (isSelected && "center_x" in s && "center_y" in s) {
        const hx = toSx(s.center_x);
        const hy = toSy(s.center_y);
        ctx.fillStyle = "#0ea5e9";
        ctx.beginPath();
        ctx.arc(hx, hy, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Overlay generated toolpaths (Vectric Aspire Style: Solid Tool-Diameter Cut Band + Centerline + Directional Arrows + Plunge Dots)
    if (showToolpaths && previewPaths.length > 0) {
      ctx.save();
      const opMap = new Map(project.operations.map((o) => [o.id, o]));
      let entryMarker: [number, number] | null = null;
      const dirArrows: { x: number; y: number; ang: number; color: string; size: number }[] = [];

      // Pass 1: Aspire Solid Cut-Width Band (shows exact physical tool diameter sweep)
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const pl of previewPaths) {
        if (pl.is_rapid || pl.points.length < 2) continue;
        const ownerOp = opMap.get(pl.op_id);
        const ownerLayer = ownerOp ? layerMap.get(ownerOp.layer_id) : undefined;
        if (ownerLayer && !ownerLayer.visible) continue;
        if (ownerOp?.kind === "relief_raster") continue;
        const isSel = pl.op_id === selectedOpId;
        const toolDia = Math.max(ownerOp?.tool.diameter ?? 3.175, 0.5);
        ctx.strokeStyle = isSel
          ? darkMode
            ? "rgba(56, 189, 248, 0.24)"
            : "rgba(2, 132, 199, 0.20)"
          : darkMode
          ? "rgba(16, 185, 129, 0.16)"
          : "rgba(5, 150, 105, 0.14)";
        ctx.lineWidth = Math.max(toolDia * scale, 3);
        ctx.beginPath();
        ctx.moveTo(toSx(pl.points[0][0]), toSy(pl.points[0][1]));
        for (let i = 1; i < pl.points.length; i++) {
          ctx.lineTo(toSx(pl.points[i][0]), toSy(pl.points[i][1]));
        }
        ctx.stroke();
      }
      ctx.restore();

      // Pass 2: Crisp Tool Centerline Trajectory & Rapid Dashed Moves + Sample Directional Arrows along EVERY path
      for (const pl of previewPaths) {
        if (pl.points.length < 2) continue;
        const ownerOp = opMap.get(pl.op_id);
        const ownerLayer = ownerOp ? layerMap.get(ownerOp.layer_id) : undefined;
        if (ownerLayer && !ownerLayer.visible) continue;
        const isSel = pl.op_id === selectedOpId;

        if (isSel && !pl.is_rapid && !entryMarker) {
          entryMarker = pl.points[0];
        }

        const cutColor = isSel
          ? darkMode
            ? "#38bdf8"
            : "#0284c7"
          : darkMode
          ? "rgba(16, 185, 129, 0.88)"
          : "#059669";

        ctx.save();
        if (pl.is_rapid) {
          ctx.strokeStyle = "rgba(239, 68, 68, 0.72)";
          ctx.lineWidth = 1.15;
          ctx.setLineDash([5, 4]);
        } else {
          ctx.strokeStyle = cutColor;
          ctx.lineWidth = isSel ? 1.65 : 1.25;
        }
        ctx.beginPath();
        ctx.moveTo(toSx(pl.points[0][0]), toSy(pl.points[0][1]));
        let accDistPx = 0;
        let placedOnThisPath = 0;
        const arrowSpacingPx = 56;
        for (let i = 1; i < pl.points.length; i++) {
          const sx0 = toSx(pl.points[i - 1][0]);
          const sy0 = toSy(pl.points[i - 1][1]);
          const sx1 = toSx(pl.points[i][0]);
          const sy1 = toSy(pl.points[i][1]);
          ctx.lineTo(sx1, sy1);

          if (dirArrows.length < 260) {
            const segPx = Math.hypot(sx1 - sx0, sy1 - sy0);
            if (pl.is_rapid) {
              if (segPx >= 24 && placedOnThisPath === 0) {
                dirArrows.push({
                  x: (sx0 + sx1) * 0.5,
                  y: (sy0 + sy1) * 0.5,
                  ang: Math.atan2(sy1 - sy0, sx1 - sx0),
                  color: "#ef4444",
                  size: 0.85,
                });
                placedOnThisPath++;
              }
            } else {
              accDistPx += segPx;
              if (
                (placedOnThisPath === 0 && accDistPx >= 18) ||
                accDistPx >= arrowSpacingPx
              ) {
                if (segPx > 2) {
                  dirArrows.push({
                    x: (sx0 + sx1) * 0.5,
                    y: (sy0 + sy1) * 0.5,
                    ang: Math.atan2(sy1 - sy0, sx1 - sx0),
                    color: cutColor,
                    size: isSel ? 1.05 : 0.9,
                  });
                  placedOnThisPath++;
                  accDistPx = 0;
                }
              }
            }
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      // Pass 3: Render Crisp Aspire-Style Directional Arrows
      for (const arr of dirArrows) {
        ctx.save();
        ctx.translate(arr.x, arr.y);
        ctx.rotate(arr.ang);
        ctx.scale(arr.size, arr.size);
        ctx.fillStyle = arr.color;
        ctx.strokeStyle = darkMode ? "#09090b" : "#ffffff";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(6, 0);
        ctx.lineTo(-4, -4);
        ctx.lineTo(-2, 0);
        ctx.lineTo(-4, 4);
        ctx.closePath();
        ctx.stroke();
        ctx.fill();
        ctx.restore();
      }
      if (entryMarker) {
        const ex = toSx(entryMarker[0]);
        const ey = toSy(entryMarker[1]);
        ctx.fillStyle = "rgba(16, 185, 129, 0.25)";
        ctx.beginPath();
        ctx.arc(ex, ey, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#10b981";
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(ex, ey, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#10b981";
        ctx.font = "600 10px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
        ctx.textAlign = "left";
        ctx.fillText("IN", ex + 8, ey + 3);
      }

      // Draw sequential machining order badges (1 -> 2 -> 3) & dashed jump arrows
      if (showOrder) {
        const steps: {
          opId: string;
          start: [number, number];
          end: [number, number];
        }[] = [];
        let lastPocketOpId = "";
        for (const pl of previewPaths) {
          if (pl.is_rapid || pl.points.length < 2) continue;
          const ownerOp = project.operations.find((o) => o.id === pl.op_id);
          const ownerLayer = ownerOp ? layerMap.get(ownerOp.layer_id) : undefined;
          if (ownerLayer && !ownerLayer.visible) continue;
          // Collapse dense raster/pocket rings into one step per contiguous pocket/relief op
          if (
            ownerOp &&
            (ownerOp.kind === "pocket" || ownerOp.kind === "relief_raster") &&
            lastPocketOpId === ownerOp.id
          ) {
            if (steps.length > 0) {
              steps[steps.length - 1].end = pl.points[pl.points.length - 1];
            }
            continue;
          }
          lastPocketOpId =
            ownerOp && (ownerOp.kind === "pocket" || ownerOp.kind === "relief_raster")
              ? ownerOp.id
              : "";
          steps.push({
            opId: pl.op_id,
            start: pl.points[0],
            end: pl.points[pl.points.length - 1],
          });
        }

        const maxBadges = 80;
        const stride = steps.length > maxBadges ? Math.ceil(steps.length / maxBadges) : 1;

        // Dashed rapid jump arrows between consecutive steps
        for (let i = 0; i + 1 < steps.length; i++) {
          const sx0 = toSx(steps[i].end[0]);
          const sy0 = toSy(steps[i].end[1]);
          const sx1 = toSx(steps[i + 1].start[0]);
          const sy1 = toSy(steps[i + 1].start[1]);
          const dist = Math.hypot(sx1 - sx0, sy1 - sy0);
          if (dist < 10) continue;
          ctx.save();
          ctx.strokeStyle = "rgba(245, 158, 11, 0.72)";
          ctx.lineWidth = 1.25;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(sx0, sy0);
          ctx.lineTo(sx1, sy1);
          ctx.stroke();
          ctx.setLineDash([]);
          const mx = (sx0 + sx1) * 0.5;
          const my = (sy0 + sy1) * 0.5;
          const ang = Math.atan2(sy1 - sy0, sx1 - sx0);
          ctx.translate(mx, my);
          ctx.rotate(ang);
          ctx.fillStyle = "#f59e0b";
          ctx.beginPath();
          ctx.moveTo(4.5, 0);
          ctx.lineTo(-3, -2.8);
          ctx.lineTo(-1.5, 0);
          ctx.lineTo(-3, 2.8);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }

        // Numbered circular badges (1, 2, 3...)
        for (let i = 0; i < steps.length; i += stride) {
          const st = steps[i];
          const bx = toSx(st.start[0]);
          const by = toSy(st.start[1]);
          const isFirst = i === 0;
          const isSel = st.opId === selectedOpId;
          const numText = String(i + 1);
          const rad = numText.length >= 2 ? 9.5 : 8;

          ctx.save();
          ctx.fillStyle = isFirst
            ? "#10b981"
            : isSel
            ? "#0ea5e9"
            : darkMode
            ? "#27272a"
            : "#18181b";
          ctx.strokeStyle = darkMode ? "#09090b" : "#ffffff";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(bx, by, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = "#ffffff";
          ctx.font = "700 9.5px -apple-system, BlinkMacSystemFont, Inter, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(numText, bx, by + 0.5);
          ctx.restore();
        }
      }
      ctx.restore();
    }

    // Open-Path Closure Check Highlight (red dashed open paths + warning rings at open endpoints)
    if (showClosureCheck && openIssues.length > 0) {
      ctx.save();
      for (const issue of openIssues) {
        const layer = layerMap.get(issue.layerId);
        const path = layer?.paths[issue.pathIndex];
        if (path && path.length >= 2) {
          ctx.strokeStyle = "#ef4444";
          ctx.lineWidth = 2.4;
          ctx.setLineDash([6, 3]);
          ctx.beginPath();
          ctx.moveTo(toSx(path[0][0]), toSy(path[0][1]));
          for (let i = 1; i < path.length; i++) {
            ctx.lineTo(toSx(path[i][0]), toSy(path[i][1]));
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }
        // Highlight start & end open gap markers
        const s0x = toSx(issue.start[0]);
        const s0y = toSy(issue.start[1]);
        const s1x = toSx(issue.end[0]);
        const s1y = toSy(issue.end[1]);
        for (const [ex, ey] of [
          [s0x, s0y],
          [s1x, s1y],
        ]) {
          ctx.fillStyle = "rgba(239, 68, 68, 0.25)";
          ctx.beginPath();
          ctx.arc(ex, ey, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#ef4444";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(ex, ey, 4.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        // Gap connector line if endpoints are separate
        if (Math.hypot(s1x - s0x, s1y - s0y) > 4) {
          ctx.strokeStyle = "rgba(239, 68, 68, 0.75)";
          ctx.lineWidth = 1.4;
          ctx.setLineDash([2.5, 2.5]);
          ctx.beginPath();
          ctx.moveTo(s0x, s0y);
          ctx.lineTo(s1x, s1y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }

    // Draw Vertex Nodes when Vertex Edit Tool (A) is active
    if (toolMode === "vertex") {
      ctx.save();
      for (const layer of project.layers) {
        if (!layer.visible || layer.locked) continue;
        for (let pi = 0; pi < layer.paths.length; pi++) {
          const pts = layer.paths[pi];
          if (pts.length === 0) continue;
          const lastIdx = pts.length - 1;
          const isClosedSeam =
            pts.length >= 3 &&
            Math.hypot(pts[0][0] - pts[lastIdx][0], pts[0][1] - pts[lastIdx][1]) <= 0.05;
          const limit = isClosedSeam ? lastIdx : pts.length;
          for (let vi = 0; vi < limit; vi++) {
            const vKey = `${layer.id}::${pi}::${vi}`;
            const isSel = selectedVertexSet.has(vKey);
            const isHov = hoveredVertexKey === vKey;
            const vx = toSx(pts[vi][0]);
            const vy = toSy(pts[vi][1]);
            if (vx < -12 || vx > cssW + 12 || vy < -12 || vy > cssH + 12) continue;

            if (isSel) {
              ctx.fillStyle = "#f59e0b";
              ctx.strokeStyle = "#ffffff";
              ctx.lineWidth = 1.6;
              ctx.fillRect(vx - 4, vy - 4, 8, 8);
              ctx.strokeRect(vx - 4, vy - 4, 8, 8);
            } else {
              ctx.fillStyle = darkMode ? "#18181b" : "#ffffff";
              ctx.strokeStyle = isHov ? "#38bdf8" : "#0ea5e9";
              ctx.lineWidth = isHov ? 2 : 1.3;
              const sz = isHov ? 7 : 5.5;
              ctx.fillRect(vx - sz * 0.5, vy - sz * 0.5, sz, sz);
              ctx.strokeRect(vx - sz * 0.5, vy - sz * 0.5, sz, sz);
            }
          }
        }
      }
      ctx.restore();
    }

    // WCS Origin target badge (0, 0)
    const wcsX = toSx(0);
    const wcsY = toSy(0);
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(wcsX, wcsY, 5, 0, Math.PI * 2);
    ctx.moveTo(wcsX - 8, wcsY);
    ctx.lineTo(wcsX + 8, wcsY);
    ctx.moveTo(wcsX, wcsY - 8);
    ctx.lineTo(wcsX, wcsY + 8);
    ctx.stroke();

    // Draw AutoCAD Window (Left->Right Blue Solid) or Crossing (Right->Left Green Dashed) Marquee Box
    if (marquee) {
      const isCrossing = marquee.x1 < marquee.x0;
      const rx = Math.min(marquee.x0, marquee.x1);
      const ry = Math.min(marquee.y0, marquee.y1);
      const rw = Math.abs(marquee.x1 - marquee.x0);
      const rh = Math.abs(marquee.y1 - marquee.y0);
      ctx.save();
      ctx.fillStyle = isCrossing
        ? "rgba(16, 185, 129, 0.14)"
        : "rgba(14, 165, 233, 0.14)";
      ctx.strokeStyle = isCrossing ? "#10b981" : "#0ea5e9";
      ctx.lineWidth = 1.4;
      if (isCrossing) ctx.setLineDash([5, 3]);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();
    }

    // Helper for crisp pill labels on canvas
    const drawPill = (
      px: number,
      py: number,
      text: string,
      bg: string,
      fg: string,
      border?: string
    ) => {
      ctx.save();
      ctx.font = "600 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, sans-serif";
      const tw = ctx.measureText(text).width;
      const pw = tw + 12;
      const ph = 18;
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(px - pw * 0.5, py - ph * 0.5, pw, ph, 5);
      ctx.fill();
      if (border) {
        ctx.strokeStyle = border;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = fg;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, px, py + 0.5);
      ctx.restore();
    };

    // Live Drag Move Delta Badge (ΔX / ΔY)
    if (dragDelta && cursorWorld) {
      const sx = toSx(cursorWorld[0]);
      const sy = toSy(cursorWorld[1]);
      const signX = dragDelta.dx >= 0 ? "+" : "";
      const signY = dragDelta.dy >= 0 ? "+" : "";
      drawPill(
        sx + 64,
        sy - 20,
        `ΔX ${signX}${dragDelta.dx.toFixed(2)} · ΔY ${signY}${dragDelta.dy.toFixed(2)} mm`,
        darkMode ? "rgba(24, 24, 27, 0.92)" : "rgba(255, 255, 255, 0.94)",
        "#38bdf8",
        "rgba(56, 189, 248, 0.65)"
      );
    }

    const fmtDim = (v: number) => String(Number(v.toFixed(2)));
    const cadOrange = "#f59e0b";
    const cadGray = darkMode ? "#a1a1aa" : "#71717a";
    const cadGrayText = darkMode ? "#d4d4d8" : "#52525b";

    // Authentic AutoCAD bare dimension text (clean halo, no box)
    const drawDimText = (px: number, py: number, text: string, color = cadOrange) => {
      ctx.save();
      ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, Consolas, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.lineWidth = 3;
      ctx.strokeStyle = darkMode ? "rgba(9, 9, 11, 0.92)" : "rgba(244, 244, 246, 0.95)";
      ctx.strokeText(text, px, py);
      ctx.fillStyle = color;
      ctx.fillText(text, px, py);
      ctx.restore();
    };

    // Authentic AutoCAD orange interior span line: NO arrows, NO ticks;
    // number sits centered in the LONGER half away from the crosshair cursor with clean line break!
    const drawCadRaySpan = (
      ax: number,
      ay: number,
      bx: number,
      by: number,
      label: string,
      color = cadOrange
    ) => {
      const lenPx = Math.hypot(bx - ax, by - ay);
      if (lenPx < 8) return;
      ctx.save();
      ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, Consolas, sans-serif";
      const tw = ctx.measureText(label).width;
      const ux = (bx - ax) / lenPx;
      const uy = (by - ay) / lenPx;
      const isMostlyVert = Math.abs(by - ay) > Math.abs(bx - ax);

      // Project cursor onto span [0..lenPx] and place label in the LONGER half so crosshair never covers it!
      let labelT = lenPx * 0.5;
      if (cursorWorld) {
        const curSx = toSx(cursorWorld[0]);
        const curSy = toSy(cursorWorld[1]);
        const proj = Math.max(0, Math.min(lenPx, (curSx - ax) * ux + (curSy - ay) * uy));
        const leftLen = proj;
        const rightLen = lenPx - proj;
        if (Math.min(leftLen, rightLen) > 12 || Math.max(leftLen, rightLen) > 28) {
          labelT = rightLen >= leftLen ? proj + rightLen * 0.5 : leftLen * 0.5;
        }
      }

      const lx = ax + ux * labelT;
      const ly = ay + uy * labelT;
      const halfGap = isMostlyVert ? 10 : tw * 0.5 + 8;

      ctx.strokeStyle = color;
      ctx.lineWidth = 1.05;
      const segAEnd = labelT - halfGap;
      const segBStart = labelT + halfGap;

      ctx.beginPath();
      if (segAEnd > 2 && segBStart < lenPx - 2) {
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax + ux * segAEnd, ay + uy * segAEnd);
        ctx.moveTo(ax + ux * segBStart, ay + uy * segBStart);
        ctx.lineTo(bx, by);
      } else {
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
      ctx.stroke();

      drawDimText(lx, ly, label, color);
      ctx.restore();
    };

    // Authentic AutoCAD exterior gray dotted edge callout (dotted extension lines + tiny corner dots + centered gray number)
    const drawCadDottedEdgeDim = (
      ax: number,
      ay: number,
      bx: number,
      by: number,
      outX: number,
      outY: number,
      label: string
    ) => {
      const lenPx = Math.hypot(bx - ax, by - ay);
      if (lenPx < 22) return;
      // Screen-space outward direction (Y inverted!)
      const ox = outX;
      const oy = -outY;
      const ext = 24;
      const p1x = ax + ox * ext;
      const p1y = ay + oy * ext;
      const p2x = bx + ox * ext;
      const p2y = by + oy * ext;

      ctx.save();
      ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, Consolas, sans-serif";
      const tw = ctx.measureText(label).width;
      const ux = (p2x - p1x) / lenPx;
      const uy = (p2y - p1y) / lenPx;
      const mx = (p1x + p2x) * 0.5;
      const my = (p1y + p2y) * 0.5;
      const isMostlyVert = Math.abs(p2y - p1y) > Math.abs(p2x - p1x);
      const halfGap = isMostlyVert ? 10 : tw * 0.5 + 8;

      ctx.strokeStyle = cadGray;
      ctx.lineWidth = 0.95;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      // Two dotted extension legs
      ctx.moveTo(ax, ay);
      ctx.lineTo(p1x, p1y);
      ctx.moveTo(bx, by);
      ctx.lineTo(p2x, p2y);
      // Dotted dimension line broken cleanly around centered number
      if (lenPx > halfGap * 2 + 10) {
        ctx.moveTo(p1x, p1y);
        ctx.lineTo(mx - ux * halfGap, my - uy * halfGap);
        ctx.moveTo(mx + ux * halfGap, my + uy * halfGap);
        ctx.lineTo(p2x, p2y);
      } else {
        ctx.moveTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Tiny CAD dots at both ends of the dotted dimension line
      ctx.fillStyle = cadGray;
      for (const [dx, dy] of [
        [p1x, p1y],
        [p2x, p2y],
      ]) {
        ctx.beginPath();
        ctx.arc(dx, dy, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }

      drawDimText(mx, my, label, cadGrayText);
      ctx.restore();
    };

    // 1:1 AutoCAD Quick Measure (Orange interior rays + Gray dotted exterior edge lengths + Orange 90° corner squares)
    if (toolMode === "measure" && quickMeasure && (!measureStart || measureLocked)) {
      // Exterior gray dotted edge callouts (e.g. 447.5, 137)
      for (const edge of quickMeasure.hitEdges) {
        drawCadDottedEdgeDim(
          toSx(edge.a[0]),
          toSy(edge.a[1]),
          toSx(edge.b[0]),
          toSy(edge.b[1]),
          edge.outDir[0],
          edge.outDir[1],
          fmtDim(edge.len)
        );
      }

      // Interior orange crossing rays (e.g. 446.5, 498)
      if (quickMeasure.hSpan) {
        const { x1, x2, y, dist } = quickMeasure.hSpan;
        drawCadRaySpan(toSx(x1), toSy(y), toSx(x2), toSy(y), fmtDim(dist), cadOrange);
      }
      if (quickMeasure.vSpan) {
        const { y1, y2, x, dist } = quickMeasure.vSpan;
        drawCadRaySpan(toSx(x), toSy(y1), toSx(x), toSy(y2), fmtDim(dist), cadOrange);
      }
      if (quickMeasure.perpSpan) {
        const { p1, p2, dist } = quickMeasure.perpSpan;
        drawCadRaySpan(
          toSx(p1[0]),
          toSy(p1[1]),
          toSx(p2[0]),
          toSy(p2[1]),
          fmtDim(dist),
          cadOrange
        );
      }

      // Corner angles (crisp orange 90° square symbol or angle arc + number)
      for (const c of quickMeasure.cornerAngles) {
        const vx = toSx(c.vertex[0]);
        const vy = toSy(c.vertex[1]);
        const sa1 = -c.a1;
        const sa2 = -c.a2;
        ctx.save();
        ctx.strokeStyle = cadOrange;
        ctx.lineWidth = 1.05;
        if (c.isRightAngle) {
          const sz = 14;
          const u1x = Math.cos(sa1) * sz;
          const u1y = Math.sin(sa1) * sz;
          const u2x = Math.cos(sa2) * sz;
          const u2y = Math.sin(sa2) * sz;
          ctx.beginPath();
          ctx.moveTo(vx + u1x, vy + u1y);
          ctx.lineTo(vx + u1x + u2x, vy + u1y + u2y);
          ctx.lineTo(vx + u2x, vy + u2y);
          ctx.stroke();
        } else {
          let diff = sa2 - sa1;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          ctx.beginPath();
          ctx.arc(vx, vy, 14, sa1, sa1 + diff, diff < 0);
          ctx.stroke();
          const midA = sa1 + diff * 0.5;
          drawDimText(
            vx + Math.cos(midA) * 28,
            vy + Math.sin(midA) * 28,
            `${fmtDim(c.deg)}°`,
            cadOrange
          );
        }
        ctx.restore();
      }

      // Arc / Circle Curvature Measurement
      if (quickMeasure.arcInfo) {
        const arc = quickMeasure.arcInfo;
        const cx = toSx(arc.center[0]);
        const cy = toSy(arc.center[1]);
        const px = toSx(arc.samplePt[0]);
        const py = toSy(arc.samplePt[1]);
        ctx.save();
        ctx.strokeStyle = cadOrange;
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(cx - 4.5, cy);
        ctx.lineTo(cx + 4.5, cy);
        ctx.moveTo(cx, cy - 4.5);
        ctx.lineTo(cx, cy + 4.5);
        ctx.stroke();
        const arcLabel = arc.isFullCircle
          ? `Ø${fmtDim(arc.radius * 2)}`
          : `R${fmtDim(arc.radius)} ${fmtDim(arc.sweepDeg)}°`;
        drawCadRaySpan(cx, cy, px, py, arcLabel, cadOrange);
        ctx.restore();
      }
    }

    // CAD Two-Point Distance Measure (DIST — clean CAD dotted line + centered number)
    if (measureStart && measureEnd) {
      const x1 = toSx(measureStart[0]);
      const y1 = toSy(measureStart[1]);
      const x2 = toSx(measureEnd[0]);
      const y2 = toSy(measureEnd[1]);
      const distW = Math.hypot(
        measureEnd[0] - measureStart[0],
        measureEnd[1] - measureStart[1]
      );
      drawCadRaySpan(x1, y1, x2, y2, fmtDim(distW), cadOrange);
    }

    // CAD Object Snap (OSNAP) Marker
    if (toolMode === "measure" && activeSnap) {
      const sx = toSx(activeSnap.x);
      const sy = toSy(activeSnap.y);
      ctx.save();
      ctx.lineWidth = 1.8;
      if (activeSnap.kind === "midpoint") {
        ctx.strokeStyle = "#f59e0b";
        ctx.beginPath();
        ctx.moveTo(sx, sy - 6);
        ctx.lineTo(sx - 5.5, sy + 4.5);
        ctx.lineTo(sx + 5.5, sy + 4.5);
        ctx.closePath();
        ctx.stroke();
      } else if (activeSnap.kind === "center") {
        ctx.strokeStyle = "#0ea5e9";
        ctx.beginPath();
        ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.strokeStyle = "#10b981";
        ctx.strokeRect(sx - 4.5, sy - 4.5, 9, 9);
      }
      drawPill(
        sx + 26,
        sy - 14,
        t(`cam.measure.snap.${activeSnap.kind}`),
        darkMode ? "rgba(24, 24, 27, 0.88)" : "rgba(255, 255, 255, 0.92)",
        activeSnap.kind === "midpoint"
          ? "#f59e0b"
          : activeSnap.kind === "center"
          ? "#0ea5e9"
          : "#10b981"
      );
      ctx.restore();
    }

    ctx.restore();
  }, [
    activeSnap,
    cursorWorld,
    darkMode,
    dragDelta,
    getScaleAndOrigin,
    hasGroupedSelection,
    hoverMeasure,
    hoveredVertexKey,
    marquee,
    measureEnd,
    measureLocked,
    measureStart,
    openIssues,
    previewPaths,
    project.layers,
    project.operations,
    quickMeasure,
    selectedKeySet,
    selectedLayerId,
    selectedOpId,
    selectedPathKeys.length,
    selectedVertexSet,
    showClosureCheck,
    showGrid,
    showOrder,
    showToolpaths,
    stockH,
    stockMax,
    stockMin,
    stockW,
    t,
    toolMode,
  ]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(el);
    return () => ro.disconnect();
  }, [draw]);

  const hitTestOp = (wx: number, wy: number): CamOperation | null => {
    const layerMap = new Map(project.layers.map((l) => [l.id, l]));
    for (let i = project.operations.length - 1; i >= 0; i--) {
      const op = project.operations[i];
      const layer = layerMap.get(op.layer_id);
      if (layer && !layer.visible) continue;
      const s = op.shape;
      if (s.kind === "rect") {
        if (
          Math.abs(wx - s.center_x) <= s.width * 0.5 &&
          Math.abs(wy - s.center_y) <= s.height * 0.5
        ) {
          return op;
        }
      } else if (s.kind === "circle") {
        if (Math.hypot(wx - s.center_x, wy - s.center_y) <= s.diameter * 0.5) {
          return op;
        }
      } else if (s.kind === "heightmap") {
        if (
          Math.abs(wx - s.center_x) <= s.size_x * 0.5 &&
          Math.abs(wy - s.center_y) <= s.size_y * 0.5
        ) {
          return op;
        }
      } else if (s.kind === "hole_grid") {
        const hw = Math.max(((s.cols - 1) * s.spacing_x) * 0.5 + 8, 10);
        const hh = Math.max(((s.rows - 1) * s.spacing_y) * 0.5 + 8, 10);
        if (Math.abs(wx - s.center_x) <= hw && Math.abs(wy - s.center_y) <= hh) {
          return op;
        }
      } else if (s.kind === "polylines") {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const path of s.paths) {
          for (const [px, py] of path) {
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        }
        if (wx >= minX - 2 && wx <= maxX + 2 && wy >= minY - 2 && wy <= maxY + 2) {
          return op;
        }
      }
    }
    return null;
  };

  const hitTestLayer = (wx: number, wy: number) => {
    for (let i = project.layers.length - 1; i >= 0; i--) {
      const layer = project.layers[i];
      if (!layer.visible || layer.paths.length === 0) continue;
      let minX = Infinity,
        maxX = -Infinity,
        minY = Infinity,
        maxY = -Infinity;
      for (const path of layer.paths) {
        for (const [px, py] of path) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
      }
      if (wx >= minX - 2 && wx <= maxX + 2 && wy >= minY - 2 && wy <= maxY + 2) {
        return layer;
      }
    }
    return null;
  };

  const hitTestSinglePath = (
    wx: number,
    wy: number
  ): { layerId: string; pathIndex: number; key: string; locked: boolean } | null => {
    const el = canvasRef.current;
    const rect = el?.getBoundingClientRect();
    const { scale } = getScaleAndOrigin(rect?.width ?? 600, rect?.height ?? 400);
    const tolWorld = Math.max(7 / Math.max(scale, 0.2), 0.6);

    let best: { layerId: string; pathIndex: number; key: string; locked: boolean; dist: number } | null = null;
    for (let li = project.layers.length - 1; li >= 0; li--) {
      const layer = project.layers[li];
      if (!layer.visible) continue;
      for (let pi = 0; pi < layer.paths.length; pi++) {
        const d = distPointToPolyline(wx, wy, layer.paths[pi]);
        if (d <= tolWorld && (!best || d < best.dist)) {
          best = {
            layerId: layer.id,
            pathIndex: pi,
            key: makePathKey(layer.id, pi),
            locked: layer.locked,
            dist: d,
          };
        }
      }
    }
    return best;
  };

  const hitTestVertex = (
    wx: number,
    wy: number
  ): { key: string; layerId: string; pathIndex: number; vertexIndex: number } | null => {
    const el = canvasRef.current;
    const rect = el?.getBoundingClientRect();
    const { scale } = getScaleAndOrigin(rect?.width ?? 600, rect?.height ?? 400);
    const tolWorld = Math.max(9 / Math.max(scale, 0.2), 0.8);

    let best: {
      key: string;
      layerId: string;
      pathIndex: number;
      vertexIndex: number;
      dist: number;
    } | null = null;
    for (let li = project.layers.length - 1; li >= 0; li--) {
      const layer = project.layers[li];
      if (!layer.visible || layer.locked) continue;
      for (let pi = 0; pi < layer.paths.length; pi++) {
        const pts = layer.paths[pi];
        if (pts.length === 0) continue;
        const lastIdx = pts.length - 1;
        const isClosedSeam =
          pts.length >= 3 &&
          Math.hypot(pts[0][0] - pts[lastIdx][0], pts[0][1] - pts[lastIdx][1]) <= 0.05;
        const limit = isClosedSeam ? lastIdx : pts.length;
        for (let vi = 0; vi < limit; vi++) {
          const d = Math.hypot(wx - pts[vi][0], wy - pts[vi][1]);
          if (d <= tolWorld && (!best || d < best.dist)) {
            best = {
              key: `${layer.id}::${pi}::${vi}`,
              layerId: layer.id,
              pathIndex: pi,
              vertexIndex: vi,
              dist: d,
            };
          }
        }
      }
    }
    return best;
  };

  const resolveSnappedMeasurePoint = (
    wx: number,
    wy: number,
    shiftKey: boolean,
    anchor: [number, number] | null
  ): { pt: [number, number]; snap: SnapPoint | null } => {
    const el = canvasRef.current;
    const rect = el?.getBoundingClientRect();
    const { scale } = getScaleAndOrigin(rect?.width ?? 600, rect?.height ?? 400);
    const snapTol = Math.max(12 / Math.max(scale, 0.2), 0.9);
    const snap = findNearestSnapPoint(
      wx,
      wy,
      project.layers,
      stockMin,
      stockMax,
      snapTol
    );
    let px = snap ? snap.x : wx;
    let py = snap ? snap.y : wy;
    if (shiftKey && anchor && !snap) {
      const dx = px - anchor[0];
      const dy = py - anchor[1];
      const ang = Math.atan2(dy, dx);
      const snappedAng = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
      const r = Math.hypot(dx, dy);
      px = anchor[0] + Math.cos(snappedAng) * r;
      py = anchor[1] + Math.sin(snappedAng) * r;
    }
    return { pt: [px, py], snap };
  };

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setCtxMenu(null);
    setToolPopover(null);
    setIsDraggingCanvas(true);
    if (e.button === 1 || e.button === 2) {
      e.preventDefault();
      if (e.button === 2) {
        rightDownPosRef.current = { x: e.clientX, y: e.clientY };
      }
      dragRef.current = {
        mode: "pan",
        startX: e.clientX,
        startY: e.clientY,
        originWorldX: 0,
        originWorldY: 0,
        startPan: [...pan],
        opId: "",
        layerId: "",
        moveKeys: [],
        undoRecorded: false,
        startOpCenter: [0, 0],
      };
      return;
    }
    if (e.button === 0) {
      const [wx, wy] = screenToWorld(e.clientX, e.clientY);

      if (toolMode === "measure") {
        setIsDraggingCanvas(false);
        const { pt, snap } = resolveSnappedMeasurePoint(
          wx,
          wy,
          e.shiftKey,
          measureStart && !measureLocked ? measureStart : null
        );
        setActiveSnap(snap);
        if (!measureStart || measureLocked) {
          setMeasureStart(pt);
          setMeasureEnd(pt);
          setMeasureLocked(false);
        } else {
          setMeasureEnd(pt);
          setMeasureLocked(true);
        }
        return;
      }

      if (toolMode === "pan") {
        dragRef.current = {
          mode: "pan",
          startX: e.clientX,
          startY: e.clientY,
          originWorldX: 0,
          originWorldY: 0,
          startPan: [...pan],
          opId: "",
          layerId: "",
          moveKeys: [],
          undoRecorded: false,
          startOpCenter: [0, 0],
        };
        return;
      }

      if (toolMode === "vertex") {
        const hitV = hitTestVertex(wx, wy);
        if (hitV) {
          let nextVKeys: string[];
          if (e.shiftKey) {
            nextVKeys = selectedVertexSet.has(hitV.key)
              ? selectedVertexKeys.filter((k) => k !== hitV.key)
              : [...selectedVertexKeys, hitV.key];
            setSelectedVertexKeys(nextVKeys);
          } else if (!selectedVertexSet.has(hitV.key)) {
            nextVKeys = [hitV.key];
            setSelectedVertexKeys(nextVKeys);
          } else {
            nextVKeys = selectedVertexKeys;
          }
          if (nextVKeys.length > 0 && onTranslateSelectedVertices) {
            dragRef.current = {
              mode: "move-vertices",
              startX: wx,
              startY: wy,
              originWorldX: wx,
              originWorldY: wy,
              startPan: [...pan],
              opId: "",
              layerId: hitV.layerId,
              moveKeys: nextVKeys,
              undoRecorded: false,
              startOpCenter: [wx, wy],
            };
          }
          return;
        }
        // Drag on empty space in Vertex mode -> Marquee box-select vertices!
        const el = canvasRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          setMarquee({ x0: sx, y0: sy, x1: sx, y1: sy, addMode: e.shiftKey });
          dragRef.current = {
            mode: "vertex-marquee",
            startX: sx,
            startY: sy,
            originWorldX: 0,
            originWorldY: 0,
            startPan: [...pan],
            opId: "",
            layerId: "",
            moveKeys: [],
            undoRecorded: false,
            startOpCenter: [0, 0],
            addMode: e.shiftKey,
          };
        }
        return;
      }

      if (toolMode === "move") {
        const hitPath = hitTestSinglePath(wx, wy);
        let moveKeys = selectedPathKeys;
        if (hitPath && !selectedKeySet.has(hitPath.key)) {
          onSelectLayer(hitPath.layerId);
          moveKeys = expandKeysWithGroups([hitPath.key]);
          onChangeSelectedPaths(moveKeys);
        } else if (moveKeys.length === 0) {
          moveKeys = getMovableKeys();
        }
        if (moveKeys.length > 0 && onTranslateSelectedPaths) {
          setDragDelta({ dx: 0, dy: 0 });
          dragRef.current = {
            mode: "move-selected",
            startX: wx,
            startY: wy,
            originWorldX: wx,
            originWorldY: wy,
            startPan: [...pan],
            opId: "",
            layerId: hitPath?.layerId ?? selectedLayerId,
            moveKeys,
            undoRecorded: false,
            startOpCenter: [wx, wy],
          };
        }
        return;
      }

      const hitPath = hitTestSinglePath(wx, wy);

      if (hitPath) {
        onSelectLayer(hitPath.layerId);
        const hitUnit = expandKeysWithGroups([hitPath.key]);
        let nextKeys: string[];
        if (e.shiftKey) {
          const hitUnitSet = new Set(hitUnit);
          nextKeys = selectedKeySet.has(hitPath.key)
            ? selectedPathKeys.filter((k) => !hitUnitSet.has(k))
            : Array.from(new Set([...selectedPathKeys, ...hitUnit]));
          onChangeSelectedPaths(nextKeys);
        } else if (!selectedKeySet.has(hitPath.key)) {
          nextKeys = hitUnit;
          onChangeSelectedPaths(nextKeys);
        } else {
          nextKeys = selectedPathKeys;
        }

        if (!hitPath.locked && nextKeys.length > 0 && onTranslateSelectedPaths) {
          dragRef.current = {
            mode: "move-selected",
            startX: wx,
            startY: wy,
            originWorldX: wx,
            originWorldY: wy,
            startPan: [...pan],
            opId: "",
            layerId: hitPath.layerId,
            moveKeys: nextKeys,
            undoRecorded: false,
            startOpCenter: [wx, wy],
          };
        }
        return;
      }

      // Left-drag on empty space in Select mode -> AutoCAD Window / Crossing Marquee Box!
      const el = canvasRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        setMarquee({ x0: sx, y0: sy, x1: sx, y1: sy, addMode: e.shiftKey });
        dragRef.current = {
          mode: "marquee",
          startX: sx,
          startY: sy,
          originWorldX: 0,
          originWorldY: 0,
          startPan: [...pan],
          opId: "",
          layerId: "",
          moveKeys: [],
          undoRecorded: false,
          startOpCenter: [0, 0],
          addMode: e.shiftKey,
        };
      }
    }
  };

  const onMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const [wx, wy] = screenToWorld(e.clientX, e.clientY);
    setCursorWorld([wx, wy]);

    const d = dragRef.current;
    if (toolMode === "measure" && d.mode === null) {
      const { pt, snap } = resolveSnappedMeasurePoint(
        wx,
        wy,
        e.shiftKey,
        measureStart && !measureLocked ? measureStart : null
      );
      setActiveSnap(snap);
      if (measureStart && !measureLocked) {
        setMeasureEnd(pt);
        setHoverMeasure(null);
        setQuickMeasure(null);
      } else {
        const el = canvasRef.current;
        const rect = el?.getBoundingClientRect();
        const { scale } = getScaleAndOrigin(rect?.width ?? 600, rect?.height ?? 400);
        const tol = Math.max(8 / Math.max(scale, 0.2), 0.7);
        setHoverMeasure(inspectPathAtPoint(wx, wy, project.layers, tol));
        setQuickMeasure(
          computeAutoCadQuickMeasure(wx, wy, project.layers, stockMin, stockMax, tol)
        );
      }
      return;
    }

    if (d.mode === null && toolMode === "select") {
      setHoverOnPath(Boolean(hitTestSinglePath(wx, wy)));
    } else if (d.mode === null && toolMode === "vertex") {
      setHoveredVertexKey(hitTestVertex(wx, wy)?.key ?? null);
    }
    if (d.mode === "pan") {
      setPan([
        d.startPan[0] + (e.clientX - d.startX),
        d.startPan[1] + (e.clientY - d.startY),
      ]);
    } else if (d.mode === "marquee" || d.mode === "vertex-marquee") {
      const el = canvasRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        setMarquee((prev) => (prev ? { ...prev, x1: sx, y1: sy } : null));
      }
    } else if (d.mode === "move-vertices" && onTranslateSelectedVertices) {
      let targetX = wx;
      let targetY = wy;
      if (e.shiftKey) {
        if (Math.abs(wx - d.originWorldX) >= Math.abs(wy - d.originWorldY)) {
          targetY = d.originWorldY;
        } else {
          targetX = d.originWorldX;
        }
      }
      const dx = targetX - d.startX;
      const dy = targetY - d.startY;
      if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
        const recordUndo = !d.undoRecorded;
        d.undoRecorded = true;
        d.startX = targetX;
        d.startY = targetY;
        setDragDelta({
          dx: targetX - d.originWorldX,
          dy: targetY - d.originWorldY,
        });
        onTranslateSelectedVertices(
          d.moveKeys.length > 0 ? d.moveKeys : selectedVertexKeys,
          dx,
          dy,
          recordUndo
        );
      }
    } else if (d.mode === "move-selected" && onTranslateSelectedPaths) {
      let targetX = wx;
      let targetY = wy;
      if (e.shiftKey) {
        if (Math.abs(wx - d.originWorldX) >= Math.abs(wy - d.originWorldY)) {
          targetY = d.originWorldY;
        } else {
          targetX = d.originWorldX;
        }
      }
      const dx = targetX - d.startX;
      const dy = targetY - d.startY;
      if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
        const recordUndo = !d.undoRecorded;
        d.undoRecorded = true;
        d.startX = targetX;
        d.startY = targetY;
        setDragDelta({
          dx: targetX - d.originWorldX,
          dy: targetY - d.originWorldY,
        });
        onTranslateSelectedPaths(
          d.moveKeys.length > 0 ? d.moveKeys : selectedPathKeys,
          dx,
          dy,
          recordUndo
        );
      }
    } else if (d.mode === "move-layer" && onTranslateLayerPaths) {
      const dx = wx - d.startX;
      const dy = wy - d.startY;
      if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
        d.startX = wx;
        d.startY = wy;
        onTranslateLayerPaths(d.layerId, dx, dy);
      }
    } else if (d.mode === "move-op") {
      const targetOp = project.operations.find((o) => o.id === d.opId);
      if (targetOp && targetOp.shape.kind === "polylines" && onTranslatePolylines) {
        const dx = wx - d.startX;
        const dy = wy - d.startY;
        if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
          d.startX = wx;
          d.startY = wy;
          onTranslatePolylines(d.opId, dx, dy);
        }
        return;
      }
      let nx = d.startOpCenter[0] + (wx - d.startX);
      let ny = d.startOpCenter[1] + (wy - d.startY);
      if (e.shiftKey) {
        nx = Math.round(nx * 2) / 2;
        ny = Math.round(ny * 2) / 2;
      } else {
        nx = Number(nx.toFixed(1));
        ny = Number(ny.toFixed(1));
      }
      onMoveOpCenter(d.opId, nx, ny);
    }
  };

  const onMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setIsDraggingCanvas(false);
    setDragDelta(null);
    // Finish Vertex Marquee Box Selection
    if (dragRef.current.mode === "vertex-marquee" && marquee) {
      const moved = Math.hypot(marquee.x1 - marquee.x0, marquee.y1 - marquee.y0);
      if (moved < 4) {
        if (!marquee.addMode) setSelectedVertexKeys([]);
      } else if (canvasRef.current) {
        const rect = canvasRef.current.getBoundingClientRect();
        const { scale, ox, oy } = getScaleAndOrigin(rect.width, rect.height);
        const wxA = (marquee.x0 - ox) / scale;
        const wxB = (marquee.x1 - ox) / scale;
        const wyA = (oy - marquee.y0) / scale;
        const wyB = (oy - marquee.y1) / scale;
        const minX = Math.min(wxA, wxB);
        const maxX = Math.max(wxA, wxB);
        const minY = Math.min(wyA, wyB);
        const maxY = Math.max(wyA, wyB);

        const found: string[] = marquee.addMode ? [...selectedVertexKeys] : [];
        const foundSet = new Set(found);
        for (const layer of project.layers) {
          if (!layer.visible || layer.locked) continue;
          for (let pi = 0; pi < layer.paths.length; pi++) {
            const pts = layer.paths[pi];
            if (pts.length === 0) continue;
            const lastIdx = pts.length - 1;
            const isClosedSeam =
              pts.length >= 3 &&
              Math.hypot(pts[0][0] - pts[lastIdx][0], pts[0][1] - pts[lastIdx][1]) <= 0.05;
            const limit = isClosedSeam ? lastIdx : pts.length;
            for (let vi = 0; vi < limit; vi++) {
              const [vx, vy] = pts[vi];
              if (vx >= minX && vx <= maxX && vy >= minY && vy <= maxY) {
                const vk = `${layer.id}::${pi}::${vi}`;
                if (!foundSet.has(vk)) {
                  foundSet.add(vk);
                  found.push(vk);
                }
              }
            }
          }
        }
        setSelectedVertexKeys(found);
      }
      setMarquee(null);
      dragRef.current.mode = null;
      return;
    }

    // Finish AutoCAD Window / Crossing Marquee Selection
    if (dragRef.current.mode === "marquee" && marquee) {
      const moved = Math.hypot(marquee.x1 - marquee.x0, marquee.y1 - marquee.y0);
      if (moved < 4) {
        // Plain click on empty space clears selection unless Shift held
        if (!marquee.addMode) {
          onChangeSelectedPaths([]);
        }
      } else if (canvasRef.current) {
        const rect = canvasRef.current.getBoundingClientRect();
        const { scale, ox, oy } = getScaleAndOrigin(rect.width, rect.height);
        const isCrossing = marquee.x1 < marquee.x0;
        const wxA = (marquee.x0 - ox) / scale;
        const wxB = (marquee.x1 - ox) / scale;
        const wyA = (oy - marquee.y0) / scale;
        const wyB = (oy - marquee.y1) / scale;
        const minX = Math.min(wxA, wxB);
        const maxX = Math.max(wxA, wxB);
        const minY = Math.min(wyA, wyB);
        const maxY = Math.max(wyA, wyB);

        const found: string[] = marquee.addMode ? [...selectedPathKeys] : [];
        const foundSet = new Set(found);
        for (const layer of project.layers) {
          if (!layer.visible) continue;
          for (let pi = 0; pi < layer.paths.length; pi++) {
            const pts = layer.paths[pi];
            const hit = isCrossing
              ? doesPathIntersectRect(pts, minX, minY, maxX, maxY)
              : isPathInsideRect(pts, minX, minY, maxX, maxY);
            if (hit) {
              const k = makePathKey(layer.id, pi);
              if (!foundSet.has(k)) {
                foundSet.add(k);
                found.push(k);
              }
            }
          }
        }
        onChangeSelectedPaths(expandKeysWithGroups(found));
      }
      setMarquee(null);
      dragRef.current.mode = null;
      return;
    }

    if (e.button === 2 && rightDownPosRef.current) {
      const moved = Math.hypot(
        e.clientX - rightDownPosRef.current.x,
        e.clientY - rightDownPosRef.current.y
      );
      rightDownPosRef.current = null;
      if (moved < 5) {
        if (toolMode === "measure" && (measureStart || measureEnd)) {
          setMeasureStart(null);
          setMeasureEnd(null);
          setMeasureLocked(false);
          dragRef.current.mode = null;
          return;
        }
        if (wrapRef.current) {
          const [wx, wy] = screenToWorld(e.clientX, e.clientY);
          const hitOp = hitTestOp(wx, wy);
          const hitLayer = hitTestLayer(wx, wy);
          const rect = wrapRef.current.getBoundingClientRect();
          const mx = Math.min(e.clientX - rect.left, Math.max(rect.width - 196, 8));
          const my = Math.min(e.clientY - rect.top, Math.max(rect.height - 220, 8));
          if (hitLayer) {
            onSelectLayer(hitLayer.id);
            setCtxMenu({ x: mx, y: my, layerId: hitLayer.id, opId: hitOp?.id });
          } else if (hitOp) {
            onSelectOp(hitOp.id);
            setCtxMenu({ x: mx, y: my, opId: hitOp.id });
          }
        }
      }
    }
    dragRef.current.mode = null;
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    setZoom((z) => Math.min(Math.max(z * factor, 0.2), 16));
  };

  const activeCanvasCursor =
    toolMode === "pan"
      ? isDraggingCanvas
        ? "grabbing"
        : "grab"
      : toolMode === "move"
      ? "move"
      : toolMode === "measure"
      ? "crosshair"
      : toolMode === "vertex"
      ? hoveredVertexKey
        ? "move"
        : "crosshair"
      : hoverOnPath
      ? "pointer"
      : "default";

  const commitNudgeStep = (raw: string) => {
    const v = parseFloat(raw);
    if (Number.isFinite(v) && v > 0) {
      const clamped = Math.min(Math.max(v, 0.01), 1000);
      setNudgeStepMm(clamped);
      setNudgeDraft(String(clamped));
    } else {
      setNudgeDraft(String(nudgeStepMm));
    }
  };

  const applyExactOffset = () => {
    const dx = parseFloat(moveDxDraft);
    const dy = parseFloat(moveDyDraft);
    const keys = getMovableKeys();
    if (keys.length === 0 || !onTranslateSelectedPaths) return;
    const vx = Number.isFinite(dx) ? dx : 0;
    const vy = Number.isFinite(dy) ? dy : 0;
    if (vx === 0 && vy === 0) return;
    onTranslateSelectedPaths(keys, vx, vy, true);
  };

  return (
    <div className="cam-canvas-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className="cam-canvas-2d"
        style={{ cursor: activeCanvasCursor }}
        onContextMenu={(e) => e.preventDefault()}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={onMouseUp}
        onMouseLeave={() => {
          dragRef.current.mode = null;
          setIsDraggingCanvas(false);
          setDragDelta(null);
          setHoverOnPath(false);
          setActiveSnap(null);
          setHoverMeasure(null);
          setQuickMeasure(null);
          setCursorWorld(null);
        }}
        onWheel={onWheel}
      />

      <div className="cam-canvas-hud" title={t("cam.canvas.hint")}>
        {toolMode === "vertex" && selectedVertexKeys.length > 0 ? (
          <span
            className="cam-hud-sel-badge"
            style={{
              background: "rgba(245, 158, 11, 0.16)",
              color: "#f59e0b",
              borderColor: "rgba(245, 158, 11, 0.45)",
            }}
          >
            {t("cam.sel.vertexCount", { count: selectedVertexKeys.length })}
          </span>
        ) : (
          selectedPathKeys.length > 0 && (
            <span className="cam-hud-sel-badge">
              {t("cam.sel.count", { count: selectedPathKeys.length })}
            </span>
          )
        )}
        <span className="cam-hud-coord">
          {cursorWorld
            ? `X ${cursorWorld[0].toFixed(1)} · Y ${cursorWorld[1].toFixed(1)} mm`
            : `X 0.0 · Y 0.0 mm`}
        </span>
        {(selectedPathKeys.length > 0 || toolMode === "move" || toolMode === "vertex") && (
          <label
            className="cam-hud-nudge"
            title={t("cam.move.nudgeHint")}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <span>{t("cam.move.nudgeStep")}</span>
            <input
              type="text"
              inputMode="decimal"
              className="cam-hud-nudge-input"
              value={nudgeDraft}
              onChange={(e) => setNudgeDraft(e.target.value)}
              onBlur={() => commitNudgeStep(nudgeDraft)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  commitNudgeStep(nudgeDraft);
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
            <span>mm</span>
          </label>
        )}
        <button
          type="button"
          className="sh-btn ghost icon-only"
          style={{ width: 22, height: 22 }}
          title={t("cam.canvas.resetFit")}
          onClick={() => {
            setZoom(1.0);
            setPan([0, 0]);
          }}
        >
          <Maximize2 size={12} />
        </button>
      </div>

      {/* Left Floating 2D CAD Edit Toolbar (Select / Move / Pan / Measure · Transform · Align · Array · Closure · Undo) */}
      <div
        className="cam-2d-toolrail"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className={`cam-rail-btn ${toolMode === "select" ? "active" : ""}`}
          data-tip={t("cam.tool.selectTip")}
          aria-label={t("cam.tool.selectTip")}
          onClick={() => {
            setToolMode("select");
            setToolPopover(null);
          }}
        >
          <MousePointer2 size={14} />
        </button>

        {/* Vertex Edit Tool (A) */}
        <button
          type="button"
          className={`cam-rail-btn ${toolMode === "vertex" ? "active" : ""}`}
          data-tip={t("cam.tool.vertexTip")}
          aria-label={t("cam.tool.vertexTip")}
          onClick={() => {
            setToolMode("vertex");
            setToolPopover(null);
          }}
        >
          <Waypoints size={14} />
        </button>

        {/* Move Tool + Exact Offset & Keyboard Step Popover */}
        <div className="cam-rail-anchor">
          <button
            type="button"
            className={`cam-rail-btn ${toolMode === "move" ? "active" : ""} ${
              toolPopover === "move" ? "popover-open" : ""
            }`}
            data-tip={t("cam.tool.moveTip")}
            aria-label={t("cam.tool.moveTip")}
            onClick={() => {
              if (toolMode === "move") {
                setToolPopover((p) => (p === "move" ? null : "move"));
              } else {
                setToolMode("move");
                setToolPopover("move");
              }
            }}
          >
            <Move size={14} />
          </button>
          {toolPopover === "move" && (
            <div className="cam-rail-popover" style={{ width: 204 }}>
              <div className="cam-rail-pop-title">{t("cam.move.title")}</div>
              <div className="cam-array-fields" style={{ gridTemplateColumns: "1fr" }}>
                <label className="cam-array-field">
                  <span>{t("cam.move.nudgeStep")} (mm)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={nudgeDraft}
                    onChange={(e) => setNudgeDraft(e.target.value)}
                    onBlur={() => commitNudgeStep(nudgeDraft)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitNudgeStep(nudgeDraft);
                    }}
                  />
                </label>
              </div>
              <div className="cam-nudge-presets">
                {[0.1, 0.5, 1, 5, 10].map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`cam-nudge-preset-btn ${nudgeStepMm === v ? "active" : ""}`}
                    onClick={() => {
                      setNudgeStepMm(v);
                      setNudgeDraft(String(v));
                    }}
                  >
                    {v}
                  </button>
                ))}
              </div>
              <div
                style={{
                  fontSize: 10,
                  color: "var(--muted-foreground)",
                  marginTop: 4,
                  lineHeight: 1.3,
                }}
              >
                {t("cam.move.nudgeHint")}
              </div>
              <div className="section-divider" style={{ margin: "6px 0" }} />
              <div className="cam-array-fields">
                <label className="cam-array-field">
                  <span>ΔX (mm)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={moveDxDraft}
                    onChange={(e) => setMoveDxDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") applyExactOffset();
                    }}
                  />
                </label>
                <label className="cam-array-field">
                  <span>ΔY (mm)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={moveDyDraft}
                    onChange={(e) => setMoveDyDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") applyExactOffset();
                    }}
                  />
                </label>
              </div>
              <button
                type="button"
                className="sh-btn primary"
                style={{
                  width: "100%",
                  justifyContent: "center",
                  marginTop: 6,
                  height: 25,
                  fontSize: 11.5,
                }}
                onClick={applyExactOffset}
              >
                {t("cam.move.apply")}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          className={`cam-rail-btn ${toolMode === "pan" ? "active" : ""}`}
          data-tip={t("cam.tool.panTip")}
          aria-label={t("cam.tool.panTip")}
          onClick={() => {
            setToolMode("pan");
            setToolPopover(null);
          }}
        >
          <Hand size={14} />
        </button>

        <button
          type="button"
          className={`cam-rail-btn ${toolMode === "measure" ? "active" : ""}`}
          data-tip={t("cam.tool.measureTip")}
          aria-label={t("cam.tool.measureTip")}
          onClick={() => {
            setToolPopover(null);
            if (toolMode === "measure") {
              setToolMode("select");
              setActiveSnap(null);
              setHoverMeasure(null);
            } else {
              setToolMode("measure");
            }
          }}
        >
          <Ruler size={14} />
        </button>

        {project.layers.length > 0 && (
          <>
            <div className="cam-rail-sep" />

            <button
              type="button"
              className="cam-rail-btn"
              data-tip={t("cam.tf.center")}
              aria-label={t("cam.tf.center")}
              onClick={() => onTransformSelectedLayer?.("center")}
            >
              <Crosshair size={14} />
            </button>
          <button
            type="button"
            className="cam-rail-btn"
            data-tip={t("cam.tf.rotate90")}
            aria-label={t("cam.tf.rotate90")}
            onClick={() => onTransformSelectedLayer?.("rotate90")}
          >
            <RotateCw size={14} />
          </button>
          <button
            type="button"
            className="cam-rail-btn"
            data-tip={t("cam.tf.mirrorX")}
            aria-label={t("cam.tf.mirrorX")}
            onClick={() => onTransformSelectedLayer?.("mirrorX")}
          >
            <FlipHorizontal2 size={14} />
          </button>
          <button
            type="button"
            className="cam-rail-btn"
            data-tip={t("cam.tf.mirrorY")}
            aria-label={t("cam.tf.mirrorY")}
            onClick={() => onTransformSelectedLayer?.("mirrorY")}
          >
            <FlipVertical2 size={14} />
          </button>
          <button
            type="button"
            className="cam-rail-btn"
            data-tip={t("cam.edit.scaleUp")}
            aria-label={t("cam.edit.scaleUp")}
            onClick={() => onTransformSelectedLayer?.("scaleUp")}
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="cam-rail-btn"
            data-tip={t("cam.edit.scaleDown")}
            aria-label={t("cam.edit.scaleDown")}
            onClick={() => onTransformSelectedLayer?.("scaleDown")}
          >
            <ZoomOut size={14} />
          </button>

          <div className="cam-rail-sep" />

          {/* Align & Distribute Popover Trigger */}
          <div className="cam-rail-anchor">
            <button
              type="button"
              className={`cam-rail-btn ${toolPopover === "align" ? "active popover-open" : ""}`}
              data-tip={t("cam.edit.alignTitle")}
              aria-label={t("cam.edit.alignTitle")}
              onClick={() =>
                setToolPopover((p) => (p === "align" ? null : "align"))
              }
            >
              <AlignHorizontalJustifyCenter size={14} />
            </button>
            {toolPopover === "align" && (
              <div className="cam-rail-popover" style={{ width: 124 }}>
                <div className="cam-rail-pop-title">{t("cam.edit.alignTitle")}</div>
                <div className="cam-align-grid">
                  {(
                    [
                      { id: "left", label: t("cam.align.left"), icon: <AlignStartVertical size={14} /> },
                      { id: "centerX", label: t("cam.align.centerX"), icon: <AlignCenterVertical size={14} /> },
                      { id: "right", label: t("cam.align.right"), icon: <AlignEndVertical size={14} /> },
                      { id: "top", label: t("cam.align.top"), icon: <AlignStartHorizontal size={14} /> },
                      { id: "centerY", label: t("cam.align.centerY"), icon: <AlignCenterHorizontal size={14} /> },
                      { id: "bottom", label: t("cam.align.bottom"), icon: <AlignEndHorizontal size={14} /> },
                    ] as { id: AlignMode; label: string; icon: React.ReactNode }[]
                  ).map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      className="cam-pop-icon-btn"
                      data-tip={a.label}
                      aria-label={a.label}
                      onClick={() => onAlignSelectedLayer?.(a.id)}
                    >
                      {a.icon}
                    </button>
                  ))}
                </div>
                <div className="section-divider" style={{ margin: "6px 0" }} />
                <div className="cam-rail-pop-title">{t("cam.edit.distributeTitle")}</div>
                <div className="cam-dist-grid">
                  <button
                    type="button"
                    className="cam-pop-icon-btn"
                    data-tip={t("cam.dist.x")}
                    aria-label={t("cam.dist.x")}
                    onClick={() => onDistributeSelectedLayer?.("x")}
                  >
                    <AlignHorizontalSpaceAround size={14} />
                  </button>
                  <button
                    type="button"
                    className="cam-pop-icon-btn"
                    data-tip={t("cam.dist.y")}
                    aria-label={t("cam.dist.y")}
                    onClick={() => onDistributeSelectedLayer?.("y")}
                  >
                    <AlignVerticalSpaceAround size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 2D Rectangular Array Popover Trigger */}
          <div className="cam-rail-anchor">
            <button
              type="button"
              className={`cam-rail-btn ${toolPopover === "array" ? "active popover-open" : ""}`}
              data-tip={t("cam.edit.arrayTitle")}
              aria-label={t("cam.edit.arrayTitle")}
              onClick={() =>
                setToolPopover((p) => (p === "array" ? null : "array"))
              }
            >
              <LayoutGrid size={14} />
            </button>
            {toolPopover === "array" && (
              <div className="cam-rail-popover" style={{ width: 196 }}>
                <div className="cam-rail-pop-title">{t("cam.edit.arrayTitle")}</div>
                <div className="cam-array-fields">
                  <label className="cam-array-field">
                    <span>{t("cam.shape.cols")}</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={arrayCols}
                      onChange={(e) => setArrayCols(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    />
                  </label>
                  <label className="cam-array-field">
                    <span>{t("cam.shape.rows")}</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={arrayRows}
                      onChange={(e) => setArrayRows(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    />
                  </label>
                  <label className="cam-array-field">
                    <span>{t("cam.array.gapX")}</span>
                    <input
                      type="number"
                      step={1}
                      value={arrayGapX}
                      onChange={(e) => setArrayGapX(parseFloat(e.target.value) || 0)}
                    />
                  </label>
                  <label className="cam-array-field">
                    <span>{t("cam.array.gapY")}</span>
                    <input
                      type="number"
                      step={1}
                      value={arrayGapY}
                      onChange={(e) => setArrayGapY(parseFloat(e.target.value) || 0)}
                    />
                  </label>
                </div>
                <button
                  type="button"
                  className="sh-btn primary"
                  style={{ width: "100%", justifyContent: "center", marginTop: 6, height: 26, fontSize: 11.5 }}
                  onClick={() => {
                    onArraySelectedLayer?.(arrayCols, arrayRows, arrayGapX, arrayGapY);
                    setToolPopover(null);
                  }}
                >
                  {t("cam.array.apply")}
                </button>
              </div>
            )}
          </div>

          <div className="cam-rail-sep" />

          {/* Group & Ungroup CAD Contours */}
          <button
            type="button"
            className="cam-rail-btn"
            disabled={selectedPathKeys.length < 2}
            data-tip={t("cam.group.groupTip")}
            aria-label={t("cam.group.groupTip")}
            onClick={() => onGroupSelectedPaths?.(selectedPathKeys)}
          >
            <Group size={14} />
          </button>
          <button
            type="button"
            className={`cam-rail-btn ${hasGroupedSelection ? "active" : ""}`}
            disabled={!hasGroupedSelection}
            data-tip={t("cam.group.ungroupTip")}
            aria-label={t("cam.group.ungroupTip")}
            onClick={() => onUngroupSelectedPaths?.(selectedPathKeys)}
          >
            <Ungroup size={14} />
          </button>

          <div className="cam-rail-sep" />

          {/* Open-Path Closure Check Toggle */}
          <button
            type="button"
            className={`cam-rail-btn ${showClosureCheck ? "active warn" : ""}`}
            data-tip={t("cam.closure.checkTip")}
            aria-label={t("cam.closure.checkTip")}
            onClick={() => setShowClosureCheck((v) => !v)}
          >
            {showClosureCheck && openIssues.length === 0 ? (
              <CheckCircle2 size={14} />
            ) : (
              <AlertTriangle size={14} />
            )}
          </button>

          {/* One-Click Remove Duplicate Overlapping Lines (Overkill) */}
          <button
            type="button"
            className="cam-rail-btn"
            data-tip={t("cam.overkill.tip")}
            aria-label={t("cam.overkill.tip")}
            onClick={() => onRemoveDuplicates?.()}
          >
            <CopyMinus size={14} />
          </button>

          {/* Undo last 2D edit */}
          <button
            type="button"
            className="cam-rail-btn"
            disabled={!canUndo}
            data-tip={t("cam.edit.undo")}
            aria-label={t("cam.edit.undo")}
            onClick={() => onUndo?.()}
          >
            <Undo2 size={14} />
          </button>
          </>
        )}
      </div>

      {/* Top-Center Precision Bounds Bar (X / Y / W / H + Aspect Lock) when contours are selected */}
      {selectedBounds && toolMode !== "measure" && onSetSelectedBounds && (
        <div
          className="cam-bounds-bar"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <label className="cam-bounds-field">
            <span>X</span>
            <input
              type="text"
              inputMode="decimal"
              className="cam-bounds-input"
              value={boundsDraft.x}
              onChange={(e) => setBoundsDraft((b) => ({ ...b, x: e.target.value }))}
              onBlur={() => {
                const v = parseFloat(boundsDraft.x);
                if (Number.isFinite(v) && Math.abs(v - selectedBounds.x) > 0.005) {
                  onSetSelectedBounds(selectedPathKeys, { x: v });
                } else {
                  setBoundsDraft((b) => ({ ...b, x: selectedBounds.x.toFixed(2) }));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
            />
          </label>
          <label className="cam-bounds-field">
            <span>Y</span>
            <input
              type="text"
              inputMode="decimal"
              className="cam-bounds-input"
              value={boundsDraft.y}
              onChange={(e) => setBoundsDraft((b) => ({ ...b, y: e.target.value }))}
              onBlur={() => {
                const v = parseFloat(boundsDraft.y);
                if (Number.isFinite(v) && Math.abs(v - selectedBounds.y) > 0.005) {
                  onSetSelectedBounds(selectedPathKeys, { y: v });
                } else {
                  setBoundsDraft((b) => ({ ...b, y: selectedBounds.y.toFixed(2) }));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
            />
          </label>
          <label className="cam-bounds-field">
            <span>W</span>
            <input
              type="text"
              inputMode="decimal"
              className="cam-bounds-input"
              value={boundsDraft.w}
              onChange={(e) => setBoundsDraft((b) => ({ ...b, w: e.target.value }))}
              onBlur={() => {
                const v = parseFloat(boundsDraft.w);
                if (Number.isFinite(v) && v > 0.05 && Math.abs(v - selectedBounds.w) > 0.005) {
                  if (lockAspect && selectedBounds.w > 0.05 && selectedBounds.h > 0.05) {
                    const ratio = v / selectedBounds.w;
                    onSetSelectedBounds(selectedPathKeys, {
                      w: v,
                      h: Number((selectedBounds.h * ratio).toFixed(3)),
                    });
                  } else {
                    onSetSelectedBounds(selectedPathKeys, { w: v });
                  }
                } else {
                  setBoundsDraft((b) => ({ ...b, w: selectedBounds.w.toFixed(2) }));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
            />
          </label>
          <button
            type="button"
            className={`sh-btn ghost icon-only ${lockAspect ? "active" : ""}`}
            style={{ width: 20, height: 20, color: lockAspect ? "#0ea5e9" : undefined }}
            title={t("cam.bounds.lockAspect")}
            onClick={() => setLockAspect((v) => !v)}
          >
            {lockAspect ? <Link2 size={11} /> : <Unlink2 size={11} />}
          </button>
          <label className="cam-bounds-field">
            <span>H</span>
            <input
              type="text"
              inputMode="decimal"
              className="cam-bounds-input"
              value={boundsDraft.h}
              onChange={(e) => setBoundsDraft((b) => ({ ...b, h: e.target.value }))}
              onBlur={() => {
                const v = parseFloat(boundsDraft.h);
                if (Number.isFinite(v) && v > 0.05 && Math.abs(v - selectedBounds.h) > 0.005) {
                  if (lockAspect && selectedBounds.w > 0.05 && selectedBounds.h > 0.05) {
                    const ratio = v / selectedBounds.h;
                    onSetSelectedBounds(selectedPathKeys, {
                      w: Number((selectedBounds.w * ratio).toFixed(3)),
                      h: v,
                    });
                  } else {
                    onSetSelectedBounds(selectedPathKeys, { h: v });
                  }
                } else {
                  setBoundsDraft((b) => ({ ...b, h: selectedBounds.h.toFixed(2) }));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
            />
          </label>
          <span>mm</span>
        </div>
      )}

      {/* Top-Right CAD Quick Measure Readout Pill */}
      {toolMode === "measure" && (
        <div
          className="cam-measure-pill"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <Ruler size={13} color="#f59e0b" />
          {measureStart && measureEnd ? (
            (() => {
              const dx = measureEnd[0] - measureStart[0];
              const dy = measureEnd[1] - measureStart[1];
              const dist = Math.hypot(dx, dy);
              const ang = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
              return (
                <>
                  <span className="cam-measure-pill-val">L {dist.toFixed(2)} mm</span>
                  <span className="cam-measure-pill-sub">
                    ΔX {Math.abs(dx).toFixed(2)} · ΔY {Math.abs(dy).toFixed(2)} · ∠ {ang.toFixed(1)}°
                  </span>
                  <button
                    type="button"
                    className="sh-btn ghost icon-only"
                    style={{ width: 20, height: 20 }}
                    title={t("cam.measure.clear")}
                    onClick={() => {
                      setMeasureStart(null);
                      setMeasureEnd(null);
                      setMeasureLocked(false);
                    }}
                  >
                    <X size={12} />
                  </button>
                </>
              );
            })()
          ) : quickMeasure?.arcInfo ? (
            <>
              <span className="cam-measure-pill-val" style={{ color: "#38bdf8" }}>
                R {quickMeasure.arcInfo.radius.toFixed(2)} mm
              </span>
              <span className="cam-measure-pill-sub">
                {quickMeasure.arcInfo.isFullCircle
                  ? `Ø ${(quickMeasure.arcInfo.radius * 2).toFixed(2)} mm · ${t("cam.measure.perim")} ${quickMeasure.arcInfo.arcLen.toFixed(2)}`
                  : `${quickMeasure.arcInfo.sweepDeg.toFixed(1)}° (${quickMeasure.arcInfo.sweepRad.toFixed(3)} rad) · ${t("cam.measure.arcLen")} ${quickMeasure.arcInfo.arcLen.toFixed(2)} mm`}
              </span>
            </>
          ) : quickMeasure && (quickMeasure.hSpan || quickMeasure.vSpan || quickMeasure.perpSpan) ? (
            <>
              {quickMeasure.hSpan && (
                <span className="cam-measure-pill-val">
                  ↔ {quickMeasure.hSpan.dist.toFixed(2)} mm
                </span>
              )}
              {quickMeasure.vSpan && (
                <span className="cam-measure-pill-val">
                  ↕ {quickMeasure.vSpan.dist.toFixed(2)} mm
                </span>
              )}
              {quickMeasure.perpSpan && (
                <span className="cam-measure-pill-val" style={{ color: "#38bdf8" }}>
                  ⊥ {quickMeasure.perpSpan.dist.toFixed(2)} mm
                </span>
              )}
            </>
          ) : (
            <span className="cam-measure-pill-sub">{t("cam.measure.hint")}</span>
          )}
        </div>
      )}

      {/* Top-Right Open-Path Closure Status Pill + One-Click Auto-Close */}
      {showClosureCheck && project.layers.length > 0 && (
        <div
          className={`cam-closure-pill ${openIssues.length > 0 ? "has-issues" : "all-closed"}`}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {openIssues.length > 0 ? (
            <>
              <AlertTriangle size={13} />
              <span>{t("cam.closure.found", { count: openIssues.length })}</span>
              <button
                type="button"
                className="sh-btn primary cam-closure-fix-btn"
                onClick={() => onAutoCloseOpenPaths?.()}
              >
                {t("cam.closure.autoClose")}
              </button>
            </>
          ) : (
            <>
              <CheckCircle2 size={13} />
              <span>{t("cam.closure.allClosed")}</span>
            </>
          )}
        </div>
      )}

      {/* Empty Canvas Prompt when no DWG/DXF has been imported yet */}
      {project.layers.length === 0 && project.operations.length === 0 && (
        <div className="cam-canvas-empty-overlay">
          {t("cam.vector.emptyHint")}
        </div>
      )}

      {/* Right-Click Context Menu for CAD Layers & Shapes */}
      {ctxMenu && (() => {
        const op = ctxMenu.opId
          ? project.operations.find((o) => o.id === ctxMenu.opId)
          : undefined;
        const srcLayer = ctxMenu.layerId
          ? project.layers.find((l) => l.id === ctxMenu.layerId)
          : undefined;
        if (!op && !srcLayer) return null;
        const title = op ? op.name : srcLayer?.name ?? "";
        const curLayerId = op ? op.layer_id : srcLayer?.id ?? "";
        return (
          <div
            className="cam-ctx-menu"
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="cam-ctx-header">{title}</div>
            {(selectedPathKeys.length >= 2 || hasGroupedSelection) && (
              <>
                {selectedPathKeys.length >= 2 && (
                  <button
                    type="button"
                    className="cam-ctx-item"
                    onClick={() => {
                      onGroupSelectedPaths?.(selectedPathKeys);
                      setCtxMenu(null);
                    }}
                  >
                    <Group size={12} />
                    <span>{t("cam.group.ctxGroup")}</span>
                  </button>
                )}
                {hasGroupedSelection && (
                  <button
                    type="button"
                    className="cam-ctx-item"
                    onClick={() => {
                      onUngroupSelectedPaths?.(selectedPathKeys);
                      setCtxMenu(null);
                    }}
                  >
                    <Ungroup size={12} />
                    <span>{t("cam.group.ctxUngroup")}</span>
                  </button>
                )}
                <div className="section-divider" style={{ margin: "4px 0" }} />
              </>
            )}
            <div className="cam-ctx-section-label">
              <Layers size={11} />
              <span>{t("cam.ctx.moveToLayer")}</span>
            </div>
            <div className="cam-ctx-layer-list">
              {project.layers.map((layer) => {
                const isCur = curLayerId === layer.id;
                return (
                  <button
                    key={layer.id}
                    type="button"
                    className={`cam-ctx-item ${isCur ? "active" : ""}`}
                    onClick={() => {
                      if (selectedPathKeys.length > 0 && onMoveSelectedPathsToLayer) {
                        onMoveSelectedPathsToLayer(selectedPathKeys, layer.id);
                      } else if (op && onMoveOpToLayer) {
                        onMoveOpToLayer(op.id, layer.id);
                      } else if (srcLayer && srcLayer.id !== layer.id && onMoveLayerPathsToLayer) {
                        onMoveLayerPathsToLayer(srcLayer.id, layer.id);
                      }
                      setCtxMenu(null);
                    }}
                  >
                    <span
                      className="cam-ctx-dot"
                      style={{ backgroundColor: layer.color }}
                    />
                    <span className="cam-ctx-item-text">{layer.name}</span>
                    {isCur && <span className="cam-ctx-check">✓</span>}
                  </button>
                );
              })}
            </div>
            {op && (
              <>
                <div className="section-divider" style={{ margin: "4px 0" }} />
                {"center_x" in op.shape && (
                  <button
                    type="button"
                    className="cam-ctx-item"
                    onClick={() => {
                      onMoveOpCenter(op.id, 0, 0);
                      setCtxMenu(null);
                    }}
                  >
                    <Crosshair size={12} />
                    <span>{t("cam.ctx.centerOnStock")}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="cam-ctx-item"
                  onClick={() => {
                    onDuplicateOp?.(op.id);
                    setCtxMenu(null);
                  }}
                >
                  <Copy size={12} />
                  <span>{t("cam.op.duplicate")}</span>
                </button>
                <button
                  type="button"
                  className="cam-ctx-item danger"
                  onClick={() => {
                    onDeleteOp?.(op.id);
                    setCtxMenu(null);
                  }}
                >
                  <Trash2 size={12} />
                  <span>{t("cam.ctx.delete")}</span>
                </button>
              </>
            )}
          </div>
        );
      })()}
    </div>
  );
};
