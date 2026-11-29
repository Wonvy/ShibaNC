use std::f32::consts::TAU;

use rayon::prelude::*;
use shibanc_gcode::{StockSpec, ToolSpec};

use crate::types::{
    CamOperation, CamPreviewPolyline, CamShapeSource, CutDirection, EntryMode, EntryPosition,
    OperationKind, ProfileSide, ReliefDirection,
};

#[derive(Clone, Debug)]
pub enum MotionCmd {
    Rapid { x: f32, y: f32, z: f32 },
    Linear { x: f32, y: f32, z: f32, feed: f32 },
    DrillPeck {
        x: f32,
        y: f32,
        z_bottom: f32,
        r_plane: f32,
        peck_q: f32,
        feed: f32,
    },
    Comment(String),
}

pub struct OpToolpath {
    pub op_id: String,
    pub op_name: String,
    pub tool: ToolSpec,
    pub spindle_rpm: u32,
    pub commands: Vec<MotionCmd>,
    pub preview: Vec<CamPreviewPolyline>,
}

pub fn generate_operation(op: &CamOperation, stock: &StockSpec) -> OpToolpath {
    let top_z = stock.max[2];
    let safe_z = top_z + op.safe_z.max(1.0);
    let cut_depth = op.cut_depth.max(0.05);
    let stepdown = op.stepdown.clamp(0.05, cut_depth);
    let feed = op.feed_rate.max(20.0);
    let plunge = op.plunge_rate.max(10.0);

    let mut commands = Vec::new();
    let mut preview = Vec::new();
    commands.push(MotionCmd::Comment(format!("OP: {} ({:?})", op.name, op.kind)));

    match op.kind {
        OperationKind::Profile => {
            gen_profile(op, top_z, safe_z, cut_depth, stepdown, feed, plunge, &mut commands, &mut preview);
        }
        OperationKind::Pocket => {
            gen_pocket(op, top_z, safe_z, cut_depth, stepdown, feed, plunge, &mut commands, &mut preview);
        }
        OperationKind::Drill => {
            gen_drill(op, top_z, safe_z, cut_depth, stepdown, plunge, &mut commands, &mut preview);
        }
        OperationKind::ReliefRaster => {
            gen_relief(op, top_z, safe_z, cut_depth, feed, plunge, &mut commands, &mut preview);
        }
    }

    OpToolpath {
        op_id: op.id.clone(),
        op_name: op.name.clone(),
        tool: op.tool.clone(),
        spindle_rpm: op.spindle_rpm,
        commands,
        preview,
    }
}

struct ResolvedPass {
    z: f32,
    radial_offset: f32,
}

fn resolved_passes_for_op(top_z: f32, op: &CamOperation) -> Vec<ResolvedPass> {
    let start_d = op.start_depth.max(0.0);
    if op.use_custom_passes && !op.custom_passes.is_empty() {
        let mut acc = start_d;
        let mut out = Vec::with_capacity(op.custom_passes.len());
        for p in &op.custom_passes {
            let dz = p.depth.max(0.05);
            acc += dz;
            out.push(ResolvedPass {
                z: top_z - acc,
                radial_offset: p.radial_offset,
            });
        }
        return out;
    }
    let cut_depth = op.cut_depth.max(0.05);
    let stepdown = op.stepdown.max(0.05).min(cut_depth);
    let n = (cut_depth / stepdown).ceil().max(1.0) as u32;
    (1..=n)
        .map(|i| {
            let d = (i as f32 * stepdown).min(cut_depth);
            ResolvedPass {
                z: top_z - start_d - d,
                radial_offset: 0.0,
            }
        })
        .collect()
}

fn z_passes_for_op(top_z: f32, op: &CamOperation) -> Vec<f32> {
    resolved_passes_for_op(top_z, op)
        .into_iter()
        .map(|p| p.z)
        .collect()
}

