import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  ChevronLeft,
  ChevronRight,
  Compass,
  Download,
  Eye,
  FileUp,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import {
  CameraState,
  FolderFileItem,
  ProgramPayloadDto,
  SegmentTipInfo,
  ShadersDto,
  StockSpec,
  TOOL_KIND_CODE,
  ToolSpec,
} from "./types";
import { createViewportEngine, ViewportEngine } from "./gpu/WebGpuViewport";
import { extractPlungePoints, PlungePoint } from "./gpu/plungePoints";
import {
  lookAtRh,
  mulMat4,
  orthoRhZeroToOne,
  perspectiveRhZeroToOne,
  projectPointToCss,
} from "./gpu/math";
import { FileExplorerPane } from "./components/FileExplorerPane";
import { GcodePanel } from "./components/GcodePanel";
import { LanguageMenu } from "./components/LanguageMenu";
import { MaterialSelect } from "./components/MaterialSelect";
import { MeasureOverlay, MeasurementPair } from "./components/MeasureOverlay";
import { PlungeOverlay } from "./components/PlungeOverlay";
import {
  AuxPaneState,
  buildActivePanes,
  createDefaultAuxPanes,
  MultiViewOverlay,
  PaneDescriptor,
  PanePresetOption,
  ViewportLayoutMode,
} from "./components/MultiViewOverlay";
import { SPEED_OPTIONS, SpeedSelect } from "./components/SpeedSelect";
import { StockDiagram } from "./components/StockDiagram";
import { ToolSelect } from "./components/ToolSelect";
import { VersionUpdateMenu } from "./components/VersionUpdateMenu";
import { ViewCube } from "./components/ViewCube";
import { CamCanvas2D } from "./components/cam/CamCanvas2D";
import { CamInspectorPanel } from "./components/cam/CamInspectorPanel";
import { CamSidebar } from "./components/cam/CamSidebar";
import {
  CamGenerateResultDto,
  CamLayer,
  CamOperation,
  CamProject,
  LAYER_PRESET_COLORS,
  OperationKind,
  PostPreset,
  createDefaultOperation,
  createInitialCamProject,
  mergeOperations,
} from "./cam/types";
import { buildCamProjectInBrowser, WebCamBuildResult } from "./cam/webCamFallback";
import {
  parseDwgBuffer,
  parseDxfText,
  parseSvgText,
} from "./cam/vectorImport";
import {
  AlignMode,
  LayerTransformAction,
  alignPathsToStock,
  applyLayerTransform,
  arrayLayerPaths,
  autoCloseAndJoinPaths,
  distributeLayerPaths,
  removeDuplicateLayerPaths,
} from "./cam/vectorTools";
import { useI18n } from "./i18n/I18nContext";
import {
  generateWebSampleText,
  getWebShaders,
  isTauriRuntime,
  parseGcodeInBrowser,
} from "./webFallback";

const DEFAULT_CAMERA: CameraState = {
  yawDeg: -35,
  pitchDeg: 47,
  zoom: 1.05,
  panX: 0,
  panY: 0,
  panZ: 0,
  ortho: false,
};

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0s";
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m >= 60) {
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  }
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function panCameraInPlane(
  c: CameraState,
  dxCss: number,
  dyCss: number,
  paneCssW: number,
  paneCssH: number,
  radius: number
): CameraState {
  const aspect = Math.max(paneCssW, 1) / Math.max(paneCssH, 1);
  const fitFactor = aspect < 1.0 ? 1.0 / aspect : 1.0;
  const halfH = (radius * 1.18 * fitFactor) / Math.max(c.zoom, 0.15);
  const worldPerPx = (2.0 * halfH) / Math.max(paneCssH, 1);

  const yaw = (c.yawDeg * Math.PI) / 180.0;
  const pitch = (Math.min(Math.max(c.pitchDeg, -89.2), 89.2) * Math.PI) / 180.0;

  const sx = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const ux = -Math.sin(yaw) * Math.sin(pitch);
  const uy = Math.cos(yaw) * Math.sin(pitch);
  const uz = Math.cos(pitch);

  return {
    ...c,
    panX: c.panX + (-dxCss * sx + dyCss * ux) * worldPerPx,
    panY: c.panY + (-dxCss * sy + dyCss * uy) * worldPerPx,
    panZ: c.panZ + dyCss * uz * worldPerPx,
  };
}

interface NumericSliderProps {
  label: string;
  unit: string;
  value: number;
  min: number;
  max: number;
  sliderMin: number;
  sliderMax: number;
  step: number;
  decimals?: number;
  onChange: (val: number) => void;
}

const NumericSliderField: React.FC<NumericSliderProps> = ({
  label,
  unit,
  value,
  min,
  max,
  sliderMin,
  sliderMax,
  step,
  decimals = 3,
  onChange,
}) => {
  const formatVal = useCallback(
    (v: number) => {
      const fixed = v.toFixed(decimals);
      return decimals > 1
        ? fixed.replace(/\.?0+$/, (m) => (m === "." ? "" : "")) || fixed
        : fixed;
    },
    [decimals]
  );

  const [draft, setDraft] = useState<string>(() => formatVal(value));
  const focusedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(formatVal(value));
    }
  }, [value, formatVal]);

  const commitDraft = (raw: string) => {
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(Math.max(parsed, min), max);
      onChange(clamped);
      setDraft(formatVal(clamped));
    } else {
      setDraft(formatVal(value));
    }
  };

  return (
    <div className="field-row">
      <div className="field-label">
        <span>{label}</span>
        <div className="num-input-wrap">
          <input
            type="text"
            inputMode="decimal"
            className="num-input"
            value={draft}
            onFocus={(e) => {
              focusedRef.current = true;
              e.currentTarget.select();
            }}
            onChange={(e) => {
              const txt = e.target.value;
              setDraft(txt);
              const parsed = parseFloat(txt);
              if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
                onChange(parsed);
              }
            }}
            onBlur={(e) => {
              focusedRef.current = false;
              commitDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.currentTarget.blur();
              }
            }}
          />
          <span className="unit-label">{unit}</span>
        </div>
      </div>
      <input
        type="range"
        className="range-input"
        min={sliderMin}
        max={sliderMax}
        step={step}
        value={Math.min(Math.max(value, sliderMin), sliderMax)}
        onChange={(e) => {
          const v = parseFloat(e.target.value);
          onChange(v);
          if (!focusedRef.current) {
            setDraft(formatVal(v));
          }
        }}
      />
    </div>
  );
};

interface CompactDimInputProps {
  axisLabel: string;
  value: number;
  min: number;
  max: number;
  decimals?: number;
  onChange: (val: number) => void;
}

