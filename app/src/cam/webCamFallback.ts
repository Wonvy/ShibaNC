import { ProgramPayloadDto } from "../types";
import { parseGcodeInBrowser } from "../webFallback";
import {
  CamGenerateResultDto,
  CamOperation,
  CamPreviewPolyline,
  CamProject,
} from "./types";

function buildRoundedRect(
  cx: number,
  cy: number,
  w: number,
  h: number,
  r: number
): [number, number][] {
  const hw = Math.max(w * 0.5, 0.1);
  const hh = Math.max(h * 0.5, 0.1);
  const cr = Math.min(Math.max(r, 0), Math.min(hw, hh) - 1e-4);
  if (cr <= 0.02) {
    return [
      [cx - hw, cy - hh],
      [cx + hw, cy - hh],
      [cx + hw, cy + hh],
      [cx - hw, cy + hh],
      [cx - hw, cy - hh],
    ];
  }
  const steps = 8;
  const corners: [number, number, number, number][] = [
    [cx + hw - cr, cy - hh + cr, -Math.PI / 2, 0],
    [cx + hw - cr, cy + hh - cr, 0, Math.PI / 2],
    [cx - hw + cr, cy + hh - cr, Math.PI / 2, Math.PI],
    [cx - hw + cr, cy - hh + cr, Math.PI, Math.PI * 1.5],
  ];
  const pts: [number, number][] = [];
  for (const [ax, ay, a0, a1] of corners) {
    for (let s = 0; s <= steps; s++) {
      const a = a0 + ((a1 - a0) * s) / steps;
      pts.push([ax + cr * Math.cos(a), ay + cr * Math.sin(a)]);
    }
  }
  pts.push(pts[0]);
  return pts;
}

function buildCircle(cx: number, cy: number, r: number): [number, number][] {
  const rad = Math.max(r, 0.05);
  const segs = Math.min(120, Math.max(32, Math.ceil((2 * Math.PI * rad) / 0.6)));
  const pts: [number, number][] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (2 * Math.PI * i) / segs;
    pts.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
  }
  return pts;
}

function orientLoop(
  pts: [number, number][],
  dir: "cw" | "ccw"
): [number, number][] {
  if (pts.length < 3) return pts;
  let area2 = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    area2 += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  }
  const isCcw = area2 > 0;
  const wantCcw = dir === "ccw";
  return isCcw === wantCcw ? pts : [...pts].reverse();
}

interface ResolvedPass {
  z: number;
  radialOffset: number;
}

function resolvedPassesForOp(topZ: number, op: CamOperation): ResolvedPass[] {
  const startD = Math.max(op.start_depth ?? 0, 0);
  if (op.use_custom_passes && op.custom_passes && op.custom_passes.length > 0) {
    let acc = startD;
    return op.custom_passes.map((p) => {
      acc += Math.max(p.depth, 0.05);
      return { z: topZ - acc, radialOffset: p.radial_offset ?? 0 };
    });
  }
  const cutDepth = Math.max(op.cut_depth, 0.05);
  const stepdown = Math.min(Math.max(op.stepdown, 0.05), cutDepth);
  const n = Math.max(1, Math.ceil(cutDepth / stepdown));
  const out: ResolvedPass[] = [];
  for (let i = 1; i <= n; i++) {
    out.push({ z: topZ - startD - Math.min(i * stepdown, cutDepth), radialOffset: 0 });
  }
  return out;
}

function zPassesForOp(topZ: number, op: CamOperation): number[] {
  return resolvedPassesForOp(topZ, op).map((p) => p.z);
}