/// True miter-clamped 2D polygon offset for closed polylines.
/// Positive `delta` expands outward; negative `delta` shrinks inward.
fn offset_closed_loop(pts: &[[f32; 2]], delta: f32) -> Vec<[f32; 2]> {
    if delta.abs() < 1e-4 || pts.len() < 4 {
        return pts.to_vec();
    }
    let last = pts.len() - 1;
    let is_closed = ((pts[0][0] - pts[last][0]).hypot(pts[0][1] - pts[last][1])) < 0.05;
    if !is_closed {
        return pts.to_vec();
    }
    let core = &pts[..last];
    let n = core.len();
    if n < 3 {
        return pts.to_vec();
    }
    // Signed area (>0 = CCW, outward normal is right-hand (dy, -dx))
    let mut area2 = 0.0f32;
    for i in 0..n {
        let a = core[i];
        let b = core[(i + 1) % n];
        area2 += a[0] * b[1] - b[0] * a[1];
    }
    let orient_sign = if area2 >= 0.0 { 1.0f32 } else { -1.0f32 };

    let mut out = Vec::with_capacity(n + 1);
    let miter_limit = delta.abs() * 2.2;
    for i in 0..n {
        let prev = core[(i + n - 1) % n];
        let curr = core[i];
        let next = core[(i + 1) % n];

        let e1x = curr[0] - prev[0];
        let e1y = curr[1] - prev[1];
        let l1 = e1x.hypot(e1y);
        let e2x = next[0] - curr[0];
        let e2y = next[1] - curr[1];
        let l2 = e2x.hypot(e2y);
        if l1 < 1e-5 || l2 < 1e-5 {
            out.push(curr);
            continue;
        }
        // Outward unit normals for CCW loop: (ey/l, -ex/l); multiplied by orient_sign
        let n1x = (e1y / l1) * orient_sign;
        let n1y = (-e1x / l1) * orient_sign;
        let n2x = (e2y / l2) * orient_sign;
        let n2y = (-e2x / l2) * orient_sign;

        let bx = n1x + n2x;
        let by = n1y + n2y;
        let blen = bx.hypot(by);
        if blen < 1e-4 {
            out.push([curr[0] + n1x * delta, curr[1] + n1y * delta]);
        } else {
            let ux = bx / blen;
            let uy = by / blen;
            let cos_half = (ux * n1x + uy * n1y).max(0.25);
            let dist = (delta / cos_half).clamp(-miter_limit, miter_limit);
            out.push([curr[0] + ux * dist, curr[1] + uy * dist]);
        }
    }
    if let Some(&first) = out.first() {
        out.push(first);
    }
    out
}

fn build_rounded_rect_loop(cx: f32, cy: f32, w: f32, h: f32, r: f32) -> Vec<[f32; 2]> {
    let hw = (w * 0.5).max(0.1);
    let hh = (h * 0.5).max(0.1);
    let cr = r.clamp(0.0, hw.min(hh) - 1e-4);

    if cr <= 0.02 {
        return vec![
            [cx - hw, cy - hh],
            [cx + hw, cy - hh],
            [cx + hw, cy + hh],
            [cx - hw, cy + hh],
            [cx - hw, cy - hh],
        ];
    }

    let arc_steps = 10usize;
    let corners = [
        (cx + hw - cr, cy - hh + cr, -std::f32::consts::FRAC_PI_2, 0.0),
        (cx + hw - cr, cy + hh - cr, 0.0, std::f32::consts::FRAC_PI_2),
        (cx - hw + cr, cy + hh - cr, std::f32::consts::FRAC_PI_2, std::f32::consts::PI),
        (cx - hw + cr, cy - hh + cr, std::f32::consts::PI, 1.5 * std::f32::consts::PI),
    ];

    let mut pts = Vec::with_capacity(corners.len() * (arc_steps + 1) + 1);
    for (ax, ay, a0, a1) in corners {
        for s in 0..=arc_steps {
            let t = s as f32 / arc_steps as f32;
            let ang = a0 + (a1 - a0) * t;
            pts.push([ax + cr * ang.cos(), ay + cr * ang.sin()]);
        }
    }
    if let Some(&first) = pts.first() {
        pts.push(first);
    }
    pts
}

