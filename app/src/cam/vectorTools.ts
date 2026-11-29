import { CamLayer } from "./types";

export interface OpenPathIssue {
  layerId: string;
  layerName: string;
  pathIndex: number;
  start: [number, number];
  end: [number, number];
  gapMm: number;
}

const CLOSED_EPS = 0.05;

export function isPolylineClosed(pts: [number, number][], eps = CLOSED_EPS): boolean {
  if (pts.length < 3) return false;
  const first = pts[0];
  const last = pts[pts.length - 1];
  return Math.hypot(first[0] - last[0], first[1] - last[1]) <= eps;
}

/**
 * Inspect all visible CAD layers and return every open (unclosed) polyline with its gap endpoints.
 */
export function analyzeOpenPaths(layers: CamLayer[]): OpenPathIssue[] {
  const issues: OpenPathIssue[] = [];
  for (const layer of layers) {
    if (!layer.visible) continue;
    for (let pi = 0; pi < layer.paths.length; pi++) {
      const pts = layer.paths[pi];
      if (pts.length < 2) continue;
      const first = pts[0];
      const last = pts[pts.length - 1];
      const gap = Math.hypot(first[0] - last[0], first[1] - last[1]);
      if (pts.length < 3 || gap > CLOSED_EPS) {
        issues.push({
          layerId: layer.id,
          layerName: layer.name,
          pathIndex: pi,
          start: first,
          end: last,
          gapMm: Number(gap.toFixed(2)),
        });
      }
    }
  }
  return issues;
}

/**
 * Chain touching/near-touching separate segments (e.g. DXF LINEs) into continuous polylines,
 * then close every open contour so Pocket/Profile toolpaths work cleanly without gaps.
 */
export function autoCloseAndJoinPaths(
  inputPaths: [number, number][][],
  joinTolMm = 0.5
): { paths: [number, number][][]; joinedCount: number; closedCount: number } {
  const pool: [number, number][][] = inputPaths
    .filter((p) => p.length >= 2)
    .map((p) => p.map(([x, y]) => [x, y] as [number, number]));

  let joinedCount = 0;
  const chained: [number, number][][] = [];

  while (pool.length > 0) {
    let cur = pool.shift()!;
    let merged = true;

    while (merged && !isPolylineClosed(cur)) {
      merged = false;
      const curStart = cur[0];
      const curEnd = cur[cur.length - 1];

      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i];
        if (isPolylineClosed(cand)) continue;
        const cStart = cand[0];
        const cEnd = cand[cand.length - 1];

        if (Math.hypot(curEnd[0] - cStart[0], curEnd[1] - cStart[1]) <= joinTolMm) {
          cur = [...cur, ...cand.slice(1)];
          pool.splice(i, 1);
          joinedCount++;
          merged = true;
          break;
        }
        if (Math.hypot(curEnd[0] - cEnd[0], curEnd[1] - cEnd[1]) <= joinTolMm) {
          const rev = [...cand].reverse();
          cur = [...cur, ...rev.slice(1)];
          pool.splice(i, 1);
          joinedCount++;
          merged = true;
          break;
        }
        if (Math.hypot(curStart[0] - cEnd[0], curStart[1] - cEnd[1]) <= joinTolMm) {
          cur = [...cand, ...cur.slice(1)];
          pool.splice(i, 1);
          joinedCount++;
          merged = true;
          break;
        }
        if (Math.hypot(curStart[0] - cStart[0], curStart[1] - cStart[1]) <= joinTolMm) {
          const rev = [...cand].reverse();
          cur = [...rev, ...cur.slice(1)];
          pool.splice(i, 1);
          joinedCount++;
          merged = true;
          break;
        }
      }
    }

    chained.push(cur);
  }

  let closedCount = 0;
  const finalPaths = chained.map((pts) => {
    if (pts.length >= 3 && !isPolylineClosed(pts)) {
      closedCount++;
      return [...pts, [pts[0][0], pts[0][1]] as [number, number]];
    }
    return pts;
  });

  return { paths: finalPaths, joinedCount, closedCount };
}

export type LayerTransformAction =
  | "center"
  | "rotate90"
  | "mirrorX"
  | "mirrorY"
  | "scaleUp"
  | "scaleDown";