/** True miter-clamped 2D polygon offset for closed polylines (positive = expand, negative = shrink). */
function offsetClosedLoop(pts: [number, number][], delta: number): [number, number][] {
  if (Math.abs(delta) < 1e-4 || pts.length < 4) return pts;
  const last = pts.length - 1;
  const isClosed = Math.hypot(pts[0][0] - pts[last][0], pts[0][1] - pts[last][1]) < 0.05;
  if (!isClosed) return pts;
  const core = pts.slice(0, last);
  const n = core.length;
  if (n < 3) return pts;

  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = core[i];
    const b = core[(i + 1) % n];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  const orientSign = area2 >= 0 ? 1 : -1;
  const miterLimit = Math.abs(delta) * 2.2;
  const out: [number, number][] = [];

  for (let i = 0; i < n; i++) {
    const prev = core[(i + n - 1) % n];
    const curr = core[i];
    const next = core[(i + 1) % n];
    const e1x = curr[0] - prev[0];
    const e1y = curr[1] - prev[1];
    const l1 = Math.hypot(e1x, e1y);
    const e2x = next[0] - curr[0];
    const e2y = next[1] - curr[1];
    const l2 = Math.hypot(e2x, e2y);
    if (l1 < 1e-5 || l2 < 1e-5) {
      out.push(curr);
      continue;
    }
    const n1x = (e1y / l1) * orientSign;
    const n1y = (-e1x / l1) * orientSign;
    const n2x = (e2y / l2) * orientSign;
    const n2y = (-e2x / l2) * orientSign;
    const bx = n1x + n2x;
    const by = n1y + n2y;
    const blen = Math.hypot(bx, by);
    if (blen < 1e-4) {
      out.push([curr[0] + n1x * delta, curr[1] + n1y * delta]);
    } else {
      const ux = bx / blen;
      const uy = by / blen;
      const cosHalf = Math.max(ux * n1x + uy * n1y, 0.25);
      const dist = Math.max(-miterLimit, Math.min(miterLimit, delta / cosHalf));
      out.push([curr[0] + ux * dist, curr[1] + uy * dist]);
    }
  }
  if (out.length > 0) out.push(out[0]);
  return out;
}

export interface WebCamBuildResult {
  result: CamGenerateResultDto;
  gcode: string;
  previewPayload: ProgramPayloadDto;
  segmentsBuffer: ArrayBuffer;
}

export function buildCamProjectInBrowser(project: CamProject): WebCamBuildResult {
  const t0 = performance.now();
  const enabledOps = project.operations.filter((o) => o.enabled);
  if (enabledOps.length === 0) {
    throw new Error("At least one operation must be enabled");
  }

  const lines: string[] = [];
  const previewPaths: CamPreviewPolyline[] = [];
  const szX = project.stock.max[0] - project.stock.min[0];
  const szY = project.stock.max[1] - project.stock.min[1];
  const szZ = project.stock.max[2] - project.stock.min[2];

  lines.push("(Generated by ShibaNC CAM Studio)");
  lines.push(`(Project: ${project.project_name})`);
  lines.push(
    `(Stock: X=${szX.toFixed(3)} Y=${szY.toFixed(3)} Z=${szZ.toFixed(3)})`
  );
  lines.push("G90 G17 G21");

  const topZ = project.stock.max[2];

  for (const op of enabledOps) {
    emitOp(op, topZ, lines, previewPaths);
  }

  lines.push("M5");
  lines.push(`G0 Z${(topZ + 10).toFixed(3)}`);
  lines.push("M30");

  const gcode = lines.join("\n");
  const ext =
    project.post_preset === "relief_tap"
      ? "tap"
      : project.post_preset === "grbl_gcode"
      ? "gcode"
      : "nc";
  const base = (project.project_name || "shibanc_cam").trim().replace(/[^\w.-]+/g, "_");
  const fileName = `${base || "shibanc_cam"}.${ext}`;

  const parsed = parseGcodeInBrowser(gcode, fileName, ext);
  parsed.dto.stock = { ...project.stock, inferred: false };
  parsed.dto.tool = { ...enabledOps[0].tool, inferred: false };

  return {
    gcode,
    previewPayload: parsed.dto,
    segmentsBuffer: parsed.segmentsBuffer,
    result: {
      file_name: fileName,
      file_ext: ext,
      stats: parsed.dto.stats,
      generation_time_ms: performance.now() - t0,
      preview_paths: previewPaths,
      gcode_preview_lines: parsed.dto.preview_lines,
    },
  };
}