fn build_circle_loop(cx: f32, cy: f32, radius: f32) -> Vec<[f32; 2]> {
    let r = radius.max(0.05);
    let segs = ((TAU * r / 0.4).ceil() as usize).clamp(32, 180);
    let mut pts = Vec::with_capacity(segs + 1);
    for i in 0..=segs {
        let ang = TAU * (i as f32 / segs as f32);
        pts.push([cx + r * ang.cos(), cy + r * ang.sin()]);
    }
    pts
}

fn polyline_length(pts: &[[f32; 2]]) -> f32 {
    pts.windows(2)
        .map(|w| {
            let dx = w[1][0] - w[0][0];
            let dy = w[1][1] - w[0][1];
            (dx * dx + dy * dy).sqrt()
        })
        .sum()
}

fn orient_closed_loop(loop_pts: &[[f32; 2]], dir: CutDirection) -> Vec<[f32; 2]> {
    if loop_pts.len() < 3 {
        return loop_pts.to_vec();
    }
    let mut area2 = 0.0f64;
    for w in loop_pts.windows(2) {
        area2 += (w[0][0] as f64) * (w[1][1] as f64) - (w[1][0] as f64) * (w[0][1] as f64);
    }
    let is_ccw = area2 > 0.0;
    let want_ccw = dir == CutDirection::Ccw;
    let mut out = loop_pts.to_vec();
    if is_ccw != want_ccw {
        out.reverse();
    }
    out
}

fn rotate_closed_loop(loop_pts: &[[f32; 2]], pos: EntryPosition) -> Vec<[f32; 2]> {
    if loop_pts.len() < 3 {
        return loop_pts.to_vec();
    }
    let is_closed = (loop_pts[0][0] - loop_pts[loop_pts.len() - 1][0]).abs() < 1e-3
        && (loop_pts[0][1] - loop_pts[loop_pts.len() - 1][1]).abs() < 1e-3;
    if !is_closed {
        return loop_pts.to_vec();
    }
    let core = &loop_pts[..loop_pts.len() - 1];
    let n = core.len();
    let (mut min_x, mut max_x, mut min_y, mut max_y) =
        (f32::INFINITY, f32::NEG_INFINITY, f32::INFINITY, f32::NEG_INFINITY);
    for p in core {
        min_x = min_x.min(p[0]);
        max_x = max_x.max(p[0]);
        min_y = min_y.min(p[1]);
        max_y = max_y.max(p[1]);
    }
    let cx = 0.5 * (min_x + max_x);
    let cy = 0.5 * (min_y + max_y);
    let target = match pos {
        EntryPosition::TopLeft => [min_x, max_y],
        EntryPosition::TopMid => [cx, max_y],
        EntryPosition::TopRight => [max_x, max_y],
        EntryPosition::MidLeft => [min_x, cy],
        EntryPosition::Center => [cx, cy],
        EntryPosition::MidRight => [max_x, cy],
        EntryPosition::BottomLeft => [min_x, min_y],
        EntryPosition::BottomMid => [cx, min_y],
        EntryPosition::BottomRight => [max_x, min_y],
    };

    let mut best_idx = 0usize;
    let mut best_d2 = f32::INFINITY;
    for (i, p) in core.iter().enumerate() {
        let d2 = (p[0] - target[0]).powi(2) + (p[1] - target[1]).powi(2);
        if d2 < best_d2 {
            best_d2 = d2;
            best_idx = i;
        }
    }

    let mut out = Vec::with_capacity(n + 1);
    for i in 0..n {
        out.push(core[(i + best_idx) % n]);
    }
    out.push(out[0]);
    out
}

