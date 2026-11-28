import { StockSpec, ToolSpec, ToolpathStats } from "../types";

export type PostPreset = "standard_nc" | "relief_tap" | "grbl_gcode";
export type ProfileSide = "outside" | "inside" | "on_line";
export type EntryMode = "plunge" | "ramp" | "spiral";
export type EntryPosition =
  | "top_left"
  | "top_mid"
  | "top_right"
  | "mid_left"
  | "center"
  | "mid_right"
  | "bottom_left"
  | "bottom_mid"
  | "bottom_right";
export type CutDirection = "cw" | "ccw";
export type ReliefDirection = "horizontal_x" | "vertical_y" | "cross";
export type OperationKind = "profile" | "pocket" | "drill" | "relief_raster";

export type CamShapeSource =
  | {
      kind: "rect";
      width: number;
      height: number;
      corner_radius: number;
      center_x: number;
      center_y: number;
    }
  | {
      kind: "circle";
      diameter: number;
      center_x: number;
      center_y: number;
    }
  | {
      kind: "hole_grid";
      cols: number;
      rows: number;
      spacing_x: number;
      spacing_y: number;
      center_x: number;
      center_y: number;
    }
  | {
      kind: "polylines";
      paths: [number, number][][];
      closed: boolean;
    }
  | {
      kind: "heightmap";
      width: number;
      height: number;
      size_x: number;
      size_y: number;
      center_x: number;
      center_y: number;
      invert: boolean;
      pixels: number[];
    };

export interface CamLayer {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  locked: boolean;
  /** CAD vector polylines belonging to this layer (from imported DXF/DWG/SVG) */
  paths: [number, number][][];
  /** Optional parallel array of group IDs (null = ungrouped); preserves each contour's original layer */
  pathGroups?: (string | null)[];
  closed: boolean;
  source_file?: string;
}

export const LAYER_PRESET_COLORS = [
  "#0ea5e9", // Sky Blue
  "#10b981", // Emerald
  "#f59e0b", // Amber
  "#ef4444", // Red
  "#a855f7", // Purple
  "#ec4899", // Pink
  "#06b6d4", // Cyan
  "#84cc16", // Lime
];

export interface CustomPassLevel {
  /** Cut depth increment for this pass (mm) */
  depth: number;
  /** Horizontal radial allowance / extra offset for this pass (mm, 0 = final contour) */
  radial_offset?: number;
  /** Optional per-pass cutting feedrate override (mm/min) */
  feed_rate?: number;
}

export interface CamOperation {
  id: string;
  name: string;
  enabled: boolean;
  layer_id: string;
  kind: OperationKind;
  tool: ToolSpec;
  shape: CamShapeSource;
  /** Start depth below stock top (positive mm, default 0) */
  start_depth?: number;
  cut_depth: number;
  stepdown: number;
  /** When true, uses `custom_passes` instead of uniform `stepdown` */
  use_custom_passes?: boolean;
  /** Per-layer depth & radial allowance settings */
  custom_passes?: CustomPassLevel[];
  stepover_pct: number;
  safe_z: number;
  feed_rate: number;
  plunge_rate: number;
  spindle_rpm: number;
  profile_side: ProfileSide;
  tab_count: number;
  tab_width: number;
  tab_height: number;
  relief_direction: ReliefDirection;
  relief_top_margin: number;
  entry_mode: EntryMode;
  entry_position: EntryPosition;
  cut_direction: CutDirection;
  /** Client-only display name for imported image/SVG asset */
  asset_label?: string;
}

export interface CamProject {
  project_name: string;
  stock: StockSpec;
  post_preset: PostPreset;
  layers: CamLayer[];
  operations: CamOperation[];
}

export interface CamPreviewPolyline {
  op_id: string;
  is_rapid: boolean;
  points: [number, number][];
}

export interface CamGenerateResultDto {
  file_name: string;
  file_ext: string;
  stats: ToolpathStats;
  generation_time_ms: number;
  preview_paths: CamPreviewPolyline[];
  gcode_preview_lines: string[];
}