function emitOp(
  op: CamOperation,
  topZ: number,
  lines: string[],
  previewPaths: CamPreviewPolyline[]
) {
  const safeZ = topZ + Math.max(op.safe_z, 1);
  const cutDepth = Math.max(op.cut_depth, 0.05);
  const stepdown = Math.min(Math.max(op.stepdown, 0.05), cutDepth);
  const feed = Math.max(op.feed_rate, 20);
  const plunge = Math.max(op.plunge_rate, 10);
  const toolR = Math.max(op.tool.diameter * 0.5, 0.1);

  lines.push(`(=== ${op.name} ===)`);
  lines.push(`M3 S${Math.round(op.spindle_rpm)}`);

  if (op.kind === "profile") {
    const offset =
      op.profile_side === "outside"
        ? toolR
        : op.profile_side === "inside"
        ? -toolR
        : 0;
    let loops: [number, number][][] = [];
    if (op.shape.kind === "rect") {
      loops = [
        buildRoundedRect(
          op.shape.center_x,
          op.shape.center_y,
          Math.max(op.shape.width + 2 * offset, 0.2),
          Math.max(op.shape.height + 2 * offset, 0.2),
          Math.max(op.shape.corner_radius + offset, 0)
        ),
      ];
    } else if (op.shape.kind === "circle") {
      loops = [
        buildCircle(
          op.shape.center_x,
          op.shape.center_y,
          Math.max(op.shape.diameter * 0.5 + offset, 0.1)
        ),
      ];
    } else if (op.shape.kind === "polylines") {
      loops = op.shape.paths
        .filter((p) => p.length >= 2)
        .map((p) => (Math.abs(offset) > 1e-4 ? offsetClosedLoop(p, offset) : p));
    }
    const sideSign =
      op.profile_side === "outside" ? 1 : op.profile_side === "inside" ? -1 : 1;
    const passes = resolvedPassesForOp(topZ, op);
    for (const rawLoop of loops) {
      if (rawLoop.length < 2) continue;
      let baseLoop = orientLoop(rawLoop, op.cut_direction ?? "cw");
      const isClosed =
        rawLoop.length >= 3 &&
        Math.hypot(
          rawLoop[0][0] - rawLoop[rawLoop.length - 1][0],
          rawLoop[0][1] - rawLoop[rawLoop.length - 1][1]
        ) < 1e-2;
      if (isClosed) {
        const core = baseLoop.slice(0, -1);
        let minX = Infinity,
          maxX = -Infinity,
          minY = Infinity,
          maxY = -Infinity;
        for (const [px, py] of core) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
        const cx = (minX + maxX) * 0.5;
        const cy = (minY + maxY) * 0.5;
        const pos = op.entry_position ?? "bottom_left";
        const target: [number, number] =
          pos === "top_left"
            ? [minX, maxY]
            : pos === "top_mid"
            ? [cx, maxY]
            : pos === "top_right"
            ? [maxX, maxY]
            : pos === "mid_left"
            ? [minX, cy]
            : pos === "center"
            ? [cx, cy]
            : pos === "mid_right"
            ? [maxX, cy]
            : pos === "bottom_mid"
            ? [cx, minY]
            : pos === "bottom_right"
            ? [maxX, minY]
            : [minX, minY];

        let bestIdx = 0;
        let bestD2 = Infinity;
        for (let i = 0; i < core.length; i++) {
          const d2 = (core[i][0] - target[0]) ** 2 + (core[i][1] - target[1]) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = i;
          }
        }
        if (bestIdx > 0) {
          baseLoop = [...core.slice(bestIdx), ...core.slice(0, bestIdx)];
          baseLoop.push(baseLoop[0]);
        }
      }
      previewPaths.push({ op_id: op.id, is_rapid: false, points: baseLoop });
      lines.push(`G0 X${baseLoop[0][0].toFixed(3)} Y${baseLoop[0][1].toFixed(3)} Z${safeZ.toFixed(3)}`);
      let prevZ = topZ - Math.max(op.start_depth ?? 0, 0);
      for (const pass of passes) {
        const z = pass.z;
        const extra = Math.abs(pass.radialOffset) > 1e-4 ? pass.radialOffset * sideSign : 0;
        const loop = Math.abs(extra) > 1e-4 ? offsetClosedLoop(baseLoop, extra) : baseLoop;
        if (op.entry_mode === "ramp" && loop.length >= 2) {
          const mx = (loop[0][0] + loop[1][0]) * 0.5;
          const my = (loop[0][1] + loop[1][1]) * 0.5;
          const mz = (prevZ + z) * 0.5;
          lines.push(`G1 X${mx.toFixed(3)} Y${my.toFixed(3)} Z${mz.toFixed(3)} F${Math.max(plunge, feed * 0.5).toFixed(0)}`);
          lines.push(`G1 X${loop[0][0].toFixed(3)} Y${loop[0][1].toFixed(3)} Z${z.toFixed(3)} F${Math.max(plunge, feed * 0.5).toFixed(0)}`);
        } else if (op.entry_mode === "spiral") {
          const sr = Math.min(Math.max(toolR * 0.35, 0.2), 2.0);
          for (let s = 1; s <= 8; s++) {
            const t = s / 8;
            const a = Math.PI * 2 * t;
            const sz = prevZ + (z - prevZ) * t;
            lines.push(
              `G1 X${(loop[0][0] + sr * (Math.cos(a) - 1)).toFixed(3)} Y${(loop[0][1] + sr * Math.sin(a)).toFixed(3)} Z${sz.toFixed(3)} F${Math.max(plunge, feed * 0.5).toFixed(0)}`
            );
          }
        } else {
          lines.push(`G1 X${loop[0][0].toFixed(3)} Y${loop[0][1].toFixed(3)} Z${z.toFixed(3)} F${plunge.toFixed(0)}`);
        }
        prevZ = z;
        for (let i = 1; i < loop.length; i++) {
          lines.push(`G1 X${loop[i][0].toFixed(3)} Y${loop[i][1].toFixed(3)} Z${z.toFixed(3)} F${feed.toFixed(0)}`);
        }
      }
      lines.push(`G0 Z${safeZ.toFixed(3)}`);
    }
  } else if (op.kind === "pocket") {
    const stepover = Math.max(op.tool.diameter * (op.stepover_pct / 100), 0.1);
    const rings: [number, number][][] = [];
    if (op.shape.kind === "rect") {
      let inset = toolR;
      while (op.shape.width - 2 * inset > 0.1 && op.shape.height - 2 * inset > 0.1) {
        rings.push(
          buildRoundedRect(
            op.shape.center_x,
            op.shape.center_y,
            op.shape.width - 2 * inset,
            op.shape.height - 2 * inset,
            Math.max(op.shape.corner_radius - inset, 0)
          )
        );
        inset += stepover;
      }
    } else if (op.shape.kind === "circle") {
      let r = op.shape.diameter * 0.5 - toolR;
      while (r > 0.1) {
        rings.push(buildCircle(op.shape.center_x, op.shape.center_y, r));
        r -= stepover;
      }
    } else if (op.shape.kind === "polylines") {
      for (const poly of op.shape.paths) {
        if (poly.length < 3) continue;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const p of poly) {
          if (p[1] < minY) minY = p[1];
          if (p[1] > maxY) maxY = p[1];
        }
        let rev = false;
        for (let y = minY + toolR; y <= maxY - toolR; y += stepover) {
          const xs: number[] = [];
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i];
            const b = poly[(i + 1) % poly.length];
            if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
              const t = (y - a[1]) / (b[1] - a[1]);
              xs.push(a[0] + t * (b[0] - a[0]));
            }
          }
          xs.sort((a, b) => a - b);
          for (let k = 0; k + 1 < xs.length; k += 2) {
            const x0 = xs[k] + toolR;
            const x1 = xs[k + 1] - toolR;
            if (x1 > x0 + 0.05) {
              rings.push(rev ? [[x1, y], [x0, y]] : [[x0, y], [x1, y]]);
            }
          }
          rev = !rev;
        }
      }
    }
    rings.reverse();
    for (let i = 0; i < rings.length; i++) {
      rings[i] = orientLoop(rings[i], op.cut_direction ?? "cw");
    }
    for (const r of rings) {
      previewPaths.push({ op_id: op.id, is_rapid: false, points: r });
    }
    if (rings.length === 0) return;
    for (const z of zPassesForOp(topZ, op)) {
      const p0 = rings[0][0];
      lines.push(`G0 X${p0[0].toFixed(3)} Y${p0[1].toFixed(3)} Z${safeZ.toFixed(3)}`);
      lines.push(`G1 Z${z.toFixed(3)} F${plunge.toFixed(0)}`);
      for (const ring of rings) {
        for (const pt of ring) {
          lines.push(`G1 X${pt[0].toFixed(3)} Y${pt[1].toFixed(3)} Z${z.toFixed(3)} F${feed.toFixed(0)}`);
        }
      }
      lines.push(`G0 Z${safeZ.toFixed(3)}`);
    }
  } else if (op.kind === "drill") {
    const holes: [number, number][] = [];
    if (op.shape.kind === "hole_grid") {
      const c = Math.max(1, Math.min(32, op.shape.cols));
      const r = Math.max(1, Math.min(32, op.shape.rows));
      const tx = (c - 1) * op.shape.spacing_x;
      const ty = (r - 1) * op.shape.spacing_y;
      for (let ri = 0; ri < r; ri++) {
        for (let ci = 0; ci < c; ci++) {
          holes.push([
            op.shape.center_x - tx * 0.5 + ci * op.shape.spacing_x,
            op.shape.center_y - ty * 0.5 + ri * op.shape.spacing_y,
          ]);
        }
      }
    } else if (op.shape.kind === "circle") {
      holes.push([op.shape.center_x, op.shape.center_y]);
    } else if (op.shape.kind === "polylines") {
      for (const path of op.shape.paths) {
        if (path.length === 0) continue;
        let minX = Infinity,
          maxX = -Infinity,
          minY = Infinity,
          maxY = -Infinity;
        for (const [px, py] of path) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
        holes.push([(minX + maxX) * 0.5, (minY + maxY) * 0.5]);
      }
    }
    const zBot = topZ - cutDepth;
    for (const [hx, hy] of holes) {
      previewPaths.push({
        op_id: op.id,
        is_rapid: false,
        points: buildCircle(hx, hy, Math.max(toolR, 1)),
      });
      lines.push(`G0 X${hx.toFixed(3)} Y${hy.toFixed(3)} Z${safeZ.toFixed(3)}`);
      lines.push(
        `G83 X${hx.toFixed(3)} Y${hy.toFixed(3)} Z${zBot.toFixed(3)} R${(topZ + 1.5).toFixed(3)} Q${stepdown.toFixed(3)} F${plunge.toFixed(0)}`
      );
    }
    if (holes.length > 0) {
      lines.push("G80");
      lines.push(`G0 Z${safeZ.toFixed(3)}`);
    }
  } else if (op.kind === "relief_raster" && op.shape.kind === "heightmap") {
    const { width, height, size_x, size_y, center_x, center_y, invert, pixels } = op.shape;
    if (pixels.length < width * height) return;
    const minX = center_x - size_x * 0.5;
    const minY = center_y - size_y * 0.5;
    const rTop = topZ - Math.max(op.relief_top_margin, 0);
    const rBot = rTop - cutDepth;
    const stepover = Math.max(op.tool.diameter * (op.stepover_pct / 100), 0.35);
    const numRows = Math.min(180, Math.max(8, Math.ceil(size_y / stepover)));
    const numCols = Math.min(180, Math.max(16, Math.ceil(size_x / stepover)));

    const sampleZ = (x: number, y: number) => {
      const ix = Math.min(width - 1, Math.max(0, Math.round(((x - minX) / size_x) * (width - 1))));
      const iy = Math.min(height - 1, Math.max(0, Math.round((((minY + size_y) - y) / size_y) * (height - 1))));
      const norm = (pixels[iy * width + ix] ?? 0) / 255;
      const h = invert ? 1 - norm : norm;
      return rBot + h * cutDepth;
    };

    lines.push(`G0 X${minX.toFixed(3)} Y${minY.toFixed(3)} Z${safeZ.toFixed(3)}`);
    for (let row = 0; row < numRows; row++) {
      const y = minY + (row / (numRows - 1)) * size_y;
      const rev = row % 2 === 1;
      if (row % Math.max(1, Math.floor(numRows / 36)) === 0) {
        previewPaths.push({
          op_id: op.id,
          is_rapid: false,
          points: [
            [minX, y],
            [minX + size_x, y],
          ],
        });
      }
      for (let ci = 0; ci < numCols; ci++) {
        const col = rev ? numCols - 1 - ci : ci;
        const x = minX + (col / (numCols - 1)) * size_x;
        const z = sampleZ(x, y);
        lines.push(`G1 X${x.toFixed(3)} Y${y.toFixed(3)} Z${z.toFixed(3)} F${feed.toFixed(0)}`);
      }
    }
    lines.push(`G0 Z${safeZ.toFixed(3)}`);
  }
}