fn emit_entry_descent(
    entry_mode: EntryMode,
    start: [f32; 2],
    next: [f32; 2],
    from_z: f32,
    target_z: f32,
    plunge: f32,
    feed: f32,
    tool_r: f32,
    commands: &mut Vec<MotionCmd>,
) {
    match entry_mode {
        EntryMode::Plunge => {
            commands.push(MotionCmd::Linear {
                x: start[0],
                y: start[1],
                z: target_z,
                feed: plunge,
            });
        }
        EntryMode::Ramp => {
            let mid_x = start[0] + (next[0] - start[0]) * 0.5;
            let mid_y = start[1] + (next[1] - start[1]) * 0.5;
            let mid_z = (from_z + target_z) * 0.5;
            commands.push(MotionCmd::Linear {
                x: mid_x,
                y: mid_y,
                z: mid_z,
                feed: plunge.max(feed * 0.5),
            });
            commands.push(MotionCmd::Linear {
                x: start[0],
                y: start[1],
                z: target_z,
                feed: plunge.max(feed * 0.5),
            });
        }
        EntryMode::Spiral => {
            let r = (tool_r * 0.35).clamp(0.15, 2.0);
            let steps = 12usize;
            for s in 1..=steps {
                let t = s as f32 / steps as f32;
                let a = TAU * t;
                let z = from_z + (target_z - from_z) * t;
                commands.push(MotionCmd::Linear {
                    x: start[0] + r * (a.cos() - 1.0),
                    y: start[1] + r * a.sin(),
                    z,
                    feed: plunge.max(feed * 0.5),
                });
            }
        }
    }
}

fn gen_profile(
    op: &CamOperation,
    top_z: f32,
    safe_z: f32,
    cut_depth: f32,
    _stepdown: f32,
    feed: f32,
    plunge: f32,
    commands: &mut Vec<MotionCmd>,
    preview: &mut Vec<CamPreviewPolyline>,
) {
    let tool_r = op.tool.diameter * 0.5;
    let offset = match op.profile_side {
        ProfileSide::Outside => tool_r,
        ProfileSide::Inside => -tool_r,
        ProfileSide::OnLine => 0.0,
    };

    let loops: Vec<Vec<[f32; 2]>> = match &op.shape {
        CamShapeSource::Rect {
            width,
            height,
            corner_radius,
            center_x,
            center_y,
        } => {
            let w = (width + 2.0 * offset).max(0.2);
            let h = (height + 2.0 * offset).max(0.2);
            let r = (corner_radius + offset).max(0.0);
            vec![build_rounded_rect_loop(*center_x, *center_y, w, h, r)]
        }
        CamShapeSource::Circle {
            diameter,
            center_x,
            center_y,
        } => {
            let rad = (diameter * 0.5 + offset).max(0.1);
            vec![build_circle_loop(*center_x, *center_y, rad)]
        }
        CamShapeSource::Polylines { paths, closed } => paths
            .iter()
            .filter(|p| p.len() >= 2)
            .map(|p| {
                let mut out = p.clone();
                if *closed && out.first() != out.last() {
                    if let Some(&first) = out.first() {
                        out.push(first);
                    }
                }
                out
            })
            .collect(),
        CamShapeSource::Heightmap {
            size_x,
            size_y,
            center_x,
            center_y,
            ..
        } => {
            let w = (size_x + 2.0 * offset).max(0.2);
            let h = (size_y + 2.0 * offset).max(0.2);
            vec![build_rounded_rect_loop(*center_x, *center_y, w, h, 0.0)]
        }
        CamShapeSource::HoleGrid { .. } => Vec::new(),
    };

    let passes = resolved_passes_for_op(top_z, op);
    let bottom_z = passes.last().map(|p| p.z).unwrap_or(top_z - cut_depth);
    let tab_z = (bottom_z + op.tab_height.max(0.2)).min(top_z);
    let side_sign = match op.profile_side {
        ProfileSide::Outside => 1.0f32,
        ProfileSide::Inside => -1.0f32,
        ProfileSide::OnLine => 0.0f32,
    };

    for raw_contour in loops {
        if raw_contour.len() < 2 {
            continue;
        }
        // Apply base tool-radius offset for polyline shapes (Rect/Circle already offset above)
        let base_contour = if matches!(op.shape, CamShapeSource::Polylines { .. }) && offset.abs() > 1e-4 {
            offset_closed_loop(&raw_contour, offset)
        } else {
            raw_contour
        };
        let oriented = orient_closed_loop(&base_contour, op.cut_direction);
        let base_oriented = rotate_closed_loop(&oriented, op.entry_position);
        preview.push(CamPreviewPolyline {
            op_id: op.id.clone(),
            is_rapid: false,
            points: base_oriented.clone(),
        });

        let mut prev_z = top_z - op.start_depth.max(0.0);
        let start0 = base_oriented[0];
        commands.push(MotionCmd::Rapid {
            x: start0[0],
            y: start0[1],
            z: safe_z,
        });

        for pass in &passes {
            let z = pass.z;
            let extra_delta = if pass.radial_offset.abs() > 1e-4 {
                pass.radial_offset * if side_sign != 0.0 { side_sign } else { 1.0 }
            } else {
                0.0
            };
            let contour = if extra_delta.abs() > 1e-4 {
                offset_closed_loop(&base_oriented, extra_delta)
            } else {
                base_oriented.clone()
            };
            if contour.len() < 2 {
                continue;
            }
            let total_len = polyline_length(&contour).max(1e-3);
            let use_tabs = op.tab_count > 0 && total_len > op.tab_width * 2.0;
            let start = contour[0];
            let next = contour[1];

            emit_entry_descent(
                op.entry_mode,
                start,
                next,
                prev_z,
                z,
                plunge,
                feed,
                tool_r,
                commands,
            );
            prev_z = z;

            let mut dist_acc = 0.0f32;
            let mut in_tab = false;

            for seg in contour.windows(2) {
                let p0 = seg[0];
                let p1 = seg[1];
                let seg_len = ((p1[0] - p0[0]).powi(2) + (p1[1] - p0[1]).powi(2)).sqrt();
                let mid_dist = dist_acc + seg_len * 0.5;

                let should_tab = if use_tabs && z < tab_z {
                    let spacing = total_len / op.tab_count as f32;
                    let phase = (mid_dist + spacing * 0.5) % spacing;
                    (phase - spacing * 0.5).abs() <= op.tab_width * 0.5
                } else {
                    false
                };

                if should_tab && !in_tab {
                    commands.push(MotionCmd::Linear {
                        x: p0[0],
                        y: p0[1],
                        z: tab_z,
                        feed: plunge,
                    });
                    in_tab = true;
                } else if !should_tab && in_tab {
                    commands.push(MotionCmd::Linear {
                        x: p0[0],
                        y: p0[1],
                        z,
                        feed: plunge,
                    });
                    in_tab = false;
                }

                commands.push(MotionCmd::Linear {
                    x: p1[0],
                    y: p1[1],
                    z: if in_tab { tab_z } else { z },
                    feed,
                });
                dist_acc += seg_len;
            }
        }

        if let Some(&last) = base_oriented.last() {
            commands.push(MotionCmd::Rapid {
                x: last[0],
                y: last[1],
                z: safe_z,
            });
        }
    }
}

