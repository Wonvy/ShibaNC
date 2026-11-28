/**
 * Client-side 2D Vector Importer for ShibaNC CAM Studio.
 * Supports:
 *  - AutoCAD ASCII DXF (.dxf): LINE, LWPOLYLINE, POLYLINE/VERTEX, CIRCLE, ARC, ELLIPSE, SPLINE
 *  - Scalable Vector Graphics (.svg): path, rect, circle, ellipse, polygon, polyline, line
 *  - AutoCAD DWG (.dwg): detects binary AC10xx header (supports Tauri external converter if available,
 *    or parses directly if file is misnamed ASCII DXF).
 */

export interface ImportedVectorLayer {
  name: string;
  color: string;
  paths: [number, number][][];
  closed: boolean;
}

export interface ImportedVectorResult {
  fileName: string;
  format: "dxf" | "svg" | "dwg";
  paths: [number, number][][];
  layers: ImportedVectorLayer[];
  closed: boolean;
  widthMm: number;
  heightMm: number;
  entityCount: number;
}

/** Map standard AutoCAD ACI color index (code 62) to crisp Studio hex colors. */
function aciToHex(aci: number, fallbackIdx: number): string {
  const abs = Math.abs(aci);
  const map: Record<number, string> = {
    1: "#ef4444", // Red
    2: "#eab308", // Yellow
    3: "#10b981", // Green
    4: "#06b6d4", // Cyan
    5: "#3b82f6", // Blue
    6: "#ec4899", // Magenta
    7: "#0ea5e9", // White/Black -> Sky Blue for light/dark visibility
    8: "#71717a", // Gray
    9: "#a1a1aa",
    30: "#f97316", // Orange
    40: "#f59e0b", // Amber
    210: "#a855f7", // Purple
  };
  if (map[abs]) return map[abs];
  const palette = ["#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#a855f7", "#ec4899", "#06b6d4"];
  return palette[fallbackIdx % palette.length];
}

function sampleArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  ccw = true
): [number, number][] {
  let a0 = (startDeg * Math.PI) / 180;
  let a1 = (endDeg * Math.PI) / 180;
  if (ccw) {
    while (a1 <= a0) a1 += Math.PI * 2;
  } else {
    while (a1 >= a0) a1 -= Math.PI * 2;
  }
  const sweep = Math.abs(a1 - a0);
  const steps = Math.max(8, Math.min(128, Math.ceil((sweep * Math.max(r, 1)) / 0.8)));
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function sampleBulgeSegment(
  p0: [number, number],
  p1: [number, number],
  bulge: number
): [number, number][] {
  if (Math.abs(bulge) < 1e-5) return [p1];
  const dx = p1[0] - p0[0];
  const dy = p1[1] - p0[1];
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-6) return [p1];

  const theta = 4 * Math.atan(bulge);
  const r = chord / (2 * Math.sin(Math.abs(theta) * 0.5));
  const halfChord = chord * 0.5;
  const sagittaDist = Math.sqrt(Math.max(r * r - halfChord * halfChord, 0));
  const mx = (p0[0] + p1[0]) * 0.5;
  const my = (p0[1] + p1[1]) * 0.5;
  const nx = -dy / chord;
  const ny = dx / chord;
  const sign = bulge > 0 ? 1 : -1;
  const side = Math.abs(theta) > Math.PI ? -sign : sign;
  const cx = mx + nx * sagittaDist * side;
  const cy = my + ny * sagittaDist * side;

  const a0 = Math.atan2(p0[1] - cy, p0[0] - cx);
  const steps = Math.max(6, Math.min(48, Math.ceil((Math.abs(theta) * r) / 0.8)));
  const pts: [number, number][] = [];
  for (let i = 1; i <= steps; i++) {
    const a = a0 + (theta * i) / steps;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

/**
 * Parse ASCII DXF into 2D polyline loops centered around (0, 0).
 */
export function parseDxfText(text: string, fileName: string): ImportedVectorResult {
  const rawLines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const pairs: { code: number; value: string }[] = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt(rawLines[i].trim(), 10);
    if (Number.isNaN(code)) continue;
    pairs.push({ code, value: rawLines[i + 1].trim() });
  }

  // First pass: extract DXF LAYER table colors (TABLES -> LAYER)
  const layerColors = new Map<string, string>();
  let inTables = false;
  let ti = 0;
  let colorCounter = 0;
  while (ti < pairs.length) {
    const { code, value } = pairs[ti];
    if (code === 0 && value === "SECTION" && ti + 1 < pairs.length && pairs[ti + 1].value === "TABLES") {
      inTables = true;
      ti += 2;
      continue;
    }
    if (code === 0 && value === "ENDSEC") {
      inTables = false;
      ti++;
      continue;
    }
    if (inTables && code === 0 && value.toUpperCase() === "LAYER") {
      ti++;
      let lname = "";
      let aci = 7;
      while (ti < pairs.length && pairs[ti].code !== 0) {
        if (pairs[ti].code === 2) lname = pairs[ti].value;
        if (pairs[ti].code === 62) aci = parseInt(pairs[ti].value, 10) || 7;
        ti++;
      }
      if (lname) {
        layerColors.set(lname, aciToHex(aci, colorCounter++));
      }
      continue;
    }
    ti++;
  }

  let inEntities = false;
  let i = 0;
  const rawEntities: { layer: string; path: [number, number][]; closed: boolean }[] = [];

  while (i < pairs.length) {
    const { code, value } = pairs[i];
    if (code === 0 && value === "SECTION") {
      if (i + 1 < pairs.length && pairs[i + 1].code === 2 && pairs[i + 1].value === "ENTITIES") {
        inEntities = true;
        i += 2;
        continue;
      }
    }
    if (code === 0 && value === "ENDSEC") {
      inEntities = false;
      i++;
      continue;
    }
    if (!inEntities) {
      i++;
      continue;
    }

    if (code === 0) {
      const entity = value.toUpperCase();
      i++;
      const fields: { code: number; value: string }[] = [];
      while (i < pairs.length && pairs[i].code !== 0) {
        fields.push(pairs[i]);
        i++;
      }

      const getNum = (c: number, def = 0): number => {
        const f = fields.find((p) => p.code === c);
        if (!f) return def;
        const n = parseFloat(f.value);
        return Number.isFinite(n) ? n : def;
      };
      const layerName = (fields.find((p) => p.code === 8)?.value || "0").trim() || "0";

      if (entity === "LINE") {
        const x0 = getNum(10);
        const y0 = getNum(20);
        const x1 = getNum(11);
        const y1 = getNum(21);
        rawEntities.push({
          layer: layerName,
          path: [
            [x0, y0],
            [x1, y1],
          ],
          closed: false,
        });
      } else if (entity === "CIRCLE") {
        const cx = getNum(10);
        const cy = getNum(20);
        const r = Math.max(getNum(40), 0.05);
        rawEntities.push({
          layer: layerName,
          path: sampleArc(cx, cy, r, 0, 360, true),
          closed: true,
        });
      } else if (entity === "ARC") {
        const cx = getNum(10);
        const cy = getNum(20);
        const r = Math.max(getNum(40), 0.05);
        const a0 = getNum(50, 0);
        const a1 = getNum(51, 360);
        rawEntities.push({
          layer: layerName,
          path: sampleArc(cx, cy, r, a0, a1, true),
          closed: false,
        });
      } else if (entity === "ELLIPSE") {
        const cx = getNum(10);
        const cy = getNum(20);
        const mx = getNum(11, 10);
        const my = getNum(21, 0);
        const ratio = getNum(40, 1);
        const t0 = getNum(41, 0);
        const t1 = getNum(42, Math.PI * 2);
        const majorLen = Math.hypot(mx, my);
        const rot = Math.atan2(my, mx);
        const minorLen = majorLen * ratio;
        const steps = 64;
        const pts: [number, number][] = [];
        for (let s = 0; s <= steps; s++) {
          const t = t0 + ((t1 - t0) * s) / steps;
          const lx = majorLen * Math.cos(t);
          const ly = minorLen * Math.sin(t);
          pts.push([
            cx + lx * Math.cos(rot) - ly * Math.sin(rot),
            cy + lx * Math.sin(rot) + ly * Math.cos(rot),
          ]);
        }
        rawEntities.push({
          layer: layerName,
          path: pts,
          closed: Math.abs(t1 - t0) >= Math.PI * 1.99,
        });
      } else if (entity === "LWPOLYLINE") {
        const flags = Math.round(getNum(70, 0));
        const isClosed = (flags & 1) !== 0;
        const verts: { x: number; y: number; bulge: number }[] = [];
        let cur: { x: number; y: number; bulge: number } | null = null;
        for (const f of fields) {
          if (f.code === 10) {
            if (cur) verts.push(cur);
            cur = { x: parseFloat(f.value) || 0, y: 0, bulge: 0 };
          } else if (f.code === 20 && cur) {
            cur.y = parseFloat(f.value) || 0;
          } else if (f.code === 42 && cur) {
            cur.bulge = parseFloat(f.value) || 0;
          }
        }
        if (cur) verts.push(cur);
        if (verts.length >= 2) {
          const pts: [number, number][] = [[verts[0].x, verts[0].y]];
          for (let v = 0; v < verts.length - 1; v++) {
            pts.push(
              ...sampleBulgeSegment(
                [verts[v].x, verts[v].y],
                [verts[v + 1].x, verts[v + 1].y],
                verts[v].bulge
              )
            );
          }
          if (isClosed) {
            pts.push(
              ...sampleBulgeSegment(
                [verts[verts.length - 1].x, verts[verts.length - 1].y],
                [verts[0].x, verts[0].y],
                verts[verts.length - 1].bulge
              )
            );
          }
          rawEntities.push({ layer: layerName, path: pts, closed: isClosed });
        }
      } else if (entity === "SPLINE") {
        const pts: [number, number][] = [];
        let curX: number | null = null;
        for (const f of fields) {
          if (f.code === 10 || f.code === 11) {
            curX = parseFloat(f.value);
          } else if ((f.code === 20 || f.code === 21) && curX !== null) {
            const cy = parseFloat(f.value);
            if (Number.isFinite(curX) && Number.isFinite(cy)) {
              pts.push([curX, cy]);
            }
            curX = null;
          }
        }
        if (pts.length >= 2) rawEntities.push({ layer: layerName, path: pts, closed: false });
      } else if (entity === "POLYLINE") {
        const flags = Math.round(getNum(70, 0));
        const isClosed = (flags & 1) !== 0;
        const pts: [number, number][] = [];
        while (i < pairs.length) {
          if (pairs[i].code === 0 && pairs[i].value.toUpperCase() === "SEQEND") {
            i++;
            break;
          }
          if (pairs[i].code === 0 && pairs[i].value.toUpperCase() === "VERTEX") {
            i++;
            let vx = 0;
            let vy = 0;
            while (i < pairs.length && pairs[i].code !== 0) {
              if (pairs[i].code === 10) vx = parseFloat(pairs[i].value) || 0;
              if (pairs[i].code === 20) vy = parseFloat(pairs[i].value) || 0;
              i++;
            }
            pts.push([vx, vy]);
          } else {
            i++;
          }
        }
        if (pts.length >= 2) {
          if (isClosed) pts.push(pts[0]);
          rawEntities.push({ layer: layerName, path: pts, closed: isClosed });
        }
      }
      continue;
    }
    i++;
  }

  return normalizeImportedEntities(rawEntities, layerColors, fileName, "dxf");
}

/**
 * Parse SVG text into 2D polylines using browser SVGGeometryElement sampling (accurate curves/arcs).
 */
export function parseSvgText(text: string, fileName: string): ImportedVectorResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, "image/svg+xml");
  const svgEl = doc.querySelector("svg");
  if (!svgEl) {
    throw new Error("Invalid SVG document");
  }

  // Mount hidden SVG briefly so getTotalLength / getPointAtLength work across all engines
  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.left = "-99999px";
  host.style.top = "-99999px";
  host.style.visibility = "hidden";
  host.style.pointerEvents = "none";
  const cloned = svgEl.cloneNode(true) as SVGSVGElement;
  host.appendChild(cloned);
  document.body.appendChild(host);

  const rawPaths: [number, number][][] = [];
  let closedCount = 0;

  try {
    const shapes = cloned.querySelectorAll(
      "path, rect, circle, ellipse, polygon, polyline, line"
    );
    shapes.forEach((node) => {
      const geom = node as unknown as SVGGeometryElement;
      if (typeof geom.getTotalLength !== "function") return;
      const total = geom.getTotalLength();
      if (!Number.isFinite(total) || total <= 0.01) return;

      const steps = Math.max(12, Math.min(240, Math.ceil(total / 1.5)));
      const pts: [number, number][] = [];
      for (let s = 0; s <= steps; s++) {
        const pt = geom.getPointAtLength((total * s) / steps);
        // Flip Y from SVG (down) to CNC (up)
        pts.push([pt.x, -pt.y]);
      }
      const tag = node.tagName.toLowerCase();
      if (
        tag === "rect" ||
        tag === "circle" ||
        tag === "ellipse" ||
        tag === "polygon" ||
        (tag === "path" && /z\s*$/i.test(node.getAttribute("d") || ""))
      ) {
        if (pts.length > 2) {
          pts.push(pts[0]);
          closedCount++;
        }
      }
      if (pts.length >= 2) {
        rawPaths.push(pts);
      }
    });
  } finally {
    document.body.removeChild(host);
  }

  const defaultLayer = fileName.replace(/\.[^.]+$/, "") || "SVG";
  return normalizeImportedEntities(
    rawPaths.map((p) => ({ layer: defaultLayer, path: p, closed: closedCount > 0 })),
    new Map([[defaultLayer, "#0ea5e9"]]),
    fileName,
    "svg"
  );
}