export function applyLayerTransform(
  paths: [number, number][][],
  action: LayerTransformAction,
  stockCenter: [number, number]
): [number, number][][] {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of paths) {
    for (const [x, y] of p) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return paths;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;

  const mapPt = (x: number, y: number): [number, number] => {
    switch (action) {
      case "center":
        return [x - cx + stockCenter[0], y - cy + stockCenter[1]];
      case "rotate90":
        return [cx + (y - cy), cy - (x - cx)];
      case "mirrorX":
        return [2 * cx - x, y];
      case "mirrorY":
        return [x, 2 * cy - y];
      case "scaleUp":
        return [cx + (x - cx) * 1.1, cy + (y - cy) * 1.1];
      case "scaleDown":
        return [cx + (x - cx) / 1.1, cy + (y - cy) / 1.1];
    }
  };

  return paths.map((p) =>
    p.map(([x, y]) => {
      const [nx, ny] = mapPt(x, y);
      return [Number(nx.toFixed(3)), Number(ny.toFixed(3))] as [number, number];
    })
  );
}

export type AlignMode = "left" | "centerX" | "right" | "top" | "centerY" | "bottom";

export function alignPathsToStock(
  paths: [number, number][][],
  mode: AlignMode,
  stockMin: [number, number, number],
  stockMax: [number, number, number],
  marginMm = 5
): [number, number][][] {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of paths) {
    for (const [x, y] of p) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return paths;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const stCx = (stockMin[0] + stockMax[0]) * 0.5;
  const stCy = (stockMin[1] + stockMax[1]) * 0.5;

  let dx = 0;
  let dy = 0;
  switch (mode) {
    case "left":
      dx = stockMin[0] + marginMm - minX;
      break;
    case "centerX":
      dx = stCx - cx;
      break;
    case "right":
      dx = stockMax[0] - marginMm - maxX;
      break;
    case "top":
      dy = stockMax[1] - marginMm - maxY;
      break;
    case "centerY":
      dy = stCy - cy;
      break;
    case "bottom":
      dy = stockMin[1] + marginMm - minY;
      break;
  }

  return paths.map((p) =>
    p.map(([x, y]) => [Number((x + dx).toFixed(3)), Number((y + dy).toFixed(3))])
  );
}

/**
 * Evenly distribute individual contours inside a layer along X or Y axis.
 */
export function distributeLayerPaths(
  paths: [number, number][][],
  axis: "x" | "y"
): [number, number][][] {
  if (paths.length < 3) return paths;
  const items = paths.map((pts, idx) => {
    let min = Infinity,
      max = -Infinity;
    for (const p of pts) {
      const v = axis === "x" ? p[0] : p[1];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return { idx, pts, min, max, size: Math.max(max - min, 0) };
  });

  items.sort((a, b) => a.min - b.min);
  const firstMin = items[0].min;
  const lastMax = items[items.length - 1].max;
  const totalItemSpan = items.reduce((acc, it) => acc + it.size, 0);
  const gap = (lastMax - firstMin - totalItemSpan) / (items.length - 1);

  const out: [number, number][][] = new Array(paths.length);
  let cursor = firstMin;
  for (const it of items) {
    const delta = cursor - it.min;
    out[it.idx] = it.pts.map(([x, y]) =>
      axis === "x"
        ? [Number((x + delta).toFixed(3)), y]
        : [x, Number((y + delta).toFixed(3))]
    );
    cursor += it.size + gap;
  }
  return out;
}

/**
 * Duplicate a layer's vector geometry into a cols x rows rectangular array with gapX / gapY spacing.
 */
export function arrayLayerPaths(
  paths: [number, number][][],
  cols: number,
  rows: number,
  gapX: number,
  gapY: number
): [number, number][][] {
  const c = Math.max(1, Math.min(20, Math.round(cols)));
  const r = Math.max(1, Math.min(20, Math.round(rows)));
  if (c === 1 && r === 1) return paths;

  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const p of paths) {
    for (const [x, y] of p) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return paths;

  const stepX = Math.max(maxX - minX, 1) + gapX;
  const stepY = Math.max(maxY - minY, 1) + gapY;
  const result: [number, number][][] = [];

  for (let row = 0; row < r; row++) {
    for (let col = 0; col < c; col++) {
      const dx = col * stepX;
      const dy = row * stepY;
      for (const p of paths) {
        result.push(
          p.map(([x, y]) => [Number((x + dx).toFixed(3)), Number((y + dy).toFixed(3))])
        );
      }
    }
  }
  return result;
}

export function makePathKey(layerId: string, pathIndex: number): string {
  return `${layerId}::${pathIndex}`;
}

export function distPointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-9) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function distPointToPolyline(
  px: number,
  py: number,
  pts: [number, number][]
): number {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const d = distPointToSegment(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (d < best) best = d;
  }
  return best;
}