export function createBuiltinReliefPixels(w = 96, h = 96): number[] {
  const pixels = new Array<number>(w * h);
  for (let y = 0; y < h; y++) {
    const ny = (y / (h - 1)) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const nx = (x / (w - 1)) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const ang = Math.atan2(ny, nx);
      if (r > 0.94) {
        pixels[y * w + x] = 0;
        continue;
      }
      // Sculpted lotus medallion relief heightmap
      const rim = Math.exp(-Math.pow((r - 0.86) / 0.055, 2)) * 0.72;
      const petals =
        r < 0.78
          ? Math.pow(0.5 + 0.5 * Math.cos(ang * 8), 1.6) *
            Math.sin(Math.min(r / 0.78, 1) * Math.PI) *
            0.78
          : 0;
      const dome = Math.max(0, 1 - Math.pow(r / 0.34, 2)) * 0.92;
      const val = Math.min(1, Math.max(0, Math.max(rim, petals, dome)));
      pixels[y * w + x] = Math.round(val * 255);
    }
  }
  return pixels;
}

export function createDefaultOperation(
  kind: OperationKind,
  index: number,
  layerId = "layer_default",
  initialPaths: [number, number][][] = []
): CamOperation {
  const id = `op_${Date.now().toString(36)}_${index}`;
  if (kind === "relief_raster") {
    return {
      id,
      name: `Relief ${index}`,
      enabled: true,
      layer_id: layerId,
      kind: "relief_raster",
      tool: {
        id: 1,
        kind: "tapered_ball_nose",
        diameter: 3.175,
        tip_radius: 0.5,
        half_angle_deg: 3.5,
        flute_length: 24,
        inferred: false,
      },
      shape: {
        kind: "heightmap",
        width: 96,
        height: 96,
        size_x: 76,
        size_y: 76,
        center_x: 0,
        center_y: 0,
        invert: false,
        pixels: createBuiltinReliefPixels(96, 96),
      },
      cut_depth: 6.5,
      stepdown: 6.5,
      stepover_pct: 18,
      safe_z: 5,
      feed_rate: 1800,
      plunge_rate: 400,
      spindle_rpm: 18000,
      profile_side: "on_line",
      tab_count: 0,
      tab_width: 6,
      tab_height: 2,
      relief_direction: "horizontal_x",
      relief_top_margin: 0.5,
      entry_mode: "plunge",
      entry_position: "bottom_left",
      cut_direction: "cw",
      asset_label: "Lotus Medallion (Built-in)",
    };
  }
  if (kind === "pocket") {
    return {
      id,
      name: `Pocket ${index}`,
      enabled: true,
      layer_id: layerId,
      kind: "pocket",
      tool: {
        id: 1,
        kind: "flat_end_mill",
        diameter: 6.0,
        tip_radius: 0.0,
        half_angle_deg: 0.0,
        flute_length: 22,
        inferred: false,
      },
      shape: {
        kind: "polylines",
        paths: initialPaths,
        closed: true,
      },
      cut_depth: 4.0,
      stepdown: 2.0,
      stepover_pct: 45,
      safe_z: 5,
      feed_rate: 1200,
      plunge_rate: 350,
      spindle_rpm: 16000,
      profile_side: "inside",
      tab_count: 0,
      tab_width: 6,
      tab_height: 2,
      relief_direction: "horizontal_x",
      relief_top_margin: 0,
      entry_mode: "ramp",
      entry_position: "bottom_left",
      cut_direction: "cw",
    };
  }
  if (kind === "drill") {
    return {
      id,
      name: `Drill ${index}`,
      enabled: true,
      layer_id: layerId,
      kind: "drill",
      tool: {
        id: 2,
        kind: "flat_end_mill",
        diameter: 4.0,
        tip_radius: 0.0,
        half_angle_deg: 0.0,
        flute_length: 20,
        inferred: false,
      },
      shape: {
        kind: "polylines",
        paths: initialPaths,
        closed: false,
      },
      cut_depth: 12.0,
      stepdown: 3.0,
      stepover_pct: 50,
      safe_z: 5,
      feed_rate: 600,
      plunge_rate: 240,
      spindle_rpm: 12000,
      profile_side: "on_line",
      tab_count: 0,
      tab_width: 6,
      tab_height: 2,
      relief_direction: "horizontal_x",
      relief_top_margin: 0,
      entry_mode: "plunge",
      entry_position: "bottom_left",
      cut_direction: "cw",
    };
  }
  // profile
  return {
    id,
    name: `Profile ${index}`,
    enabled: true,
    layer_id: layerId,
    kind: "profile",
    tool: {
      id: 1,
      kind: "flat_end_mill",
      diameter: 6.0,
      tip_radius: 0.0,
      half_angle_deg: 0.0,
      flute_length: 24,
      inferred: false,
    },
    shape: {
      kind: "polylines",
      paths: initialPaths,
      closed: true,
    },
    cut_depth: 12.0,
    stepdown: 3.0,
    stepover_pct: 50,
    safe_z: 5,
    feed_rate: 1400,
    plunge_rate: 360,
    spindle_rpm: 16000,
    profile_side: "outside",
    tab_count: 4,
    tab_width: 6,
    tab_height: 2,
    relief_direction: "horizontal_x",
    relief_top_margin: 0,
    entry_mode: "ramp",
    entry_position: "bottom_left",
    cut_direction: "cw",
  };
}