const CompactDimInput: React.FC<CompactDimInputProps> = ({
  axisLabel,
  value,
  min,
  max,
  decimals = 1,
  onChange,
}) => {
  const formatVal = useCallback(
    (v: number) => {
      const fixed = v.toFixed(decimals);
      return fixed.replace(/\.0+$/, "");
    },
    [decimals]
  );

  const [draft, setDraft] = useState<string>(() => formatVal(value));
  const focusedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(formatVal(value));
    }
  }, [value, formatVal]);

  const commit = (raw: string) => {
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(Math.max(parsed, min), max);
      onChange(clamped);
      setDraft(formatVal(clamped));
    } else {
      setDraft(formatVal(value));
    }
  };

  return (
    <div className="dim-cell">
      <span className="dim-cell-label">{axisLabel}</span>
      <div className="dim-input-box">
        <input
          type="text"
          inputMode="decimal"
          className="num-input"
          value={draft}
          onFocus={(e) => {
            focusedRef.current = true;
            e.currentTarget.select();
          }}
          onChange={(e) => {
            const txt = e.target.value;
            setDraft(txt);
            const parsed = parseFloat(txt);
            if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
              onChange(parsed);
            }
          }}
          onBlur={(e) => {
            focusedRef.current = false;
            commit(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            }
          }}
        />
        <span className="dim-suffix">mm</span>
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const topbarRef = useRef<HTMLElement | null>(null);
  const centerStageRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const vpRef = useRef<ViewportEngine | null>(null);
  const webFileInputRef = useRef<HTMLInputElement | null>(null);
  const webFolderInputRef = useRef<HTMLInputElement | null>(null);
  const camVectorInputRef = useRef<HTMLInputElement | null>(null);
  const tweenRafRef = useRef<number>(0);
  const cutterTweenRafRef = useRef<number>(0);
  const renderRafRef = useRef<number>(0);
  const asyncRedrawRef = useRef<() => void>(() => {});

  // Resizable Left & Right panel widths
  const [leftWidth, setLeftWidth] = useState<number>(() => {
    const v = Number(localStorage.getItem("shibanc-left-w"));
    return Number.isFinite(v) && v >= 210 && v <= 480 ? v : 272;
  });
  const [rightWidth, setRightWidth] = useState<number>(() => {
    const v = Number(localStorage.getItem("shibanc-right-w"));
    return Number.isFinite(v) && v >= 220 && v <= 560 ? v : 292;
  });
  const [resizingSide, setResizingSide] = useState<"left" | "right" | null>(null);

  // Top-level Major Workspace Tabs ("preview" | "cam")
  const [activeWorkspace, setActiveWorkspace] = useState<"preview" | "cam">("preview");

  // CAM Studio Workspace State
  const [camProject, setCamProject] = useState<CamProject>(() => createInitialCamProject());
  const [camUndoStack, setCamUndoStack] = useState<CamProject[]>([]);
  const [camSelectedOpId, setCamSelectedOpId] = useState<string>(() => "");
  const [camSelectedLayerId, setCamSelectedLayerId] = useState<string>(() => "");
  const [camSelectedPathKeys, setCamSelectedPathKeys] = useState<string[]>([]);
  const [camCheckedOpIds, setCamCheckedOpIds] = useState<string[]>([]);
  const [camPreviewScope, setCamPreviewScope] = useState<"all" | "checked" | "single">("all");
  const [camResult, setCamResult] = useState<CamGenerateResultDto | null>(null);
  const [camShowGrid, setCamShowGrid] = useState<boolean>(true);
  const [camShowPaths, setCamShowPaths] = useState<boolean>(true);
  const [camShowOrder, setCamShowOrder] = useState<boolean>(true);
  const [camViewMode, setCamViewMode] = useState<"2d" | "split" | "3d">("split");
  const [camSplitX, setCamSplitX] = useState<number>(0.5);
  const [resizingCamSplit, setResizingCamSplit] = useState<boolean>(false);
  const [camBusy, setCamBusy] = useState<boolean>(false);
  const [camXyOrigin, setCamXyOrigin] = useState<"center" | "corner">("corner");
  const [camZDatum, setCamZDatum] = useState<"top" | "bottom">("top");
  const webCamResultRef = useRef<WebCamBuildResult | null>(null);

  // Left Sidebar Tabs ("params" | "files") & Loaded Toolpath Files
  const [leftTab, setLeftTab] = useState<"params" | "files">("params");
  const [folderFiles, setFolderFiles] = useState<FolderFileItem[]>([]);
  const [activeFileKey, setActiveFileKey] = useState<string>("");
  const [folderFilter, setFolderFilter] = useState<string>("");
  const [topMenu, setTopMenu] = useState<"view" | "export" | "lang" | "update" | null>(
    null
  );
  const [assocRegistered, setAssocRegistered] = useState<boolean>(false);

  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("shibanc-user-theme");
    if (saved === "light" || saved === "dark") {
      return saved;
    }
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: light)").matches
    ) {
      return "light";
    }
    return "dark";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  // Dynamically follow OS Light/Dark theme changes unless user explicitly toggled theme
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (e: MediaQueryListEvent) => {
      const saved = localStorage.getItem("shibanc-user-theme");
      if (saved !== "light" && saved !== "dark") {
        setTheme(e.matches ? "light" : "dark");
      }
    };
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    }
  }, []);

  const [gpuError, setGpuError] = useState<string | null>(null);
  const [program, setProgram] = useState<ProgramPayloadDto | null>(null);
  const [stock, setStock] = useState<StockSpec>({
    min: [-42, -42, -14],
    max: [42, 42, 0],
    inferred: true,
  });
  const [xyOriginMode, setXyOriginMode] = useState<"center" | "corner">("corner");
  const [zDatumAnchor, setZDatumAnchor] = useState<"top" | "bottom">("top");
  const [tool, setTool] = useState<ToolSpec>({
    id: 1,
    kind: "tapered_ball_nose",
    diameter: 3.175,
    tip_radius: 0.4,
    half_angle_deg: 3.5,
    flute_length: 24,
    inferred: true,
  });

  const [materialId, setMaterialId] = useState<number>(6);
  const [gridMaxDim, setGridMaxDim] = useState<number>(1024);
  const [activeSegs, setActiveSegs] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<number>(10);

  const [viewMode, setViewMode] = useState<"solid" | "toolpath" | "both">("solid");
  const [showRapids, setShowRapids] = useState<boolean>(true);
  const [showPlunges, setShowPlunges] = useState<boolean>(true);
  const [showSeqOrder, setShowSeqOrder] = useState<boolean>(false);
  const [plungePoints, setPlungePoints] = useState<PlungePoint[]>([]);
  const [activePlungeIndex, setActivePlungeIndex] = useState<number | null>(null);
  const [, setViewportResizeTick] = useState<number>(0);
  const [showCutter, setShowCutter] = useState<boolean>(true);
  const [showFloor, setShowFloor] = useState<boolean>(true);
  const [showGcodePanel, setShowGcodePanel] = useState<boolean>(true);

  // 3D Model Measurement Tool & Dynamic Cross-Section state
  const [measureMode, setMeasureMode] = useState<boolean>(false);
  const [measurements, setMeasurements] = useState<MeasurementPair[]>([]);
  const [pendingP1, setPendingP1] = useState<[number, number, number] | null>(null);
  const [hoverWorld, setHoverWorld] = useState<[number, number, number] | null>(null);
  const [sectionAxis, setSectionAxis] = useState<0 | 1 | 2>(0);
  const [sectionRatio, setSectionRatio] = useState<number>(0.5);
  const [precisionInfo, setPrecisionInfo] = useState<{
    mmPerCell: number;
    isRoi: boolean;
    subdiv: number;
  } | null>(null);

  const [camera, setCamera] = useState<CameraState>(DEFAULT_CAMERA);
  const [viewportLayout, setViewportLayout] =
    useState<ViewportLayoutMode>("single");
  const [splitX, setSplitX] = useState<number>(0.5);
  const [splitY, setSplitY] = useState<number>(0.5);
  const [auxPanes, setAuxPanes] = useState<
    [AuxPaneState, AuxPaneState, AuxPaneState]
  >(() => createDefaultAuxPanes());
  const [activePaneId, setActivePaneId] = useState<0 | 1 | 2 | 3>(0);
  const [tipInfo, setTipInfo] = useState<SegmentTipInfo | null>(null);
  const [cutterOverride, setCutterOverride] = useState<[number, number, number] | null>(
    null
  );
  const [wcsOrigin, setWcsOrigin] = useState<[number, number, number]>([0, 0, 0]);
  const [thumbRegistered, setThumbRegistered] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const applyLoadedPayload = useCallback(
    async (dto: ProgramPayloadDto, directBuffer?: ArrayBuffer) => {
      const rawBuf =
        directBuffer ?? (await invoke<ArrayBuffer>("get_segments_binary"));
      if (vpRef.current) {
        vpRef.current.uploadSegments(rawBuf);
      }
      setPlungePoints(extractPlungePoints(rawBuf));
      setActivePlungeIndex(null);
      setProgram(dto);
      setStock(dto.stock);
      const initXy: "center" | "corner" =
        dto.stock.min[0] >= -1.0 && dto.stock.min[1] >= -1.0 ? "corner" : "center";
      const initZ: "top" | "bottom" =
        Math.abs(dto.stock.min[2]) < 1e-3 && dto.stock.max[2] > 0.5 ? "bottom" : "top";
      setXyOriginMode(initXy);
      setZDatumAnchor(initZ);
      setCutterOverride(null);
      setMeasurements([]);
      setPendingP1(null);
      setHoverWorld(null);
      setSectionAxis(0);
      setSectionRatio(0.5);
      setWcsOrigin([
        initXy === "corner" ? dto.stock.min[0] : 0.5 * (dto.stock.min[0] + dto.stock.max[0]),
        initXy === "corner" ? dto.stock.min[1] : 0.5 * (dto.stock.min[1] + dto.stock.max[1]),
        initZ === "top" ? dto.stock.max[2] : dto.stock.min[2],
      ]);
      setTool(dto.tool);
      setMaterialId(dto.default_material_id);
      setActiveSegs(dto.stats.segment_count);
      setIsPlaying(false);
      setCamera(DEFAULT_CAMERA);
      setAuxPanes((prev) =>
        prev.map((ap) => ({
          ...ap,
          camera: { ...ap.camera, zoom: 1.05, panX: 0, panY: 0, panZ: 0 },
        })) as [AuxPaneState, AuxPaneState, AuxPaneState]
      );
      asyncRedrawRef.current();
    },
    []
  );

  const loadSample = useCallback(
    async (kind: "relief_tap" | "mechanical_nc") => {
      try {
        if (!isTauriRuntime()) {
          const s = generateWebSampleText(kind);
          const parsed = parseGcodeInBrowser(s.text, s.name, s.ext);
          await applyLoadedPayload(parsed.dto, parsed.segmentsBuffer);
          return;
        }
        const dto = await invoke<ProgramPayloadDto>("load_builtin_sample", {
          sampleKind: kind,
        });
        await applyLoadedPayload(dto);
      } catch (err) {
        showToast(tRef.current("toast.sampleError", { err: String(err) }));
      }
    },
    [applyLoadedPayload, showToast]
  );

  const loadBrowserFileObject = useCallback(
    async (file: File, registerInList = true) => {
      try {
        const text = await file.text();
        const ext = (file.name.split(".").pop() || "nc").toLowerCase();
        const parsed = parseGcodeInBrowser(text, file.name, ext);
        await applyLoadedPayload(parsed.dto, parsed.segmentsBuffer);
        const relKey =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          file.name;
        setActiveFileKey(relKey);
        if (registerInList) {
          setFolderFiles((prev) => {
            const exists = prev.some((it) => it.path === relKey);
            if (exists) {
              return prev.map((it) =>
                it.path === relKey
                  ? { ...it, size_bytes: file.size, browserFile: file }
                  : it
              );
            }
            return [
              ...prev,
              {
                name: file.name,
                path: relKey,
                size_bytes: file.size,
                ext,
                browserFile: file,
              },
            ];
          });
        }
        showToast(
          tRef.current("toast.loadedFile", { name: parsed.dto.stats.file_name })
        );
      } catch (err) {
        showToast(tRef.current("toast.readFileError", { err: String(err) }));
      }
    },
    [applyLoadedPayload, showToast]
  );

  const loadFileFromPath = useCallback(
    async (filePath: string, populateSiblings = false) => {
      try {
        const dto = await invoke<ProgramPayloadDto>("load_gcode_from_path", {
          path: filePath,
        });
        await applyLoadedPayload(dto);
        setActiveFileKey(filePath);
        if (populateSiblings) {
          const siblings = await invoke<FolderFileItem[]>("scan_gcode_folder", {
            folderPath: filePath,
          }).catch(() => []);
          if (siblings.length > 0) {
            setFolderFiles(siblings);
          }
        }
        showToast(
          tRef.current("toast.loadedFile", { name: dto.stats.file_name })
        );
      } catch (err) {
        showToast(tRef.current("toast.openFileError", { err: String(err) }));
      }
    },
    [applyLoadedPayload, showToast]
  );

  const loadFolderFromPath = useCallback(
    async (dirPath: string) => {
      try {
        const list = await invoke<FolderFileItem[]>("scan_gcode_folder", {
          folderPath: dirPath,
        });
        if (list.length === 0) {
          showToast(tRef.current("toast.emptyFolder"));
          return;
        }
        setFolderFiles(list);
        setFolderFilter("");
        setLeftTab("files");
        await loadFileFromPath(list[0].path, false);
        showToast(tRef.current("toast.loadedFolder", { count: list.length }));
      } catch (err) {
        showToast(tRef.current("toast.scanFolderError", { err: String(err) }));
      }
    },
    [loadFileFromPath, showToast]
  );

  const handleBrowserFolderFiles = useCallback(
    async (fileList: FileList) => {
      const validExts = new Set([
        "nc",
        "tap",
        "gcode",
        "cnc",
        "ngc",
        "anc",
        "iso",
        "plt",
        "mpf",
      ]);
      const items: FolderFileItem[] = [];
      for (let i = 0; i < fileList.length; i++) {
        const f = fileList[i];
        const ext = (f.name.split(".").pop() || "").toLowerCase();
        if (validExts.has(ext)) {
          const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
          items.push({
            name: f.name,
            path: rel,
            size_bytes: f.size,
            ext,
            browserFile: f,
          });
        }
      }
      items.sort((a, b) => a.name.localeCompare(b.name));
      if (items.length === 0) {
        showToast(tRef.current("toast.noValidFiles"));
        return;
      }
      setFolderFiles((prev) => {
        const map = new Map<string, FolderFileItem>();
        for (const p of prev) map.set(p.path, p);
        for (const it of items) map.set(it.path, it);
        return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
      });
      setFolderFilter("");
      setLeftTab("files");
      setActiveFileKey(items[0].path);
      if (items[0].browserFile) {
        await loadBrowserFileObject(items[0].browserFile, false);
      }
      if (items.length > 1) {
        showToast(tRef.current("toast.importedFiles", { count: items.length }));
      }
    },
    [loadBrowserFileObject, showToast]
  );

  useEffect(() => {
    let disposed = false;

    (async () => {
      try {
        const shaders = isTauriRuntime()
          ? await invoke<ShadersDto>("get_wgsl_shaders")
          : getWebShaders();
        if (!canvasRef.current || disposed) return;
        const vp = await createViewportEngine(
          canvasRef.current,
          shaders,
          () => asyncRedrawRef.current(),
          () => disposed
        );
        if (disposed) {
          vp.destroy();
          return;
        }
        vpRef.current = vp;

        if (isTauriRuntime()) {
          const reg = await invoke<boolean>("get_os_thumbnail_status").catch(() => false);
          setThumbRegistered(reg);
          const assoc = await invoke<boolean>("get_file_association_status").catch(() => false);
          setAssocRegistered(assoc);
          const startupPath = await invoke<string | null>("get_startup_file_arg").catch(
            () => null
          );
          if (startupPath) {
            const isDir = await invoke<boolean>("is_directory_path", {
              path: startupPath,
            }).catch(() => false);
            if (isDir) {
              await loadFolderFromPath(startupPath);
            } else {
              await loadFileFromPath(startupPath, true);
            }
          } else {
            await loadSample("relief_tap");
          }
        } else {
          await loadSample("relief_tap");
        }
      } catch (e) {
        if (!disposed) {
          setGpuError(String(e));
        }
      }
    })();

    let unlistenDrop: (() => void) | undefined;
    if (isTauriRuntime()) {
      getCurrentWebview()
        .onDragDropEvent((event) => {
          if (event.payload.type === "over" || event.payload.type === "enter") {
            setIsDraggingFile(true);
          } else if (event.payload.type === "leave") {
            setIsDraggingFile(false);
          } else if (event.payload.type === "drop") {
            setIsDraggingFile(false);
            const first = event.payload.paths?.[0];
            if (first) {
              void invoke<boolean>("is_directory_path", { path: first })
                .then((isDir) => {
                  if (isDir) return loadFolderFromPath(first);
                  return loadFileFromPath(first, true);
                })
                .catch(() => {});
            }
          }
        })
        .then((fn) => {
          unlistenDrop = fn;
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(tweenRafRef.current);
      cancelAnimationFrame(cutterTweenRafRef.current);
      if (renderRafRef.current !== 0) {
        cancelAnimationFrame(renderRafRef.current);
        renderRafRef.current = 0;
      }
      unlistenDrop?.();
      vpRef.current?.destroy();
      vpRef.current = null;
    };
  }, [loadFileFromPath, loadFolderFromPath, loadSample]);

  // Global mouse move/up handler for resizing Left & Right sidebars
  useEffect(() => {
    if (!resizingSide) return;
    const onMove = (e: MouseEvent) => {
      if (resizingSide === "left") {
        const w = Math.min(Math.max(e.clientX, 210), 480);
        setLeftWidth(w);
        localStorage.setItem("shibanc-left-w", String(w));
      } else {
        const w = Math.min(Math.max(window.innerWidth - e.clientX, 220), 560);
        setRightWidth(w);
        localStorage.setItem("shibanc-right-w", String(w));
      }
    };
    const onUp = () => setResizingSide(null);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [resizingSide]);

  // Playback loop
  useEffect(() => {
    if (!isPlaying || !program) return;
    const total = program.stats.segment_count;
    let raf = 0;

    const stepFrame = () => {
      setActiveSegs((prev) => {
        if (prev >= total) {
          setIsPlaying(false);
          return total;
        }
        const delta = Math.max(Math.round((total / 900) * (playSpeed / 5)), 1);
        const next = Math.min(prev + delta, total);
        if (next >= total) setIsPlaying(false);
        return next;
      });
      raf = requestAnimationFrame(stepFrame);
    };
    raf = requestAnimationFrame(stepFrame);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, playSpeed, program]);

  const activePanes = buildActivePanes(
    viewportLayout,
    splitX,
    splitY,
    camera,
    auxPanes
  );

  // On-Demand Render Engine (0% GPU load when idle; redraws only on state/resize/async ROI updates)
  const renderStateRef = useRef({
    program,
    stock,
    tool,
    materialId,
    gridMaxDim,
    activeSegs,
    viewMode,
    showRapids,
    showCutter,
    showFloor,
    darkMode: theme === "dark",
    camera,
    activePanes,
    cutterOverride,
    wcsOrigin,
    sectionAxis,
    sectionRatio,
  });
  renderStateRef.current = {
    program,
    stock,
    tool,
    materialId,
    gridMaxDim,
    activeSegs,
    viewMode,
    showRapids,
    showCutter,
    showFloor,
    darkMode: theme === "dark",
    camera,
    activePanes,
    cutterOverride,
    wcsOrigin,
    sectionAxis,
    sectionRatio,
  };

  const drawFrameNow = useCallback(() => {
    const st = renderStateRef.current;
    const vp = vpRef.current;
    if (!vp || !st.program) return;
    const showSolid = st.viewMode !== "toolpath";
    const showLines = st.viewMode !== "solid";
    vp.render({
      stock: st.stock,
      tool: st.tool,
      materialId: st.materialId,
      gridMaxDim: st.gridMaxDim,
      activeSegments: st.activeSegs,
      showSolid,
      showCutsOverlay: showLines,
      showRapidsOverlay: showLines && st.showRapids,
      showStockBox: st.viewMode === "toolpath",
      showCutter: st.showCutter,
      showFloor: st.showFloor,
      darkMode: st.darkMode,
      camera: st.camera,
      subViewports: st.activePanes.map((ap) => ({
        rect: ap.rect,
        camera: ap.camera,
      })),
      cutterOverride: st.cutterOverride,
      wcsOrigin: st.wcsOrigin,
      sectionAxis: st.sectionAxis,
      sectionRatio: st.sectionRatio,
    });
    const prec = vp.getActivePrecisionInfo();
    setPrecisionInfo((prev) =>
      prev &&
      prev.isRoi === prec.isRoi &&
      prev.subdiv === prec.subdiv &&
      Math.abs(prev.mmPerCell - prec.mmPerCell) < 1e-5
        ? prev
        : prec
    );
  }, []);

  const requestRender = useCallback(() => {
    if (renderRafRef.current !== 0) return;
    renderRafRef.current = requestAnimationFrame(() => {
      renderRafRef.current = 0;
      drawFrameNow();
    });
  }, [drawFrameNow]);
  asyncRedrawRef.current = requestRender;

  // Bind async ROI completion callback & trigger demand-driven render on any state change
  useEffect(() => {
    vpRef.current?.setOnAsyncUpdate(requestRender);
    requestRender();
  }, [
    program,
    stock,
    tool,
    materialId,
    gridMaxDim,
    activeSegs,
    viewMode,
    showRapids,
    showCutter,
    showFloor,
    theme,
    camera,
    viewportLayout,
    splitX,
    splitY,
    auxPanes,
    cutterOverride,
    wcsOrigin,
    sectionAxis,
    sectionRatio,
    requestRender,
  ]);

  // Redraw cleanly whenever the 3D viewport container resizes
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      requestRender();
      setViewportResizeTick((v) => v + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [requestRender]);

  // Update live cutter tip XYZ & line number
  useEffect(() => {
    if (!vpRef.current) return;
    const info = vpRef.current.getSegmentTip(activeSegs);
    setTipInfo(info);
  }, [activeSegs, program]);

  // Smooth Camera Orientation Transition (when clicking ViewCube vertices / faces / Home)
  const animateCameraTo = useCallback(
    (
      targetYaw: number,
      targetPitch: number,
      resetPanZoom = false,
      targetOrtho?: boolean
    ) => {
      cancelAnimationFrame(tweenRafRef.current);
      const startCam = renderStateRef.current.camera;
      // Shortest angular path for yaw
      let dyaw = ((targetYaw - startCam.yawDeg + 540) % 360) - 180;
      if (dyaw < -180) dyaw += 360;
      const endYaw = startCam.yawDeg + dyaw;
      const startTime = performance.now();
      const duration = 220;

      const tick = (now: number) => {
        const t = Math.min((now - startTime) / duration, 1);
        const ease = 1 - Math.pow(1 - t, 3);
        setCamera((prev) => ({
          yawDeg: startCam.yawDeg + (endYaw - startCam.yawDeg) * ease,
          pitchDeg: startCam.pitchDeg + (targetPitch - startCam.pitchDeg) * ease,
          zoom: resetPanZoom
            ? startCam.zoom + (DEFAULT_CAMERA.zoom - startCam.zoom) * ease
            : prev.zoom,
          panX: resetPanZoom ? startCam.panX * (1 - ease) : prev.panX,
          panY: resetPanZoom ? startCam.panY * (1 - ease) : prev.panY,
          panZ: resetPanZoom ? startCam.panZ * (1 - ease) : prev.panZ,
          ortho: targetOrtho !== undefined ? targetOrtho : prev.ortho,
        }));
        if (t < 1) {
          tweenRafRef.current = requestAnimationFrame(tick);
        }
      };
      tweenRafRef.current = requestAnimationFrame(tick);
    },
    []
  );

  // Escape key cancels in-progress measurement point or exits measure mode
  useEffect(() => {
    if (!measureMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (pendingP1) {
          setPendingP1(null);
        } else {
          setMeasureMode(false);
          setHoverWorld(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [measureMode, pendingP1]);

  // Zero-lag synchronous 3D -> 2D CSS projection matching any sub-viewport camera matrix
  const projectWorldInPane = useCallback(
    (pane: PaneDescriptor, pt: [number, number, number]) => {
      const cvs = canvasRef.current;
      if (!cvs) return { x: -9999, y: -9999, visible: false };
      const cw = Math.max(cvs.clientWidth, 1);
      const ch = Math.max(cvs.clientHeight, 1);
      const [rx, ry, rw, rh] = pane.rect;
      const pw = Math.max(rw * cw, 1);
      const ph = Math.max(rh * ch, 1);
      const cam = pane.camera;

      const sx = stock.max[0] - stock.min[0];
      const sy = stock.max[1] - stock.min[1];
      const sz = stock.max[2] - stock.min[2];
      const center: [number, number, number] = [
        0.5 * (stock.min[0] + stock.max[0]) + cam.panX,
        0.5 * (stock.min[1] + stock.max[1]) + cam.panY,
        0.5 * (stock.min[2] + stock.max[2]) + cam.panZ,
      ];
      const diag = Math.hypot(sx, sy, sz);
      const radius = Math.max(diag * 0.5, 5.0);
      const fovY = (33.0 * Math.PI) / 180.0;
      const aspect = pw / ph;
      const fitFactor = aspect < 1.0 ? 1.0 / aspect : 1.0;
      const dist =
        ((radius / Math.tan(fovY * 0.5)) * 1.18 * fitFactor) /
        Math.max(cam.zoom, 0.15);
      const yaw = (cam.yawDeg * Math.PI) / 180.0;
      const pitch =
        (Math.min(Math.max(cam.pitchDeg, -89.2), 89.2) * Math.PI) / 180.0;
      const isOrtho = Boolean(cam.ortho);
      const eyeDist = isOrtho ? Math.max(dist, radius * 16.0) : dist;
      const eye: [number, number, number] = [
        center[0] + eyeDist * Math.cos(pitch) * Math.sin(yaw),
        center[1] - eyeDist * Math.cos(pitch) * Math.cos(yaw),
        center[2] + eyeDist * Math.sin(pitch),
      ];
      const halfH = (radius * 1.18 * fitFactor) / Math.max(cam.zoom, 0.15);
      const proj = isOrtho
        ? orthoRhZeroToOne(halfH * aspect, halfH, 0.1, eyeDist * 3.0)
        : perspectiveRhZeroToOne(fovY, aspect, Math.max(dist * 0.02, 0.2), dist * 5.0);
      const view = lookAtRh(eye, center, [0, 0, 1]);
      const vp = mulMat4(proj, view);
      const sp = projectPointToCss(vp, pt, pw, ph);
      const inBounds = sp.x >= -2 && sp.x <= pw + 2 && sp.y >= -2 && sp.y <= ph + 2;
      return {
        x: rx * cw + sp.x,
        y: ry * ch + sp.y,
        visible: sp.visible && inBounds,
      };
    },
    [stock]
  );

  const projectWorldPoint = useCallback(
    (pt: [number, number, number]) => {
      const pane =
        activePanes.find((ap) => ap.paneId === activePaneId) ?? activePanes[0];
      return projectWorldInPane(pane, pt);
    },
    [activePanes, activePaneId, projectWorldInPane]
  );

  const handleSelectPlunge = useCallback((pt: PlungePoint) => {
    cancelAnimationFrame(cutterTweenRafRef.current);
    setCutterOverride(null);
    setIsPlaying(false);
    setActiveSegs(pt.segmentIndex);
    setActivePlungeIndex(pt.index);
    setShowGcodePanel(true);
  }, []);

  const findPaneAtCss = useCallback(
    (localX: number, localY: number): PaneDescriptor => {
      const cvs = canvasRef.current;
      const cw = Math.max(cvs?.clientWidth ?? 1, 1);
      const ch = Math.max(cvs?.clientHeight ?? 1, 1);
      const nx = localX / cw;
      const ny = localY / ch;
      return (
        activePanes.find(
          (ap) =>
            nx >= ap.rect[0] &&
            nx <= ap.rect[0] + ap.rect[2] &&
            ny >= ap.rect[1] &&
            ny <= ap.rect[1] + ap.rect[3]
        ) ?? activePanes[0]
      );
    },
    [activePanes]
  );

  const updatePaneCamera = useCallback(
    (paneId: 0 | 1 | 2 | 3, updater: (prev: CameraState) => CameraState) => {
      if (paneId === 0) {
        setCamera(updater);
      } else {
        const auxIdx = paneId - 1;
        setAuxPanes((prev) => {
          const next = [...prev] as [AuxPaneState, AuxPaneState, AuxPaneState];
          next[auxIdx] = { ...next[auxIdx], camera: updater(next[auxIdx].camera) };
          return next;
        });
      }
    },
    []
  );

  // Canvas Orbit / Pan / Zoom (per sub-viewport!) + 3D Surface Measurement Ray-Picking
  const dragRef = useRef({
    active: false,
    paneId: 0 as 0 | 1 | 2 | 3,
    paneW: 400,
    paneH: 400,
    panMode: false,
    button: 0,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
  });

  const onCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    cancelAnimationFrame(tweenRafRef.current);
    const cvs = canvasRef.current;
    const rect = cvs?.getBoundingClientRect();
    const lx = rect ? e.clientX - rect.left : 0;
    const ly = rect ? e.clientY - rect.top : 0;
    const hitPane = findPaneAtCss(lx, ly);
    setActivePaneId(hitPane.paneId);

    const cw = Math.max(cvs?.clientWidth ?? 1, 1);
    const ch = Math.max(cvs?.clientHeight ?? 1, 1);
    // In locked orthographic 2D views (Top/Front/Right), drag pans smoothly unless Alt is held to free-orbit!
    const wantPan =
      e.button === 1 ||
      e.button === 2 ||
      e.shiftKey ||
      (hitPane.lockRotation && !e.altKey);

    dragRef.current = {
      active: true,
      paneId: hitPane.paneId,
      paneW: Math.max(hitPane.rect[2] * cw, 1),
      paneH: Math.max(hitPane.rect[3] * ch, 1),
      panMode: wantPan,
      button: e.button,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
    };
  };

  const onCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) {
      if (measureMode && vpRef.current && canvasRef.current) {
        const rect = canvasRef.current.getBoundingClientRect();
        const lx = e.clientX - rect.left;
        const ly = e.clientY - rect.top;
        const hp = findPaneAtCss(lx, ly);
        if (hp.paneId !== activePaneId) {
          setActivePaneId(hp.paneId);
        }
        const hit = vpRef.current.pickModelPoint(
          lx,
          ly,
          viewMode !== "toolpath",
          activeSegs
        );
        setHoverWorld(hit);
      }
      return;
    }

    const dx = e.clientX - dragRef.current.lastX;
    const dy = e.clientY - dragRef.current.lastY;
    if (
      Math.hypot(
        e.clientX - dragRef.current.startX,
        e.clientY - dragRef.current.startY
      ) > 4
    ) {
      dragRef.current.moved = true;
    }
    dragRef.current.lastX = e.clientX;
    dragRef.current.lastY = e.clientY;

    if (!dragRef.current.moved && measureMode) {
      return;
    }

    const targetPaneId = dragRef.current.paneId;
    if (dragRef.current.panMode) {
      const sx = stock.max[0] - stock.min[0];
      const sy = stock.max[1] - stock.min[1];
      const sz = stock.max[2] - stock.min[2];
      const radius = Math.max(Math.hypot(sx, sy, sz) * 0.5, 5.0);
      const pw = dragRef.current.paneW;
      const ph = dragRef.current.paneH;
      updatePaneCamera(targetPaneId, (c) =>
        panCameraInPlane(c, dx, dy, pw, ph, radius)
      );
    } else {
      updatePaneCamera(targetPaneId, (c) => ({
        ...c,
        yawDeg: c.yawDeg - dx * 0.38,
        pitchDeg: Math.min(Math.max(c.pitchDeg + dy * 0.35, -89.2), 89.2),
      }));
    }
  };

  const onCanvasMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasActive = dragRef.current.active;
    const wasMoved = dragRef.current.moved;
    const btn = dragRef.current.button;
    dragRef.current.active = false;

    if (
      measureMode &&
      wasActive &&
      !wasMoved &&
      btn === 0 &&
      vpRef.current &&
      canvasRef.current
    ) {
      const rect = canvasRef.current.getBoundingClientRect();
      const hit = vpRef.current.pickModelPoint(
        e.clientX - rect.left,
        e.clientY - rect.top,
        viewMode !== "toolpath",
        activeSegs
      );
      if (hit) {
        if (!pendingP1) {
          setPendingP1(hit);
        } else {
          setMeasurements((prev) => [
            ...prev,
            { id: Date.now() + Math.random(), p1: pendingP1, p2: hit },
          ]);
          setPendingP1(null);
        }
      }
    }
  };

  const onCanvasMouseLeave = () => {
    dragRef.current.active = false;
    if (measureMode) {
      setHoverWorld(null);
    }
  };

  const onCanvasWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const lx = rect ? e.clientX - rect.left : 0;
    const ly = rect ? e.clientY - rect.top : 0;
    const hitPane = findPaneAtCss(lx, ly);
    if (hitPane.paneId !== activePaneId) {
      setActivePaneId(hitPane.paneId);
    }
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    updatePaneCamera(hitPane.paneId, (c) => ({
      ...c,
      zoom: Math.min(Math.max(c.zoom * factor, 0.15), 18.0),
    }));
  };

  const handleOpenFileDialog = async () => {
    if (!isTauriRuntime()) {
      webFileInputRef.current?.click();
      return;
    }
    const selected = await open({
      multiple: true,
      filters: [
        {
          name: t("dialog.filterGcode"),
          extensions: ["nc", "tap", "gcode", "cnc", "ngc", "anc", "iso", "plt", "mpf"],
        },
      ],
    });
    if (Array.isArray(selected) && selected.length > 0) {
      if (selected.length === 1) {
        await loadFileFromPath(selected[0], true);
      } else {
        const added: FolderFileItem[] = selected.map((p) => {
          const name = p.split(/[\\/]/).pop() || p;
          const ext = (name.split(".").pop() || "nc").toLowerCase();
          return { name, path: p, size_bytes: 0, ext };
        });
        setFolderFiles((prev) => {
          const map = new Map<string, FolderFileItem>();
          for (const it of prev) map.set(it.path, it);
          for (const it of added) map.set(it.path, it);
          return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
        });
        setLeftTab("files");
        await loadFileFromPath(selected[0], false);
      }
    } else if (typeof selected === "string") {
      await loadFileFromPath(selected, true);
    }
  };

  const handleOpenFolderDialog = async () => {
    if (!isTauriRuntime()) {
      webFolderInputRef.current?.click();
      return;
    }
    const selectedDir = await open({
      directory: true,
      multiple: false,
      title: t("dialog.openFolderTitle"),
    });
    if (typeof selectedDir === "string") {
      await loadFolderFromPath(selectedDir);
    }
  };

  const handleExportHdPng = async () => {
    setTopMenu(null);
    if (!program) return;
    const baseName = program.stats.file_name.replace(/\.[^.]+$/, "");
    const suffix = t("dialog.exportPreviewSuffix");
    const dlName = `${baseName}${suffix}`;
    if (!isTauriRuntime()) {
      if (!canvasRef.current) return;
      drawFrameNow();
      const url = canvasRef.current.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = dlName;
      a.click();
      showToast(t("toast.downloadedPng", { name: dlName }));
      return;
    }
    const target = await save({
      defaultPath: dlName,
      filters: [{ name: t("dialog.filterPng"), extensions: ["png"] }],
    });
    if (!target) return;

    try {
      await invoke("export_hd_render_png", {
        outputPath: target,
        width: 1920,
        height: 1440,
        gridMaxDim: Math.max(gridMaxDim, 1536),
        materialId,
        stockMin: stock.min,
        stockMax: stock.max,
        toolKindCode: TOOL_KIND_CODE[tool.kind],
        toolDiameter: tool.diameter,
        toolTipRadius: tool.tip_radius,
        toolHalfAngleDeg: tool.half_angle_deg,
        yawDeg: camera.yawDeg,
        pitchDeg: camera.pitchDeg,
        zoom: camera.zoom,
        showCuts: viewMode !== "solid",
        showRapids: viewMode !== "solid" && showRapids,
        showCutter,
        showSolid: viewMode !== "toolpath",
        activeSegments: activeSegs,
      });
      showToast(t("toast.exportedPng", { path: target }));
    } catch (err) {
      showToast(t("toast.exportError", { err: String(err) }));
    }
  };

  const handleExportStlModel = async () => {
    setTopMenu(null);
    if (!program) return;
    const baseName = program.stats.file_name.replace(/\.[^.]+$/, "");

    if (!isTauriRuntime()) {
      if (!vpRef.current) return;
      try {
        showToast(t("toast.generatingStl"));
        const { buffer, triCount } = await vpRef.current.exportBinaryStl();
        const blob = new Blob([buffer], { type: "model/stl" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${baseName}.stl`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        showToast(
          t("toast.downloadedStl", {
            name: `${baseName}.stl`,
            count: triCount.toLocaleString(),
          })
        );
      } catch (err) {
        showToast(t("toast.stlError", { err: String(err) }));
      }
      return;
    }

    const target = await save({
      defaultPath: `${baseName}.stl`,
      filters: [{ name: t("dialog.filterStl"), extensions: ["stl"] }],
    });
    if (!target) return;

    try {
      const tris = await invoke<number>("export_stl_model", {
        outputPath: target,
        gridMaxDim: Math.max(gridMaxDim, 768),
        stockMin: stock.min,
        stockMax: stock.max,
        toolKindCode: TOOL_KIND_CODE[tool.kind],
        toolDiameter: tool.diameter,
        toolTipRadius: tool.tip_radius,
        toolHalfAngleDeg: tool.half_angle_deg,
        activeSegments: activeSegs,
      });
      showToast(
        t("toast.exportedStl", {
          count: tris.toLocaleString(),
          path: target,
        })
      );
    } catch (err) {
      showToast(t("toast.stlError", { err: String(err) }));
    }
  };

  const handleToggleThumbnails = async () => {
    if (!isTauriRuntime()) {
      showToast(t("toast.desktopThumbOnly"));
      return;
    }
    try {
      const next = !thumbRegistered;
      const msg = await invoke<string>("toggle_os_thumbnails", { enable: next });
      setThumbRegistered(next);
      showToast(msg);
    } catch (err) {
      showToast(String(err));
    }
  };

  const handleToggleFileAssociations = async () => {
    if (!isTauriRuntime()) {
      showToast(t("toast.desktopAssocOnly"));
      return;
    }
    try {
      const next = !assocRegistered;
      const msg = await invoke<string>("toggle_file_associations", { enable: next });
      setAssocRegistered(next);
      showToast(msg);
    } catch (err) {
      showToast(String(err));
    }
  };

  const togglePlay = useCallback(() => {
    if (!program) return;
    cancelAnimationFrame(cutterTweenRafRef.current);
    setCutterOverride(null);
    setIsPlaying((prevPlaying) => {
      if (!prevPlaying && activeSegs >= program.stats.segment_count) {
        setActiveSegs(0);
      }
      return !prevPlaying;
    });
  }, [program, activeSegs]);

  const stepSegments = useCallback(
    (delta: number, keepPlaying = false) => {
      if (!program) return;
      cancelAnimationFrame(cutterTweenRafRef.current);
      setCutterOverride(null);
      if (!keepPlaying) {
        setIsPlaying(false);
      }
      setActiveSegs((prev) =>
        Math.min(Math.max(prev + delta, 0), program.stats.segment_count)
      );
    },
    [program]
  );

  const cyclePlaySpeed = useCallback(
    (dir: 1 | -1) => {
      setPlaySpeed((prev) => {
        const curIdx = SPEED_OPTIONS.findIndex((s) => s.value === prev);
        const baseIdx = curIdx >= 0 ? curIdx : 2;
        const nextIdx = Math.min(
          Math.max(baseIdx + dir, 0),
          SPEED_OPTIONS.length - 1
        );
        const nextOpt = SPEED_OPTIONS[nextIdx];
        if (nextOpt.value !== prev) {
          showToast(
            tRef.current("toast.speedChanged", {
              label: nextOpt.label,
              desc: tRef.current(nextOpt.descKey),
            })
          );
        }
        return nextOpt.value;
      });
    },
    [showToast]
  );

  const handleSelectPanePreset = useCallback(
    (paneId: 0 | 1 | 2 | 3, opt: PanePresetOption) => {
      if (paneId === 0) {
        animateCameraTo(opt.yawDeg, opt.pitchDeg, false, opt.ortho);
      } else {
        const auxIdx = paneId - 1;
        setAuxPanes((prev) => {
          const next = [...prev] as [AuxPaneState, AuxPaneState, AuxPaneState];
          next[auxIdx] = {
            preset: opt.id,
            lockRotation: opt.lockRotation,
            camera: {
              ...next[auxIdx].camera,
              yawDeg: opt.yawDeg,
              pitchDeg: opt.pitchDeg,
              ortho: opt.ortho,
            },
          };
          return next;
        });
      }
    },
    [animateCameraTo]
  );

  const handleResetPaneFit = useCallback(
    (paneId: 0 | 1 | 2 | 3) => {
      if (paneId === 0) {
        animateCameraTo(
          DEFAULT_CAMERA.yawDeg,
          DEFAULT_CAMERA.pitchDeg,
          true,
          false
        );
      } else {
        updatePaneCamera(paneId, (c) => ({
          ...c,
          zoom: 1.05,
          panX: 0,
          panY: 0,
          panZ: 0,
        }));
      }
    },
    [animateCameraTo, updatePaneCamera]
  );

  const handleMaximizePane = useCallback((pane: PaneDescriptor) => {
    setCamera({ ...pane.camera });
    setViewportLayout("single");
    setActivePaneId(0);
  }, []);

  // Global Playback, Fast-Forward, Multi-View (Blender Ctrl+Alt+Q / Q) & CAD Keyboard Shortcuts
  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      // Blender standard Quad View shortcut: Ctrl + Alt + Q
      if (
        (e.ctrlKey || e.metaKey) &&
        e.altKey &&
        (e.key === "q" || e.key === "Q" || e.code === "KeyQ")
      ) {
        e.preventDefault();
        if (!e.repeat) {
          setViewportLayout((m) => (m === "quad" ? "single" : "quad"));
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) {
          return;
        }
        if (tag === "INPUT") {
          const inpType = (target as HTMLInputElement).type;
          // Only block shortcuts when typing inside a text/search/number box; allow on range sliders!
          if (inpType !== "range" && inpType !== "button" && inpType !== "checkbox") {
            return;
          }
        }
      }

      const total = program?.stats.segment_count ?? 0;
      const step5Pct = Math.max(Math.round(total * 0.05), 10);
      const step10Pct = Math.max(Math.round(total * 0.1), 25);
      const stepHold = Math.max(Math.round(total * 0.015), 5);

      if (e.code === "Space" || e.key === "k" || e.key === "K") {
        e.preventDefault();
        if (e.repeat) return;
        if (target && target.tagName === "BUTTON") {
          target.blur();
        }
        togglePlay();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (e.shiftKey) {
          stepSegments(step10Pct, isPlaying);
        } else if (isPlaying) {
          stepSegments(step5Pct, true);
        } else if (e.repeat) {
          stepSegments(stepHold, false);
        } else {
          stepSegments(1, false);
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (e.shiftKey) {
          stepSegments(-step10Pct, isPlaying);
        } else if (isPlaying) {
          stepSegments(-step5Pct, true);
        } else if (e.repeat) {
          stepSegments(-stepHold, false);
        } else {
          stepSegments(-1, false);
        }
      } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        stepSegments(step5Pct, isPlaying);
      } else if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        stepSegments(-step5Pct, isPlaying);
      } else if (e.key === ".") {
        e.preventDefault();
        stepSegments(1, false);
      } else if (e.key === ",") {
        e.preventDefault();
        stepSegments(-1, false);
      } else if (!e.shiftKey && e.key >= "1" && e.key <= "6") {
        e.preventDefault();
        if (e.repeat) return;
        const opt = SPEED_OPTIONS[Number(e.key) - 1];
        if (opt) {
          setPlaySpeed(opt.value);
          showToast(
            tRef.current("toast.speedChanged", {
              label: opt.label,
              desc: tRef.current(opt.descKey),
            })
          );
        }
      } else if (
        e.key === "ArrowUp" ||
        e.key === "]" ||
        e.key === "=" ||
        e.key === "+"
      ) {
        e.preventDefault();
        cyclePlaySpeed(1);
      } else if (
        e.key === "ArrowDown" ||
        e.key === "[" ||
        e.key === "-"
      ) {
        e.preventDefault();
        cyclePlaySpeed(-1);
      } else if (e.key === "Home" || e.key === "0") {
        if (program) {
          e.preventDefault();
          cancelAnimationFrame(cutterTweenRafRef.current);
          setCutterOverride(null);
          setIsPlaying(false);
          setActiveSegs(0);
        }
      } else if (e.key === "End") {
        if (program) {
          e.preventDefault();
          cancelAnimationFrame(cutterTweenRafRef.current);
          setCutterOverride(null);
          setIsPlaying(false);
          setActiveSegs(total);
        }
      } else if (e.key === "q" || e.key === "Q") {
        e.preventDefault();
        if (!e.repeat) {
          setViewportLayout((m) => (m === "quad" ? "single" : "quad"));
        }
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        handleResetPaneFit(viewportLayout === "single" ? 0 : activePaneId);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setMeasureMode((m) => {
          if (m) {
            setPendingP1(null);
            setHoverWorld(null);
          }
          return !m;
        });
      } else if (e.key === "Escape") {
        setTopMenu(null);
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [
    program,
    isPlaying,
    viewportLayout,
    activePaneId,
    togglePlay,
    stepSegments,
    cyclePlaySpeed,
    handleResetPaneFit,
    showToast,
  ]);

  // Close topbar dropdown/popover when clicking anywhere outside the active anchor
  useEffect(() => {
    if (!topMenu) return;
    const onDocDown = (e: MouseEvent) => {
      if (topbarRef.current && !topbarRef.current.contains(e.target as Node)) {
        setTopMenu(null);
      }
    };
    window.addEventListener("mousedown", onDocDown);
    return () => window.removeEventListener("mousedown", onDocDown);
  }, [topMenu]);

  const stockDims = [
    Math.max(stock.max[0] - stock.min[0], 1),
    Math.max(stock.max[1] - stock.min[1], 1),
    Math.max(stock.max[2] - stock.min[2], 0.1),
  ];

  const handleSizeXChange = (newW: number) => {
    const w = Math.max(newW, 1);
    setStock((prev) => {
      if (xyOriginMode === "corner") {
        return {
          ...prev,
          min: [0, prev.min[1], prev.min[2]],
          max: [w, prev.max[1], prev.max[2]],
          inferred: false,
        };
      }
      const cx = 0.5 * (prev.min[0] + prev.max[0]);
      return {
        ...prev,
        min: [cx - w * 0.5, prev.min[1], prev.min[2]],
        max: [cx + w * 0.5, prev.max[1], prev.max[2]],
        inferred: false,
      };
    });
  };

  const handleSizeYChange = (newH: number) => {
    const h = Math.max(newH, 1);
    setStock((prev) => {
      if (xyOriginMode === "corner") {
        return {
          ...prev,
          min: [prev.min[0], 0, prev.min[2]],
          max: [prev.max[0], h, prev.max[2]],
          inferred: false,
        };
      }
      const cy = 0.5 * (prev.min[1] + prev.max[1]);
      return {
        ...prev,
        min: [prev.min[0], cy - h * 0.5, prev.min[2]],
        max: [prev.max[0], cy + h * 0.5, prev.max[2]],
        inferred: false,
      };
    });
  };

  const handleThicknessChange = (newThickness: number) => {
    const h = Math.max(newThickness, 0.2);
    setStock((prev) => {
      if (zDatumAnchor === "bottom") {
        return {
          ...prev,
          max: [prev.max[0], prev.max[1], prev.min[2] + h],
          inferred: false,
        };
      }
      return {
        ...prev,
        min: [prev.min[0], prev.min[1], prev.max[2] - h],
        inferred: false,
      };
    });
  };

  // Smooth 3D CNC Cutter Touch-Off Arc Animation when switching XY/Z origin modes
  const animateCutterToOrigin = useCallback(
    (targetStock: StockSpec, xyMode: "center" | "corner", zMode: "top" | "bottom") => {
      cancelAnimationFrame(cutterTweenRafRef.current);
      setIsPlaying(false);
      setShowCutter(true);

      const endPos: [number, number, number] = [
        xyMode === "corner"
          ? targetStock.min[0]
          : 0.5 * (targetStock.min[0] + targetStock.max[0]),
        xyMode === "corner"
          ? targetStock.min[1]
          : 0.5 * (targetStock.min[1] + targetStock.max[1]),
        zMode === "top" ? targetStock.max[2] : targetStock.min[2],
      ];

      const startPos =
        vpRef.current?.getCurrentCutterPos() ?? [
          0.5 * (targetStock.min[0] + targetStock.max[0]),
          0.5 * (targetStock.min[1] + targetStock.max[1]),
          targetStock.max[2] + 10,
        ];
      const startWcs = renderStateRef.current.wcsOrigin;

      const xyDist = Math.hypot(endPos[0] - startPos[0], endPos[1] - startPos[1]);
      // Parabolic safe-Z retract clearance above the stock top during horizontal travel
      const safeClearance =
        xyDist > 1.0
          ? Math.max(targetStock.max[2] + 10, Math.max(startPos[2], endPos[2]) + 8)
          : Math.max(startPos[2], endPos[2]) + 3;

      const t0 = performance.now();
      const duration = 460;

      const step = (now: number) => {
        const t = Math.min((now - t0) / duration, 1);
        const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

        const cx = startPos[0] + (endPos[0] - startPos[0]) * ease;
        const cy = startPos[1] + (endPos[1] - startPos[1]) * ease;
        const baseZ = startPos[2] + (endPos[2] - startPos[2]) * ease;
        const arcPeak = Math.max(safeClearance - baseZ, 0) * Math.sin(Math.PI * t);
        const cz = baseZ + arcPeak;

        setCutterOverride([cx, cy, cz]);
        setWcsOrigin([
          startWcs[0] + (endPos[0] - startWcs[0]) * ease,
          startWcs[1] + (endPos[1] - startWcs[1]) * ease,
          startWcs[2] + (endPos[2] - startWcs[2]) * ease,
        ]);

        if (t < 1) {
          cutterTweenRafRef.current = requestAnimationFrame(step);
        }
      };

      cutterTweenRafRef.current = requestAnimationFrame(step);
    },
    []
  );

  // Keep WCS triad synced if user edits stock dimensions directly
  useEffect(() => {
    setWcsOrigin([
      xyOriginMode === "corner" ? stock.min[0] : 0.5 * (stock.min[0] + stock.max[0]),
      xyOriginMode === "corner" ? stock.min[1] : 0.5 * (stock.min[1] + stock.max[1]),
      zDatumAnchor === "top" ? stock.max[2] : stock.min[2],
    ]);
  }, [stock, xyOriginMode, zDatumAnchor]);

  const applyXyOriginMode = (mode: "center" | "corner") => {
    setXyOriginMode(mode);
    animateCutterToOrigin(stock, mode, zDatumAnchor);
  };

  const applyZDatumAnchor = (anchor: "top" | "bottom") => {
    setZDatumAnchor(anchor);
    animateCutterToOrigin(stock, xyOriginMode, anchor);
  };

  // Keep CAM selectedOpId valid and trigger 3D redraw when switching back to Preview
  useEffect(() => {
    if (!camSelectedOpId && camProject.operations.length > 0) {
      setCamSelectedOpId(camProject.operations[0].id);
    }
  }, [camProject.operations, camSelectedOpId]);

  useEffect(() => {
    if (activeWorkspace === "preview") {
      requestRender();
    }
  }, [activeWorkspace, requestRender]);

  // Global Ctrl+1 / Ctrl+2 workspace tab switching
  useEffect(() => {
    const onWorkspaceKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        if (e.key === "1") {
          e.preventDefault();
          setActiveWorkspace("preview");
        } else if (e.key === "2") {
          e.preventDefault();
          setActiveWorkspace("cam");
        }
      }
    };
    window.addEventListener("keydown", onWorkspaceKey);
    return () => window.removeEventListener("keydown", onWorkspaceKey);
  }, []);

  const handleCamAddOp = useCallback(
    (kind: OperationKind) => {
      setCamProject((prev) => {
        // If user has CAD-selected specific contours, bind the new operation directly to those selected contours!
        let selectedPaths: [number, number][][] = [];
        let selLayerId = "";
        if (camSelectedPathKeys.length > 0 && kind !== "relief_raster") {
          for (const key of camSelectedPathKeys) {
            const [lid, idxStr] = key.split("::");
            const layer = prev.layers.find((l) => l.id === lid);
            const idx = parseInt(idxStr, 10);
            if (layer && layer.paths[idx]) {
              selectedPaths.push(
                layer.paths[idx].map(([x, y]) => [x, y] as [number, number])
              );
              if (!selLayerId) selLayerId = layer.id;
            }
          }
        }

        const targetLayer =
          (selLayerId ? prev.layers.find((l) => l.id === selLayerId) : undefined) ??
          prev.layers.find((l) => l.id === camSelectedLayerId) ??
          prev.layers.find((l) => l.visible && l.paths.length > 0) ??
          prev.layers[0];
        const layerId = targetLayer?.id ?? "layer_default";
        const initialPaths =
          selectedPaths.length > 0
            ? selectedPaths
            : targetLayer
            ? targetLayer.paths
            : [];
        const nextOp = createDefaultOperation(
          kind,
          prev.operations.length + 1,
          layerId,
          initialPaths
        );
        if (selectedPaths.length > 0) {
          nextOp.asset_label = `${selectedPaths.length} selected paths`;
          nextOp.name = `${targetLayer?.name ?? "Selected"} (${selectedPaths.length})`;
        } else if (targetLayer) {
          nextOp.asset_label = `${targetLayer.source_file || "CAD"} (${targetLayer.name})`;
          if (kind !== "relief_raster") {
            nextOp.name = `${targetLayer.name}`;
          }
        }
        setCamSelectedOpId(nextOp.id);
        return {
          ...prev,
          post_preset: kind === "relief_raster" ? "relief_tap" : prev.post_preset,
          operations: [...prev.operations, nextOp],
        };
      });
    },
    [camSelectedLayerId, camSelectedPathKeys]
  );

  const handleCamAddLayer = useCallback(() => {
    setCamProject((prev) => {
      const idx = prev.layers.length;
      const color = LAYER_PRESET_COLORS[idx % LAYER_PRESET_COLORS.length];
      const nextLayer: CamLayer = {
        id: `layer_${Date.now().toString(36)}_${idx}`,
        name: `Layer ${idx + 1}`,
        color,
        visible: true,
        locked: false,
        paths: [],
        closed: true,
      };
      setCamSelectedLayerId(nextLayer.id);
      return { ...prev, layers: [...prev.layers, nextLayer] };
    });
  }, []);

  const handleCamUpdateLayer = useCallback(
    (id: string, updater: (layer: CamLayer) => CamLayer) => {
      setCamProject((prev) => ({
        ...prev,
        layers: prev.layers.map((l) => (l.id === id ? updater(l) : l)),
      }));
    },
    []
  );

  const handleCamDeleteLayer = useCallback((id: string) => {
    setCamProject((prev) => {
      if (prev.layers.length <= 1) return prev;
      const remaining = prev.layers.filter((l) => l.id !== id);
      const fallbackId = remaining[0].id;
      return {
        ...prev,
        layers: remaining,
        operations: prev.operations.map((o) =>
          o.layer_id === id ? { ...o, layer_id: fallbackId } : o
        ),
      };
    });
  }, []);

  const handleCamBindOpToLayer = useCallback(
    (opId: string, layerId: string) => {
      setCamProject((prev) => {
        const layer = prev.layers.find((l) => l.id === layerId);
        const collected: [number, number][][] = layer
          ? layer.paths.map((p) => p.map(([x, y]) => [x, y] as [number, number]))
          : [];
        if (layer) {
          showToast(
            tRef.current("cam.toast.boundToLayer", {
              layer: layer.name,
              count: collected.length,
            })
          );
        }
        return {
          ...prev,
          operations: prev.operations.map((o) =>
            o.id === opId
              ? {
                  ...o,
                  layer_id: layerId,
                  asset_label: layer ? `Layer: ${layer.name}` : o.asset_label,
                  shape: {
                    kind: "polylines",
                    paths: collected,
                    closed: layer ? layer.closed : o.kind !== "drill",
                  },
                }
              : o
          ),
        };
      });
    },
    [showToast]
  );

  const handleCamTranslateLayerPaths = useCallback(
    (layerId: string, dx: number, dy: number) => {
      setCamProject((prev) => {
        const shift = (paths: [number, number][][]) =>
          paths.map((p) =>
            p.map(
              ([px, py]) =>
                [Number((px + dx).toFixed(3)), Number((py + dy).toFixed(3))] as [
                  number,
                  number
                ]
            )
          );
        return {
          ...prev,
          layers: prev.layers.map((l) =>
            l.id === layerId ? { ...l, paths: shift(l.paths) } : l
          ),
          operations: prev.operations.map((o) =>
            o.layer_id === layerId && o.shape.kind === "polylines"
              ? { ...o, shape: { ...o.shape, paths: shift(o.shape.paths) } }
              : o
          ),
        };
      });
    },
    []
  );

  const pushCamUndo = useCallback((snapshot: CamProject) => {
    setCamUndoStack((prev) => [...prev.slice(-19), snapshot]);
  }, []);

  const handleCamUndo = useCallback(() => {
    setCamUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setCamProject(last);
      return prev.slice(0, -1);
    });
  }, []);

  const handleCamTranslateSelectedPaths = useCallback(
    (keys: string[], dx: number, dy: number, recordUndo = false) => {
      if (keys.length === 0) return;
      const byLayer = new Map<string, Set<number>>();
      for (const k of keys) {
        const [lid, idxStr] = k.split("::");
        const idx = parseInt(idxStr, 10);
        if (!Number.isFinite(idx)) continue;
        const set = byLayer.get(lid) ?? new Set<number>();
        set.add(idx);
        byLayer.set(lid, set);
      }
      setCamProject((prev) => {
        if (recordUndo) pushCamUndo(prev);
        return {
          ...prev,
          layers: prev.layers.map((l) => {
            const idxs = byLayer.get(l.id);
            if (!idxs || l.locked) return l;
            return {
              ...l,
              paths: l.paths.map((p, pi) =>
                idxs.has(pi)
                  ? p.map(
                      ([px, py]) =>
                        [Number((px + dx).toFixed(3)), Number((py + dy).toFixed(3))] as [
                          number,
                          number
                        ]
                    )
                  : p
              ),
            };
          }),
        };
      });
    },
    [pushCamUndo]
  );

  const handleCamTranslateSelectedVertices = useCallback(
    (vertexKeys: string[], dx: number, dy: number, recordUndo = false) => {
      if (vertexKeys.length === 0) return;
      const byLayerPath = new Map<string, Map<number, Set<number>>>();
      for (const k of vertexKeys) {
        const [lid, piStr, viStr] = k.split("::");
        const pi = parseInt(piStr, 10);
        const vi = parseInt(viStr, 10);
        if (!Number.isFinite(pi) || !Number.isFinite(vi)) continue;
        const pMap = byLayerPath.get(lid) ?? new Map<number, Set<number>>();
        const vSet = pMap.get(pi) ?? new Set<number>();
        vSet.add(vi);
        pMap.set(pi, vSet);
        byLayerPath.set(lid, pMap);
      }
      setCamProject((prev) => {
        if (recordUndo) pushCamUndo(prev);
        return {
          ...prev,
          layers: prev.layers.map((l) => {
            const pMap = byLayerPath.get(l.id);
            if (!pMap || l.locked) return l;
            return {
              ...l,
              paths: l.paths.map((pts, pi) => {
                const vSet = pMap.get(pi);
                if (!vSet || pts.length === 0) return pts;
                // Keep closed polyline start/end seam welded together
                const lastIdx = pts.length - 1;
                const isClosedSeam =
                  pts.length >= 3 &&
                  Math.hypot(pts[0][0] - pts[lastIdx][0], pts[0][1] - pts[lastIdx][1]) <= 0.05;
                const effectiveSet = new Set<number>(vSet);
                if (isClosedSeam) {
                  if (effectiveSet.has(0)) effectiveSet.add(lastIdx);
                  if (effectiveSet.has(lastIdx)) effectiveSet.add(0);
                }
                return pts.map(([px, py], vi) =>
                  effectiveSet.has(vi)
                    ? ([Number((px + dx).toFixed(3)), Number((py + dy).toFixed(3))] as [
                        number,
                        number
                      ])
                    : ([px, py] as [number, number])
                );
              }),
            };
          }),
        };
      });
    },
    [pushCamUndo]
  );

  const handleCamDeleteSelectedVertices = useCallback(
    (vertexKeys: string[]) => {
      if (vertexKeys.length === 0) return;
      const byLayerPath = new Map<string, Map<number, Set<number>>>();
      for (const k of vertexKeys) {
        const [lid, piStr, viStr] = k.split("::");
        const pi = parseInt(piStr, 10);
        const vi = parseInt(viStr, 10);
        if (!Number.isFinite(pi) || !Number.isFinite(vi)) continue;
        const pMap = byLayerPath.get(lid) ?? new Map<number, Set<number>>();
        const vSet = pMap.get(pi) ?? new Set<number>();
        vSet.add(vi);
        pMap.set(pi, vSet);
        byLayerPath.set(lid, pMap);
      }
      setCamProject((prev) => {
        pushCamUndo(prev);
        return {
          ...prev,
          layers: prev.layers.map((l) => {
            const pMap = byLayerPath.get(l.id);
            if (!pMap || l.locked) return l;
            return {
              ...l,
              paths: l.paths.map((pts, pi) => {
                const vSet = pMap.get(pi);
                if (!vSet || pts.length <= 2) return pts;
                const lastIdx = pts.length - 1;
                const isClosedSeam =
                  pts.length >= 4 &&
                  Math.hypot(pts[0][0] - pts[lastIdx][0], pts[0][1] - pts[lastIdx][1]) <= 0.05;
                const kept = pts.filter((_, vi) => !vSet.has(vi));
                if (kept.length < 2) return pts;
                if (isClosedSeam && (vSet.has(0) || vSet.has(lastIdx)) && kept.length >= 3) {
                  return [...kept, [kept[0][0], kept[0][1]] as [number, number]];
                }
                return kept;
              }),
            };
          }),
        };
      });
    },
    [pushCamUndo]
  );

  const handleCamBindOpToSelectedPaths = useCallback(
    (opId: string) => {
      if (camSelectedPathKeys.length === 0) {
        showToast(tRef.current("cam.geomBind.pickHint"));
        return;
      }
      setCamProject((prev) => {
        const picked: [number, number][][] = [];
        let firstLayerId = "";
        for (const k of camSelectedPathKeys) {
          const [lid, idxStr] = k.split("::");
          const idx = parseInt(idxStr, 10);
          const layer = prev.layers.find((l) => l.id === lid);
          if (layer && layer.paths[idx]) {
            picked.push(layer.paths[idx].map(([x, y]) => [x, y] as [number, number]));
            if (!firstLayerId) firstLayerId = layer.id;
          }
        }
        if (picked.length === 0) return prev;
        return {
          ...prev,
          operations: prev.operations.map((o) =>
            o.id === opId
              ? {
                  ...o,
                  layer_id: firstLayerId || o.layer_id,
                  asset_label: tRef.current("cam.geomBind.bound", { count: picked.length }),
                  shape: {
                    kind: "polylines",
                    paths: picked,
                    closed: o.kind !== "profile" || true,
                  },
                }
              : o
          ),
        };
      });
      showToast(tRef.current("cam.toast.boundSelected", { count: camSelectedPathKeys.length }));
    },
    [camSelectedPathKeys, showToast]
  );

  const handleCamSaveProject = useCallback(() => {
    const payload = {
      version: 1,
      xyOrigin: camXyOrigin,
      zDatum: camZDatum,
      project: camProject,
    };
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const fileName = `${(camProject.project_name || "untitled").replace(/[^\w\u4e00-\u9fa5.-]+/g, "_")}.shibanc`;
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
    showToast(tRef.current("cam.project.saved", { file: fileName }));
  }, [camProject, camXyOrigin, camZDatum, showToast]);

  const handleCamLoadProject = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as {
          project?: CamProject;
          xyOrigin?: "center" | "corner";
          zDatum?: "top" | "bottom";
        };
        if (!parsed?.project || !Array.isArray(parsed.project.layers)) {
          throw new Error("Invalid .shibanc project file");
        }
        setCamProject(parsed.project);
        if (parsed.xyOrigin) setCamXyOrigin(parsed.xyOrigin);
        if (parsed.zDatum) setCamZDatum(parsed.zDatum);
        setCamSelectedPathKeys([]);
        setCamSelectedOpId(parsed.project.operations[0]?.id ?? "");
        setCamSelectedLayerId(parsed.project.layers[0]?.id ?? "");
        setCamResult(null);
        showToast(tRef.current("cam.project.loaded", { file: file.name }));
      } catch (err) {
        showToast(String(err));
      }
    },
    [showToast]
  );

  const handleCamRemoveDuplicates = useCallback(() => {
    setCamProject((prev) => {
      const { layers: nextLayers, removedCount } = removeDuplicateLayerPaths(prev.layers, 0.05);
      if (removedCount === 0) {
        showToast(tRef.current("cam.overkill.none"));
        return prev;
      }
      pushCamUndo(prev);
      setCamSelectedPathKeys([]);
      showToast(tRef.current("cam.overkill.removed", { count: removedCount }));
      return { ...prev, layers: nextLayers };
    });
  }, [pushCamUndo, showToast]);

  const handleCamSetSelectedBounds = useCallback(
    (keys: string[], target: { x?: number; y?: number; w?: number; h?: number }) => {
      if (keys.length === 0) return;
      setCamProject((prev) => {
        const byLayer = new Map<string, Set<number>>();
        let minX = Infinity,
          maxX = -Infinity,
          minY = Infinity,
          maxY = -Infinity;
        for (const k of keys) {
          const [lid, idxStr] = k.split("::");
          const idx = parseInt(idxStr, 10);
          if (!Number.isFinite(idx)) continue;
          const layer = prev.layers.find((l) => l.id === lid);
          if (!layer || layer.locked || !layer.paths[idx]) continue;
          const set = byLayer.get(lid) ?? new Set<number>();
          set.add(idx);
          byLayer.set(lid, set);
          for (const [px, py] of layer.paths[idx]) {
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        }
        if (!Number.isFinite(minX)) return prev;
        const curW = Math.max(maxX - minX, 1e-4);
        const curH = Math.max(maxY - minY, 1e-4);
        const sx = target.w !== undefined && target.w > 0.05 ? target.w / curW : 1;
        const sy = target.h !== undefined && target.h > 0.05 ? target.h / curH : 1;
        const nextMinX = target.x !== undefined ? target.x : minX;
        const nextMinY = target.y !== undefined ? target.y : minY;

        pushCamUndo(prev);
        return {
          ...prev,
          layers: prev.layers.map((l) => {
            const idxs = byLayer.get(l.id);
            if (!idxs || l.locked) return l;
            return {
              ...l,
              paths: l.paths.map((p, pi) =>
                idxs.has(pi)
                  ? p.map(
                      ([px, py]) =>
                        [
                          Number((nextMinX + (px - minX) * sx).toFixed(3)),
                          Number((nextMinY + (py - minY) * sy).toFixed(3)),
                        ] as [number, number]
                    )
                  : p
              ),
            };
          }),
        };
      });
    },
    [pushCamUndo]
  );

  const handleCamMoveSelectedPathsToLayer = useCallback(
    (keys: string[], toLayerId: string) => {
      if (keys.length === 0) return;
      setCamProject((prev) => {
        const dst = prev.layers.find((l) => l.id === toLayerId);
        if (!dst) return prev;
        pushCamUndo(prev);
        const byLayer = new Map<string, Set<number>>();
        for (const k of keys) {
          const [lid, idxStr] = k.split("::");
          const idx = parseInt(idxStr, 10);
          if (!Number.isFinite(idx) || lid === toLayerId) continue;
          const set = byLayer.get(lid) ?? new Set<number>();
          set.add(idx);
          byLayer.set(lid, set);
        }
        const moved: [number, number][][] = [];
        const movedGroups: (string | null)[] = [];
        const nextLayers = prev.layers.map((l) => {
          const idxs = byLayer.get(l.id);
          if (!idxs) return l;
          const kept: [number, number][][] = [];
          const keptGroups: (string | null)[] = [];
          l.paths.forEach((p, pi) => {
            const g = l.pathGroups?.[pi] ?? null;
            if (idxs.has(pi)) {
              moved.push(p);
              movedGroups.push(g);
            } else {
              kept.push(p);
              keptGroups.push(g);
            }
          });
          return { ...l, paths: kept, pathGroups: keptGroups };
        });
        if (moved.length === 0) return prev;
        showToast(tRef.current("cam.toast.movedToLayer", { layer: dst.name }));
        setCamSelectedPathKeys([]);
        return {
          ...prev,
          layers: nextLayers.map((l) =>
            l.id === toLayerId
              ? {
                  ...l,
                  paths: [...l.paths, ...moved],
                  pathGroups: [
                    ...(l.pathGroups ?? l.paths.map(() => null)),
                    ...movedGroups,
                  ],
                }
              : l
          ),
        };
      });
    },
    [pushCamUndo, showToast]
  );

  const handleCamGroupSelectedPaths = useCallback(
    (keys: string[]) => {
      if (keys.length < 2) return;
      const gid = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const byLayer = new Map<string, Set<number>>();
      for (const k of keys) {
        const [lid, idxStr] = k.split("::");
        const idx = parseInt(idxStr, 10);
        if (!Number.isFinite(idx)) continue;
        const set = byLayer.get(lid) ?? new Set<number>();
        set.add(idx);
        byLayer.set(lid, set);
      }
      setCamProject((prev) => {
        pushCamUndo(prev);
        return {
          ...prev,
          layers: prev.layers.map((l) => {
            const idxs = byLayer.get(l.id);
            if (!idxs || l.locked) return l;
            const nextGroups = l.paths.map((_, pi) =>
              idxs.has(pi) ? gid : l.pathGroups?.[pi] ?? null
            );
            return { ...l, pathGroups: nextGroups };
          }),
        };
      });
      showToast(tRef.current("cam.toast.grouped", { count: keys.length }));
    },
    [pushCamUndo, showToast]
  );

  const handleCamUngroupSelectedPaths = useCallback(
    (keys: string[]) => {
      if (keys.length === 0) return;
      setCamProject((prev) => {
        // Collect all groupIds touched by the selected keys
        const targetGids = new Set<string>();
        const directByLayer = new Map<string, Set<number>>();
        for (const k of keys) {
          const [lid, idxStr] = k.split("::");
          const idx = parseInt(idxStr, 10);
          if (!Number.isFinite(idx)) continue;
          const set = directByLayer.get(lid) ?? new Set<number>();
          set.add(idx);
          directByLayer.set(lid, set);
          const layer = prev.layers.find((l) => l.id === lid);
          const g = layer?.pathGroups?.[idx];
          if (g) targetGids.add(g);
        }
        if (targetGids.size === 0) return prev;
        pushCamUndo(prev);
        return {
          ...prev,
          layers: prev.layers.map((l) => {
            if (!l.pathGroups) return l;
            let changed = false;
            const idxs = directByLayer.get(l.id);
            const nextGroups = l.pathGroups.map((g, pi) => {
              if ((g && targetGids.has(g)) || (idxs && idxs.has(pi))) {
                changed = true;
                return null;
              }
              return g;
            });
            return changed ? { ...l, pathGroups: nextGroups } : l;
          }),
        };
      });
      showToast(tRef.current("cam.toast.ungrouped"));
    },
    [pushCamUndo, showToast]
  );

  const handleCamDeleteSelectedPaths = useCallback(
    (keys: string[]) => {
      if (keys.length === 0) return;
      setCamProject((prev) => {
        pushCamUndo(prev);
        const byLayer = new Map<string, Set<number>>();
        for (const k of keys) {
          const [lid, idxStr] = k.split("::");
          const idx = parseInt(idxStr, 10);
          if (!Number.isFinite(idx)) continue;
          const set = byLayer.get(lid) ?? new Set<number>();
          set.add(idx);
          byLayer.set(lid, set);
        }
        return {
          ...prev,
          layers: prev.layers.map((l) => {
            const idxs = byLayer.get(l.id);
            if (!idxs || l.locked) return l;
            return {
              ...l,
              paths: l.paths.filter((_, pi) => !idxs.has(pi)),
              pathGroups: l.pathGroups
                ? l.pathGroups.filter((_, pi) => !idxs.has(pi))
                : undefined,
            };
          }),
        };
      });
      setCamSelectedPathKeys([]);
    },
    [pushCamUndo]
  );

  const mutateSelectedLayerPaths = useCallback(
    (
      fn: (
        paths: [number, number][][],
        proj: CamProject
      ) => [number, number][][]
    ) => {
      setCamProject((prev) => {
        // Transform ALL selected/grouped paths together around their shared bounding box
        if (camSelectedPathKeys.length > 0) {
          const slots: { layerId: string; origIdx: number }[] = [];
          const pickedAll: [number, number][][] = [];
          for (const k of camSelectedPathKeys) {
            const [lid, idxStr] = k.split("::");
            const idx = parseInt(idxStr, 10);
            if (!Number.isFinite(idx)) continue;
            const layer = prev.layers.find((l) => l.id === lid);
            if (!layer || layer.locked || !layer.paths[idx]) continue;
            slots.push({ layerId: lid, origIdx: idx });
            pickedAll.push(layer.paths[idx]);
          }
          if (pickedAll.length === 0) return prev;
          pushCamUndo(prev);
          const transformed = fn(pickedAll, prev);
          if (transformed.length === pickedAll.length) {
            const updates = new Map<string, Map<number, [number, number][]>>();
            slots.forEach((s, k) => {
              const m = updates.get(s.layerId) ?? new Map<number, [number, number][]>();
              m.set(s.origIdx, transformed[k]);
              updates.set(s.layerId, m);
            });
            return {
              ...prev,
              layers: prev.layers.map((l) => {
                const m = updates.get(l.id);
                if (!m) return l;
                const copy = [...l.paths];
                m.forEach((pt, idx) => {
                  copy[idx] = pt;
                });
                return { ...l, paths: copy };
              }),
            };
          }
          // Array expanded path count (multiple copies of slots) -> append each copy back to its original layer
          const copiesPerSlot = Math.floor(transformed.length / pickedAll.length);
          const extrasByLayer = new Map<string, [number, number][][]>();
          const replaceByLayer = new Map<string, Map<number, [number, number][]>>();
          for (let ci = 0; ci < copiesPerSlot; ci++) {
            for (let si = 0; si < slots.length; si++) {
              const pt = transformed[ci * slots.length + si];
              const s = slots[si];
              if (ci === 0) {
                const m = replaceByLayer.get(s.layerId) ?? new Map<number, [number, number][]>();
                m.set(s.origIdx, pt);
                replaceByLayer.set(s.layerId, m);
              } else {
                const arr = extrasByLayer.get(s.layerId) ?? [];
                arr.push(pt);
                extrasByLayer.set(s.layerId, arr);
              }
            }
          }
          return {
            ...prev,
            layers: prev.layers.map((l) => {
              const rep = replaceByLayer.get(l.id);
              const ext = extrasByLayer.get(l.id);
              if (!rep && !ext) return l;
              const copy = [...l.paths];
              rep?.forEach((pt, idx) => {
                copy[idx] = pt;
              });
              const nextPaths = ext ? [...copy, ...ext] : copy;
              const nextGroups = l.pathGroups
                ? [...l.pathGroups, ...(ext ? ext.map(() => null) : [])]
                : undefined;
              return { ...l, paths: nextPaths, pathGroups: nextGroups };
            }),
          };
        }

        const target =
          prev.layers.find((l) => l.id === camSelectedLayerId && l.paths.length > 0) ??
          prev.layers.find((l) => l.visible && l.paths.length > 0);
        if (!target) return prev;
        pushCamUndo(prev);
        const nextPaths = fn(target.paths, prev);
        return {
          ...prev,
          layers: prev.layers.map((l) =>
            l.id === target.id ? { ...l, paths: nextPaths } : l
          ),
          operations: prev.operations.map((o) =>
            o.layer_id === target.id && o.shape.kind === "polylines"
              ? { ...o, shape: { ...o.shape, paths: nextPaths } }
              : o
          ),
        };
      });
    },
    [camSelectedLayerId, camSelectedPathKeys, pushCamUndo]
  );

  const handleCamTransformSelectedLayer = useCallback(
    (action: LayerTransformAction) => {
      mutateSelectedLayerPaths((paths, proj) => {
        const stCx = (proj.stock.min[0] + proj.stock.max[0]) * 0.5;
        const stCy = (proj.stock.min[1] + proj.stock.max[1]) * 0.5;
        return applyLayerTransform(paths, action, [stCx, stCy]);
      });
    },
    [mutateSelectedLayerPaths]
  );

  const handleCamAlignSelectedLayer = useCallback(
    (mode: AlignMode) => {
      mutateSelectedLayerPaths((paths, proj) =>
        alignPathsToStock(paths, mode, proj.stock.min, proj.stock.max, 5)
      );
    },
    [mutateSelectedLayerPaths]
  );

  const handleCamDistributeSelectedLayer = useCallback(
    (axis: "x" | "y") => {
      mutateSelectedLayerPaths((paths) => distributeLayerPaths(paths, axis));
    },
    [mutateSelectedLayerPaths]
  );

  const handleCamArraySelectedLayer = useCallback(
    (cols: number, rows: number, gapX: number, gapY: number) => {
      mutateSelectedLayerPaths((paths) =>
        arrayLayerPaths(paths, cols, rows, gapX, gapY)
      );
      showToast(tRef.current("cam.toast.arrayApplied", { cols, rows }));
    },
    [mutateSelectedLayerPaths, showToast]
  );

  const handleCamAutoCloseOpenPaths = useCallback(() => {
    let totalJoined = 0;
    let totalClosed = 0;
    setCamProject((prev) => {
      pushCamUndo(prev);
      const nextLayers = prev.layers.map((l) => {
        if (!l.visible || l.paths.length === 0) return l;
        const res = autoCloseAndJoinPaths(l.paths, 0.5);
        totalJoined += res.joinedCount;
        totalClosed += res.closedCount;
        return { ...l, paths: res.paths, closed: true };
      });
      const layerMap = new Map(nextLayers.map((l) => [l.id, l]));
      const nextOps = prev.operations.map((o) => {
        const l = layerMap.get(o.layer_id);
        if (l && o.shape.kind === "polylines") {
          return { ...o, shape: { ...o.shape, paths: l.paths, closed: true } };
        }
        return o;
      });
      return { ...prev, layers: nextLayers, operations: nextOps };
    });
    showToast(
      tRef.current("cam.toast.autoClosed", {
        joined: totalJoined,
        closed: totalClosed,
      })
    );
  }, [pushCamUndo, showToast]);

  const handleCamMoveLayerPathsToLayer = useCallback(
    (fromLayerId: string, toLayerId: string) => {
      setCamProject((prev) => {
        const src = prev.layers.find((l) => l.id === fromLayerId);
        const dst = prev.layers.find((l) => l.id === toLayerId);
        if (!src || !dst || src.id === dst.id) return prev;
        showToast(tRef.current("cam.toast.movedToLayer", { layer: dst.name }));
        return {
          ...prev,
          layers: prev.layers.map((l) => {
            if (l.id === fromLayerId) return { ...l, paths: [] };
            if (l.id === toLayerId)
              return { ...l, paths: [...l.paths, ...src.paths] };
            return l;
          }),
        };
      });
    },
    [showToast]
  );

  const handleCamToggleCheckedOp = useCallback((id: string) => {
    setCamCheckedOpIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const handleCamMoveOpToLayer = useCallback(
    (opId: string, layerId: string) => {
      setCamProject((prev) => {
        const layer = prev.layers.find((l) => l.id === layerId);
        if (layer) {
          showToast(tRef.current("cam.toast.movedToLayer", { layer: layer.name }));
        }
        return {
          ...prev,
          operations: prev.operations.map((o) =>
            o.id === opId ? { ...o, layer_id: layerId } : o
          ),
        };
      });
    },
    [showToast]
  );

  const handleCamUpdateOp = useCallback(
    (id: string, updater: (op: CamOperation) => CamOperation) => {
      setCamProject((prev) => ({
        ...prev,
        operations: prev.operations.map((o) => (o.id === id ? updater(o) : o)),
      }));
    },
    []
  );

  const handleCamDeleteOp = useCallback((id: string) => {
    setCamProject((prev) => {
      const next = prev.operations.filter((o) => o.id !== id);
      setCamSelectedOpId((cur) => (cur === id ? next[0]?.id ?? "" : cur));
      return { ...prev, operations: next };
    });
  }, []);

  const handleCamMoveOpOrder = useCallback((id: string, dir: -1 | 1) => {
    setCamProject((prev) => {
      const idx = prev.operations.findIndex((o) => o.id === id);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= prev.operations.length) return prev;
      const copy = [...prev.operations];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return { ...prev, operations: copy };
    });
  }, []);

  const handleCamDuplicateOp = useCallback((id: string) => {
    setCamProject((prev) => {
      const idx = prev.operations.findIndex((o) => o.id === id);
      if (idx < 0) return prev;
      const src = prev.operations[idx];
      const copy: CamOperation = {
        ...JSON.parse(JSON.stringify(src)),
        id: `op_${Date.now().toString(36)}_copy`,
        name: `${src.name} (Copy)`,
      };
      const next = [...prev.operations];
      next.splice(idx + 1, 0, copy);
      setCamSelectedOpId(copy.id);
      return { ...prev, operations: next };
    });
  }, []);

  const handleCamOptimizeOrder = useCallback(() => {
    setCamProject((prev) => {
      let curX = 0;
      let curY = 0;
      const optimizedOps = prev.operations.map((op) => {
        if (op.shape.kind !== "polylines" || op.shape.paths.length <= 1) {
          return op;
        }
        const remaining = [...op.shape.paths];
        const sorted: [number, number][][] = [];
        while (remaining.length > 0) {
          let bestIdx = 0;
          let bestD2 = Infinity;
          for (let i = 0; i < remaining.length; i++) {
            const p0 = remaining[i][0];
            if (!p0) continue;
            const d2 = (p0[0] - curX) ** 2 + (p0[1] - curY) ** 2;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestIdx = i;
            }
          }
          const picked = remaining.splice(bestIdx, 1)[0];
          sorted.push(picked);
          const last = picked[picked.length - 1];
          if (last) {
            curX = last[0];
            curY = last[1];
          }
        }
        return { ...op, shape: { ...op.shape, paths: sorted } };
      });
      return { ...prev, operations: optimizedOps };
    });
    showToast(tRef.current("cam.toast.orderOptimized"));
  }, [showToast]);

  const handleCamMergeOps = useCallback(
    (ids: string[]) => {
      if (ids.length < 2) return;
      setCamProject((prev) => {
        const idSet = new Set(ids);
        const toMerge = prev.operations.filter(
          (o) => idSet.has(o.id) && o.kind !== "relief_raster"
        );
        if (toMerge.length < 2) return prev;
        const merged = mergeOperations(toMerge);
        const firstIdx = prev.operations.findIndex((o) => o.id === toMerge[0].id);
        const remaining = prev.operations.filter(
          (o) => !toMerge.some((m) => m.id === o.id)
        );
        remaining.splice(Math.max(firstIdx, 0), 0, merged);
        setCamSelectedOpId(merged.id);
        setCamCheckedOpIds([]);
        showToast(tRef.current("cam.toast.merged", { count: toMerge.length }));
        return { ...prev, operations: remaining };
      });
    },
    [showToast]
  );

  const handleCamChangeXyOrigin = useCallback((mode: "center" | "corner") => {
    setCamXyOrigin(mode);
    setCamProject((prev) => {
      const oldMinX = prev.stock.min[0];
      const oldMinY = prev.stock.min[1];
      const w = prev.stock.max[0] - oldMinX;
      const h = prev.stock.max[1] - oldMinY;
      const newMinX = mode === "corner" ? 0 : -w * 0.5;
      const newMinY = mode === "corner" ? 0 : -h * 0.5;
      const dx = newMinX - oldMinX;
      const dy = newMinY - oldMinY;

      const shiftPaths = (paths: [number, number][][]) =>
        paths.map((p) =>
          p.map(
            ([px, py]) =>
              [Number((px + dx).toFixed(3)), Number((py + dy).toFixed(3))] as [
                number,
                number
              ]
          )
        );

      return {
        ...prev,
        stock: {
          ...prev.stock,
          min: [newMinX, newMinY, prev.stock.min[2]],
          max: [newMinX + w, newMinY + h, prev.stock.max[2]],
        },
        layers: prev.layers.map((l) => ({
          ...l,
          paths: shiftPaths(l.paths),
        })),
        operations: prev.operations.map((o) =>
          o.shape.kind === "polylines"
            ? { ...o, shape: { ...o.shape, paths: shiftPaths(o.shape.paths) } }
            : "center_x" in o.shape
            ? {
                ...o,
                shape: {
                  ...o.shape,
                  center_x: Number((o.shape.center_x + dx).toFixed(3)),
                  center_y: Number((o.shape.center_y + dy).toFixed(3)),
                },
              }
            : o
        ),
      };
    });
  }, []);

  const handleCamFitStockToVectors = useCallback(() => {
    setCamProject((prev) => {
      let minX = Infinity,
        maxX = -Infinity,
        minY = Infinity,
        maxY = -Infinity;
      for (const l of prev.layers) {
        if (!l.visible) continue;
        for (const p of l.paths) {
          for (const [x, y] of p) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (!Number.isFinite(minX)) return prev;
      const margin = 10;
      const w = Math.max(Math.ceil(maxX - minX + margin), 10);
      const h = Math.max(Math.ceil(maxY - minY + margin), 10);
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const targetCx = camXyOrigin === "corner" ? w * 0.5 : 0;
      const targetCy = camXyOrigin === "corner" ? h * 0.5 : 0;
      const dx = targetCx - cx;
      const dy = targetCy - cy;
      const shiftPaths = (paths: [number, number][][]) =>
        paths.map((p) =>
          p.map(
            ([px, py]) =>
              [Number((px + dx).toFixed(3)), Number((py + dy).toFixed(3))] as [
                number,
                number
              ]
          )
        );
      return {
        ...prev,
        stock: {
          min: [
            camXyOrigin === "corner" ? 0 : -w * 0.5,
            camXyOrigin === "corner" ? 0 : -h * 0.5,
            prev.stock.min[2],
          ],
          max: [
            camXyOrigin === "corner" ? w : w * 0.5,
            camXyOrigin === "corner" ? h : h * 0.5,
            prev.stock.max[2],
          ],
          inferred: true,
        },
        layers: prev.layers.map((l) => ({ ...l, paths: shiftPaths(l.paths) })),
        operations: prev.operations.map((o) =>
          o.shape.kind === "polylines"
            ? { ...o, shape: { ...o.shape, paths: shiftPaths(o.shape.paths) } }
            : o
        ),
      };
    });
    showToast(tRef.current("cam.toast.stockFitted"));
  }, [camXyOrigin, showToast]);

  const handleCamChangeZDatum = useCallback((anchor: "top" | "bottom") => {
    setCamZDatum(anchor);
    setCamProject((prev) => {
      const z = prev.stock.max[2] - prev.stock.min[2];
      return {
        ...prev,
        stock: {
          ...prev.stock,
          min: [prev.stock.min[0], prev.stock.min[1], anchor === "bottom" ? 0 : -z],
          max: [prev.stock.max[0], prev.stock.max[1], anchor === "bottom" ? z : 0],
        },
      };
    });
  }, []);

  const runCamGenerate = useCallback(
    async (
      silent = false,
      scopeOverride?: "all" | "checked" | "single",
      soloIdOverride?: string
    ): Promise<CamGenerateResultDto | null> => {
      setCamBusy(true);
      try {
        const scope = scopeOverride ?? camPreviewScope;
        const soloId = soloIdOverride ?? camSelectedOpId;
        const visibleLayerSet = new Set(
          camProject.layers.filter((l) => l.visible).map((l) => l.id)
        );
        const checkedSet = new Set(camCheckedOpIds);

        const effectiveOps = camProject.operations.map((op) => {
          const inLayer = visibleLayerSet.has(op.layer_id);
          let active = op.enabled && inLayer;
          if (scope === "single") {
            active = op.id === soloId;
          } else if (scope === "checked") {
            active = checkedSet.has(op.id) && inLayer;
          }
          return { ...op, enabled: active };
        });

        if (scope === "checked" && !effectiveOps.some((o) => o.enabled)) {
          if (!silent) showToast(tRef.current("cam.toast.noCheckedOps"));
          return null;
        }

        // Auto-infer stock X/Y/Z bounds from active toolpaths when stock.inferred is true
        let resolvedStock = camProject.stock;
        const activeOps = effectiveOps.filter((o) => o.enabled);
        if (camProject.stock.inferred && activeOps.length > 0) {
          let minX = Infinity,
            maxX = -Infinity,
            minY = Infinity,
            maxY = -Infinity;
          let maxDepth = 0;
          let maxToolR = 0;
          for (const op of activeOps) {
            maxDepth = Math.max(maxDepth, op.cut_depth + (op.kind === "relief_raster" ? op.relief_top_margin : 0));
            maxToolR = Math.max(maxToolR, op.tool.diameter * 0.5);
            const s = op.shape;
            if (s.kind === "polylines") {
              for (const p of s.paths) {
                for (const [x, y] of p) {
                  if (x < minX) minX = x;
                  if (x > maxX) maxX = x;
                  if (y < minY) minY = y;
                  if (y > maxY) maxY = y;
                }
              }
            } else if (s.kind === "heightmap") {
              minX = Math.min(minX, s.center_x - s.size_x * 0.5);
              maxX = Math.max(maxX, s.center_x + s.size_x * 0.5);
              minY = Math.min(minY, s.center_y - s.size_y * 0.5);
              maxY = Math.max(maxY, s.center_y + s.size_y * 0.5);
            }
          }
          if (Number.isFinite(minX) && maxDepth > 0) {
            const pad = Math.ceil(maxToolR + 4);
            const curZ = camProject.stock.max[2] - camProject.stock.min[2];
            const nextZ = Math.max(Number(maxDepth.toFixed(2)), curZ > 0 ? curZ : 12);
            const zMin = camZDatum === "bottom" ? 0 : -nextZ;
            const zMax = camZDatum === "bottom" ? nextZ : 0;
            resolvedStock = {
              min: [Math.floor(minX - pad), Math.floor(minY - pad), zMin],
              max: [Math.ceil(maxX + pad), Math.ceil(maxY + pad), zMax],
              inferred: true,
            };
            setCamProject((p) =>
              p.stock.inferred ? { ...p, stock: resolvedStock } : p
            );
          }
        }

        const effectiveProject: CamProject = {
          ...camProject,
          stock: resolvedStock,
          operations: effectiveOps,
        };

        if (!isTauriRuntime()) {
          const built = buildCamProjectInBrowser(effectiveProject);
          webCamResultRef.current = built;
          setCamResult(built.result);
          if (!silent) setCamShowPaths(true);
          await applyLoadedPayload(built.previewPayload, built.segmentsBuffer);
          if (!silent) {
            showToast(
              tRef.current("cam.toast.generated", {
                file: built.result.file_name,
                lines: built.result.stats.total_lines.toLocaleString(),
                ms: built.result.generation_time_ms.toFixed(0),
              })
            );
          }
          return built.result;
        }
        const res = await invoke<CamGenerateResultDto>("cam_generate_toolpath", {
          project: effectiveProject,
        });
        setCamResult(res);
        if (!silent) setCamShowPaths(true);
        const dto = await invoke<ProgramPayloadDto>("cam_commit_to_preview");
        await applyLoadedPayload(dto);
        if (!silent) {
          showToast(
            tRef.current("cam.toast.generated", {
              file: res.file_name,
              lines: res.stats.total_lines.toLocaleString(),
              ms: res.generation_time_ms.toFixed(0),
            })
          );
        }
        return res;
      } catch (err) {
        if (!silent) {
          showToast(tRef.current("cam.toast.generateError", { err: String(err) }));
        }
        return null;
      } finally {
        setCamBusy(false);
      }
    },
    [applyLoadedPayload, camCheckedOpIds, camPreviewScope, camProject, camSelectedOpId, camZDatum, showToast]
  );

  const handleCamChangePreviewScope = useCallback(
    (nextScope: "all" | "checked" | "single") => {
      setCamPreviewScope(nextScope);
      void runCamGenerate(false, nextScope);
    },
    [runCamGenerate]
  );

  const handleCamSoloPreviewOp = useCallback(
    (id: string) => {
      setCamSelectedOpId(id);
      setCamPreviewScope("single");
      void runCamGenerate(false, "single", id);
    },
    [runCamGenerate]
  );

  // Draggable 2D / 3D split divider in CAM center column
  useEffect(() => {
    if (!resizingCamSplit) return;
    const onMove = (e: MouseEvent) => {
      const el = centerStageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1) return;
      const ratio = Math.min(Math.max((e.clientX - rect.left) / rect.width, 0.25), 0.75);
      setCamSplitX(ratio);
      requestRender();
    };
    const onUp = () => setResizingCamSplit(false);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [resizingCamSplit, requestRender]);

  // Trigger 3D redraw whenever CAM center view mode changes
  useEffect(() => {
    if (activeWorkspace === "cam" && camViewMode !== "2d") {
      requestRender();
    }
  }, [activeWorkspace, camViewMode, requestRender]);

  const handleCamSendToPreview = useCallback(async () => {
    const res = await runCamGenerate(true);
    if (!res) return;
    setActiveWorkspace("preview");
    showToast(tRef.current("cam.toast.sentToPreview", { file: res.file_name }));
  }, [runCamGenerate, showToast]);

  const applyParsedVectorToCam = useCallback(
    (
      vec: ReturnType<typeof parseDxfText>,
      targetOpId?: string
    ) => {
      // Clear any previous generated toolpath overlay so no stale background graphics remain!
      setCamResult(null);
      webCamResultRef.current = null;

      setCamProject((prev) => {
        // Keep 1:1 true CAD millimeter dimensions (NEVER shrink imported DWG/DXF!)
        const margin = 10;
        const stockW = Math.max(Math.ceil(vec.widthMm + margin), 10);
        const stockH = Math.max(Math.ceil(vec.heightMm + margin), 10);
        const offsetX = camXyOrigin === "corner" ? stockW * 0.5 : 0;
        const offsetY = camXyOrigin === "corner" ? stockH * 0.5 : 0;

        const alignPaths = (paths: [number, number][][]) =>
          offsetX === 0 && offsetY === 0
            ? paths
            : paths.map((p) =>
                p.map(
                  ([px, py]) =>
                    [
                      Number((px + offsetX).toFixed(3)),
                      Number((py + offsetY).toFixed(3)),
                    ] as [number, number]
                )
              );

        // If replacing a specific operation's vector from the right inspector
        const target = targetOpId
          ? prev.operations.find((o) => o.id === targetOpId)
          : undefined;
        if (target && (target.kind === "profile" || target.kind === "pocket" || target.kind === "drill")) {
          return {
            ...prev,
            operations: prev.operations.map((o) =>
              o.id === target.id
                ? {
                    ...o,
                    asset_label: vec.fileName,
                    shape: {
                      kind: "polylines",
                      paths: alignPaths(vec.paths),
                      closed: vec.closed,
                    },
                  }
                : o
            ),
          };
        }

        // Importing a DWG / DXF / SVG file auto-sizes Stock 1:1 to wrap the real drawing,
        // infers Z thickness if layer names declare depths (e.g. "外切_10mm"), and keeps Operations EMPTY!
        let inferredLayerDepth = 0;
        for (const l of vec.layers) {
          const m = l.name.match(/(\d+(?:\.\d+)?)\s*mm/i);
          if (m) {
            const d = parseFloat(m[1]);
            if (Number.isFinite(d) && d > 0 && d <= 200) {
              inferredLayerDepth = Math.max(inferredLayerDepth, d);
            }
          }
        }
        const curZ = prev.stock.max[2] - prev.stock.min[2];
        const nextZ = inferredLayerDepth > 0 ? inferredLayerDepth : curZ;
        const zMin = camZDatum === "bottom" ? 0 : -nextZ;
        const zMax = camZDatum === "bottom" ? nextZ : 0;

        const nextLayers: CamLayer[] = vec.layers.map((impLayer, li) => ({
          id: `layer_imp_${Date.now().toString(36)}_${li}`,
          name: impLayer.name,
          color: impLayer.color,
          visible: true,
          locked: false,
          paths: alignPaths(impLayer.paths),
          closed: impLayer.closed,
          source_file: vec.fileName,
        }));

        setCamSelectedLayerId(nextLayers[0]?.id ?? "");
        setCamSelectedPathKeys([]);
        setCamSelectedOpId("");
        setCamCheckedOpIds([]);

        return {
          ...prev,
          project_name: vec.fileName.replace(/\.[^.]+$/, "") || prev.project_name,
          stock: {
            min: [
              camXyOrigin === "corner" ? 0 : -stockW * 0.5,
              camXyOrigin === "corner" ? 0 : -stockH * 0.5,
              zMin,
            ],
            max: [
              camXyOrigin === "corner" ? stockW : stockW * 0.5,
              camXyOrigin === "corner" ? stockH : stockH * 0.5,
              zMax,
            ],
            inferred: true,
          },
          layers: nextLayers,
          operations: [],
        };
      });
      showToast(
        tRef.current("cam.toast.vectorLoaded", {
          name: vec.fileName,
          count: vec.entityCount,
          w: vec.widthMm.toFixed(1),
          h: vec.heightMm.toFixed(1),
        })
      );
    },
    [camXyOrigin, camZDatum, showToast]
  );

  const handleCamImportVectorFile = useCallback(
    async (file: File, targetOpId?: string) => {
      try {
        const ext = (file.name.split(".").pop() || "").toLowerCase();
        if (ext === "svg") {
          const text = await file.text();
          const parsed = parseSvgText(text, file.name);
          applyParsedVectorToCam(parsed, targetOpId);
          return;
        }
        const buf = await file.arrayBuffer();
        if (ext === "dwg") {
          const parsed = await parseDwgBuffer(buf, file.name);
          applyParsedVectorToCam(parsed, targetOpId);
          return;
        }
        const text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
        const parsed = parseDxfText(text, file.name);
        applyParsedVectorToCam(parsed, targetOpId);
      } catch (err) {
        showToast(tRef.current("cam.toast.vectorError", { err: String(err) }));
      }
    },
    [applyParsedVectorToCam, showToast]
  );

  const handleCamImportVectorDialog = useCallback(async () => {
    if (!isTauriRuntime()) {
      camVectorInputRef.current?.click();
      return;
    }
    try {
      const selected = await open({
        multiple: false,
        filters: [
          { name: "2D Vector (DWG / DXF / SVG)", extensions: ["dwg", "dxf", "svg"] },
        ],
      });
      if (!selected || Array.isArray(selected)) return;
      const filePath = selected;
      const fileName = filePath.split(/[\\/]/).pop() || filePath;
      const ext = (fileName.split(".").pop() || "").toLowerCase();
      if (ext === "dwg") {
        const rawBuf = await invoke<ArrayBuffer>("read_binary_file", {
          path: filePath,
        });
        const parsed = await parseDwgBuffer(rawBuf, fileName);
        applyParsedVectorToCam(parsed);
        return;
      }
      const text = await invoke<string>("read_text_file", { path: filePath });
      const parsed =
        ext === "svg"
          ? parseSvgText(text, fileName)
          : parseDxfText(text, fileName);
      applyParsedVectorToCam(parsed);
    } catch (err) {
      showToast(tRef.current("cam.toast.vectorError", { err: String(err) }));
    }
  }, [applyParsedVectorToCam, showToast]);

  const handleCamExportGcode = useCallback(async () => {
    const res = camResult ?? (await runCamGenerate());
    if (!res) return;
    try {
      if (!isTauriRuntime()) {
        const built = webCamResultRef.current;
        if (!built) return;
        const blob = new Blob([built.gcode], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = res.file_name;
        a.click();
        URL.revokeObjectURL(url);
        showToast(tRef.current("cam.toast.exportedGcode", { path: res.file_name }));
        return;
      }
      const outPath = await save({
        defaultPath: res.file_name,
        filters: [
          {
            name: "CNC G-Code",
            extensions: [res.file_ext, "nc", "tap", "gcode"],
          },
        ],
      });
      if (!outPath) return;
      await invoke("cam_export_gcode", { outputPath: outPath });
      showToast(tRef.current("cam.toast.exportedGcode", { path: outPath }));
    } catch (err) {
      showToast(tRef.current("cam.toast.exportError", { err: String(err) }));
    }
  }, [camResult, runCamGenerate, showToast]);

  const progressPct = program
    ? (activeSegs / Math.max(program.stats.segment_count, 1)) * 100
    : 100;

  // Pre-calculate fixed character widths for bottom dock so numbers never jitter during playback
  const lineDigits = program
    ? Math.max(String(program.stats.total_lines).length, 4)
    : 4;
  const maxCoordAbs = Math.max(
    Math.abs(stock.min[0]),
    Math.abs(stock.max[0]),
    Math.abs(stock.min[1]),
    Math.abs(stock.max[1]),
    Math.abs(stock.min[2]),
    Math.abs(stock.max[2]),
    program ? Math.abs(program.stats.cut_bounds_min[0]) : 0,
    program ? Math.abs(program.stats.cut_bounds_max[0]) : 0,
    program ? Math.abs(program.stats.cut_bounds_min[1]) : 0,
    program ? Math.abs(program.stats.cut_bounds_max[1]) : 0,
    program ? Math.abs(program.stats.cut_bounds_min[2]) : 0,
    program ? Math.abs(program.stats.cut_bounds_max[2]) : 0,
    999.9
  );
  const xyzChars = (-maxCoordAbs).toFixed(1).length;

  return (
    <div
      className="app-shell"
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => {
        if (!isTauriRuntime()) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={() => {
        if (!isTauriRuntime()) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        if (!isTauriRuntime()) {
          e.preventDefault();
          setIsDraggingFile(false);
          const f = e.dataTransfer.files?.[0];
          if (f && activeWorkspace === "cam") {
            const ext = (f.name.split(".").pop() || "").toLowerCase();
            if (ext === "dxf" || ext === "svg" || ext === "dwg") {
              void handleCamImportVectorFile(f);
              return;
            }
          }
          if (e.dataTransfer.files && e.dataTransfer.files.length > 1) {
            void handleBrowserFolderFiles(e.dataTransfer.files);
          } else if (f) {
            void loadBrowserFileObject(f);
          }
        }
      }}
    >
      <input
        ref={webFileInputRef}
        type="file"
        multiple
        accept=".nc,.tap,.gcode,.cnc,.ngc,.anc,.iso,.plt,.mpf"
        style={{ display: "none" }}
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 1) {
            void handleBrowserFolderFiles(files);
          } else if (files && files.length === 1) {
            void loadBrowserFileObject(files[0], true);
          }
          e.currentTarget.value = "";
        }}
      />
      <input
        ref={webFolderInputRef}
        type="file"
        multiple
        style={{ display: "none" }}
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleBrowserFolderFiles(e.target.files);
          }
          e.currentTarget.value = "";
        }}
      />

      <input
        ref={camVectorInputRef}
        type="file"
        accept=".dxf,.svg,.dwg"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleCamImportVectorFile(f);
          e.currentTarget.value = "";
        }}
      />

      {/* Streamlined 3-Zone Topbar: Left (Brand + Workspace Tabs) · Center (Context Tools) · Right (Actions, Language, Theme) */}
      <header className="topbar" ref={topbarRef}>
        <div className="toolbar-left">
          <div className="brand">
            <span className="brand-mark">S</span>
            <span>ShibaNC</span>
          </div>
          <VersionUpdateMenu
            isOpen={topMenu === "update"}
            onToggle={() => setTopMenu((m) => (m === "update" ? null : "update"))}
            onClose={() => setTopMenu(null)}
            onToast={showToast}
          />
          <div className="sep-v" />
          <div className="sh-workspace-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeWorkspace === "preview"}
              className={`sh-workspace-tab ${activeWorkspace === "preview" ? "active" : ""}`}
              onClick={() => setActiveWorkspace("preview")}
              title={t("workspace.previewTip")}
            >
              <Eye size={13} />
              <span>{t("workspace.preview")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeWorkspace === "cam"}
              className={`sh-workspace-tab ${activeWorkspace === "cam" ? "active" : ""}`}
              onClick={() => setActiveWorkspace("cam")}
              title={t("workspace.camTip")}
            >
              <Compass size={13} />
              <span>{t("workspace.cam")}</span>
            </button>
          </div>
        </div>

        {/* Center Zone: Context-Aware for Preview vs CAM */}
        {activeWorkspace === "preview" ? (
          <div className="toolbar-center">
            <div className="sh-tabs">
              <button
                className={`sh-tab ${viewMode === "solid" ? "active" : ""}`}
                onClick={() => setViewMode("solid")}
                title={t("topbar.mode.solidTip")}
              >
                {t("topbar.mode.solid")}
              </button>
              <button
                className={`sh-tab ${viewMode === "toolpath" ? "active" : ""}`}
                onClick={() => setViewMode("toolpath")}
                title={t("topbar.mode.toolpathTip")}
              >
                {t("topbar.mode.toolpath")}
              </button>
              <button
                className={`sh-tab ${viewMode === "both" ? "active" : ""}`}
                onClick={() => setViewMode("both")}
                title={t("topbar.mode.bothTip")}
              >
                {t("topbar.mode.both")}
              </button>
            </div>

            <div className="sep-v" />

            <button
              className={`sh-btn ghost ${sectionAxis > 0 ? "active" : ""}`}
              onClick={() => {
                if (viewMode === "toolpath") {
                  setViewMode("solid");
                }
                setSectionAxis((a) => (a === 0 ? 1 : 0));
              }}
              title={t("topbar.sectionTip")}
            >
              {t("topbar.section")}
            </button>
            <button
              className={`sh-btn ghost ${measureMode ? "active" : ""}`}
              onClick={() => {
                setMeasureMode((m) => {
                  if (m) {
                    setPendingP1(null);
                    setHoverWorld(null);
                  }
                  return !m;
                });
              }}
              title={t("topbar.measureTip")}
            >
              {t("topbar.measure")}
            </button>
            <button
              className={`sh-btn ghost ${showPlunges && viewMode !== "solid" ? "active" : ""}`}
              onClick={() => {
                if (viewMode === "solid") {
                  setViewMode("both");
                  setShowPlunges(true);
                } else {
                  setShowPlunges((v) => !v);
                }
              }}
              title={t("topbar.plungesTip")}
            >
              {t("topbar.plunges")}
            </button>
            <button
              className={`sh-btn ghost ${showSeqOrder ? "active" : ""}`}
              onClick={() => setShowSeqOrder((v) => !v)}
              title={t("topbar.seqOrderTip")}
            >
              {t("topbar.seqOrder")}
            </button>
            <button
              className={`sh-btn ghost ${viewportLayout !== "single" ? "active" : ""}`}
              onClick={() =>
                setViewportLayout((m) => (m === "quad" ? "single" : "quad"))
              }
              title={t("topbar.quadViewTip")}
            >
              {t("topbar.quadView")}
            </button>
          </div>
        ) : (
          <div className="toolbar-center">
            <button
              type="button"
              className="sh-btn"
              onClick={() => void handleCamImportVectorDialog()}
              title={t("cam.topbar.importVectorTip")}
              style={{ gap: 5 }}
            >
              <FileUp size={13} />
              <span>{t("cam.topbar.importVector")}</span>
            </button>
            <div className="sep-v" />
            <div className="sh-tabs">
              {(
                [
                  { id: "2d", label: t("cam.view.2d") },
                  { id: "split", label: t("cam.view.split") },
                  { id: "3d", label: t("cam.view.3d") },
                ] as const
              ).map((vm) => (
                <button
                  key={vm.id}
                  type="button"
                  className={`sh-tab ${camViewMode === vm.id ? "active" : ""}`}
                  onClick={() => setCamViewMode(vm.id)}
                >
                  {vm.label}
                </button>
              ))}
            </div>
            <div className="sep-v" />
            <button
              type="button"
              className="sh-btn"
              disabled={camBusy}
              onClick={() => void runCamGenerate()}
              title={t("cam.topbar.generateTip")}
              style={{ gap: 5 }}
            >
              <Sparkles size={13} />
              <span>{t("cam.topbar.generate")}</span>
            </button>
            <button
              type="button"
              className="sh-btn primary"
              disabled={camBusy}
              onClick={() => void handleCamSendToPreview()}
              title={t("cam.topbar.sendToPreviewTip")}
              style={{ gap: 5 }}
            >
              <Send size={12} />
              <span>{t("cam.topbar.sendToPreview")}</span>
            </button>
          </div>
        )}

        {/* Right Zone: Context Actions + Shared Language & Theme */}
        <div className="toolbar-right">
          {activeWorkspace === "preview" ? (
            <>
              <div className="popover-anchor">
                <button
                  type="button"
                  className={`sh-btn ghost ${topMenu === "view" ? "active" : ""}`}
                  onClick={() => setTopMenu((m) => (m === "view" ? null : "view"))}
                  title={t("topbar.viewTip")}
                >
                  {t("topbar.view")}
                </button>

                {topMenu === "view" && (
                  <div className="sh-popover view-popover">
                    <div className="field-row">
                      <span className="popover-row-title">
                        {t("topbar.view.layoutTitle")}
                      </span>
                      <div
                        className="sh-tabs"
                        style={{
                          width: "100%",
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr 1fr",
                        }}
                      >
                        {(
                          [
                            { id: "single", label: t("topbar.view.single") },
                            { id: "dual", label: t("topbar.view.dual") },
                            { id: "quad", label: t("topbar.view.quad") },
                          ] as const
                        ).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className={`sh-tab ${
                              viewportLayout === item.id ? "active" : ""
                            }`}
                            onClick={() => setViewportLayout(item.id)}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="section-divider" />

                    <div className="popover-row">
                      <span className="popover-row-title">
                        {t("topbar.view.showCutter")}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={showCutter}
                        className={`sh-switch ${showCutter ? "checked" : ""}`}
                        onClick={() => setShowCutter((v) => !v)}
                      >
                        <span className="sh-switch-thumb" />
                      </button>
                    </div>

                    <div className="popover-row">
                      <span className="popover-row-title">
                        {t("topbar.view.showFloor")}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={showFloor}
                        className={`sh-switch ${showFloor ? "checked" : ""}`}
                        onClick={() => setShowFloor((v) => !v)}
                      >
                        <span className="sh-switch-thumb" />
                      </button>
                    </div>

                    <div className="popover-row">
                      <div className="popover-row-text">
                        <span className="popover-row-title">
                          {t("topbar.view.showRapids")}
                        </span>
                        <span className="popover-row-desc">
                          {t("topbar.view.showRapidsDesc")}
                        </span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={showRapids}
                        className={`sh-switch ${showRapids ? "checked" : ""}`}
                        onClick={() => setShowRapids((v) => !v)}
                      >
                        <span className="sh-switch-thumb" />
                      </button>
                    </div>

                    <div className="popover-row">
                      <div className="popover-row-text">
                        <span className="popover-row-title">
                          {t("topbar.view.showPlunges")}
                        </span>
                        <span className="popover-row-desc">
                          {t("topbar.view.showPlungesDesc")}
                        </span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={showPlunges}
                        className={`sh-switch ${showPlunges ? "checked" : ""}`}
                        onClick={() => setShowPlunges((v) => !v)}
                      >
                        <span className="sh-switch-thumb" />
                      </button>
                    </div>

                    {isTauriRuntime() && (
                      <>
                        <div className="section-divider" />
                        <div className="popover-row">
                          <div className="popover-row-text">
                            <span className="popover-row-title">
                              {t("topbar.view.fileAssoc")}
                            </span>
                            <span className="popover-row-desc">
                              {t("topbar.view.fileAssocDesc")}
                            </span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={assocRegistered}
                            className={`sh-switch ${assocRegistered ? "checked" : ""}`}
                            onClick={handleToggleFileAssociations}
                          >
                            <span className="sh-switch-thumb" />
                          </button>
                        </div>
                        <div className="popover-row">
                          <div className="popover-row-text">
                            <span className="popover-row-title">
                              {t("topbar.view.osThumb")}
                            </span>
                            <span className="popover-row-desc">
                              {t("topbar.view.osThumbDesc")}
                            </span>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={thumbRegistered}
                            className={`sh-switch ${thumbRegistered ? "checked" : ""}`}
                            onClick={handleToggleThumbnails}
                          >
                            <span className="sh-switch-thumb" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <button
                className={`sh-btn ghost ${showGcodePanel ? "active" : ""}`}
                onClick={() => setShowGcodePanel((v) => !v)}
                title={t("topbar.gcodeTip")}
              >
                {t("topbar.gcode")}
              </button>

              <div className="sep-v" />

              <div className="popover-anchor">
                <button
                  className={`sh-btn ${topMenu === "export" ? "active" : ""}`}
                  onClick={() => setTopMenu((m) => (m === "export" ? null : "export"))}
                  title={t("topbar.exportTip")}
                >
                  {t("topbar.export")}
                </button>

                {topMenu === "export" && (
                  <div className="sh-dropdown-menu export-menu" role="menu">
                    <div className="sh-dropdown-label">
                      {t("topbar.export.title")}
                    </div>
                    <button
                      type="button"
                      className="sh-dropdown-item"
                      onClick={handleExportHdPng}
                    >
                      <div className="tool-opt-meta">
                        <span className="tool-opt-title">
                          {t("topbar.export.pngTitle")}
                        </span>
                        <span className="tool-opt-desc">
                          {t("topbar.export.pngDesc")}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="sh-dropdown-item"
                      onClick={handleExportStlModel}
                    >
                      <div className="tool-opt-meta">
                        <span className="tool-opt-title">
                          {t("topbar.export.stlTitle")}
                        </span>
                        <span className="tool-opt-desc">
                          {t("topbar.export.stlDesc")}
                        </span>
                      </div>
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <button
              type="button"
              className="sh-btn"
              disabled={camBusy}
              onClick={() => void handleCamExportGcode()}
              title={t("cam.topbar.exportGcodeTip")}
              style={{ gap: 5 }}
            >
              <Download size={13} />
              <span>{t("cam.topbar.exportGcode")}</span>
            </button>
          )}

          <LanguageMenu
            isOpen={topMenu === "lang"}
            onToggle={() => setTopMenu((m) => (m === "lang" ? null : "lang"))}
            onClose={() => setTopMenu(null)}
            onToast={showToast}
          />

          <button
            className="sh-btn icon-only"
            onClick={() =>
              setTheme((tMode) => {
                const next = tMode === "dark" ? "light" : "dark";
                localStorage.setItem("shibanc-user-theme", next);
                return next;
              })
            }
            title={
              theme === "dark"
                ? t("topbar.theme.toLight")
                : t("topbar.theme.toDark")
            }
          >
            {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div
        className="workspace"
        onMouseDown={() => {
          if (topMenu) setTopMenu(null);
        }}
      >
        {/* Resizable Streamlined Left Sidebar: Preview vs CAM */}
        {activeWorkspace === "cam" ? (
          <CamSidebar
            width={leftWidth}
            project={camProject}
            selectedOpId={camSelectedOpId}
            checkedOpIds={camCheckedOpIds}
            previewScope={camPreviewScope}
            lastResult={camResult}
            materialId={materialId}
            xyOriginMode={camXyOrigin}
            zDatumAnchor={camZDatum}
            onChangeProjectName={(name) =>
              setCamProject((p) => ({ ...p, project_name: name }))
            }
            onChangePostPreset={(preset: PostPreset) =>
              setCamProject((p) => ({ ...p, post_preset: preset }))
            }
            onSaveProject={handleCamSaveProject}
            onLoadProject={(f) => void handleCamLoadProject(f)}
            onChangeStock={(nextStock) =>
              setCamProject((p) => ({ ...p, stock: nextStock }))
            }
            onFitStockToVectors={handleCamFitStockToVectors}
            onChangeXyOrigin={handleCamChangeXyOrigin}
            onChangeZDatum={handleCamChangeZDatum}
            onSelectOp={(id) => {
              setCamSelectedOpId(id);
              if (camPreviewScope === "single") {
                void runCamGenerate(true, "single", id);
              }
            }}
            onToggleCheckedOp={handleCamToggleCheckedOp}
            onChangePreviewScope={handleCamChangePreviewScope}
            onSoloPreviewOp={handleCamSoloPreviewOp}
            onAddOp={handleCamAddOp}
            onUpdateOp={handleCamUpdateOp}
            onDeleteOp={handleCamDeleteOp}
            onMoveOpOrder={handleCamMoveOpOrder}
            onDuplicateOp={handleCamDuplicateOp}
            onMergeOps={handleCamMergeOps}
            onOptimizeOrder={handleCamOptimizeOrder}
            onAddLayer={handleCamAddLayer}
            onUpdateLayer={handleCamUpdateLayer}
            onDeleteLayer={handleCamDeleteLayer}
          />
        ) : (
        <aside className="left-sidebar" style={{ width: leftWidth }}>
          <div className="sidebar-top-tabs">
            <div
              className="sh-tabs"
              style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr" }}
            >
              <button
                type="button"
                className={`sh-tab ${leftTab === "params" ? "active" : ""}`}
                onClick={() => setLeftTab("params")}
              >
                {t("sidebar.tab.params")}
              </button>
              <button
                type="button"
                className={`sh-tab ${leftTab === "files" ? "active" : ""}`}
                onClick={() => setLeftTab("files")}
              >
                {t("sidebar.tab.files")}
                {folderFiles.length > 0 ? ` (${folderFiles.length})` : ""}
              </button>
            </div>
          </div>

          {leftTab === "params" ? (
            <div className="sidebar-scroll-body">
              {/* Group 1: Material & Precision */}
              <div className="section-block">
                <div className="inline-form-row">
                  <span className="inline-row-label">{t("params.material")}</span>
                  <div className="inline-row-control">
                    <MaterialSelect
                      materialId={materialId}
                      onSelectMaterial={setMaterialId}
                    />
                  </div>
                </div>
                <div className="inline-form-row">
                  <span className="inline-row-label">{t("params.quality")}</span>
                  <div
                    className="sh-tabs inline-row-control"
                    style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr" }}
                  >
                    {[
                      { res: 512, label: t("params.quality.fast") },
                      { res: 1024, label: t("params.quality.hd") },
                      { res: 1536, label: t("params.quality.ultra") },
                    ].map((item) => (
                      <button
                        key={item.res}
                        className={`sh-tab ${gridMaxDim === item.res ? "active" : ""}`}
                        onClick={() => setGridMaxDim(item.res)}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="group-flex-spacer" aria-hidden="true" />

              {/* Group 2: Stock Block, X/Y/Z Dimensions & WCS Datum */}
              <div className="section-block">
                <div className="diagram-wrap-rel">
                  <StockDiagram
                    stock={stock}
                    cutBoundsMin={program?.stats.cut_bounds_min}
                    cutBoundsMax={program?.stats.cut_bounds_max}
                    xyOriginMode={xyOriginMode}
                    zDatumAnchor={zDatumAnchor}
                    materialId={materialId}
                  />
                  {program && !stock.inferred && (
                    <button
                      type="button"
                      className="sh-btn ghost icon-only card-corner-reset"
                      title={t("params.resetStockTip")}
                      onClick={() => setStock(program.stock)}
                    >
                      <RotateCcw size={12} />
                    </button>
                  )}
                </div>

                <div className="dims-grid-3">
                  <CompactDimInput
                    axisLabel={t("params.dimX")}
                    value={stockDims[0]}
                    min={2}
                    max={3000}
                    decimals={1}
                    onChange={handleSizeXChange}
                  />
                  <CompactDimInput
                    axisLabel={t("params.dimY")}
                    value={stockDims[1]}
                    min={2}
                    max={3000}
                    decimals={1}
                    onChange={handleSizeYChange}
                  />
                  <CompactDimInput
                    axisLabel={t("params.dimZ")}
                    value={stockDims[2]}
                    min={0.2}
                    max={500}
                    decimals={2}
                    onChange={handleThicknessChange}
                  />
                </div>

                <div className="inline-form-row">
                  <span className="inline-row-label">{t("params.origin")}</span>
                  <div
                    className="sh-tabs inline-row-control"
                    style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }}
                  >
                    <button
                      className={`sh-tab ${xyOriginMode === "center" ? "active" : ""}`}
                      onClick={() => applyXyOriginMode("center")}
                      title={t("params.origin.centerTip")}
                    >
                      {t("params.origin.center")}
                    </button>
                    <button
                      className={`sh-tab ${xyOriginMode === "corner" ? "active" : ""}`}
                      onClick={() => applyXyOriginMode("corner")}
                      title={t("params.origin.cornerTip")}
                    >
                      {t("params.origin.corner")}
                    </button>
                  </div>
                </div>

                <div className="inline-form-row">
                  <span className="inline-row-label">{t("params.datum")}</span>
                  <div
                    className="sh-tabs inline-row-control"
                    style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }}
                  >
                    <button
                      className={`sh-tab ${zDatumAnchor === "top" ? "active" : ""}`}
                      onClick={() => applyZDatumAnchor("top")}
                      title={t("params.datum.topTip")}
                    >
                      {t("params.datum.top")}
                    </button>
                    <button
                      className={`sh-tab ${zDatumAnchor === "bottom" ? "active" : ""}`}
                      onClick={() => applyZDatumAnchor("bottom")}
                      title={t("params.datum.bottomTip")}
                    >
                      {t("params.datum.bottom")}
                    </button>
                  </div>
                </div>
              </div>

              <div className="group-flex-spacer" aria-hidden="true" />

              {/* Group 3: Cutter Type & Dimensions */}
              <div className="section-block">
                <div className="inline-form-row">
                  <span className="inline-row-label">{t("params.cutter")}</span>
                  <div className="inline-row-control">
                    <ToolSelect
                      tool={tool}
                      onSelectKind={(nextKind) => {
                        setTool((prev) => ({
                          ...prev,
                          kind: nextKind,
                          tip_radius:
                            nextKind === "ball_nose"
                              ? Number((prev.diameter * 0.5).toFixed(2))
                              : nextKind === "tapered_ball_nose"
                              ? 0.4
                              : nextKind === "bull_nose"
                              ? 0.8
                              : 0.05,
                          half_angle_deg:
                            nextKind === "tapered_ball_nose"
                              ? 3.5
                              : nextKind === "v_bit"
                              ? 30
                              : 0,
                          inferred: false,
                        }));
                      }}
                    />
                  </div>
                  {program && !tool.inferred && (
                    <button
                      type="button"
                      className="sh-btn ghost icon-only"
                      style={{ width: 24, height: 24, flexShrink: 0 }}
                      title={t("params.resetToolTip")}
                      onClick={() => setTool(program.tool)}
                    >
                      <RotateCcw size={12} />
                    </button>
                  )}
                </div>

                <NumericSliderField
                  label={t("params.diameter")}
                  unit="mm"
                  value={tool.diameter}
                  min={0.05}
                  max={120}
                  sliderMin={0.5}
                  sliderMax={25}
                  step={0.125}
                  decimals={3}
                  onChange={(d) => {
                    setTool((prev) => ({
                      ...prev,
                      diameter: d,
                      tip_radius:
                        prev.kind === "ball_nose"
                          ? d * 0.5
                          : Math.min(prev.tip_radius, d * 0.5),
                      inferred: false,
                    }));
                  }}
                />

                {(tool.kind === "tapered_ball_nose" || tool.kind === "bull_nose") && (
                  <NumericSliderField
                    label={t("params.cornerRadius")}
                    unit="mm"
                    value={tool.tip_radius}
                    min={0.01}
                    max={Math.max(tool.diameter * 0.5, 0.05)}
                    sliderMin={0.05}
                    sliderMax={Math.max(tool.diameter * 0.5, 0.2)}
                    step={0.05}
                    decimals={3}
                    onChange={(r) =>
                      setTool((prev) => ({
                        ...prev,
                        tip_radius: Math.min(r, prev.diameter * 0.5),
                        inferred: false,
                      }))
                    }
                  />
                )}

                {(tool.kind === "tapered_ball_nose" || tool.kind === "v_bit") && (
                  <NumericSliderField
                    label={t("params.taperAngle")}
                    unit="°"
                    value={tool.half_angle_deg}
                    min={0.5}
                    max={85}
                    sliderMin={1.0}
                    sliderMax={60.0}
                    step={0.5}
                    decimals={2}
                    onChange={(ang) =>
                      setTool((prev) => ({
                        ...prev,
                        half_angle_deg: ang,
                        inferred: false,
                      }))
                    }
                  />
                )}
              </div>
            </div>
          ) : (
            <FileExplorerPane
              folderFiles={folderFiles}
              activeFileKey={activeFileKey}
              currentFileName={program?.stats.file_name}
              folderFilter={folderFilter}
              darkMode={theme === "dark"}
              viewport={vpRef.current}
              onChangeFilter={setFolderFilter}
              onClearFiles={() => {
                setFolderFiles([]);
                setFolderFilter("");
              }}
              onOpenFileDialog={() => void handleOpenFileDialog()}
              onOpenFolderDialog={() => void handleOpenFolderDialog()}
              onSelectFolderItem={(item) => {
                setActiveFileKey(item.path);
                if (item.browserFile) {
                  void loadBrowserFileObject(item.browserFile, false);
                } else {
                  void loadFileFromPath(item.path, false);
                }
              }}
              onSelectBuiltinSample={(kind) => {
                setActiveFileKey(`builtin:${kind}`);
                void loadSample(kind);
              }}
            />
          )}

          {/* Pinned Left-Sidebar Bottom Status Bar */}
          <footer
            className="sidebar-statusbar"
            title={
              program
                ? t("status.tooltip", {
                    file: program.stats.file_name,
                    x: stockDims[0].toFixed(0),
                    y: stockDims[1].toFixed(0),
                    z: stockDims[2].toFixed(1),
                    ms: program.stats.parse_time_ms.toFixed(1),
                  })
                : t("app.ready")
            }
          >
            <div className="sb-status-left">
              <span className="sb-dot" />
              {program ? (
                <span>
                  {(program.stats.cut_length_mm / 1000).toFixed(1)}m ·{" "}
                  {formatDuration(program.stats.estimated_time_sec)}
                </span>
              ) : (
                <span>{t("app.ready")}</span>
              )}
            </div>
            {program && (
              <span className="sb-status-right">
                {t("status.lines", {
                  count: program.stats.total_lines.toLocaleString(),
                })}
              </span>
            )}
          </footer>
        </aside>
        )}

        {/* Left Resizable Splitter */}
        <div
          className={`resize-handle ${resizingSide === "left" ? "dragging" : ""}`}
          onMouseDown={(e) => {
            e.preventDefault();
            setResizingSide("left");
          }}
          title={t("sidebar.resizeLeftTip")}
        />

        {/* Center Stage: Supports Preview 3D or CAM (2D Vector / Split 2D+3D / 3D Model) */}
        <div className="center-stage" ref={centerStageRef}>
          {/* CAM Left/Full 2D Vector Pane */}
          {activeWorkspace === "cam" && camViewMode !== "3d" && (
            <div
              className="cam-split-pane"
              style={{
                width: camViewMode === "split" ? `${camSplitX * 100}%` : "100%",
                flexShrink: 0,
              }}
            >
              <div className="cam-pane-badge">
                <span className="cam-pane-badge-dot" />
                <span>{t("cam.pane.vectorTitle")}</span>
                <div className="cam-pane-mini-tabs">
                  <button
                    type="button"
                    className={`cam-pane-mini-btn ${camShowGrid ? "active" : ""}`}
                    onClick={() => setCamShowGrid((v) => !v)}
                  >
                    {t("cam.topbar.grid")}
                  </button>
                  <button
                    type="button"
                    className={`cam-pane-mini-btn ${camShowPaths ? "active" : ""}`}
                    onClick={() => setCamShowPaths((v) => !v)}
                  >
                    {t("cam.topbar.paths")}
                  </button>
                  <button
                    type="button"
                    className={`cam-pane-mini-btn ${camShowOrder ? "active" : ""}`}
                    onClick={() => setCamShowOrder((v) => !v)}
                    title={t("cam.topbar.orderTip")}
                  >
                    {t("cam.topbar.order")}
                  </button>
                </div>
              </div>
              <CamCanvas2D
                project={camProject}
                selectedOpId={camSelectedOpId}
                selectedLayerId={camSelectedLayerId}
                selectedPathKeys={camSelectedPathKeys}
                previewPaths={camResult?.preview_paths ?? []}
                showGrid={camShowGrid}
                showToolpaths={camShowPaths}
                showOrder={camShowOrder}
                darkMode={theme === "dark"}
                canUndo={camUndoStack.length > 0}
                onSelectOp={setCamSelectedOpId}
                onSelectLayer={setCamSelectedLayerId}
                onChangeSelectedPaths={setCamSelectedPathKeys}
                onMoveOpCenter={(id, cx, cy) =>
                  handleCamUpdateOp(id, (op) =>
                    "center_x" in op.shape
                      ? { ...op, shape: { ...op.shape, center_x: cx, center_y: cy } }
                      : op
                  )
                }
                onTranslatePolylines={(id, dx, dy) =>
                  handleCamUpdateOp(id, (op) =>
                    op.shape.kind === "polylines"
                      ? {
                          ...op,
                          shape: {
                            ...op.shape,
                            paths: op.shape.paths.map((path) =>
                              path.map(
                                ([px, py]) =>
                                  [
                                    Number((px + dx).toFixed(3)),
                                    Number((py + dy).toFixed(3)),
                                  ] as [number, number]
                              )
                            ),
                          },
                        }
                      : op
                  )
                }
                onTranslateLayerPaths={handleCamTranslateLayerPaths}
                onTranslateSelectedPaths={handleCamTranslateSelectedPaths}
                onTranslateSelectedVertices={handleCamTranslateSelectedVertices}
                onDeleteSelectedVertices={handleCamDeleteSelectedVertices}
                onMoveOpToLayer={handleCamMoveOpToLayer}
                onMoveLayerPathsToLayer={handleCamMoveLayerPathsToLayer}
                onMoveSelectedPathsToLayer={handleCamMoveSelectedPathsToLayer}
                onGroupSelectedPaths={handleCamGroupSelectedPaths}
                onUngroupSelectedPaths={handleCamUngroupSelectedPaths}
                onDeleteSelectedPaths={handleCamDeleteSelectedPaths}
                onDuplicateOp={handleCamDuplicateOp}
                onDeleteOp={handleCamDeleteOp}
                onTransformSelectedLayer={handleCamTransformSelectedLayer}
                onAlignSelectedLayer={handleCamAlignSelectedLayer}
                onDistributeSelectedLayer={handleCamDistributeSelectedLayer}
                onArraySelectedLayer={handleCamArraySelectedLayer}
                onAutoCloseOpenPaths={handleCamAutoCloseOpenPaths}
                onRemoveDuplicates={handleCamRemoveDuplicates}
                onSetSelectedBounds={handleCamSetSelectedBounds}
                onUndo={handleCamUndo}
              />
              {camViewMode === "2d" && toast && (
                <div className="toast-banner">{toast}</div>
              )}
            </div>
          )}

          {/* Draggable 2D / 3D Split Handle */}
          {activeWorkspace === "cam" && camViewMode === "split" && (
            <div
              className={`cam-split-handle ${resizingCamSplit ? "dragging" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                setResizingCamSplit(true);
              }}
            />
          )}

          {/* Shared Live 3D Viewport (Preview full stage OR CAM Right/Full 3D Model Pane) */}
          <main
            className="viewport-wrap"
            ref={viewportRef}
            style={
              activeWorkspace === "preview" || camViewMode !== "2d"
                ? { flex: 1, minWidth: 0 }
                : { display: "none" }
            }
          >
            {/* CAM 3D Model Pane Header Badge */}
            {activeWorkspace === "cam" && camViewMode !== "2d" && (
              <div className="cam-pane-badge">
                <span className="cam-pane-badge-dot model" />
                <span>{t("cam.pane.modelTitle")}</span>
                <div className="cam-pane-mini-tabs">
                  <button
                    type="button"
                    className={`cam-pane-mini-btn ${viewMode === "solid" ? "active" : ""}`}
                    onClick={() => setViewMode("solid")}
                  >
                    {t("topbar.mode.solid")}
                  </button>
                  <button
                    type="button"
                    className={`cam-pane-mini-btn ${viewMode === "both" ? "active" : ""}`}
                    onClick={() => setViewMode("both")}
                  >
                    {t("topbar.mode.both")}
                  </button>
                  <button
                    type="button"
                    className={`cam-pane-mini-btn ${viewMode === "toolpath" ? "active" : ""}`}
                    onClick={() => setViewMode("toolpath")}
                  >
                    {t("topbar.mode.toolpath")}
                  </button>
                  <button
                    type="button"
                    className={`cam-pane-mini-btn ${showPlunges && viewMode !== "solid" ? "active" : ""}`}
                    onClick={() => {
                      if (viewMode === "solid") {
                        setViewMode("both");
                        setShowPlunges(true);
                      } else {
                        setShowPlunges((v) => !v);
                      }
                    }}
                    title={t("topbar.plungesTip")}
                  >
                    {t("topbar.plunges")}
                  </button>
                </div>
              </div>
            )}
          <canvas
            ref={canvasRef}
            className={`viewport-canvas ${measureMode ? "measuring" : ""}`}
            onMouseDown={onCanvasMouseDown}
            onMouseMove={onCanvasMouseMove}
            onMouseUp={onCanvasMouseUp}
            onMouseLeave={onCanvasMouseLeave}
            onWheel={onCanvasWheel}
          />

          {/* 3D Dynamic Cross-Section Plane Control Bar */}
          {sectionAxis > 0 && viewMode !== "toolpath" && (
            <div
              className="section-floating-bar"
              style={{ top: 50 }}
            >
              <div className="sh-tabs">
                <button
                  type="button"
                  className={`sh-tab ${sectionAxis === 1 ? "active" : ""}`}
                  onClick={() => setSectionAxis(1)}
                >
                  {t("section.x")}
                </button>
                <button
                  type="button"
                  className={`sh-tab ${sectionAxis === 2 ? "active" : ""}`}
                  onClick={() => setSectionAxis(2)}
                >
                  {t("section.y")}
                </button>
              </div>
              <input
                type="range"
                className="range-input section-slider"
                min={0.02}
                max={0.98}
                step={0.005}
                value={sectionRatio}
                onChange={(e) => setSectionRatio(parseFloat(e.target.value))}
                title={t("section.sliderTip")}
              />
              <span className="section-coord-readout">
                {sectionAxis === 1 ? "X" : "Y"}{" "}
                {(
                  (sectionAxis === 1 ? stock.min[0] : stock.min[1]) +
                  sectionRatio * (sectionAxis === 1 ? stockDims[0] : stockDims[1])
                ).toFixed(1)}{" "}
                mm
              </span>
              <button
                type="button"
                className="sh-btn ghost icon-only"
                style={{ width: 22, height: 22 }}
                title={t("section.closeTip")}
                onClick={() => setSectionAxis(0)}
              >
                <X size={12} />
              </button>
            </div>
          )}

          {/* 3D Toolpath Plunge / Machining Sequence Overlay */}
          {(showSeqOrder || (showPlunges && viewMode !== "solid")) &&
            plungePoints.length > 0 &&
            !measureMode && (
            <PlungeOverlay
              plunges={plungePoints}
              activeSegments={activeSegs}
              activePlungeIndex={activePlungeIndex}
              panes={activePanes}
              projectInPane={projectWorldInPane}
              onSelectPlunge={handleSelectPlunge}
              showNavBar={activeWorkspace === "preview" && viewportLayout === "single"}
              showSequenceNumbers={showSeqOrder}
              darkMode={theme === "dark"}
            />
          )}

          {/* 3D CAD Surface Depth & Point-to-Point Measurement Overlay */}
          {(measureMode || measurements.length > 0) && (
            <MeasureOverlay
              stockTopZ={stock.max[2]}
              measurements={measurements}
              pendingP1={measureMode ? pendingP1 : null}
              hoverWorld={measureMode ? hoverWorld : null}
              projectWorld={projectWorldPoint}
              onRemoveMeasurement={(id) =>
                setMeasurements((prev) => prev.filter((item) => item.id !== id))
              }
              onClearAll={() => {
                setMeasurements([]);
                setPendingP1(null);
              }}
            />
          )}

          {/* Blender-Style Dual / Quad Multi-Viewport Splitters & Per-Pane Headers */}
          <MultiViewOverlay
            layout={viewportLayout}
            splitX={splitX}
            splitY={splitY}
            panes={activePanes}
            activePaneId={activePaneId}
            containerRef={viewportRef}
            onChangeSplit={(nx, ny) => {
              setSplitX(nx);
              setSplitY(ny);
            }}
            onSelectPanePreset={handleSelectPanePreset}
            onResetPaneFit={handleResetPaneFit}
            onMaximizePane={handleMaximizePane}
          />

          {/* Subtle Top-Left File Badge + Microscope ROI Resampling Indicator (in Preview Single View) */}
          {activeWorkspace === "preview" && program && !measureMode && viewportLayout === "single" && (
            <div className="hud-file-pill">
              <span className="dot" />
              <span>{program.stats.file_name}</span>
              {precisionInfo?.isRoi && viewMode !== "toolpath" && (
                <span className="roi-micro-tag">
                  {t("hud.roiBadge", {
                    um: Math.max(Math.round(precisionInfo.mmPerCell * 1000), 1),
                  })}
                </span>
              )}
            </div>
          )}

          {/* Z-Depth Elevation Heatmap Color Scale Legend */}
          {materialId === 5 && viewMode !== "toolpath" && (
            <div className="heatmap-legend">
              <div className="heatmap-legend-header">
                <span>{t("heatmap.title")}</span>
                <span className="heatmap-sub">{t("heatmap.sub")}</span>
              </div>
              <div className="heatmap-bar" />
              <div className="heatmap-ticks">
                <span>0.0 mm</span>
                <span>-{(stockDims[2] * 0.5).toFixed(1)}</span>
                <span>-{stockDims[2].toFixed(1)} mm</span>
              </div>
            </div>
          )}

          {/* Top-Right Interactive 3D Rotating ViewCube (Faces + 8 Vertices -> Orthographic) */}
          <ViewCube
            yawDeg={camera.yawDeg}
            pitchDeg={camera.pitchDeg}
            isOrtho={Boolean(camera.ortho)}
            onOrbitDelta={(dYaw, dPitch) => {
              cancelAnimationFrame(tweenRafRef.current);
              setCamera((c) => ({
                ...c,
                yawDeg: c.yawDeg + dYaw,
                pitchDeg: Math.min(Math.max(c.pitchDeg + dPitch, -89.2), 89.2),
              }));
            }}
            onSelectOrientation={animateCameraTo}
            onToggleOrtho={() => setCamera((c) => ({ ...c, ortho: !c.ortho }))}
          />

          {gpuError && (
            <div className="drop-mask">
              {t("app.webgpuHint", { error: gpuError })}
            </div>
          )}

          {isDraggingFile && <div className="drop-mask">{t("app.dropMask")}</div>}

          {toast && <div className="toast-banner">{toast}</div>}

          {/* Compact Floating Playback & Single-Step Dock (Preview Workspace only) */}
          {activeWorkspace === "preview" && program && (
            <div className="hud-dock">
              <div className="dock-transport">
                <button
                  type="button"
                  className="sh-btn icon-only dock-step-btn"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    const jump = Math.max(
                      Math.round(program.stats.segment_count * 0.05),
                      10
                    );
                    stepSegments(e.shiftKey ? -jump : -1, false);
                  }}
                  title={t("dock.stepBackTip")}
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="sh-btn primary icon-only"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    togglePlay();
                  }}
                  title={isPlaying ? t("dock.pauseTip") : t("dock.playTip")}
                >
                  {isPlaying ? <Pause size={14} /> : <Play size={14} />}
                </button>
                <button
                  type="button"
                  className="sh-btn icon-only dock-step-btn"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    const jump = Math.max(
                      Math.round(program.stats.segment_count * 0.05),
                      10
                    );
                    stepSegments(e.shiftKey ? jump : 1, false);
                  }}
                  title={t("dock.stepFwdTip")}
                >
                  <ChevronRight size={14} />
                </button>
              </div>

              <div className="dock-scrubber">
                <input
                  type="range"
                  className="range-input"
                  min={0}
                  max={program.stats.segment_count}
                  value={activeSegs}
                  onChange={(e) => {
                    cancelAnimationFrame(cutterTweenRafRef.current);
                    setCutterOverride(null);
                    setIsPlaying(false);
                    setActiveSegs(Number(e.target.value));
                  }}
                />
                <span className="dock-pct">{progressPct.toFixed(0)}%</span>
              </div>

              <button
                type="button"
                className="dock-line-btn"
                onClick={() => setShowGcodePanel(true)}
                title={t("dock.lineBtnTip")}
              >
                <span className="dock-line-prefix">{t("dock.linePrefix")}</span>
                <span
                  className="dock-line-num"
                  style={{ width: `${lineDigits}ch` }}
                >
                  {tipInfo?.lineNumber ?? 1}
                </span>
              </button>

              <SpeedSelect value={playSpeed} onChange={setPlaySpeed} />

              <div className="xyz-pill">
                <span className="xyz-item">
                  <i className="xyz-ax">X</i>
                  <b style={{ width: `${xyzChars}ch` }}>
                    {(cutterOverride ? cutterOverride[0] : tipInfo?.x ?? 0).toFixed(1)}
                  </b>
                </span>
                <span className="xyz-item">
                  <i className="xyz-ax">Y</i>
                  <b style={{ width: `${xyzChars}ch` }}>
                    {(cutterOverride ? cutterOverride[1] : tipInfo?.y ?? 0).toFixed(1)}
                  </b>
                </span>
                <span className="xyz-item">
                  <i className="xyz-ax">Z</i>
                  <b style={{ width: `${xyzChars}ch` }}>
                    {(cutterOverride ? cutterOverride[2] : tipInfo?.z ?? 0).toFixed(1)}
                  </b>
                </span>
              </div>
            </div>
          )}
        </main>
        </div>

        {/* Right Column: CAM Operation Inspector (3rd Column in Toolpath Studio) */}
        {activeWorkspace === "cam" && (
          <>
            <div
              className={`resize-handle ${resizingSide === "right" ? "dragging" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                setResizingSide("right");
              }}
              title={t("sidebar.resizeRightTip")}
            />
            <CamInspectorPanel
              width={rightWidth}
              selectedOp={
                camProject.operations.find((o) => o.id === camSelectedOpId) ??
                camProject.operations[0] ??
                null
              }
              layers={camProject.layers}
              allOperations={camProject.operations}
              stockX={camProject.stock.max[0] - camProject.stock.min[0]}
              stockY={camProject.stock.max[1] - camProject.stock.min[1]}
              selectedPathCount={camSelectedPathKeys.length}
              camBusy={camBusy}
              onUpdateOp={handleCamUpdateOp}
              onBindOpToLayer={handleCamBindOpToLayer}
              onBindOpToSelectedPaths={handleCamBindOpToSelectedPaths}
              onGenerateToolpath={() => void runCamGenerate(false)}
              onImportVectorFile={(f, opId) => void handleCamImportVectorFile(f, opId)}
              onToast={showToast}
            />
          </>
        )}

        {/* Resizable Virtualized Right G-Code Panel (Preview Workspace) */}
        {activeWorkspace === "preview" && showGcodePanel && program && (
          <>
            <div
              className={`resize-handle ${resizingSide === "right" ? "dragging" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                setResizingSide("right");
              }}
              title={t("sidebar.resizeRightTip")}
            />
            <GcodePanel
              lines={program.preview_lines}
              totalLines={program.stats.total_lines}
              currentLine={tipInfo?.lineNumber ?? 1}
              width={rightWidth}
              onSelectLine={(lineNum) => {
                if (!vpRef.current) return;
                cancelAnimationFrame(cutterTweenRafRef.current);
                setCutterOverride(null);
                setIsPlaying(false);
                setActiveSegs(vpRef.current.findSegmentIndexForLine(lineNum));
              }}
              onClose={() => setShowGcodePanel(false)}
            />
          </>
        )}
      </div>
    </div>
  );
};