/** AutoCAD Window Select (Left -> Right): ALL points of the polyline must lie inside the box. */
export function isPathInsideRect(
  pts: [number, number][],
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): boolean {
  if (pts.length === 0) return false;
  for (const [x, y] of pts) {
    if (x < minX || x > maxX || y < minY || y > maxY) return false;
  }
  return true;
}

function segmentsIntersect(
  a1x: number,
  a1y: number,
  a2x: number,
  a2y: number,
  b1x: number,
  b1y: number,
  b2x: number,
  b2y: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(a1x, a1y, b1x, b1y, b2x, b2y) !== ccw(a2x, a2y, b1x, b1y, b2x, b2y) &&
    ccw(a1x, a1y, a2x, a2y, b1x, b1y) !== ccw(a1x, a1y, a2x, a2y, b2x, b2y)
  );
}

/** AutoCAD Crossing Select (Right -> Left): ANY point inside OR ANY segment crossing the box. */
export function doesPathIntersectRect(
  pts: [number, number][],
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): boolean {
  if (pts.length === 0) return false;
  for (const [x, y] of pts) {
    if (x >= minX && x <= maxX && y >= minY && y <= maxY) return true;
  }
  const edges: [number, number, number, number][] = [
    [minX, minY, maxX, minY],
    [maxX, minY, maxX, maxY],
    [maxX, maxY, minX, maxY],
    [minX, maxY, minX, minY],
  ];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    // Quick bbox reject
    if (
      Math.max(x0, x1) < minX ||
      Math.min(x0, x1) > maxX ||
      Math.max(y0, y1) < minY ||
      Math.min(y0, y1) > maxY
    ) {
      continue;
    }
    for (const [ex0, ey0, ex1, ey1] of edges) {
      if (segmentsIntersect(x0, y0, x1, y1, ex0, ey0, ex1, ey1)) return true;
    }
  }
  return false;
}

export type SnapKind = "endpoint" | "midpoint" | "center" | "stock" | "origin";

export interface SnapPoint {
  x: number;
  y: number;
  kind: SnapKind;
}

/**
 * AutoCAD-style Object Snap (OSNAP): finds the closest endpoint, segment midpoint,
 * contour center, stock corner, or WCS origin (0,0) within `tolWorld`.
 */
export function findNearestSnapPoint(
  wx: number,
  wy: number,
  layers: CamLayer[],
  stockMin: [number, number, number],
  stockMax: [number, number, number],
  tolWorld: number
): SnapPoint | null {
  let bestDist = Infinity;
  let bestSnap: SnapPoint | null = null;
  const consider = (x: number, y: number, kind: SnapKind, priorityBias = 0) => {
    const d = Math.hypot(wx - x, wy - y);
    if (d <= tolWorld) {
      const score = d + priorityBias;
      if (score < bestDist) {
        bestDist = score;
        bestSnap = { x, y, kind };
      }
    }
  };

  // WCS Origin & Stock corners / center
  consider(0, 0, "origin", -0.05);
  const stPts: [number, number][] = [
    [stockMin[0], stockMin[1]],
    [stockMax[0], stockMin[1]],
    [stockMax[0], stockMax[1]],
    [stockMin[0], stockMax[1]],
  ];
  for (const [sx, sy] of stPts) consider(sx, sy, "stock", 0.02);
  consider(
    (stockMin[0] + stockMax[0]) * 0.5,
    (stockMin[1] + stockMax[1]) * 0.5,
    "center",
    0.05
  );

  for (const layer of layers) {
    if (!layer.visible) continue;
    for (const pts of layer.paths) {
      if (pts.length < 2) continue;
      let minX = Infinity,
        maxX = -Infinity,
        minY = Infinity,
        maxY = -Infinity;
      for (let i = 0; i < pts.length; i++) {
        const [x, y] = pts[i];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        consider(x, y, "endpoint", 0);
        if (i + 1 < pts.length) {
          const [nx, ny] = pts[i + 1];
          consider((x + nx) * 0.5, (y + ny) * 0.5, "midpoint", 0.04);
        }
      }
      if (Number.isFinite(minX)) {
        consider((minX + maxX) * 0.5, (minY + maxY) * 0.5, "center", 0.06);
      }
    }
  }

  return bestSnap;
}