fn gen_pocket(
    op: &CamOperation,
    top_z: f32,
    safe_z: f32,
    _cut_depth: f32,
    _stepdown: f32,
    feed: f32,
    plunge: f32,
    commands: &mut Vec<MotionCmd>,
    preview: &mut Vec<CamPreviewPolyline>,
) {
    let tool_r = (op.tool.diameter * 0.5).max(0.1);
    let stepover = (op.tool.diameter * (op.stepover_pct.clamp(10.0, 95.0) / 100.0)).max(0.1);
    let passes = z_passes_for_op(top_z, op);

    let mut rings: Vec<Vec<[f32; 2]>> = Vec::new();
    match &op.shape {
        CamShapeSource::Rect {
            width,
            height,
            corner_radius,
            center_x,
            center_y,
        } => {
            let mut inset = tool_r;
            loop {
                let w = width - 2.0 * inset;
                let h = height - 2.0 * inset;
                if w <= 0.05 || h <= 0.05 {
                    break;
                }
                let cr = (corner_radius - inset).max(0.0);
                rings.push(build_rounded_rect_loop(*center_x, *center_y, w, h, cr));
                inset += stepover;
            }
            // Add final center spine if needed
            if rings.is_empty() && *width > 0.1 && *height > 0.1 {
                rings.push(vec![[*center_x, *center_y], [*center_x + 0.01, *center_y]]);
            }
        }
        CamShapeSource::Circle {
            diameter,
            center_x,
            center_y,
        } => {
            let mut r = diameter * 0.5 - tool_r;
            while r > 0.05 {
                rings.push(build_circle_loop(*center_x, *center_y, r));
                r -= stepover;
            }
            if rings.is_empty() {
                rings.push(vec![[*center_x, *center_y], [*center_x + 0.01, *center_y]]);
            }
        }
        CamShapeSource::Polylines { paths, .. } => {
            // Simple bounding-box raster pocket for arbitrary closed polylines
            for poly in paths {
                if poly.len() < 3 {
                    continue;
                }
                let (mut min_y, mut max_y) = (f32::INFINITY, f32::NEG_INFINITY);
                for p in poly {
                    min_y = min_y.min(p[1]);
                    max_y = max_y.max(p[1]);
                }
                let mut y = min_y + tool_r;
                let mut reverse = false;
                while y <= max_y - tool_r {
                    let mut xs = Vec::new();
                    for i in 0..poly.len() {
                        let a = poly[i];
                        let b = poly[(i + 1) % poly.len()];
                        if (a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y) {
                            let t = (y - a[1]) / (b[1] - a[1]);
                            xs.push(a[0] + t * (b[0] - a[0]));
                        }
                    }
                    xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                    for pair in xs.chunks_exact(2) {
                        let x0 = pair[0] + tool_r;
                        let x1 = pair[1] - tool_r;
                        if x1 > x0 + 0.05 {
                            if reverse {
                                rings.push(vec![[x1, y], [x0, y]]);
                            } else {
                                rings.push(vec![[x0, y], [x1, y]]);
                            }
                        }
                    }
                    reverse = !reverse;
                    y += stepover;
                }
            }
        }
        _ => {}
    }

    // Machine from inside-out for smooth chip evacuation, respecting CW / CCW direction
    rings.reverse();
    for ring in &mut rings {
        *ring = orient_closed_loop(ring, op.cut_direction);
    }

    for ring in &rings {
        preview.push(CamPreviewPolyline {
            op_id: op.id.clone(),
            is_rapid: false,
            points: ring.clone(),
        });
    }

    if rings.is_empty() {
        return;
    }

    for &z in &passes {
        for (idx, ring) in rings.iter().enumerate() {
            let start = ring[0];
            if idx == 0 {
                commands.push(MotionCmd::Rapid {
                    x: start[0],
                    y: start[1],
                    z: safe_z,
                });
                commands.push(MotionCmd::Linear {
                    x: start[0],
                    y: start[1],
                    z,
                    feed: plunge,
                });
            } else {
                commands.push(MotionCmd::Linear {
                    x: start[0],
                    y: start[1],
                    z,
                    feed,
                });
            }
            for &pt in &ring[1..] {
                commands.push(MotionCmd::Linear {
                    x: pt[0],
                    y: pt[1],
                    z,
                    feed,
                });
            }
        }
        if let Some(last_pt) = rings.last().and_then(|r| r.last()) {
            commands.push(MotionCmd::Rapid {
                x: last_pt[0],
                y: last_pt[1],
                z: safe_z,
            });
        }
    }
}

