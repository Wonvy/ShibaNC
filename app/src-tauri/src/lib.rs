use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use image::{ImageBuffer, ImageFormat, Rgba};
use serde::Serialize;
use shibanc_cam::{build_cam_project, CamBuildOutput, CamPreviewPolyline, CamProject};
use shibanc_gcode::{
    generate_mechanical_nc_sample, generate_relief_tap_sample, parse_bytes, parse_file,
    ParsedProgram, StockSpec, ToolKind, ToolSpec, ToolpathStats,
};
use shibanc_render::{
    export_program_binary_stl, render_program_rgba, MaterialPreset, RenderOptions, SIM_SHADER_WGSL,
    STUDIO_PART_WGSL, TOOLPATH_WGSL,
};
use tauri::ipc::Response;
use tauri::{Manager, State};

struct AppState {
    session: Mutex<Option<LoadedSession>>,
    cam_output: Mutex<Option<CamBuildOutput>>,
}

struct LoadedSession {
    program: ParsedProgram,
    file_ext: String,
}

#[derive(Serialize)]
pub struct ShadersDto {
    pub sim_wgsl: &'static str,
    pub studio_part_wgsl: &'static str,
    pub toolpath_wgsl: &'static str,
}

#[derive(Serialize)]
pub struct ProgramPayloadDto {
    pub stats: ToolpathStats,
    pub stock: StockSpec,
    pub tool: ToolSpec,
    pub default_material_id: u32,
    pub preview_lines: Vec<String>,
}

fn build_payload(program: &ParsedProgram, ext: &str) -> ProgramPayloadDto {
    let default_mat = MaterialPreset::auto_for_tool(program.tool.kind, ext);
    ProgramPayloadDto {
        stats: program.stats.clone(),
        stock: program.stock,
        tool: program.tool.clone(),
        default_material_id: default_mat.id(),
        preview_lines: program.preview_lines.clone(),
    }
}

#[tauri::command]
fn get_wgsl_shaders() -> ShadersDto {
    ShadersDto {
        sim_wgsl: SIM_SHADER_WGSL,
        studio_part_wgsl: STUDIO_PART_WGSL,
        toolpath_wgsl: TOOLPATH_WGSL,
    }
}

#[derive(Serialize)]
pub struct FolderFileEntryDto {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub ext: String,
}

fn is_supported_gcode_ext(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
    if matches!(
        ext.as_str(),
        "nc" | "tap" | "gcode" | "cnc" | "ngc" | "anc" | "iso" | "plt" | "mpf"
    ) {
        Some(ext)
    } else {
        None
    }
}

fn collect_gcode_files_in_dir(dir: &Path, max_depth: usize, out: &mut Vec<FolderFileEntryDto>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut subdirs: Vec<PathBuf> = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if let Ok(ft) = entry.file_type() {
            if ft.is_file() {
                if let Some(ext) = is_supported_gcode_ext(&p) {
                    let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
                    let name = p
                        .file_name()
                        .map(|s| s.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    out.push(FolderFileEntryDto {
                        name,
                        path: p.to_string_lossy().into_owned(),
                        size_bytes,
                        ext,
                    });
                }
            } else if ft.is_dir() && max_depth > 0 {
                subdirs.push(p);
            }
        }
    }
    for sd in subdirs {
        collect_gcode_files_in_dir(&sd, max_depth - 1, out);
    }
}

#[tauri::command]
fn scan_gcode_folder(folder_path: String) -> Result<Vec<FolderFileEntryDto>, String> {
    let p = Path::new(&folder_path);
    if !p.exists() {
        return Err(format!("路径不存在: {}", folder_path));
    }
    let root = if p.is_file() {
        p.parent().unwrap_or(p)
    } else {
        p
    };
    let mut files = Vec::new();
    collect_gcode_files_in_dir(root, 2, &mut files);
    files.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(files)
}

#[tauri::command]
fn is_directory_path(path: String) -> bool {
    Path::new(&path).is_dir()
}

#[tauri::command]
fn get_startup_file_arg() -> Option<String> {
    std::env::args().skip(1).find(|arg| {
        let p = Path::new(arg);
        if p.is_dir() {
            return true;
        }
        is_supported_gcode_ext(p).is_some()
    })
}