export interface QuickMeasureInfo {
  layerName: string;
  segA: [number, number];
  segB: [number, number];
  segLen: number;
  width: number;
  height: number;
  perimeter: number;
  isClosed: boolean;
  isCircle: boolean;
  diameter: number;
  center: [number, number];
}

/**
 * Inspect the vector path under the cursor for CAD Quick Measure hover feedback.
 */
export function inspectPathAtPoint(
  wx: number,
  wy: number,
  layers: CamLayer[],
  tolWorld: number
): QuickMeasureInfo | null {
  let bestDist = Infinity;
  let bestHit: {
    layerName: string;
    pts: [number, number][];
    segA: [number, number];
    segB: [number, number];
  } | null = null;

  for (let li = layers.length - 1; li >= 0; li--) {
    const layer = layers[li];
    if (!layer.visible) continue;
    for (const pts of layer.paths) {
      if (pts.length < 2) continue;
      for (let i = 0; i + 1 < pts.length; i++) {
        const d = distPointToSegment(
          wx,
          wy,
          pts[i][0],
          pts[i][1],
          pts[i + 1][0],
          pts[i + 1][1]
        );
        if (d <= tolWorld && d < bestDist) {
          bestDist = d;
          bestHit = {
            layerName: layer.name,
            pts,
            segA: pts[i],
            segB: pts[i + 1],
          };
        }
      }
    }
  }

  if (!bestHit) return null;

  const { pts, segA, segB, layerName } = bestHit;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  let perimeter = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (i + 1 < pts.length) {
      perimeter += Math.hypot(pts[i + 1][0] - x, pts[i + 1][1] - y);
    }
  }
  const width = Math.max(maxX - minX, 0);
  const height = Math.max(maxY - minY, 0);
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const isClosed = isPolylineClosed(pts);

  // Heuristic circle detection: closed, >= 12 vertices, roughly equal W/H, constant radius
  let isCircle = false;
  let diameter = 0;
  if (isClosed && pts.length >= 12 && width > 0.2 && Math.abs(width - height) <= Math.max(width, height) * 0.04) {
    const targetR = (width + height) * 0.25;
    let maxErr = 0;
    for (const [x, y] of pts) {
      const err = Math.abs(Math.hypot(x - cx, y - cy) - targetR);
      if (err > maxErr) maxErr = err;
    }
    if (maxErr <= targetR * 0.04) {
      isCircle = true;
      diameter = targetR * 2;
    }
  }

  return {
    layerName,
    segA,
    segB,
    segLen: Math.hypot(segB[0] - segA[0], segB[1] - segA[1]),
    width,
    height,
    perimeter,
    isClosed,
    isCircle,
    diameter,
    center: [cx, cy],
  };
}

export interface AutoCadCornerAngle {
  vertex: [number, number];
  a1: number;
  a2: number;
  deg: number;
  rad: number;
  isRightAngle: boolean;
}

export interface AutoCadArcInfo {
  center: [number, number];
  radius: number;
  startAngle: number;
  endAngle: number;
  sweepDeg: number;
  sweepRad: number;
  arcLen: number;
  isFullCircle: boolean;
  samplePt: [number, number];
}

export interface AutoCadHitEdge {
  a: [number, number];
  b: [number, number];
  len: number;
  /** Unit normal pointing away from cursor so dotted extension lines project outward */
  outDir: [number, number];
}

export interface AutoCadQuickMeasure {
  hSpan: { x1: number; x2: number; y: number; dist: number } | null;
  vSpan: { y1: number; y2: number; x: number; dist: number } | null;
  perpSpan: { p1: [number, number]; p2: [number, number]; dist: number } | null;
  hitEdges: AutoCadHitEdge[];
  cornerAngles: AutoCadCornerAngle[];
  arcInfo: AutoCadArcInfo | null;
  hoverSeg: {
    a: [number, number];
    b: [number, number];
    len: number;
    deg: number;
    rad: number;
  } | null;
}

function circumcircle(
  p1: [number, number],
  p2: [number, number],
  p3: [number, number]
): { cx: number; cy: number; r: number } | null {
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const [x3, y3] = p3;
  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2));
  if (Math.abs(d) < 1e-5) return null;
  const a1 = x1 * x1 + y1 * y1;
  const a2 = x2 * x2 + y2 * y2;
  const a3 = x3 * x3 + y3 * y3;
  const cx = (a1 * (y2 - y3) + a2 * (y3 - y1) + a3 * (y1 - y2)) / d;
  const cy = (a1 * (x3 - x2) + a2 * (x1 - x3) + a3 * (x2 - x1)) / d;
  const r = Math.hypot(x1 - cx, y1 - cy);
  if (!Number.isFinite(r) || r < 0.2 || r > 5000) return null;
  return { cx, cy, r };
}