fn gen_drill(
    op: &CamOperation,
    top_z: f32,
    safe_z: f32,
    cut_depth: f32,
    stepdown: f32,
    plunge: f32,
    commands: &mut Vec<MotionCmd>,
    preview: &mut Vec<CamPreviewPolyline>,
) {
    let mut holes: Vec<[f32; 2]> = Vec::new();
    match &op.shape {
        CamShapeSource::HoleGrid {
            cols,
            rows,
            spacing_x,
            spacing_y,
            center_x,
            center_y,
        } => {
            let c = (*cols).clamp(1, 32);
            let r = (*rows).clamp(1, 32);
            let total_x = (c.saturating_sub(1)) as f32 * spacing_x;
            let total_y = (r.saturating_sub(1)) as f32 * spacing_y;
            for row in 0..r {
                for col in 0..c {
                    let x = center_x - total_x * 0.5 + col as f32 * spacing_x;
                    let y = center_y - total_y * 0.5 + row as f32 * spacing_y;
                    holes.push([x, y]);
                }
            }
        }
        CamShapeSource::Circle {
            center_x,
            center_y,
            ..
        } => {
            holes.push([*center_x, *center_y]);
        }
        CamShapeSource::Rect {
            width,
            height,
            center_x,
            center_y,
            ..
        } => {
            let hw = width * 0.5;
            let hh = height * 0.5;
            holes.push([center_x - hw, center_y - hh]);
            holes.push([center_x + hw, center_y - hh]);
            holes.push([center_x + hw, center_y + hh]);
            holes.push([center_x - hw, center_y + hh]);
        }
        CamShapeSource::Polylines { paths, .. } => {
            for p in paths {
                if let Some(&pt) = p.first() {
                    holes.push(pt);
                }
            }
        }
        CamShapeSource::Heightmap {
            center_x,
            center_y,
            ..
        } => {
            holes.push([*center_x, *center_y]);
        }
    }

    let z_bottom = top_z - cut_depth;
    let r_plane = top_z + 1.5;

    for h in &holes {
        // Small crosshair for 2D preview
        let cr = (op.tool.diameter * 0.5).max(1.0);
        preview.push(CamPreviewPolyline {
            op_id: op.id.clone(),
            is_rapid: false,
            points: build_circle_loop(h[0], h[1], cr),
        });
        commands.push(MotionCmd::Rapid {
            x: h[0],
            y: h[1],
            z: safe_z,
        });
        commands.push(MotionCmd::DrillPeck {
            x: h[0],
            y: h[1],
            z_bottom,
            r_plane,
            peck_q: stepdown,
            feed: plunge,
        });
    }
    if let Some(&last) = holes.last() {
        commands.push(MotionCmd::Rapid {
            x: last[0],
            y: last[1],
            z: safe_z,
        });
    }
}

