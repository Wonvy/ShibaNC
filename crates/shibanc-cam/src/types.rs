use serde::{Deserialize, Serialize};
use shibanc_gcode::{StockSpec, ToolSpec};

/// Supported post-processor output dialects.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PostPreset {
    /// Standard ISO / Fanuc / Mach3 (.nc)
    StandardNc,
    /// Relief / Wood / Jade router (.tap)
    ReliefTap,
    /// Desktop GRBL (.gcode)
    GrblGcode,
}

impl PostPreset {
    pub fn ext(self) -> &'static str {
        match self {
            Self::StandardNc => "nc",
            Self::ReliefTap => "tap",
            Self::GrblGcode => "gcode",
        }
    }
}

/// Parametric 2D shape or relief heightmap source.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CamShapeSource {
    /// Parametric rectangle (optionally rounded)
    Rect {
        width: f32,
        height: f32,
        corner_radius: f32,
        center_x: f32,
        center_y: f32,
    },
    /// Parametric circle
    Circle {
        diameter: f32,
        center_x: f32,
        center_y: f32,
    },
    /// Grid of drill holes
    HoleGrid {
        cols: u32,
        rows: u32,
        spacing_x: f32,
        spacing_y: f32,
        center_x: f32,
        center_y: f32,
    },
    /// Custom 2D closed or open polylines (e.g. from SVG import)
    Polylines {
        paths: Vec<Vec<[f32; 2]>>,
        closed: bool,
    },
    /// Grayscale heightmap for 3D relief carving (values 0..=255, row-major top-to-bottom)
    Heightmap {
        width: u32,
        height: u32,
        /// Physical size X/Y in mm
        size_x: f32,
        size_y: f32,
        center_x: f32,
        center_y: f32,
        /// Invert brightness (white=deep vs black=deep)
        invert: bool,
        /// Row-major 8-bit grayscale pixels (len == width * height)
        pixels: Vec<u8>,
    },
}

/// Contour offset side for 2D Profile operations.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProfileSide {
    Outside,
    Inside,
    OnLine,
}

/// Tool entry / lead-in strategy.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryMode {
    Plunge,
    Ramp,
    Spiral,
}

/// Entry start position along a contour loop (8 perimeter points + center).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryPosition {
    TopLeft,
    TopMid,
    TopRight,
    MidLeft,
    Center,
    MidRight,
    BottomLeft,
    BottomMid,
    BottomRight,
}

/// Toolpath cutting direction (Clockwise / Counter-Clockwise).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CutDirection {
    Cw,
    Ccw,
}

/// Raster scan direction for 3D relief carving.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReliefDirection {
    /// Along X axis (horizontal)
    HorizontalX,
    /// Along Y axis (vertical)
    VerticalY,
    /// Cross-hatch X then Y
    Cross,
}

/// Machining operation strategy.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OperationKind {
    Profile,
    Pocket,
    Drill,
    ReliefRaster,
}

/// Custom per-pass cutting level (depth increment + optional radial allowance / feed override).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CustomPassLevel {
    pub depth: f32,
    #[serde(default)]
    pub radial_offset: f32,
    #[serde(default)]
    pub feed_rate: f32,
}

/// Single machining operation in the CAM stack.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CamOperation {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub kind: OperationKind,
    pub tool: ToolSpec,
    pub shape: CamShapeSource,

    /// Start depth below stock top (positive mm, default 0.0)
    #[serde(default)]
    pub start_depth: f32,
    /// Target cut depth below start_depth (positive mm)
    pub cut_depth: f32,
    /// Max depth per pass (positive mm, used when `use_custom_passes` is false)
    pub stepdown: f32,
    /// Use custom per-layer depths instead of uniform stepdown
    #[serde(default)]
    pub use_custom_passes: bool,
    /// Custom pass list when `use_custom_passes` is true
    #[serde(default)]
    pub custom_passes: Vec<CustomPassLevel>,
    /// Stepover as percentage of tool diameter (5..=95)
    pub stepover_pct: f32,
    /// Safe retract height above stock top (positive mm)
    pub safe_z: f32,
    /// Cutting feedrate (mm/min)
    pub feed_rate: f32,
    /// Plunge feedrate (mm/min)
    pub plunge_rate: f32,
    /// Spindle speed (RPM)
    pub spindle_rpm: u32,

    /// Profile-specific: outside / inside / on-line
    #[serde(default = "default_profile_side")]
    pub profile_side: ProfileSide,
    /// Profile-specific: holding tabs count (0 = disabled)
    #[serde(default)]
    pub tab_count: u32,
    /// Profile-specific: holding tab width (mm)
    #[serde(default = "default_tab_width")]
    pub tab_width: f32,
    /// Profile-specific: holding tab height from bottom of cut (mm)
    #[serde(default = "default_tab_height")]
    pub tab_height: f32,

    /// Relief-specific: raster scan direction
    #[serde(default = "default_relief_dir")]
    pub relief_direction: ReliefDirection,
    /// Relief-specific: top Z margin below stock top (mm)
    #[serde(default)]
    pub relief_top_margin: f32,

    /// Tool entry / lead-in mode (Plunge / Ramp / Spiral)
    #[serde(default = "default_entry_mode")]
    pub entry_mode: EntryMode,
    /// Entry start corner/position along contour
    #[serde(default = "default_entry_pos")]
    pub entry_position: EntryPosition,
    /// Toolpath winding direction (CW / CCW)
    #[serde(default = "default_cut_dir")]
    pub cut_direction: CutDirection,
}

fn default_entry_mode() -> EntryMode {
    EntryMode::Plunge
}

fn default_entry_pos() -> EntryPosition {
    EntryPosition::BottomLeft
}

fn default_cut_dir() -> CutDirection {
    CutDirection::Cw
}

fn default_profile_side() -> ProfileSide {
    ProfileSide::Outside
}

fn default_tab_width() -> f32 {
    6.0
}

fn default_tab_height() -> f32 {
    2.0
}

fn default_relief_dir() -> ReliefDirection {
    ReliefDirection::HorizontalX
}

/// Complete CAM project payload sent from frontend to `shibanc-cam`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CamProject {
    pub project_name: String,
    pub stock: StockSpec,
    pub post_preset: PostPreset,
    pub operations: Vec<CamOperation>,
}

/// Result returned after CAM generation.
#[derive(Clone, Debug)]
pub struct CamBuildOutput {
    pub gcode: String,
    pub file_name: String,
    pub file_ext: String,
    pub program: shibanc_gcode::ParsedProgram,
    pub generation_time_ms: f64,
    pub preview_paths: Vec<CamPreviewPolyline>,
}

/// Lightweight 2D/3D path summary for fast 2D canvas overlay.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CamPreviewPolyline {
    pub op_id: String,
    pub is_rapid: bool,
    pub points: Vec<[f32; 2]>,
}