function fitArcAroundSegment(
  pts: [number, number][],
  segIdx: number
): AutoCadArcInfo | null {
  const n = pts.length;
  if (n < 4) return null;
  const closed = isPolylineClosed(pts);
  const count = closed ? n - 1 : n;
  if (count < 4) return null;

  const getPt = (idx: number): [number, number] => {
    if (closed) return pts[((idx % count) + count) % count];
    return pts[Math.max(0, Math.min(count - 1, idx))];
  };

  const stride = count >= 12 ? 2 : 1;
  const i1 = Math.max(0, Math.min(count - 1, segIdx));
  const i0 = closed ? i1 - stride : Math.max(0, i1 - stride);
  const i2 = closed ? i1 + stride : Math.min(count - 1, i1 + stride);
  if (i0 === i1 || i1 === i2 || i0 === i2) return null;

  const fit = circumcircle(getPt(i0), getPt(i1), getPt(i2));
  if (!fit) return null;
  const { cx, cy, r } = fit;
  const tol = Math.max(r * 0.03, 0.08);

  // Walk backward and forward while vertices remain on the circle
  let lo = i1;
  let hi = i1;
  const maxSteps = closed ? count : count;
  let steps = 0;
  while (steps < maxSteps) {
    const prevIdx = lo - 1;
    if (!closed && prevIdx < 0) break;
    if (closed && hi - prevIdx >= count) break;
    const [px, py] = getPt(prevIdx);
    if (Math.abs(Math.hypot(px - cx, py - cy) - r) > tol) break;
    lo = prevIdx;
    steps++;
  }
  steps = 0;
  while (steps < maxSteps) {
    const nextIdx = hi + 1;
    if (!closed && nextIdx >= count) break;
    if (closed && nextIdx - lo >= count) break;
    const [px, py] = getPt(nextIdx);
    if (Math.abs(Math.hypot(px - cx, py - cy) - r) > tol) break;
    hi = nextIdx;
    steps++;
  }

  const matchedCount = hi - lo + 1;
  if (matchedCount < 4) return null;

  // Sum signed angular deltas along matched run
  let totalRad = 0;
  const isFullCircle = closed && matchedCount >= count;
  const endLoop = isFullCircle ? lo + count : hi;
  for (let k = lo; k < endLoop; k++) {
    const a = getPt(k);
    const b = getPt(k + 1);
    const angA = Math.atan2(a[1] - cy, a[0] - cx);
    const angB = Math.atan2(b[1] - cy, b[0] - cx);
    let diff = angB - angA;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    totalRad += diff;
  }

  const sweepRad = isFullCircle ? Math.PI * 2 : Math.abs(totalRad);
  const sweepDeg = (sweepRad * 180) / Math.PI;
  if (sweepDeg < 10) return null;

  const pStart = getPt(lo);
  const pEnd = getPt(hi);
  const samplePt = getPt(i1);
  return {
    center: [cx, cy],
    radius: r,
    startAngle: Math.atan2(pStart[1] - cy, pStart[0] - cx),
    endAngle: Math.atan2(pEnd[1] - cy, pEnd[0] - cx),
    sweepDeg: Math.min(sweepDeg, 360),
    sweepRad: Math.min(sweepRad, Math.PI * 2),
    arcLen: r * Math.min(sweepRad, Math.PI * 2),
    isFullCircle: isFullCircle || sweepDeg >= 355,
    samplePt,
  };
}

function raySegmentHit(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { t: number; x: number; y: number } | null {
  const sx = bx - ax;
  const sy = by - ay;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-8) return null;
  const qpx = ax - ox;
  const qpy = ay - oy;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;
  if (t > 1e-4 && u >= -1e-4 && u <= 1 + 1e-4) {
    return { t, x: ox + t * dx, y: oy + t * dy };
  }
  return null;
}

/**
 * AutoCAD-style Quick Measure (`MEASUREGEOM` Quick mode):
 * - Automatically measures horizontal & vertical gaps between surrounding lines/walls (and stock edges)
 * - Measures perpendicular distance between angled parallel lines
 * - Detects corner angles (90° right-angle symbol or degrees + radians)
 * - Detects circular arcs / circles under cursor (Radius R, Diameter Ø, Arc Length, Sweep Degrees & Radians)
 */