/// Gouge-free 3D relief drop-cutter using `ToolSpec::envelope_dz` in parallel with `rayon`.
fn gen_relief(
    op: &CamOperation,
    top_z: f32,
    safe_z: f32,
    cut_depth: f32,
    feed: f32,
    plunge: f32,
    commands: &mut Vec<MotionCmd>,
    preview: &mut Vec<CamPreviewPolyline>,
) {
    let (img_w, img_h, size_x, size_y, cx, cy, invert, pixels) = match &op.shape {
        CamShapeSource::Heightmap {
            width,
            height,
            size_x,
            size_y,
            center_x,
            center_y,
            invert,
            pixels,
        } => (
            (*width).max(2) as usize,
            (*height).max(2) as usize,
            size_x.max(2.0),
            size_y.max(2.0),
            *center_x,
            *center_y,
            *invert,
            pixels,
        ),
        _ => return,
    };

    if pixels.len() < img_w * img_h {
        return;
    }

    let min_x = cx - size_x * 0.5;
    let min_y = cy - size_y * 0.5;
    let relief_top = top_z - op.relief_top_margin.max(0.0);
    let relief_bot = relief_top - cut_depth;

    let stepover = (op.tool.diameter * (op.stepover_pct.clamp(5.0, 80.0) / 100.0)).max(0.12);
    let sample_step = (stepover * 0.85).clamp(0.15, 0.8);

    // Precompute heightmap in mm (row 0 = top = max_y, row img_h-1 = min_y)
    let hm_z: Vec<f32> = pixels[..img_w * img_h]
        .iter()
        .map(|&v| {
            let norm = v as f32 / 255.0;
            let h = if invert { 1.0 - norm } else { norm };
            relief_bot + h * cut_depth
        })
        .collect();

    let px_dx = size_x / (img_w - 1) as f32;
    let px_dy = size_y / (img_h - 1) as f32;

    // Precompute cutter footprint kernel in pixel offsets for exact gouge-free drop-cutter
    let outer_r = (op.tool.diameter * 0.5).max(0.1);
    let rx_px = ((outer_r / px_dx).ceil() as i32).min(24);
    let ry_px = ((outer_r / px_dy).ceil() as i32).min(24);
    let mut kernel: Vec<(i32, i32, f32)> = Vec::new();
    for dy in -ry_px..=ry_px {
        for dx in -rx_px..=rx_px {
            let dist = ((dx as f32 * px_dx).powi(2) + (dy as f32 * px_dy).powi(2)).sqrt();
            if let Some(dz) = op.tool.envelope_dz(dist) {
                kernel.push((dx, dy, dz));
            }
        }
    }
    if kernel.is_empty() {
        kernel.push((0, 0, 0.0));
    }

    let drop_cutter_z = |wx: f32, wy: f32| -> f32 {
        let fx = ((wx - min_x) / px_dx).round() as i32;
        let fy = (((min_y + size_y) - wy) / px_dy).round() as i32;
        let mut max_tip_z = relief_bot;
        for &(kdx, kdy, env_dz) in &kernel {
            let ix = (fx + kdx).clamp(0, (img_w - 1) as i32) as usize;
            let iy = (fy + kdy).clamp(0, (img_h - 1) as i32) as usize;
            let surf_z = hm_z[iy * img_w + ix];
            let tip_z = surf_z - env_dz;
            if tip_z > max_tip_z {
                max_tip_z = tip_z;
            }
        }
        max_tip_z.clamp(relief_bot, top_z)
    };

    let build_pass = |along_x: bool| -> Vec<Vec<[f32; 3]>> {
        if along_x {
            let num_lines = ((size_y / stepover).ceil() as usize + 1).clamp(2, 600);
            let num_cols = ((size_x / sample_step).ceil() as usize + 1).clamp(2, 800);
            (0..num_lines)
                .into_par_iter()
                .map(|row| {
                    let y = min_y + (row as f32 / (num_lines - 1) as f32) * size_y;
                    let rev = row % 2 == 1;
                    let mut line = Vec::with_capacity(num_cols);
                    for col_i in 0..num_cols {
                        let col = if rev { num_cols - 1 - col_i } else { col_i };
                        let x = min_x + (col as f32 / (num_cols - 1) as f32) * size_x;
                        let z = drop_cutter_z(x, y);
                        line.push([x, y, z]);
                    }
                    line
                })
                .collect()
        } else {
            let num_lines = ((size_x / stepover).ceil() as usize + 1).clamp(2, 600);
            let num_rows = ((size_y / sample_step).ceil() as usize + 1).clamp(2, 800);
            (0..num_lines)
                .into_par_iter()
                .map(|col| {
                    let x = min_x + (col as f32 / (num_lines - 1) as f32) * size_x;
                    let rev = col % 2 == 1;
                    let mut line = Vec::with_capacity(num_rows);
                    for row_i in 0..num_rows {
                        let row = if rev { num_rows - 1 - row_i } else { row_i };
                        let y = min_y + (row as f32 / (num_rows - 1) as f32) * size_y;
                        let z = drop_cutter_z(x, y);
                        line.push([x, y, z]);
                    }
                    line
                })
                .collect()
        }
    };

    let passes_dirs: &[bool] = match op.relief_direction {
        ReliefDirection::HorizontalX => &[true],
        ReliefDirection::VerticalY => &[false],
        ReliefDirection::Cross => &[true, false],
    };

    for &along_x in passes_dirs {
        let lines = build_pass(along_x);
        if lines.is_empty() {
            continue;
        }
        let first = lines[0][0];
        commands.push(MotionCmd::Rapid {
            x: first[0],
            y: first[1],
            z: safe_z,
        });
        commands.push(MotionCmd::Linear {
            x: first[0],
            y: first[1],
            z: first[2],
            feed: plunge,
        });

        let preview_stride = (lines.len() / 48).max(1);
        for (idx, line) in lines.iter().enumerate() {
            if idx % preview_stride == 0 {
                preview.push(CamPreviewPolyline {
                    op_id: op.id.clone(),
                    is_rapid: false,
                    points: vec![[line[0][0], line[0][1]], [line[line.len() - 1][0], line[line.len() - 1][1]]],
                });
            }
            for &pt in line {
                commands.push(MotionCmd::Linear {
                    x: pt[0],
                    y: pt[1],
                    z: pt[2],
                    feed,
                });
            }
        }
        if let Some(last) = lines.last().and_then(|l| l.last()) {
            commands.push(MotionCmd::Rapid {
                x: last[0],
                y: last[1],
                z: safe_z,
            });
        }
    }
}