/**
 * Center imported entities at (0, 0) while preserving per-layer grouping and colors.
 */
function normalizeImportedEntities(
  rawEntities: { layer: string; path: [number, number][]; closed: boolean }[],
  layerColors: Map<string, string>,
  fileName: string,
  format: "dxf" | "svg" | "dwg"
): ImportedVectorResult {
  const valid = rawEntities.filter((e) => e.path.length >= 2);
  if (valid.length === 0) {
    throw new Error(`No 2D vector entities found in ${fileName}`);
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const ent of valid) {
    for (const [x, y] of ent.path) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const w = Math.max(maxX - minX, 0.1);
  const h = Math.max(maxY - minY, 0.1);

  const grouped = new Map<string, { paths: [number, number][][]; closed: boolean }>();
  const allCentered: [number, number][][] = [];

  for (const ent of valid) {
    const centered: [number, number][] = ent.path.map(([x, y]) => [
      Number((x - cx).toFixed(3)),
      Number((y - cy).toFixed(3)),
    ]);
    allCentered.push(centered);
    const g = grouped.get(ent.layer) ?? { paths: [], closed: false };
    g.paths.push(centered);
    if (ent.closed) g.closed = true;
    grouped.set(ent.layer, g);
  }

  let idx = 0;
  const layers: ImportedVectorLayer[] = [];
  for (const [name, data] of grouped.entries()) {
    layers.push({
      name,
      color: layerColors.get(name) ?? aciToHex(7, idx),
      paths: data.paths,
      closed: data.closed,
    });
    idx++;
  }

  return {
    fileName,
    format,
    paths: allCentered,
    layers,
    closed: layers.some((l) => l.closed),
    widthMm: Number(w.toFixed(2)),
    heightMm: Number(h.toFixed(2)),
    entityCount: allCentered.length,
  };
}

/**
 * Scale vector paths uniformly to fit inside stock if they exceed stock bounds.
 */
export function fitVectorToStock(
  vec: ImportedVectorResult,
  stockW: number,
  stockH: number
): ImportedVectorResult {
  const maxW = Math.max(stockW * 0.84, 5);
  const maxH = Math.max(stockH * 0.84, 5);
  if (vec.widthMm <= maxW && vec.heightMm <= maxH) {
    return vec;
  }
  const s = Math.min(maxW / vec.widthMm, maxH / vec.heightMm);
  const scalePaths = (ps: [number, number][][]) =>
    ps.map((p) =>
      p.map(([x, y]) => [Number((x * s).toFixed(3)), Number((y * s).toFixed(3))] as [number, number])
    );
  return {
    ...vec,
    widthMm: Number((vec.widthMm * s).toFixed(2)),
    heightMm: Number((vec.heightMm * s).toFixed(2)),
    paths: scalePaths(vec.paths),
    layers: vec.layers.map((l) => ({ ...l, paths: scalePaths(l.paths) })),
  };
}

export function isBinaryDwgBuffer(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 6) return false;
  const bytes = new Uint8Array(buf, 0, 6);
  const header = String.fromCharCode(...bytes);
  return header.startsWith("AC10");
}