export function computeAutoCadQuickMeasure(
  wx: number,
  wy: number,
  layers: CamLayer[],
  stockMin: [number, number, number],
  stockMax: [number, number, number],
  hoverTolWorld: number
): AutoCadQuickMeasure {
  interface SegRec {
    a: [number, number];
    b: [number, number];
    pts: [number, number][];
    segIdx: number;
    isStock: boolean;
  }

  const segs: SegRec[] = [];
  for (const layer of layers) {
    if (!layer.visible) continue;
    for (const pts of layer.paths) {
      if (pts.length < 2) continue;
      for (let i = 0; i + 1 < pts.length; i++) {
        segs.push({ a: pts[i], b: pts[i + 1], pts, segIdx: i, isStock: false });
      }
    }
  }

  // Include stock rectangle boundary edges so users can also measure part-to-stock margin
  const stPoly: [number, number][] = [
    [stockMin[0], stockMin[1]],
    [stockMax[0], stockMin[1]],
    [stockMax[0], stockMax[1]],
    [stockMin[0], stockMax[1]],
    [stockMin[0], stockMin[1]],
  ];
  for (let i = 0; i < 4; i++) {
    segs.push({ a: stPoly[i], b: stPoly[i + 1], pts: stPoly, segIdx: i, isStock: true });
  }

  // 1. Horizontal & Vertical 4-way raycast from cursor
  let bestLeft: { x: number; seg: SegRec } | null = null;
  let bestRight: { x: number; seg: SegRec } | null = null;
  let bestDown: { y: number; seg: SegRec } | null = null;
  let bestUp: { y: number; seg: SegRec } | null = null;

  let nearestSeg: { seg: SegRec; dist: number } | null = null;

  for (const s of segs) {
    const [ax, ay] = s.a;
    const [bx, by] = s.b;

    if (!s.isStock) {
      const d = distPointToSegment(wx, wy, ax, ay, bx, by);
      if (d <= hoverTolWorld && (!nearestSeg || d < nearestSeg.dist)) {
        nearestSeg = { seg: s, dist: d };
      }
    }

    // Horizontal ray at y = wy
    if ((ay <= wy && by >= wy) || (by <= wy && ay >= wy)) {
      const dy = by - ay;
      if (Math.abs(dy) > 1e-6) {
        const xHit = ax + ((wy - ay) / dy) * (bx - ax);
        if (xHit < wx - 1e-4) {
          if (!bestLeft || xHit > bestLeft.x) bestLeft = { x: xHit, seg: s };
        } else if (xHit > wx + 1e-4) {
          if (!bestRight || xHit < bestRight.x) bestRight = { x: xHit, seg: s };
        }
      }
    }

    // Vertical ray at x = wx
    if ((ax <= wx && bx >= wx) || (bx <= wx && ax >= wx)) {
      const dx = bx - ax;
      if (Math.abs(dx) > 1e-6) {
        const yHit = ay + ((wx - ax) / dx) * (by - ay);
        if (yHit < wy - 1e-4) {
          if (!bestDown || yHit > bestDown.y) bestDown = { y: yHit, seg: s };
        } else if (yHit > wy + 1e-4) {
          if (!bestUp || yHit < bestUp.y) bestUp = { y: yHit, seg: s };
        }
      }
    }
  }

  const hSpan =
    bestLeft && bestRight && bestRight.x - bestLeft.x > 0.05
      ? { x1: bestLeft.x, x2: bestRight.x, y: wy, dist: bestRight.x - bestLeft.x }
      : null;
  const vSpan =
    bestDown && bestUp && bestUp.y - bestDown.y > 0.05
      ? { y1: bestDown.y, y2: bestUp.y, x: wx, dist: bestUp.y - bestDown.y }
      : null;

  // 2. Perpendicular distance between angled parallel segments
  let perpSpan: AutoCadQuickMeasure["perpSpan"] = null;
  if (nearestSeg) {
    const [ax, ay] = nearestSeg.seg.a;
    const [bx, by] = nearestSeg.seg.b;
    const sdx = bx - ax;
    const sdy = by - ay;
    const slen = Math.hypot(sdx, sdy);
    if (slen > 0.2) {
      const angMod = Math.abs(Math.atan2(sdy, sdx)) % (Math.PI * 0.5);
      const isAngled = angMod > 0.06 && Math.abs(angMod - Math.PI * 0.5) > 0.06;
      if (isAngled) {
        const nx = -sdy / slen;
        const ny = sdx / slen;
        let hitPos: { t: number; x: number; y: number; seg: SegRec } | null = null;
        let hitNeg: { t: number; x: number; y: number; seg: SegRec } | null = null;
        for (const s of segs) {
          if (s.isStock || s === nearestSeg.seg) continue;
          const hp = raySegmentHit(wx, wy, nx, ny, s.a[0], s.a[1], s.b[0], s.b[1]);
          if (hp && (!hitPos || hp.t < hitPos.t)) hitPos = { ...hp, seg: s };
          const hn = raySegmentHit(wx, wy, -nx, -ny, s.a[0], s.a[1], s.b[0], s.b[1]);
          if (hn && (!hitNeg || hn.t < hitNeg.t)) hitNeg = { ...hn, seg: s };
        }
        // Check projection onto nearestSeg and opposite parallel segment
        const projT = ((wx - ax) * sdx + (wy - ay) * sdy) / (slen * slen);
        const footX = ax + Math.max(0, Math.min(1, projT)) * sdx;
        const footY = ay + Math.max(0, Math.min(1, projT)) * sdy;
        const opp = hitPos && (!hitNeg || hitPos.t <= hitNeg.t) ? hitPos : hitNeg;
        if (opp) {
          const odx = opp.seg.b[0] - opp.seg.a[0];
          const ody = opp.seg.b[1] - opp.seg.a[1];
          const olen = Math.hypot(odx, ody);
          if (olen > 0.2) {
            const parallelDot = Math.abs((sdx * odx + sdy * ody) / (slen * olen));
            if (parallelDot > 0.995) {
              const dist = Math.hypot(opp.x - footX, opp.y - footY);
              if (dist > 0.05) {
                perpSpan = { p1: [footX, footY], p2: [opp.x, opp.y], dist };
              }
            }
          }
        }
      }
    }
  }

  // 3. Hover segment & Arc / Curvature fitting
  let hoverSeg: AutoCadQuickMeasure["hoverSeg"] = null;
  let arcInfo: AutoCadArcInfo | null = null;
  if (nearestSeg) {
    const [ax, ay] = nearestSeg.seg.a;
    const [bx, by] = nearestSeg.seg.b;
    const len = Math.hypot(bx - ax, by - ay);
    const rad = Math.atan2(by - ay, bx - ax);
    const deg = ((rad * 180) / Math.PI + 360) % 360;
    hoverSeg = { a: [ax, ay], b: [bx, by], len, deg, rad: (deg * Math.PI) / 180 };
    arcInfo = fitArcAroundSegment(nearestSeg.seg.pts, nearestSeg.seg.segIdx);
  }

  // 3.5. Collect exterior edge length callouts for the segments hit by the 4 rays (like AutoCAD dotted 447.5 / 137)
  const hitEdges: AutoCadHitEdge[] = [];
  const seenEdge = new Set<string>();
  const rayHitSegs = [bestLeft?.seg, bestUp?.seg, bestRight?.seg, bestDown?.seg];
  for (const s of rayHitSegs) {
    if (!s || s.isStock) continue;
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    if (len < 1.0) continue;
    const ek = `${s.a[0].toFixed(1)},${s.a[1].toFixed(1)}-${s.b[0].toFixed(1)},${s.b[1].toFixed(1)}`;
    if (seenEdge.has(ek)) continue;
    seenEdge.add(ek);
    // Outward normal pointing away from cursor (wx, wy)
    const ex = (s.b[0] - s.a[0]) / len;
    const ey = (s.b[1] - s.a[1]) / len;
    let nx = -ey;
    let ny = ex;
    const mx = (s.a[0] + s.b[0]) * 0.5;
    const my = (s.a[1] + s.b[1]) * 0.5;
    if ((mx - wx) * nx + (my - wy) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    hitEdges.push({ a: s.a, b: s.b, len, outDir: [nx, ny] });
    if (hitEdges.length >= 2) break;
  }

  // 4. Corner angles at nearby vertices of hit segments (skip if hovering a smooth arc)
  const cornerAngles: AutoCadCornerAngle[] = [];
  if (!arcInfo) {
    const candidateSegs = [
      bestLeft?.seg,
      bestRight?.seg,
      bestDown?.seg,
      bestUp?.seg,
      nearestSeg?.seg,
    ].filter((s): s is SegRec => Boolean(s && !s.isStock));

    const seenKey = new Set<string>();
    for (const s of candidateSegs) {
      const pts = s.pts;
      if (pts.length < 3) continue;
      const closed = isPolylineClosed(pts);
      const count = closed ? pts.length - 1 : pts.length;
      const checkIndices = [s.segIdx, s.segIdx + 1];
      for (const viRaw of checkIndices) {
        const vi = closed ? ((viRaw % count) + count) % count : viRaw;
        if (!closed && (vi <= 0 || vi >= count - 1)) continue;
        const v = pts[vi];
        const key = `${v[0].toFixed(2)},${v[1].toFixed(2)}`;
        if (seenKey.has(key)) continue;
        seenKey.add(key);

        const prev = pts[closed ? (vi - 1 + count) % count : vi - 1];
        const next = pts[closed ? (vi + 1) % count : vi + 1];
        const v1x = prev[0] - v[0];
        const v1y = prev[1] - v[1];
        const v2x = next[0] - v[0];
        const v2y = next[1] - v[1];
        const l1 = Math.hypot(v1x, v1y);
        const l2 = Math.hypot(v2x, v2y);
        if (l1 < 0.5 || l2 < 0.5) continue;
        const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
        const rad = Math.acos(dot);
        const deg = (rad * 180) / Math.PI;
        if (deg < 5 || deg > 175) continue;
        cornerAngles.push({
          vertex: v,
          a1: Math.atan2(v1y, v1x),
          a2: Math.atan2(v2y, v2x),
          deg,
          rad,
          isRightAngle: Math.abs(deg - 90) < 0.8,
        });
      }
    }
    cornerAngles.sort(
      (a, b) =>
        Math.hypot(a.vertex[0] - wx, a.vertex[1] - wy) -
        Math.hypot(b.vertex[0] - wx, b.vertex[1] - wy)
    );
    cornerAngles.splice(4);
  }

  return { hSpan, vSpan, perpSpan, hitEdges, cornerAngles, arcInfo, hoverSeg };
}

/**
 * CAD "Overkill" — remove exact / near-identical duplicate overlapping polylines
 * (direction-invariant and rotation-invariant for closed loops) across visible unlocked layers.
 */
export function removeDuplicateLayerPaths(
  layers: CamLayer[],
  tolMm = 0.05
): { layers: CamLayer[]; removedCount: number } {
  const quant = (v: number) => Math.round(v / Math.max(tolMm, 0.005));
  const canonicalKey = (pts: [number, number][]): string => {
    if (pts.length < 2) return "";
    const closed = isPolylineClosed(pts, tolMm * 2);
    const core = closed ? pts.slice(0, -1) : pts;
    const encode = (arr: [number, number][]) =>
      arr.map(([x, y]) => `${quant(x)},${quant(y)}`).join(";");

    if (!closed) {
      const fwd = encode(core);
      const rev = encode([...core].reverse());
      return fwd < rev ? `O:${fwd}` : `O:${rev}`;
    }
    // Find lexicographically smallest vertex index so rotated closed loops match
    let minIdx = 0;
    for (let i = 1; i < core.length; i++) {
      const qx = quant(core[i][0]);
      const qy = quant(core[i][1]);
      const mx = quant(core[minIdx][0]);
      const my = quant(core[minIdx][1]);
      if (qx < mx || (qx === mx && qy < my)) minIdx = i;
    }
    const rotFwd = [...core.slice(minIdx), ...core.slice(0, minIdx)];
    const rotRev = [rotFwd[0], ...rotFwd.slice(1).reverse()];
    const fwd = encode(rotFwd);
    const rev = encode(rotRev);
    return fwd < rev ? `C:${fwd}` : `C:${rev}`;
  };

  const seen = new Set<string>();
  let removedCount = 0;
  const nextLayers = layers.map((layer) => {
    if (!layer.visible || layer.locked || layer.paths.length === 0) return layer;
    const keptPaths: [number, number][][] = [];
    const keptGroups: (string | null)[] = [];
    for (let pi = 0; pi < layer.paths.length; pi++) {
      const p = layer.paths[pi];
      const key = canonicalKey(p);
      if (key && seen.has(key)) {
        removedCount++;
        continue;
      }
      if (key) seen.add(key);
      keptPaths.push(p);
      keptGroups.push(layer.pathGroups?.[pi] ?? null);
    }
    if (keptPaths.length === layer.paths.length) return layer;
    return {
      ...layer,
      paths: keptPaths,
      pathGroups: layer.pathGroups ? keptGroups : undefined,
    };
  });

  return { layers: nextLayers, removedCount };
}
