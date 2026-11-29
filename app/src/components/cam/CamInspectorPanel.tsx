import React, { useEffect, useRef, useState } from "react";
import {
  Crosshair,
  FlipHorizontal2,
  FlipVertical2,
  Image as ImageIcon,
  Maximize2,
  Play,
  Plus,
  RotateCw,
  Trash2,
  Upload,
} from "lucide-react";
import {
  CamLayer,
  CamOperation,
  CustomPassLevel,
  CutDirection,
  EntryMode,
  ProfileSide,
  ReliefDirection,
  createBuiltinReliefPixels,
} from "../../cam/types";
import { ToolSelect } from "../ToolSelect";
import {
  CamParamHintKey,
  CutDirectionGlyph,
  EntryModeGlyph,
  EntryPositionPicker,
  OperationSchematicBanner,
  ProfileSideGlyph,
} from "./OperationTypeCards";
import { useI18n } from "../../i18n/I18nContext";

interface CamInspectorPanelProps {
  width: number;
  selectedOp: CamOperation | null;
  layers: CamLayer[];
  allOperations: CamOperation[];
  stockX: number;
  stockY: number;
  selectedPathCount: number;
  camBusy?: boolean;
  onUpdateOp: (id: string, updater: (op: CamOperation) => CamOperation) => void;
  onBindOpToLayer: (opId: string, layerId: string) => void;
  onBindOpToSelectedPaths: (opId: string) => void;
  onGenerateToolpath?: () => void;
  onImportVectorFile: (file: File, targetOpId?: string) => void;
  onToast: (msg: string) => void;
}

const NumInputRow: React.FC<{
  label: string;
  unit?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onHover?: () => void;
  onLeave?: () => void;
  onChange: (v: number) => void;
}> = ({ label, unit = "mm", value, min, max, onHover, onLeave, onChange }) => {
  const fmt = (v: number) =>
    Number.isFinite(v) ? String(Number(v.toFixed(3))) : "0";
  const [draft, setDraft] = useState<string>(() => fmt(value));
  const focusedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(fmt(value));
    }
  }, [value]);

  const commit = (raw: string) => {
    const parsed = parseFloat(raw);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(Math.max(parsed, min), max);
      onChange(clamped);
      setDraft(fmt(clamped));
    } else {
      setDraft(fmt(value));
    }
  };

  return (
    <div
      className="cam-param-row"
      onMouseEnter={onHover}
      onMouseLeave={onLeave}
    >
      <span className="cam-param-label">{label}</span>
      <div className="cam-param-input-wrap">
        <input
          type="text"
          inputMode="decimal"
          className="cam-num-input"
          value={draft}
          onFocus={(e) => {
            focusedRef.current = true;
            onHover?.();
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
            onLeave?.();
            commit(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            }
          }}
        />
        {unit && <span className="unit-label">{unit}</span>}
      </div>
    </div>
  );
};