// Singleton lazy-loaded LibreDWG WebAssembly engine (zero startup cost until a .dwg is imported)
let libreDwgPromise: Promise<import("@mlightcad/libredwg-web").LibreDwgEx> | null = null;

async function getLibreDwg() {
  if (!libreDwgPromise) {
    libreDwgPromise = (async () => {
      const mod = await import("@mlightcad/libredwg-web");
      return await mod.LibreDwg.create("./wasm");
    })();
  }
  return libreDwgPromise;
}

/**
 * Parse a real binary AutoCAD .dwg file (R13 ~ R2024) directly in WebAssembly via LibreDWG!
 * Extracts all CAD layers (names + ACI colors) and 2D entities (LINE, LWPOLYLINE, POLYLINE,
 * CIRCLE, ARC, ELLIPSE, SPLINE, and INSERT block references).
 */
export async function parseDwgBuffer(
  buf: ArrayBuffer,
  fileName: string
): Promise<ImportedVectorResult> {
  // Handle misnamed ASCII DXF files with .dwg extension gracefully
  if (!isBinaryDwgBuffer(buf)) {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
    if (text.includes("SECTION") && text.includes("ENTITIES")) {
      return parseDxfText(text, fileName);
    }
  }

  const { Dwg_File_Type } = await import("@mlightcad/libredwg-web");
  const libredwg = await getLibreDwg();
  const dwgPtr = libredwg.dwg_read_data(buf, Dwg_File_Type.DWG);
  if (!dwgPtr) {
    throw new Error(`Unable to decode binary DWG file: ${fileName}`);
  }

  let db: import("@mlightcad/libredwg-web").DwgDatabase;
  try {
    db = libredwg.convert(dwgPtr);
  } finally {
    libredwg.dwg_free(dwgPtr);
  }

  // 1. Extract CAD Layer Table colors
  const layerColors = new Map<string, string>();
  let colorIdx = 0;
  for (const entry of db.tables?.LAYER?.entries ?? []) {
    const name = (entry.name || "").trim();
    if (!name) continue;
    const aci = typeof entry.colorIndex === "number" ? entry.colorIndex : 7;
    layerColors.set(name, aciToHex(aci, colorIdx++));
  }

  // 2. Build Block lookup map for INSERT expansion
  const blockMap = new Map<string, Record<string, unknown>[]>();
  for (const blk of db.tables?.BLOCK_RECORD?.entries ?? []) {
    const bName = (blk as unknown as { name?: string }).name;
    const bEnts = (blk as unknown as { entities?: Record<string, unknown>[] }).entities;
    if (bName && Array.isArray(bEnts)) {
      blockMap.set(bName, bEnts);
    }
  }

  const rawEntities: { layer: string; path: [number, number][]; closed: boolean }[] = [];

  const pushEntity = (
    raw: Record<string, unknown>,
    tx = 0,
    ty = 0,
    sx = 1,
    sy = 1,
    rotRad = 0,
    inheritedLayer?: string,
    depth = 0
  ) => {
    const type = String(raw.type || "").toUpperCase();
    const entLayer = String(raw.layer || inheritedLayer || "0").trim() || "0";
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const xform = (x: number, y: number): [number, number] => {
      const px = x * sx;
      const py = y * sy;
      return [tx + px * cosR - py * sinR, ty + px * sinR + py * cosR];
    };

    if (type === "LINE") {
      const p0 = raw.startPoint as { x?: number; y?: number } | undefined;
      const p1 = raw.endPoint as { x?: number; y?: number } | undefined;
      if (p0 && p1) {
        rawEntities.push({
          layer: entLayer,
          path: [xform(p0.x ?? 0, p0.y ?? 0), xform(p1.x ?? 0, p1.y ?? 0)],
          closed: false,
        });
      }
    } else if (type === "CIRCLE") {
      const c = raw.center as { x?: number; y?: number } | undefined;
      const r = Number(raw.radius ?? 0);
      if (c && r > 0.01) {
        const pts = sampleArc(c.x ?? 0, c.y ?? 0, r, 0, 360, true).map(([x, y]) =>
          xform(x, y)
        );
        rawEntities.push({ layer: entLayer, path: pts, closed: true });
      }
    } else if (type === "ARC") {
      const c = raw.center as { x?: number; y?: number } | undefined;
      const r = Number(raw.radius ?? 0);
      if (c && r > 0.01) {
        // LibreDWG DwgArcEntity angles are in radians
        const a0Deg = (Number(raw.startAngle ?? 0) * 180) / Math.PI;
        const a1Deg = (Number(raw.endAngle ?? Math.PI * 2) * 180) / Math.PI;
        const pts = sampleArc(c.x ?? 0, c.y ?? 0, r, a0Deg, a1Deg, true).map(([x, y]) =>
          xform(x, y)
        );
        rawEntities.push({ layer: entLayer, path: pts, closed: false });
      }
    } else if (type === "ELLIPSE") {
      const c = raw.center as { x?: number; y?: number } | undefined;
      const maj = raw.majorAxisEndPoint as { x?: number; y?: number } | undefined;
      if (c && maj) {
        const cx = c.x ?? 0;
        const cy = c.y ?? 0;
        const mx = maj.x ?? 10;
        const my = maj.y ?? 0;
        const ratio = Number(raw.axisRatio ?? 1);
        const t0 = Number(raw.startAngle ?? 0);
        const t1 = Number(raw.endAngle ?? Math.PI * 2);
        const majorLen = Math.hypot(mx, my);
        const rot = Math.atan2(my, mx);
        const minorLen = majorLen * ratio;
        const steps = 64;
        const pts: [number, number][] = [];
        for (let s = 0; s <= steps; s++) {
          const t = t0 + ((t1 - t0) * s) / steps;
          const lx = majorLen * Math.cos(t);
          const ly = minorLen * Math.sin(t);
          pts.push(
            xform(
              cx + lx * Math.cos(rot) - ly * Math.sin(rot),
              cy + lx * Math.sin(rot) + ly * Math.cos(rot)
            )
          );
        }
        rawEntities.push({
          layer: entLayer,
          path: pts,
          closed: Math.abs(t1 - t0) >= Math.PI * 1.99,
        });
      }
    } else if (type === "LWPOLYLINE" || type === "POLYLINE2D" || type === "POLYLINE3D") {
      const verts = (raw.vertices as { x?: number; y?: number; bulge?: number }[]) ?? [];
      const flag = Number(raw.flag ?? 0);
      const isClosed = (flag & 1) !== 0 || Boolean(raw.closed);
      if (verts.length >= 2) {
        const localPts: [number, number][] = [[verts[0].x ?? 0, verts[0].y ?? 0]];
        for (let v = 0; v < verts.length - 1; v++) {
          localPts.push(
            ...sampleBulgeSegment(
              [verts[v].x ?? 0, verts[v].y ?? 0],
              [verts[v + 1].x ?? 0, verts[v + 1].y ?? 0],
              Number(verts[v].bulge ?? 0)
            )
          );
        }
        if (isClosed) {
          localPts.push(
            ...sampleBulgeSegment(
              [verts[verts.length - 1].x ?? 0, verts[verts.length - 1].y ?? 0],
              [verts[0].x ?? 0, verts[0].y ?? 0],
              Number(verts[verts.length - 1].bulge ?? 0)
            )
          );
        }
        rawEntities.push({
          layer: entLayer,
          path: localPts.map(([x, y]) => xform(x, y)),
          closed: isClosed,
        });
      }
    } else if (type === "SPLINE") {
      const fit = (raw.fitPoints as { x?: number; y?: number }[]) ?? [];
      const ctrl = (raw.controlPoints as { x?: number; y?: number }[]) ?? [];
      const src = fit.length >= 2 ? fit : ctrl;
      if (src.length >= 2) {
        rawEntities.push({
          layer: entLayer,
          path: src.map((p) => xform(p.x ?? 0, p.y ?? 0)),
          closed: Boolean(raw.closed),
        });
      }
    } else if (type === "INSERT" && depth < 4) {
      const blkName = String(raw.name || "");
      const blkEnts = blockMap.get(blkName);
      if (blkEnts) {
        const ins = (raw.insertionPoint as { x?: number; y?: number }) ?? { x: 0, y: 0 };
        const bx = Number(raw.xScale ?? 1);
        const by = Number(raw.yScale ?? 1);
        const brot = Number(raw.rotation ?? 0);
        const [ntx, nty] = xform(ins.x ?? 0, ins.y ?? 0);
        for (const child of blkEnts) {
          pushEntity(
            child,
            ntx,
            nty,
            sx * bx,
            sy * by,
            rotRad + brot,
            entLayer,
            depth + 1
          );
        }
      }
    }
  };

  for (const entity of db.entities ?? []) {
    pushEntity(entity as unknown as Record<string, unknown>);
  }

  return normalizeImportedEntities(rawEntities, layerColors, fileName, "dwg");
}
