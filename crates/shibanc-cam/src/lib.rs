pub mod post;
pub mod strategies;
pub mod types;

use std::time::Instant;

use shibanc_gcode::parse_bytes;

pub use types::{
    CamBuildOutput, CamOperation, CamPreviewPolyline, CamProject, CamShapeSource, CutDirection,
    EntryMode, EntryPosition, OperationKind, PostPreset, ProfileSide, ReliefDirection,
};

/// Generate complete G-code and parsed `ParsedProgram` ready for instant WebGPU preview simulation.
pub fn build_cam_project(project: &CamProject) -> Result<CamBuildOutput, String> {
    let t0 = Instant::now();

    let enabled_ops: Vec<&CamOperation> = project.operations.iter().filter(|o| o.enabled).collect();
    if enabled_ops.is_empty() {
        return Err("至少需要启用一道加工工序".to_string());
    }

    let mut op_outputs = Vec::with_capacity(enabled_ops.len());
    let mut preview_paths = Vec::new();

    for op in &enabled_ops {
        let res = strategies::generate_operation(op, &project.stock);
        preview_paths.extend(res.preview.clone());
        op_outputs.push(res);
    }

    let gcode = post::emit_gcode(
        &project.project_name,
        &project.stock,
        project.post_preset,
        &op_outputs,
    );

    let ext = project.post_preset.ext().to_string();
    let safe_base = project
        .project_name
        .trim()
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let base = if safe_base.is_empty() {
        "shibanc_cam".to_string()
    } else {
        safe_base
    };
    let file_name = format!("{}.{}", base, ext);

    let mut program = parse_bytes(gcode.as_bytes(), &file_name, &ext)
        .map_err(|e| format!("生成后的 G 代码解析失败: {}", e))?;

    // Preserve exact user-specified stock & primary cutter spec so simulation matches 100%
    program.stock = project.stock;
    program.stock.inferred = false;
    if let Some(first) = enabled_ops.first() {
        program.tool = first.tool.clone();
        program.tool.inferred = false;
    }

    let generation_time_ms = t0.elapsed().as_secs_f64() * 1000.0;

    Ok(CamBuildOutput {
        gcode,
        file_name,
        file_ext: ext,
        program,
        generation_time_ms,
        preview_paths,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use shibanc_gcode::{StockSpec, ToolKind, ToolSpec};

    fn sample_tool(kind: ToolKind, diameter: f32) -> ToolSpec {
        ToolSpec {
            id: 1,
            kind,
            diameter,
            tip_radius: if kind == ToolKind::BallNose {
                diameter * 0.5
            } else {
                0.4
            },
            half_angle_deg: if kind == ToolKind::TaperedBallNose {
                3.5
            } else {
                0.0
            },
            flute_length: 20.0,
            inferred: false,
        }
    }

    #[test]
    fn builds_profile_pocket_and_drill_project() {
        let project = CamProject {
            project_name: "test_plate".to_string(),
            stock: StockSpec {
                min: [-50.0, -50.0, -12.0],
                max: [50.0, 50.0, 0.0],
                inferred: false,
            },
            post_preset: PostPreset::StandardNc,
            operations: vec![
                CamOperation {
                    id: "op1".into(),
                    name: "Pocket".into(),
                    enabled: true,
                    kind: OperationKind::Pocket,
                    tool: sample_tool(ToolKind::FlatEndMill, 6.0),
                    shape: CamShapeSource::Rect {
                        width: 40.0,
                        height: 30.0,
                        corner_radius: 4.0,
                        center_x: 0.0,
                        center_y: 0.0,
                    },
                    start_depth: 0.0,
                    cut_depth: 4.0,
                    stepdown: 2.0,
                    use_custom_passes: false,
                    custom_passes: vec![],
                    stepover_pct: 45.0,
                    safe_z: 5.0,
                    feed_rate: 1200.0,
                    plunge_rate: 350.0,
                    spindle_rpm: 16000,
                    profile_side: ProfileSide::Inside,
                    tab_count: 0,
                    tab_width: 6.0,
                    tab_height: 2.0,
                    relief_direction: ReliefDirection::HorizontalX,
                    relief_top_margin: 0.0,
                    entry_mode: EntryMode::Plunge,
                    entry_position: EntryPosition::BottomLeft,
                    cut_direction: CutDirection::Cw,
                },
                CamOperation {
                    id: "op2".into(),
                    name: "Drill".into(),
                    enabled: true,
                    kind: OperationKind::Drill,
                    tool: sample_tool(ToolKind::FlatEndMill, 4.0),
                    shape: CamShapeSource::HoleGrid {
                        cols: 2,
                        rows: 2,
                        spacing_x: 60.0,
                        spacing_y: 60.0,
                        center_x: 0.0,
                        center_y: 0.0,
                    },
                    start_depth: 0.0,
                    cut_depth: 12.0,
                    stepdown: 3.0,
                    use_custom_passes: false,
                    custom_passes: vec![],
                    stepover_pct: 50.0,
                    safe_z: 5.0,
                    feed_rate: 600.0,
                    plunge_rate: 250.0,
                    spindle_rpm: 12000,
                    profile_side: ProfileSide::OnLine,
                    tab_count: 0,
                    tab_width: 6.0,
                    tab_height: 2.0,
                    relief_direction: ReliefDirection::HorizontalX,
                    relief_top_margin: 0.0,
                    entry_mode: EntryMode::Plunge,
                    entry_position: EntryPosition::BottomLeft,
                    cut_direction: CutDirection::Cw,
                },
            ],
        };

        let out = build_cam_project(&project).expect("cam build");
        assert!(out.gcode.contains("G83"));
        assert!(out.program.segments.len() > 40);
        assert_eq!(out.file_name, "test_plate.nc");
    }

    #[test]
    fn builds_relief_heightmap_project() {
        let w = 32usize;
        let h = 32usize;
        let mut pixels = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let dx = x as f32 - 15.5;
                let dy = y as f32 - 15.5;
                let d = (dx * dx + dy * dy).sqrt();
                let v = ((1.0 - (d / 14.0).clamp(0.0, 1.0)) * 255.0) as u8;
                pixels[y * w + x] = v;
            }
        }
        let project = CamProject {
            project_name: "dome_relief".to_string(),
            stock: StockSpec {
                min: [-40.0, -40.0, -15.0],
                max: [40.0, 40.0, 0.0],
                inferred: false,
            },
            post_preset: PostPreset::ReliefTap,
            operations: vec![CamOperation {
                id: "op_relief".into(),
                name: "Relief".into(),
                enabled: true,
                kind: OperationKind::ReliefRaster,
                tool: sample_tool(ToolKind::TaperedBallNose, 3.175),
                shape: CamShapeSource::Heightmap {
                    width: w as u32,
                    height: h as u32,
                    size_x: 64.0,
                    size_y: 64.0,
                    center_x: 0.0,
                    center_y: 0.0,
                    invert: false,
                    pixels,
                },
                start_depth: 0.0,
                cut_depth: 8.0,
                stepdown: 8.0,
                use_custom_passes: false,
                custom_passes: vec![],
                stepover_pct: 25.0,
                safe_z: 5.0,
                feed_rate: 1800.0,
                plunge_rate: 400.0,
                spindle_rpm: 18000,
                profile_side: ProfileSide::OnLine,
                tab_count: 0,
                tab_width: 6.0,
                tab_height: 2.0,
                relief_direction: ReliefDirection::HorizontalX,
                relief_top_margin: 0.5,
                entry_mode: EntryMode::Plunge,
                entry_position: EntryPosition::BottomLeft,
                cut_direction: CutDirection::Cw,
            }],
        };

        let out = build_cam_project(&project).expect("relief build");
        assert!(out.program.segments.len() > 1000);
        assert_eq!(out.file_name, "dome_relief.tap");
    }
}