/** Convert any 2D shape source into polyline loops so multiple operations can be merged cleanly. */
export function shapeToPolylineLoops(shape: CamShapeSource, toolRadius = 0): [number, number][][] {
  if (shape.kind === "polylines") {
    return shape.paths.map((p) => p.map(([x, y]) => [x, y] as [number, number]));
  }
  if (shape.kind === "rect") {
    const hw = Math.max(shape.width * 0.5, 0.1);
    const hh = Math.max(shape.height * 0.5, 0.1);
    const cr = Math.min(Math.max(shape.corner_radius, 0), Math.min(hw, hh) - 1e-4);
    const cx = shape.center_x;
    const cy = shape.center_y;
    if (cr <= 0.02) {
      return [[
        [cx - hw, cy - hh],
        [cx + hw, cy - hh],
        [cx + hw, cy + hh],
        [cx - hw, cy + hh],
        [cx - hw, cy - hh],
      ]];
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
    return [pts];
  }
  if (shape.kind === "circle") {
    const r = Math.max(shape.diameter * 0.5, 0.1);
    const segs = 48;
    const pts: [number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const a = (2 * Math.PI * i) / segs;
      pts.push([shape.center_x + r * Math.cos(a), shape.center_y + r * Math.sin(a)]);
    }
    return [pts];
  }
  if (shape.kind === "hole_grid") {
    const loops: [number, number][][] = [];
    const c = Math.max(1, Math.min(32, shape.cols));
    const r = Math.max(1, Math.min(32, shape.rows));
    const tx = (c - 1) * shape.spacing_x;
    const ty = (r - 1) * shape.spacing_y;
    const rad = Math.max(toolRadius, 1.5);
    for (let ri = 0; ri < r; ri++) {
      for (let ci = 0; ci < c; ci++) {
        const hx = shape.center_x - tx * 0.5 + ci * shape.spacing_x;
        const hy = shape.center_y - ty * 0.5 + ri * shape.spacing_y;
        const pts: [number, number][] = [];
        for (let i = 0; i <= 24; i++) {
          const a = (2 * Math.PI * i) / 24;
          pts.push([hx + rad * Math.cos(a), hy + rad * Math.sin(a)]);
        }
        loops.push(pts);
      }
    }
    return loops;
  }
  return [];
}

/** Merge 2+ selected operations into a single unified combined polyline operation. */
export function mergeOperations(ops: CamOperation[]): CamOperation {
  const base = ops[0];
  const mergedPaths: [number, number][][] = [];
  for (const op of ops) {
    mergedPaths.push(...shapeToPolylineLoops(op.shape, op.tool.diameter * 0.5));
  }
  return {
    ...base,
    id: `op_merged_${Date.now().toString(36)}`,
    name: `Merged (${ops.length})`,
    enabled: true,
    kind: base.kind === "pocket" ? "pocket" : "profile",
    profile_side: "on_line",
    asset_label: ops.map((o) => o.name).join(" + "),
    shape: {
      kind: "polylines",
      paths: mergedPaths,
      closed: true,
    },
  };
}

export function createInitialCamProject(): CamProject {
  return {
    project_name: "untitled_cam",
    stock: {
      min: [0, 0, -12],
      max: [120, 100, 0],
      inferred: true,
    },
    post_preset: "standard_nc",
    layers: [],
    operations: [],
  };
}