export const CamInspectorPanel: React.FC<CamInspectorPanelProps> = ({
  width,
  selectedOp,
  layers,
  allOperations,
  stockX,
  stockY,
  selectedPathCount,
  camBusy = false,
  onUpdateOp,
  onBindOpToLayer,
  onBindOpToSelectedPaths,
  onGenerateToolpath,
  onImportVectorFile,
  onToast,
}) => {
  const { t } = useI18n();
  const [activeParam, setActiveParam] = useState<CamParamHintKey>("none");
  const [inspectorTab, setInspectorTab] = useState<"geometry" | "tool" | "entry">("tool");
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const vecInputRef = useRef<HTMLInputElement | null>(null);

  const handleImportHeightmapFile = (file: File) => {
    if (!selectedOp) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 160;
        const scale = Math.min(
          maxDim / Math.max(img.width, 1),
          maxDim / Math.max(img.height, 1),
          1
        );
        const w = Math.max(8, Math.round(img.width * scale));
        const h = Math.max(8, Math.round(img.height * scale));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const rgba = ctx.getImageData(0, 0, w, h).data;
        const pixels = new Array<number>(w * h);
        for (let i = 0; i < w * h; i++) {
          const r = rgba[i * 4];
          const g = rgba[i * 4 + 1];
          const b = rgba[i * 4 + 2];
          pixels[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        }
        const aspect = w / h;
        const fitW = Math.min(stockX * 0.8, 80);
        const fitH = fitW / aspect;

        onUpdateOp(selectedOp.id, (op) => ({
          ...op,
          asset_label: file.name,
          shape: {
            kind: "heightmap",
            width: w,
            height: h,
            size_x: Number(fitW.toFixed(1)),
            size_y: Number(Math.min(fitH, stockY * 0.85).toFixed(1)),
            center_x: 0,
            center_y: 0,
            invert: op.shape.kind === "heightmap" ? op.shape.invert : false,
            pixels,
          },
        }));
        onToast(t("cam.toast.imageLoaded", { name: file.name, w, h }));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      onToast(t("cam.toast.imageError"));
    };
    img.src = url;
  };

  return (
    <aside className="cam-right-sidebar" style={{ width }}>
      <input
        ref={imgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/bmp,image/webp"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportHeightmapFile(f);
          e.currentTarget.value = "";
        }}
      />
      <input
        ref={vecInputRef}
        type="file"
        accept=".dxf,.svg,.dwg"
        style={{ display: "none" }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportVectorFile(f, selectedOp?.id);
          e.currentTarget.value = "";
        }}
      />

      <div className="cam-right-header">
        <span className="cam-right-title">{t("cam.inspector.title")}</span>
        {selectedOp && (
          <input
            type="text"
            className="cam-right-name-input"
            value={selectedOp.name}
            onChange={(e) =>
              onUpdateOp(selectedOp.id, (op) => ({ ...op, name: e.target.value }))
            }
          />
        )}
      </div>

      {!selectedOp ? (
        <div className="sidebar-scroll-body">
          <div className="cam-empty-hint">{t("cam.inspector.empty")}</div>
        </div>
      ) : (
        <div className="sidebar-scroll-body">
          <div className="cam-sticky-preview">
            <OperationSchematicBanner op={selectedOp} activeParam={activeParam} />
            <div
              className="sh-tabs cam-inspector-tabs"
              style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr 1fr" }}
            >
              <button
                type="button"
                className={`sh-tab ${inspectorTab === "tool" ? "active" : ""}`}
                onClick={() => setInspectorTab("tool")}
              >
                {t("cam.inspector.tab.tool")}
              </button>
              <button
                type="button"
                className={`sh-tab ${inspectorTab === "entry" ? "active" : ""}`}
                onClick={() => setInspectorTab("entry")}
              >
                {t("cam.inspector.tab.entry")}
              </button>
              <button
                type="button"
                className={`sh-tab ${inspectorTab === "geometry" ? "active" : ""}`}
                onClick={() => setInspectorTab("geometry")}
              >
                {t("cam.inspector.tab.geometry")}
              </button>
            </div>
            {selectedOp.shape.kind === "polylines" && (
              <div className="cam-geom-bind-bar">
                <span className="cam-geom-bind-status">
                  <span
                    className="cam-geom-bind-dot"
                    style={{
                      backgroundColor:
                        selectedOp.shape.paths.length > 0 ? "#10b981" : "#f59e0b",
                    }}
                  />
                  <span>
                    {selectedOp.shape.paths.length > 0
                      ? t("cam.geomBind.bound", {
                          count: selectedOp.shape.paths.length,
                        })
                      : t("cam.geomBind.none")}
                  </span>
                </span>
                <button
                  type="button"
                  className={`sh-btn ${selectedPathCount > 0 ? "primary" : "ghost"}`}
                  style={{ height: 22, padding: "0 8px", fontSize: 10.5 }}
                  title={t("cam.geomBind.pickHint")}
                  onClick={() => onBindOpToSelectedPaths(selectedOp.id)}
                >
                  {t("cam.geomBind.useSelected", { count: selectedPathCount })}
                </button>
              </div>
            )}
          </div>

          {inspectorTab === "geometry" && (
          <div className="section-block">
            <div className="cam-section-title">{t("cam.inspector.dxfSource")}</div>

            {selectedOp.shape.kind === "heightmap" ? (
              <>
                <div className="cam-asset-row">
                  <button
                    type="button"
                    className="sh-btn"
                    style={{ flex: 1, justifyContent: "center", gap: 6 }}
                    onClick={() => imgInputRef.current?.click()}
                  >
                    <Upload size={12} />
                    <span>{t("cam.relief.importImg")}</span>
                  </button>
                  <button
                    type="button"
                    className="sh-btn ghost"
                    title={t("cam.relief.builtinTip")}
                    onClick={() =>
                      onUpdateOp(selectedOp.id, (op) =>
                        op.shape.kind === "heightmap"
                          ? {
                              ...op,
                              asset_label: "Lotus Medallion (Built-in)",
                              shape: {
                                ...op.shape,
                                width: 96,
                                height: 96,
                                pixels: createBuiltinReliefPixels(96, 96),
                              },
                            }
                          : op
                      )
                    }
                  >
                    <ImageIcon size={12} />
                  </button>
                </div>
                {selectedOp.asset_label && (
                  <div className="cam-asset-badge">{selectedOp.asset_label}</div>
                )}
                <NumInputRow
                  label={t("cam.shape.width")}
                  value={selectedOp.shape.size_x}
                  min={5}
                  max={2000}
                  onChange={(v) =>
                    onUpdateOp(selectedOp.id, (op) =>
                      op.shape.kind === "heightmap"
                        ? { ...op, shape: { ...op.shape, size_x: v } }
                        : op
                    )
                  }
                />
                <NumInputRow
                  label={t("cam.shape.height")}
                  value={selectedOp.shape.size_y}
                  min={5}
                  max={2000}
                  onChange={(v) =>
                    onUpdateOp(selectedOp.id, (op) =>
                      op.shape.kind === "heightmap"
                        ? { ...op, shape: { ...op.shape, size_y: v } }
                        : op
                    )
                  }
                />
                <div className="inline-form-row">
                  <span className="inline-row-label">{t("cam.relief.dir")}</span>
                  <div
                    className="sh-tabs inline-row-control"
                    style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr" }}
                  >
                    {(
                      [
                        { id: "horizontal_x", label: "X" },
                        { id: "vertical_y", label: "Y" },
                        { id: "cross", label: "X+Y" },
                      ] as { id: ReliefDirection; label: string }[]
                    ).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        className={`sh-tab ${
                          selectedOp.relief_direction === d.id ? "active" : ""
                        }`}
                        onClick={() =>
                          onUpdateOp(selectedOp.id, (op) => ({
                            ...op,
                            relief_direction: d.id,
                          }))
                        }
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="popover-row" style={{ padding: "2px 0" }}>
                  <span className="cam-param-label">{t("cam.relief.invert")}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={selectedOp.shape.invert}
                    className={`sh-switch ${selectedOp.shape.invert ? "checked" : ""}`}
                    onClick={() =>
                      onUpdateOp(selectedOp.id, (op) =>
                        op.shape.kind === "heightmap"
                          ? { ...op, shape: { ...op.shape, invert: !op.shape.invert } }
                          : op
                      )
                    }
                  >
                    <span className="sh-switch-thumb" />
                  </button>
                </div>
              </>
            ) : (
              (() => {
                const paths =
                  selectedOp.shape.kind === "polylines" ? selectedOp.shape.paths : [];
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
                const hasGeom = Number.isFinite(minX);
                const w = hasGeom ? maxX - minX : 0;
                const h = hasGeom ? maxY - minY : 0;
                const cx = hasGeom ? (minX + maxX) * 0.5 : 0;
                const cy = hasGeom ? (minY + maxY) * 0.5 : 0;

                const transformPaths = (
                  fn: (x: number, y: number) => [number, number]
                ) => {
                  if (!hasGeom) return;
                  onUpdateOp(selectedOp.id, (op) =>
                    op.shape.kind === "polylines"
                      ? {
                          ...op,
                          shape: {
                            ...op.shape,
                            paths: op.shape.paths.map((p) =>
                              p.map(([x, y]) => {
                                const [nx, ny] = fn(x, y);
                                return [
                                  Number(nx.toFixed(3)),
                                  Number(ny.toFixed(3)),
                                ] as [number, number];
                              })
                            ),
                          },
                        }
                      : op
                  );
                };

                return (
                  <div className="cam-vector-box">
                    <button
                      type="button"
                      className={`sh-btn ${selectedPathCount > 0 ? "primary" : "ghost"}`}
                      style={{
                        width: "100%",
                        justifyContent: "center",
                        height: 28,
                        fontSize: 11.5,
                        marginBottom: 8,
                      }}
                      onClick={() => onBindOpToSelectedPaths(selectedOp.id)}
                    >
                      {selectedPathCount > 0
                        ? t("cam.geomBind.useSelectedFull", { count: selectedPathCount })
                        : t("cam.geomBind.pickHint")}
                    </button>
                    <div className="cam-section-title" style={{ marginBottom: 2 }}>
                      {t("cam.layerBind.title")}
                    </div>
                    <div className="cam-layer-pick-list" title={t("cam.layerBind.tip")}>
                      {layers.map((layer) => {
                        const isCur = selectedOp.layer_id === layer.id;
                        const pathCount = layer.paths.length;
                        return (
                          <button
                            key={layer.id}
                            type="button"
                            className={`cam-layer-pick-btn ${isCur ? "active" : ""}`}
                            onClick={() => onBindOpToLayer(selectedOp.id, layer.id)}
                          >
                            <span
                              className="cam-ctx-dot"
                              style={{ backgroundColor: layer.color }}
                            />
                            <span className="cam-ctx-item-text">{layer.name}</span>
                            <span className="cam-layer-count">{pathCount}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="section-divider" style={{ margin: "4px 0" }} />

                    <button
                      type="button"
                      className="sh-btn"
                      style={{ width: "100%", justifyContent: "center", gap: 6 }}
                      onClick={() => vecInputRef.current?.click()}
                    >
                      <Upload size={12} />
                      <span>{t("cam.vector.importBtn")}</span>
                    </button>

                    <div className="cam-asset-badge">
                      {hasGeom
                        ? `${selectedOp.asset_label || "DXF"} · ${paths.length} ${t("cam.vector.pathsUnit")}`
                        : t("cam.vector.emptyHint")}
                    </div>

                    {hasGeom && (
                      <>
                        <div className="cam-dxf-dims">
                          <span>
                            W <b>{w.toFixed(1)}</b> mm
                          </span>
                          <span>
                            H <b>{h.toFixed(1)}</b> mm
                          </span>
                        </div>

                        <div className="cam-transform-grid">
                          <button
                            type="button"
                            className="sh-btn ghost cam-tf-btn"
                            title={t("cam.ctx.centerOnStock")}
                            onClick={() => transformPaths((x, y) => [x - cx, y - cy])}
                          >
                            <Crosshair size={12} />
                            <span>{t("cam.tf.center")}</span>
                          </button>
                          <button
                            type="button"
                            className="sh-btn ghost cam-tf-btn"
                            title={t("cam.tf.rotate90")}
                            onClick={() =>
                              transformPaths((x, y) => [cx + (y - cy), cy - (x - cx)])
                            }
                          >
                            <RotateCw size={12} />
                            <span>90°</span>
                          </button>
                          <button
                            type="button"
                            className="sh-btn ghost cam-tf-btn"
                            title={t("cam.tf.mirrorX")}
                            onClick={() => transformPaths((x, y) => [2 * cx - x, y])}
                          >
                            <FlipHorizontal2 size={12} />
                            <span>{t("cam.tf.mirrorX")}</span>
                          </button>
                          <button
                            type="button"
                            className="sh-btn ghost cam-tf-btn"
                            title={t("cam.tf.mirrorY")}
                            onClick={() => transformPaths((x, y) => [x, 2 * cy - y])}
                          >
                            <FlipVertical2 size={12} />
                            <span>{t("cam.tf.mirrorY")}</span>
                          </button>
                          <button
                            type="button"
                            className="sh-btn ghost cam-tf-btn"
                            style={{ gridColumn: "span 2" }}
                            title={t("cam.tf.fitStock")}
                            onClick={() => {
                              const s = Math.min(
                                (stockX * 0.84) / Math.max(w, 0.1),
                                (stockY * 0.84) / Math.max(h, 0.1)
                              );
                              transformPaths((x, y) => [(x - cx) * s, (y - cy) * s]);
                            }}
                          >
                            <Maximize2 size={12} />
                            <span>{t("cam.tf.fitStock")}</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })()
            )}
          </div>
          )}

          {inspectorTab === "tool" && (
          <div className="section-block">
            <div className="cam-section-title">{t("cam.inspector.toolAndCut")}</div>
            <div className="cam-tool-presets-row" title={t("cam.preset.title")}>
              {(
                [
                  {
                    label: "3.175平底",
                    kind: "flat_end_mill" as const,
                    diameter: 3.175,
                    tip: 0,
                    angle: 0,
                    feed: 1800,
                    plunge: 450,
                    rpm: 18000,
                    stepdown: 2.0,
                  },
                  {
                    label: "6mm直刀",
                    kind: "flat_end_mill" as const,
                    diameter: 6.0,
                    tip: 0,
                    angle: 0,
                    feed: 2600,
                    plunge: 600,
                    rpm: 16000,
                    stepdown: 3.5,
                  },
                  {
                    label: "90°V刀",
                    kind: "v_bit" as const,
                    diameter: 6.0,
                    tip: 0,
                    angle: 45,
                    feed: 1400,
                    plunge: 350,
                    rpm: 18000,
                    stepdown: 1.5,
                  },
                  {
                    label: "R0.5锥球",
                    kind: "tapered_ball_nose" as const,
                    diameter: 3.175,
                    tip: 0.5,
                    angle: 3.5,
                    feed: 2200,
                    plunge: 500,
                    rpm: 20000,
                    stepdown: 3.0,
                  },
                  {
                    label: "3mm钻头",
                    kind: "flat_end_mill" as const,
                    diameter: 3.0,
                    tip: 0,
                    angle: 0,
                    feed: 800,
                    plunge: 300,
                    rpm: 12000,
                    stepdown: 3.0,
                  },
                ]
              ).map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  className="cam-tool-preset-chip"
                  onClick={() =>
                    onUpdateOp(selectedOp.id, (op) => ({
                      ...op,
                      tool: {
                        ...op.tool,
                        kind: preset.kind,
                        diameter: preset.diameter,
                        tip_radius: preset.tip,
                        half_angle_deg: preset.angle,
                      },
                      feed_rate: preset.feed,
                      plunge_rate: preset.plunge,
                      spindle_rpm: preset.rpm,
                      stepdown: preset.stepdown,
                    }))
                  }
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="inline-form-row">
              <span className="inline-row-label">{t("params.cutter")}</span>
              <div className="inline-row-control">
                <ToolSelect
                  tool={selectedOp.tool}
                  onSelectKind={(nextKind) =>
                    onUpdateOp(selectedOp.id, (op) => ({
                      ...op,
                      tool: {
                        ...op.tool,
                        kind: nextKind,
                        tip_radius:
                          nextKind === "ball_nose"
                            ? Number((op.tool.diameter * 0.5).toFixed(2))
                            : nextKind === "tapered_ball_nose"
                            ? 0.5
                            : nextKind === "bull_nose"
                            ? 0.8
                            : 0,
                        half_angle_deg:
                          nextKind === "tapered_ball_nose"
                            ? 3.5
                            : nextKind === "v_bit"
                            ? 30
                            : 0,
                      },
                    }))
                  }
                />
              </div>
            </div>

            <NumInputRow
              label={t("params.diameter")}
              value={selectedOp.tool.diameter}
              min={0.2}
              max={60}
              step={0.5}
              onHover={() => setActiveParam("diameter")}
              onLeave={() => setActiveParam("none")}
              onChange={(v) =>
                onUpdateOp(selectedOp.id, (op) => ({
                  ...op,
                  tool: {
                    ...op.tool,
                    diameter: v,
                    tip_radius:
                      op.tool.kind === "ball_nose"
                        ? v * 0.5
                        : Math.min(op.tool.tip_radius, v * 0.5),
                  },
                }))
              }
            />

            <NumInputRow
              label={t("cam.cut.startDepth")}
              value={selectedOp.start_depth ?? 0}
              min={0}
              max={200}
              step={0.5}
              onChange={(v) =>
                onUpdateOp(selectedOp.id, (op) => ({ ...op, start_depth: v }))
              }
            />

            <NumInputRow
              label={t("cam.cut.depth")}
              value={selectedOp.cut_depth}
              min={0.1}
              max={200}
              step={0.5}
              onHover={() => setActiveParam("cut_depth")}
              onLeave={() => setActiveParam("none")}
              onChange={(v) =>
                onUpdateOp(selectedOp.id, (op) => ({ ...op, cut_depth: v }))
              }
            />

            {selectedOp.kind !== "relief_raster" && (
              <>
                <div className="inline-form-row" style={{ marginTop: 4 }}>
                  <span className="inline-row-label">{t("cam.cut.layerMode")}</span>
                  <div
                    className="sh-tabs inline-row-control"
                    style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }}
                  >
                    <button
                      type="button"
                      className={`sh-tab ${!selectedOp.use_custom_passes ? "active" : ""}`}
                      onClick={() =>
                        onUpdateOp(selectedOp.id, (op) => ({
                          ...op,
                          use_custom_passes: false,
                        }))
                      }
                    >
                      {t("cam.cut.uniformMode")}
                    </button>
                    <button
                      type="button"
                      className={`sh-tab ${selectedOp.use_custom_passes ? "active" : ""}`}
                      onClick={() =>
                        onUpdateOp(selectedOp.id, (op) => {
                          if (op.custom_passes && op.custom_passes.length > 0) {
                            return { ...op, use_custom_passes: true };
                          }
                          const n = Math.max(
                            1,
                            Math.ceil(op.cut_depth / Math.max(op.stepdown, 0.1))
                          );
                          const each = Number((op.cut_depth / n).toFixed(2));
                          const seeded: CustomPassLevel[] = Array.from(
                            { length: Math.min(n, 20) },
                            () => ({ depth: each, radial_offset: 0 })
                          );
                          return {
                            ...op,
                            use_custom_passes: true,
                            custom_passes: seeded,
                          };
                        })
                      }
                    >
                      {t("cam.cut.customMode")}
                    </button>
                  </div>
                </div>

                {!selectedOp.use_custom_passes ? (
                  <NumInputRow
                    label={t("cam.cut.stepdown")}
                    value={selectedOp.stepdown}
                    min={0.1}
                    max={100}
                    step={0.5}
                    onHover={() => setActiveParam("stepdown")}
                    onLeave={() => setActiveParam("none")}
                    onChange={(v) =>
                      onUpdateOp(selectedOp.id, (op) => ({ ...op, stepdown: v }))
                    }
                  />
                ) : (
                  (() => {
                    const passes = selectedOp.custom_passes ?? [];
                    const startD = Math.max(selectedOp.start_depth ?? 0, 0);
                    let running = startD;
                    const updatePass = (
                      idx: number,
                      patch: Partial<CustomPassLevel>
                    ) => {
                      onUpdateOp(selectedOp.id, (op) => {
                        const next = (op.custom_passes ?? []).map((p, i) =>
                          i === idx ? { ...p, ...patch } : p
                        );
                        const sumDepth = next.reduce(
                          (acc, p) => acc + Math.max(p.depth, 0.05),
                          0
                        );
                        return {
                          ...op,
                          custom_passes: next,
                          cut_depth: Number(sumDepth.toFixed(2)),
                        };
                      });
                    };
                    return (
                      <div className="cam-pass-box">
                        <div className="cam-pass-header">
                          <span>
                            {t("cam.cut.bottomZ")}:{" "}
                            <b>
                              -
                              {(
                                startD +
                                passes.reduce((a, p) => a + Math.max(p.depth, 0), 0)
                              ).toFixed(2)}{" "}
                              mm
                            </b>
                          </span>
                          <span>
                            {t("cam.cut.passDepth")} / {t("cam.cut.passAllowance")}
                          </span>
                        </div>
                        <div className="cam-pass-list">
                          {passes.map((p, idx) => {
                            running += Math.max(p.depth, 0);
                            const cumZ = running;
                            return (
                              <div key={idx} className="cam-pass-row">
                                <span className="cam-pass-idx">#{idx + 1}</span>
                                <input
                                  type="number"
                                  step={0.5}
                                  min={0.05}
                                  max={100}
                                  className="cam-pass-input"
                                  title={t("cam.cut.passDepth")}
                                  value={p.depth}
                                  onChange={(e) => {
                                    const v = parseFloat(e.target.value);
                                    if (Number.isFinite(v) && v > 0) {
                                      updatePass(idx, { depth: v });
                                    }
                                  }}
                                />
                                <input
                                  type="number"
                                  step={0.1}
                                  min={-10}
                                  max={20}
                                  className="cam-pass-input"
                                  title={t("cam.cut.passAllowance")}
                                  value={p.radial_offset ?? 0}
                                  onChange={(e) => {
                                    const v = parseFloat(e.target.value);
                                    if (Number.isFinite(v)) {
                                      updatePass(idx, { radial_offset: v });
                                    }
                                  }}
                                />
                                <span className="cam-pass-cum">-{cumZ.toFixed(1)}</span>
                                <button
                                  type="button"
                                  className="sh-btn ghost icon-only"
                                  style={{ width: 20, height: 20 }}
                                  disabled={passes.length <= 1}
                                  onClick={() =>
                                    onUpdateOp(selectedOp.id, (op) => {
                                      const next = (op.custom_passes ?? []).filter(
                                        (_, i) => i !== idx
                                      );
                                      const sum = next.reduce(
                                        (a, x) => a + Math.max(x.depth, 0.05),
                                        0
                                      );
                                      return {
                                        ...op,
                                        custom_passes: next,
                                        cut_depth: Number(sum.toFixed(2)),
                                      };
                                    })
                                  }
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                        <div className="cam-pass-actions">
                          <button
                            type="button"
                            className="sh-btn ghost"
                            style={{ flex: 1, height: 23, fontSize: 10.5, justifyContent: "center", gap: 4 }}
                            onClick={() =>
                              onUpdateOp(selectedOp.id, (op) => {
                                const cur = op.custom_passes ?? [];
                                const lastDepth = cur[cur.length - 1]?.depth ?? op.stepdown;
                                const next = [...cur, { depth: lastDepth, radial_offset: 0 }];
                                const sum = next.reduce((a, x) => a + Math.max(x.depth, 0.05), 0);
                                return {
                                  ...op,
                                  custom_passes: next,
                                  cut_depth: Number(sum.toFixed(2)),
                                };
                              })
                            }
                          >
                            <Plus size={11} />
                            <span>{t("cam.cut.addPass")}</span>
                          </button>
                          <button
                            type="button"
                            className="sh-btn ghost"
                            style={{ flex: 1, height: 23, fontSize: 10.5, justifyContent: "center" }}
                            onClick={() =>
                              onUpdateOp(selectedOp.id, (op) => {
                                const n = Math.max(
                                  1,
                                  Math.min(20, Math.ceil(op.cut_depth / Math.max(op.stepdown, 0.1)))
                                );
                                const each = Number((op.cut_depth / n).toFixed(2));
                                return {
                                  ...op,
                                  custom_passes: Array.from({ length: n }, () => ({
                                    depth: each,
                                    radial_offset: 0,
                                  })),
                                };
                              })
                            }
                          >
                            {t("cam.cut.autoFillPasses")}
                          </button>
                        </div>
                      </div>
                    );
                  })()
                )}
              </>
            )}

            {(selectedOp.kind === "pocket" || selectedOp.kind === "relief_raster") && (
              <NumInputRow
                label={t("cam.cut.stepover")}
                unit="%"
                value={selectedOp.stepover_pct}
                min={5}
                max={95}
                step={5}
                onHover={() => setActiveParam("stepover")}
                onLeave={() => setActiveParam("none")}
                onChange={(v) =>
                  onUpdateOp(selectedOp.id, (op) => ({ ...op, stepover_pct: v }))
                }
              />
            )}

            <NumInputRow
              label={t("cam.cut.safeZ")}
              value={selectedOp.safe_z}
              min={1}
              max={100}
              step={1}
              onHover={() => setActiveParam("safe_z")}
              onLeave={() => setActiveParam("none")}
              onChange={(v) =>
                onUpdateOp(selectedOp.id, (op) => ({ ...op, safe_z: v }))
              }
            />

            <NumInputRow
              label={t("cam.cut.feed")}
              unit="mm/m"
              value={selectedOp.feed_rate}
              min={20}
              max={12000}
              step={100}
              onChange={(v) =>
                onUpdateOp(selectedOp.id, (op) => ({ ...op, feed_rate: v }))
              }
            />
            <NumInputRow
              label={t("cam.cut.plunge")}
              unit="mm/m"
              value={selectedOp.plunge_rate}
              min={10}
              max={5000}
              step={50}
              onChange={(v) =>
                onUpdateOp(selectedOp.id, (op) => ({ ...op, plunge_rate: v }))
              }
            />
            <NumInputRow
              label={t("cam.cut.rpm")}
              unit="RPM"
              value={selectedOp.spindle_rpm}
              min={1000}
              max={30000}
              step={1000}
              onChange={(v) =>
                onUpdateOp(selectedOp.id, (op) => ({
                  ...op,
                  spindle_rpm: Math.round(v),
                }))
              }
            />
          </div>
          )}

          {inspectorTab === "entry" && (
          <div className="section-block">
            {selectedOp.kind === "profile" && (
              <div
                className="cam-visual-choice-block"
                onMouseEnter={() => setActiveParam("profile_side")}
                onMouseLeave={() => setActiveParam("none")}
              >
                <span className="cam-param-label">{t("cam.profile.side")}</span>
                <div className="cam-icon-tabs-3">
                  {(
                    [
                      { id: "outside", label: t("cam.profile.outside") },
                      { id: "inside", label: t("cam.profile.inside") },
                      { id: "on_line", label: t("cam.profile.onLine") },
                    ] as { id: ProfileSide; label: string }[]
                  ).map((side) => (
                    <button
                      key={side.id}
                      type="button"
                      className={`cam-icon-tab ${
                        selectedOp.profile_side === side.id ? "active" : ""
                      }`}
                      onClick={() =>
                        onUpdateOp(selectedOp.id, (op) => ({
                          ...op,
                          profile_side: side.id,
                        }))
                      }
                    >
                      <ProfileSideGlyph side={side.id} />
                      <span>{side.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Cutting Direction (顺时针 CW / 逆时针 CCW) */}
            {(selectedOp.kind === "profile" || selectedOp.kind === "pocket") && (
              <div
                className="cam-visual-choice-block"
                onMouseEnter={() => setActiveParam("cut_direction")}
                onMouseLeave={() => setActiveParam("none")}
              >
                <span className="cam-param-label">{t("cam.cut.direction")}</span>
                <div
                  className="cam-icon-tabs-3"
                  style={{ gridTemplateColumns: "1fr 1fr" }}
                >
                  {(
                    [
                      { id: "cw", label: t("cam.cut.cw") },
                      { id: "ccw", label: t("cam.cut.ccw") },
                    ] as { id: CutDirection; label: string }[]
                  ).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className={`cam-icon-tab ${
                        (selectedOp.cut_direction ?? "cw") === d.id ? "active" : ""
                      }`}
                      style={{ flexDirection: "row", gap: 6, padding: "5px 6px" }}
                      onClick={() =>
                        onUpdateOp(selectedOp.id, (op) => ({
                          ...op,
                          cut_direction: d.id,
                        }))
                      }
                    >
                      <CutDirectionGlyph dir={d.id} />
                      <span>{d.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Entry Mode & 9-Point Visual Entry Position Map */}
            {(selectedOp.kind === "profile" || selectedOp.kind === "pocket") && (
              <>
                <div
                  className="cam-visual-choice-block"
                  onMouseEnter={() => setActiveParam("entry_mode")}
                  onMouseLeave={() => setActiveParam("none")}
                >
                  <span className="cam-param-label">{t("cam.entry.mode")}</span>
                  <div className="cam-icon-tabs-3">
                    {(
                      [
                        { id: "plunge", label: t("cam.entry.plunge") },
                        { id: "ramp", label: t("cam.entry.ramp") },
                        { id: "spiral", label: t("cam.entry.spiral") },
                      ] as { id: EntryMode; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`cam-icon-tab ${
                          (selectedOp.entry_mode ?? "plunge") === m.id ? "active" : ""
                        }`}
                        onClick={() =>
                          onUpdateOp(selectedOp.id, (op) => ({
                            ...op,
                            entry_mode: m.id,
                          }))
                        }
                      >
                        <EntryModeGlyph mode={m.id} />
                        <span>{m.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className="cam-visual-choice-block"
                  onMouseEnter={() => setActiveParam("entry_position")}
                  onMouseLeave={() => setActiveParam("none")}
                >
                  <span className="cam-param-label">{t("cam.entry.pos")}</span>
                  <EntryPositionPicker
                    value={selectedOp.entry_position ?? "bottom_left"}
                    onChange={(pos) =>
                      onUpdateOp(selectedOp.id, (op) => ({
                        ...op,
                        entry_position: pos,
                      }))
                    }
                  />
                </div>
              </>
            )}

            {selectedOp.kind === "profile" && (
              <NumInputRow
                label={t("cam.profile.tabs")}
                unit=""
                value={selectedOp.tab_count}
                min={0}
                max={16}
                step={1}
                onHover={() => setActiveParam("tabs")}
                onLeave={() => setActiveParam("none")}
                onChange={(v) =>
                  onUpdateOp(selectedOp.id, (op) => ({
                    ...op,
                    tab_count: Math.round(v),
                  }))
                }
              />
            )}

            {selectedOp.kind === "drill" && (
              <NumInputRow
                label={t("cam.cut.stepdown")}
                value={selectedOp.stepdown}
                min={0.1}
                max={100}
                step={0.5}
                onHover={() => setActiveParam("stepdown")}
                onLeave={() => setActiveParam("none")}
                onChange={(v) =>
                  onUpdateOp(selectedOp.id, (op) => ({ ...op, stepdown: v }))
                }
              />
            )}
          </div>
          )}
        </div>
      )}
      {selectedOp && onGenerateToolpath && (
        <div className="cam-inspector-footer">
          <button
            type="button"
            className="sh-btn primary"
            disabled={camBusy}
            style={{ width: "100%", justifyContent: "center", height: 32, gap: 6, fontSize: 12 }}
            onClick={() => onGenerateToolpath()}
          >
            <Play size={13} />
            <span>{t("cam.inspector.generateBtn")}</span>
          </button>
        </div>
      )}
    </aside>
  );
};