#[tauri::command]
fn load_gcode_from_path(
    path: String,
    state: State<'_, AppState>,
) -> Result<ProgramPayloadDto, String> {
    let p = Path::new(&path);
    let program = parse_file(p).map_err(|e| e.to_string())?;
    let ext = p
        .extension()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "nc".to_string());
    let dto = build_payload(&program, &ext);
    let mut guard = state.session.lock().map_err(|_| "状态锁繁忙".to_string())?;
    *guard = Some(LoadedSession {
        program,
        file_ext: ext,
    });
    Ok(dto)
}

#[tauri::command]
fn load_builtin_sample(
    sample_kind: String,
    state: State<'_, AppState>,
) -> Result<ProgramPayloadDto, String> {
    let (content, name, ext) = if sample_kind == "mechanical_nc" {
        (
            generate_mechanical_nc_sample(),
            "aerospace_bearing_housing.nc",
            "nc",
        )
    } else {
        (
            generate_relief_tap_sample(),
            "lotus_relief_medallion.tap",
            "tap",
        )
    };
    let program = parse_bytes(content.as_bytes(), name, ext).map_err(|e| e.to_string())?;
    let dto = build_payload(&program, ext);
    let mut guard = state.session.lock().map_err(|_| "状态锁繁忙".to_string())?;
    *guard = Some(LoadedSession {
        program,
        file_ext: ext.to_string(),
    });
    Ok(dto)
}

/// Zero-JSON raw binary IPC transfer of `GpuSegment[]` directly to WebGPU VRAM!
#[tauri::command]
fn get_segments_binary(state: State<'_, AppState>) -> Result<Response, String> {
    let guard = state.session.lock().map_err(|_| "状态锁繁忙".to_string())?;
    let Some(sess) = guard.as_ref() else {
        return Ok(Response::new(Vec::<u8>::new()));
    };
    let raw_bytes: &[u8] = bytemuck::cast_slice(&sess.program.segments);
    Ok(Response::new(raw_bytes.to_vec()))
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
fn export_hd_render_png(
    output_path: String,
    width: u32,
    height: u32,
    grid_max_dim: u32,
    material_id: u32,
    stock_min: [f32; 3],
    stock_max: [f32; 3],
    tool_kind_code: u32,
    tool_diameter: f32,
    tool_tip_radius: f32,
    tool_half_angle_deg: f32,
    yaw_deg: f32,
    pitch_deg: f32,
    zoom: f32,
    show_cuts: bool,
    show_rapids: bool,
    show_cutter: bool,
    show_solid: bool,
    active_segments: Option<usize>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let guard = state.session.lock().map_err(|_| "状态锁繁忙".to_string())?;
    let sess = guard.as_ref().ok_or_else(|| "尚未加载刀路文件".to_string())?;

    let mut prog_clone = sess.program.clone();
    prog_clone.stock.min = stock_min;
    prog_clone.stock.max = [
        stock_max[0].max(stock_min[0] + 0.5),
        stock_max[1].max(stock_min[1] + 0.5),
        stock_max[2].max(stock_min[2] + 0.1),
    ];
    prog_clone.tool.kind = ToolKind::from_code(tool_kind_code);
    prog_clone.tool.diameter = tool_diameter.max(0.1);
    prog_clone.tool.tip_radius = tool_tip_radius.max(0.0);
    prog_clone.tool.half_angle_deg = tool_half_angle_deg.clamp(0.0, 85.0);

    let opts = RenderOptions {
        width: width.clamp(256, 4096),
        height: height.clamp(256, 4096),
        grid_max_dim: grid_max_dim.clamp(256, 2048),
        material: Some(MaterialPreset::from_id(material_id)),
        show_cuts_overlay: show_cuts,
        show_rapids_overlay: show_rapids,
        show_cutter,
        show_floor: true,
        show_solid,
        yaw_deg,
        pitch_deg,
        zoom,
        active_segments,
    };

    let rgba = render_program_rgba(&prog_clone, &opts, &sess.file_ext);
    let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
        ImageBuffer::from_raw(opts.width, opts.height, rgba).ok_or("图像缓冲尺寸无效")?;
    img.save(Path::new(&output_path))
        .map_err(|e| format!("保存 PNG 失败: {}", e))?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
fn export_stl_model(
    output_path: String,
    grid_max_dim: u32,
    stock_min: [f32; 3],
    stock_max: [f32; 3],
    tool_kind_code: u32,
    tool_diameter: f32,
    tool_tip_radius: f32,
    tool_half_angle_deg: f32,
    active_segments: Option<usize>,
    state: State<'_, AppState>,
) -> Result<u32, String> {
    let guard = state.session.lock().map_err(|_| "状态锁繁忙".to_string())?;
    let sess = guard.as_ref().ok_or_else(|| "尚未加载刀路文件".to_string())?;

    let mut prog_clone = sess.program.clone();
    prog_clone.stock.min = stock_min;
    prog_clone.stock.max = [
        stock_max[0].max(stock_min[0] + 0.5),
        stock_max[1].max(stock_min[1] + 0.5),
        stock_max[2].max(stock_min[2] + 0.1),
    ];
    prog_clone.tool.kind = ToolKind::from_code(tool_kind_code);
    prog_clone.tool.diameter = tool_diameter.max(0.1);
    prog_clone.tool.tip_radius = tool_tip_radius.max(0.0);
    prog_clone.tool.half_angle_deg = tool_half_angle_deg.clamp(0.0, 85.0);

    export_program_binary_stl(
        &prog_clone,
        grid_max_dim.clamp(256, 1536),
        active_segments,
        Path::new(&output_path),
    )
}

#[tauri::command]
fn render_gcode_card_png(path: String, dark_mode: bool) -> Result<Response, String> {
    let p = Path::new(&path);
    let program = parse_file(p).map_err(|e| e.to_string())?;
    let ext = p
        .extension()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "nc".to_string());

    let mut opts = RenderOptions::for_os_thumbnail(320);
    opts.width = 320;
    opts.height = 200;
    opts.grid_max_dim = 320;
    opts.show_floor = dark_mode;
    opts.zoom = 1.15;

    let rgba = render_program_rgba(&program, &opts, &ext);
    let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
        ImageBuffer::from_raw(opts.width, opts.height, rgba).ok_or("缩略图尺寸无效")?;
    let mut png_bytes: Vec<u8> = Vec::with_capacity(32 * 1024);
    img.write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok(Response::new(png_bytes))
}

#[tauri::command]
fn get_os_thumbnail_status() -> bool {
    shibanc_thumb_win::check_os_thumbnails_registered()
}

#[tauri::command]
fn toggle_os_thumbnails(enable: bool) -> Result<String, String> {
    if enable {
        let dll_path = shibanc_thumb_win::register_os_thumbnails(None)?;
        Ok(format!("已启用资源管理器 .tap/.nc 3D 缩略图 ({})", dll_path))
    } else {
        shibanc_thumb_win::unregister_os_thumbnails()?;
        Ok("已关闭资源管理器 .tap/.nc 缩略图扩展".to_string())
    }
}

#[tauri::command]
fn get_file_association_status() -> bool {
    shibanc_thumb_win::check_os_file_associations_registered()
}

#[tauri::command]
fn toggle_file_associations(enable: bool) -> Result<String, String> {
    if enable {
        let exe_path = shibanc_thumb_win::register_os_file_associations(None)?;
        Ok(format!("已将 ShibaNC 设为 .nc / .tap 默认打开程序 ({})", exe_path))
    } else {
        shibanc_thumb_win::unregister_os_file_associations()?;
        Ok("已取消 .nc / .tap 默认打开关联".to_string())
    }
}

#[tauri::command]
fn save_text_file(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content.as_bytes()).map_err(|e| format!("Failed to write file: {}", e))
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("Failed to read file: {}", e))
}

#[tauri::command]
fn read_binary_file(path: String) -> Result<Response, String> {
    let bytes = fs::read(&path).map_err(|e| format!("Failed to read binary file: {}", e))?;
    Ok(Response::new(bytes))
}

fn detect_os_is_chinese() -> bool {
    #[cfg(target_os = "windows")]
    {
        extern "system" {
            fn GetUserDefaultUILanguage() -> u16;
        }
        // Primary LANGID 0x04 = LANG_CHINESE (zh-CN, zh-TW, zh-HK, zh-SG)
        let lang_id = unsafe { GetUserDefaultUILanguage() };
        if (lang_id & 0x3ff) == 0x04 {
            return true;
        }
    }
    for var in ["LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(val) = std::env::var(var) {
            if val.to_ascii_lowercase().starts_with("zh") {
                return true;
            }
        }
    }
    false
}

#[tauri::command]
fn get_system_locale() -> &'static str {
    if detect_os_is_chinese() {
        "zh-CN"
    } else {
        "en"
    }
}

#[tauri::command]
fn get_app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("Only https:// URLs are permitted".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[derive(Serialize)]
pub struct CamGenerateResultDto {
    pub file_name: String,
    pub file_ext: String,
    pub stats: ToolpathStats,
    pub generation_time_ms: f64,
    pub preview_paths: Vec<CamPreviewPolyline>,
    pub gcode_preview_lines: Vec<String>,
}

#[tauri::command]
fn cam_generate_toolpath(
    project: CamProject,
    state: State<'_, AppState>,
) -> Result<CamGenerateResultDto, String> {
    let out = build_cam_project(&project)?;
    let dto = CamGenerateResultDto {
        file_name: out.file_name.clone(),
        file_ext: out.file_ext.clone(),
        stats: out.program.stats.clone(),
        generation_time_ms: out.generation_time_ms,
        preview_paths: out.preview_paths.clone(),
        gcode_preview_lines: out.program.preview_lines.clone(),
    };
    let mut guard = state
        .cam_output
        .lock()
        .map_err(|_| "状态锁繁忙".to_string())?;
    *guard = Some(out);
    Ok(dto)
}

#[tauri::command]
fn cam_commit_to_preview(state: State<'_, AppState>) -> Result<ProgramPayloadDto, String> {
    let cam_guard = state
        .cam_output
        .lock()
        .map_err(|_| "状态锁繁忙".to_string())?;
    let out = cam_guard
        .as_ref()
        .ok_or_else(|| "尚未生成刀路".to_string())?;
    let dto = build_payload(&out.program, &out.file_ext);
    let cloned_prog = out.program.clone();
    let cloned_ext = out.file_ext.clone();
    drop(cam_guard);

    let mut sess_guard = state.session.lock().map_err(|_| "状态锁繁忙".to_string())?;
    *sess_guard = Some(LoadedSession {
        program: cloned_prog,
        file_ext: cloned_ext,
    });
    Ok(dto)
}

#[tauri::command]
fn cam_export_gcode(output_path: String, state: State<'_, AppState>) -> Result<(), String> {
    let cam_guard = state
        .cam_output
        .lock()
        .map_err(|_| "状态锁繁忙".to_string())?;
    let out = cam_guard
        .as_ref()
        .ok_or_else(|| "尚未生成刀路".to_string())?;
    fs::write(&output_path, out.gcode.as_bytes())
        .map_err(|e| format!("保存 G 代码失败: {}", e))?;
    Ok(())
}

/// Convert a binary .dwg file to ASCII DXF text using an installed converter (`dwg2dxf`), if available.
#[tauri::command]
fn cam_convert_dwg_to_dxf(path: String) -> Result<String, String> {
    let src = Path::new(&path);
    if !src.exists() {
        return Err(format!("文件不存在: {}", path));
    }
    let tmp_dxf = std::env::temp_dir().join(format!(
        "shibanc_dwg_{}.dxf",
        std::process::id()
    ));
    let status = std::process::Command::new("dwg2dxf")
        .arg("-o")
        .arg(&tmp_dxf)
        .arg(src)
        .status();
    match status {
        Ok(st) if st.success() && tmp_dxf.exists() => {
            let text = fs::read_to_string(&tmp_dxf)
                .map_err(|e| format!("读取转换后的 DXF 失败: {}", e))?;
            let _ = fs::remove_file(&tmp_dxf);
            Ok(text)
        }
        _ => Err(
            "未检测到本地 dwg2dxf 转换器，请在 CAD 中将 DWG 另存为 DXF 后导入。".to_string(),
        ),
    }
}

#[cfg(all(target_os = "windows", feature = "win7"))]
fn has_hardware_d3d11() -> bool {
    use std::ffi::c_void;
    use std::ptr;

    type HModule = *mut c_void;
    type FarProc = *const c_void;
    type D3D11CreateDeviceFn = unsafe extern "system" fn(
        *mut c_void, // pAdapter
        u32,         // DriverType (1 = D3D_DRIVER_TYPE_HARDWARE)
        HModule,     // Software
        u32,         // Flags
        *const u32,  // pFeatureLevels
        u32,         // FeatureLevels
        u32,         // SDKVersion (7 = D3D11_SDK_VERSION)
        *mut *mut c_void,
        *mut u32,
        *mut *mut c_void,
    ) -> i32;

    extern "system" {
        fn LoadLibraryA(lp_lib_file_name: *const u8) -> HModule;
        fn GetProcAddress(h_module: HModule, lp_proc_name: *const u8) -> FarProc;
        fn FreeLibrary(h_lib_module: HModule) -> i32;
    }

    unsafe {
        let hmod = LoadLibraryA(b"d3d11.dll\0".as_ptr());
        if hmod.is_null() {
            return false;
        }
        let proc = GetProcAddress(hmod, b"D3D11CreateDevice\0".as_ptr());
        if proc.is_null() {
            FreeLibrary(hmod);
            return false;
        }
        let create_device: D3D11CreateDeviceFn = std::mem::transmute(proc);
        let levels: [u32; 3] = [0xb000, 0xa100, 0xa000]; // 11_0, 10_1, 10_0
        let mut device: *mut c_void = ptr::null_mut();
        let mut actual_level: u32 = 0;
        let hr = create_device(
            ptr::null_mut(),
            1, // D3D_DRIVER_TYPE_HARDWARE
            ptr::null_mut(),
            0,
            levels.as_ptr(),
            levels.len() as u32,
            7, // D3D11_SDK_VERSION
            &mut device,
            &mut actual_level,
            ptr::null_mut(),
        );
        let ok = hr >= 0 && !device.is_null() && actual_level >= 0xa000;
        if !device.is_null() {
            // IUnknown::Release is vtable slot 2
            let vtable = *(device as *const *const *const c_void);
            let release: unsafe extern "system" fn(*mut c_void) -> u32 =
                std::mem::transmute(*vtable.add(2));
            release(device);
        }
        FreeLibrary(hmod);
        ok
    }
}

#[cfg(all(target_os = "windows", feature = "win7"))]
fn configure_win7_webview2_gpu() {
    if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_some() {
        return;
    }
    // On Windows 7 (especially D3D9-only GPUs, basic VGA drivers, or VMs),
    // Chromium 109's ANGLE picks D3D9 (which has no WebGL2) or blocklists old drivers.
    // Probe hardware D3D11 first; if unavailable, force ANGLE SwiftShader so WebGL2 always works.
    let args = if has_hardware_d3d11() {
        "--ignore-gpu-blocklist --use-gl=angle --use-angle=d3d11 --enable-unsafe-swiftshader"
    } else {
        "--ignore-gpu-blocklist --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader"
    };
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", args);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(all(target_os = "windows", feature = "win7"))]
    configure_win7_webview2_gpu();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                if detect_os_is_chinese() {
                    let _ = win.set_title("ShibaNC — 高清三轴 G 代码刀路与实体切削仿真");
                }
                // Position cleanly on primary monitor: auto-maximize on small/scaled screens,
                // otherwise clamp & center strictly inside the primary display.
                let monitor = win
                    .primary_monitor()
                    .ok()
                    .flatten()
                    .or_else(|| win.current_monitor().ok().flatten());
                if let Some(mon) = monitor {
                    let scale = mon.scale_factor().max(1.0);
                    let mon_pos = mon.position();
                    let mon_size = mon.size();
                    let logical_w = mon_size.width as f64 / scale;
                    let logical_h = mon_size.height as f64 / scale;

                    if logical_w <= 1520.0 || logical_h <= 940.0 {
                        let _ = win.set_position(tauri::Position::Physical(*mon_pos));
                        let _ = win.maximize();
                    } else {
                        let target_w = (1440.0_f64).min((logical_w * 0.86).floor()).max(960.0);
                        let target_h = (900.0_f64).min((logical_h * 0.86).floor()).max(640.0);
                        let phys_w = (target_w * scale).round() as i32;
                        let phys_h = (target_h * scale).round() as i32;
                        let x = mon_pos.x + ((mon_size.width as i32 - phys_w) / 2).max(0);
                        let y = mon_pos.y + ((mon_size.height as i32 - phys_h) / 2).max(0);
                        let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
                            target_w, target_h,
                        )));
                        let _ = win.set_position(tauri::Position::Physical(
                            tauri::PhysicalPosition::new(x, y),
                        ));
                    }
                } else {
                    let _ = win.center();
                }
                let _ = win.show();
                let _ = win.set_focus();
            }
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                let _ = app
                    .handle()
                    .plugin(tauri_plugin_updater::Builder::new().build());
            }
            Ok(())
        })
        .manage(AppState {
            session: Mutex::new(None),
            cam_output: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_wgsl_shaders,
            get_startup_file_arg,
            scan_gcode_folder,
            is_directory_path,
            load_gcode_from_path,
            load_builtin_sample,
            get_segments_binary,
            export_hd_render_png,
            export_stl_model,
            render_gcode_card_png,
            get_os_thumbnail_status,
            toggle_os_thumbnails,
            get_file_association_status,
            toggle_file_associations,
            save_text_file,
            read_text_file,
            read_binary_file,
            get_app_version,
            get_system_locale,
            open_external_url,
            cam_generate_toolpath,
            cam_commit_to_preview,
            cam_export_gcode,
            cam_convert_dwg_to_dxf,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ShibaNC application");
}
