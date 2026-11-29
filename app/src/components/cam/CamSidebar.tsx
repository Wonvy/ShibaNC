import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Grid,
  Lock,
  Maximize2,
  Merge,
  Play,
  Plus,
  Trash2,
  Unlock,
} from "lucide-react";
import {
  CamGenerateResultDto,
  CamLayer,
  CamOperation,
  CamProject,
  LAYER_PRESET_COLORS,
  OperationKind,
  PostPreset,
} from "../../cam/types";
import { StockSpec } from "../../types";
import { StockDiagram } from "../StockDiagram";
import { OperationAddGrid, OperationGlyph } from "./OperationTypeCards";
import { useI18n } from "../../i18n/I18nContext";

interface CamSidebarProps {
  width: number;
  project: CamProject;
  selectedOpId: string;
  checkedOpIds: string[];
  previewScope: "all" | "checked" | "single";
  lastResult: CamGenerateResultDto | null;
  materialId: number;
  xyOriginMode: "center" | "corner";
  zDatumAnchor: "top" | "bottom";
  onChangeProjectName: (name: string) => void;
  onChangePostPreset: (preset: PostPreset) => void;
  onSaveProject?: () => void;
  onLoadProject?: (file: File) => void;
  onChangeStock: (stock: StockSpec) => void;
  onFitStockToVectors: () => void;
  onChangeXyOrigin: (mode: "center" | "corner") => void;
  onChangeZDatum: (anchor: "top" | "bottom") => void;
  onSelectOp: (id: string) => void;
  onToggleCheckedOp: (id: string) => void;
  onChangePreviewScope: (scope: "all" | "checked" | "single") => void;
  onSoloPreviewOp: (id: string) => void;
  onAddOp: (kind: OperationKind) => void;
  onUpdateOp: (id: string, updater: (op: CamOperation) => CamOperation) => void;
  onDeleteOp: (id: string) => void;
  onMoveOpOrder: (id: string, dir: -1 | 1) => void;
  onDuplicateOp: (id: string) => void;
  onMergeOps: (ids: string[]) => void;
  onOptimizeOrder: () => void;
  onAddLayer: () => void;
  onUpdateLayer: (id: string, updater: (layer: CamLayer) => CamLayer) => void;
  onDeleteLayer: (id: string) => void;
}

const NumInputRow: React.FC<{
  label: string;
  unit?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}> = ({ label, unit = "mm", value, min, max, onChange }) => {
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
    <div className="cam-param-row">
      <span className="cam-param-label">{label}</span>
      <div className="cam-param-input-wrap">
        <input
          type="text"
          inputMode="decimal"
          className="cam-num-input"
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
        {unit && <span className="unit-label">{unit}</span>}
      </div>
    </div>
  );
};

export const CamSidebar: React.FC<CamSidebarProps> = ({
  width,
  project,
  selectedOpId,
  checkedOpIds,
  previewScope,
  lastResult,
  materialId,
  xyOriginMode,
  zDatumAnchor,
  onChangeProjectName,
  onChangePostPreset,
  onSaveProject,
  onLoadProject,
  onChangeStock,
  onFitStockToVectors,
  onChangeXyOrigin,
  onChangeZDatum,
  onSelectOp,
  onToggleCheckedOp,
  onChangePreviewScope,
  onSoloPreviewOp,
  onAddOp,
  onUpdateOp,
  onDeleteOp,
  onMoveOpOrder,
  onDuplicateOp,
  onMergeOps,
  onOptimizeOrder,
  onAddLayer,
  onUpdateLayer,
  onDeleteLayer,
}) => {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<"setup" | "ops" | "layers">("setup");
  const [colorPickerLayerId, setColorPickerLayerId] = useState<string | null>(null);
  const projFileInputRef = useRef<HTMLInputElement | null>(null);

  const validChecked = checkedOpIds.filter((id) =>
    project.operations.some((o) => o.id === id)
  );
  const mergeTargetIds =
    validChecked.length >= 2
      ? validChecked
      : project.operations.filter((o) => o.enabled && o.kind !== "relief_raster").map((o) => o.id);

  const stockX = project.stock.max[0] - project.stock.min[0];
  const stockY = project.stock.max[1] - project.stock.min[1];
  const stockZ = project.stock.max[2] - project.stock.min[2];

  const updateStockDim = (axis: 0 | 1 | 2, nextSize: number) => {
    const s = project.stock;
    const min: [number, number, number] = [...s.min];
    const max: [number, number, number] = [...s.max];
    if (axis === 0) {
      if (xyOriginMode === "corner") {
        min[0] = 0;
        max[0] = nextSize;
      } else {
        min[0] = -nextSize * 0.5;
        max[0] = nextSize * 0.5;
      }
    } else if (axis === 1) {
      if (xyOriginMode === "corner") {
        min[1] = 0;
        max[1] = nextSize;
      } else {
        min[1] = -nextSize * 0.5;
        max[1] = nextSize * 0.5;
      }
    } else {
      if (zDatumAnchor === "bottom") {
        min[2] = 0;
        max[2] = nextSize;
      } else {
        min[2] = -nextSize;
        max[2] = 0;
      }
    }
    onChangeStock({ min, max, inferred: false });
  };

  return (
    <aside className="left-sidebar" style={{ width }}>
      <div className="sidebar-top-tabs">
        <div
          className="sh-tabs"
          style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr 1fr" }}
        >
          <button
            type="button"
            className={`sh-tab ${subTab === "setup" ? "active" : ""}`}
            onClick={() => setSubTab("setup")}
          >
            {t("cam.sidebar.setupShort")}
          </button>
          <button
            type="button"
            className={`sh-tab ${subTab === "ops" ? "active" : ""}`}
            onClick={() => setSubTab("ops")}
          >
            {t("cam.sidebar.opsShort")} ({project.operations.length})
          </button>
          <button
            type="button"
            className={`sh-tab ${subTab === "layers" ? "active" : ""}`}
            onClick={() => setSubTab("layers")}
          >
            {t("cam.sidebar.layers")} ({project.layers.length})
          </button>
        </div>
      </div>

      {subTab === "layers" ? (
        <div className="sidebar-scroll-body">
          <div className="cam-stack-header">
            <div className="cam-section-title" style={{ marginBottom: 0 }}>
              {t("cam.layers.title")}
            </div>
            <button
              type="button"
              className="sh-btn ghost cam-merge-btn"
              onClick={onAddLayer}
            >
              <Plus size={12} />
              <span>{t("cam.layers.add")}</span>
            </button>
          </div>
          <div className="cam-layer-hint">{t("cam.layers.hint")}</div>

          <div className="cam-layer-list">
            {project.layers.length === 0 ? (
              <div className="cam-empty-hint">{t("cam.layers.empty")}</div>
            ) : (
            project.layers.map((layer) => {
              const count = layer.paths.length;
              const pickerOpen = colorPickerLayerId === layer.id;
              return (
                <div
                  key={layer.id}
                  className={`cam-layer-item ${layer.visible ? "" : "hidden-layer"}`}
                >
                  <div className="cam-layer-row">
                    <button
                      type="button"
                      className="cam-layer-swatch"
                      style={{ backgroundColor: layer.color }}
                      title={t("cam.layers.colorTip")}
                      onClick={() =>
                        setColorPickerLayerId((cur) =>
                          cur === layer.id ? null : layer.id
                        )
                      }
                    />
                    <input
                      type="text"
                      className="cam-layer-name-input"
                      value={layer.name}
                      onChange={(e) =>
                        onUpdateLayer(layer.id, (cur) => ({
                          ...cur,
                          name: e.target.value,
                        }))
                      }
                    />
                    <span className="cam-layer-count">{count}</span>
                    <button
                      type="button"
                      className="cam-op-icon-btn"
                      title={
                        layer.visible
                          ? t("cam.layers.hide")
                          : t("cam.layers.show")
                      }
                      onClick={() =>
                        onUpdateLayer(layer.id, (cur) => ({
                          ...cur,
                          visible: !cur.visible,
                        }))
                      }
                    >
                      {layer.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                    </button>
                    <button
                      type="button"
                      className="cam-op-icon-btn"
                      title={
                        layer.locked
                          ? t("cam.layers.unlock")
                          : t("cam.layers.lock")
                      }
                      onClick={() =>
                        onUpdateLayer(layer.id, (cur) => ({
                          ...cur,
                          locked: !cur.locked,
                        }))
                      }
                    >
                      {layer.locked ? <Lock size={11} /> : <Unlock size={11} />}
                    </button>
                    <button
                      type="button"
                      className="cam-op-icon-btn danger"
                      disabled={project.layers.length <= 1}
                      title={t("cam.layers.delete")}
                      onClick={() => onDeleteLayer(layer.id)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>

                  {pickerOpen && (
                    <div className="cam-color-palette">
                      {LAYER_PRESET_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`cam-color-chip ${
                            layer.color.toLowerCase() === c ? "active" : ""
                          }`}
                          style={{ backgroundColor: c }}
                          onClick={() => {
                            onUpdateLayer(layer.id, (cur) => ({
                              ...cur,
                              color: c,
                            }));
                            setColorPickerLayerId(null);
                          }}
                        />
                      ))}
                      <input
                        type="color"
                        className="cam-color-custom"
                        value={layer.color}
                        title={t("cam.layers.customColor")}
                        onChange={(e) =>
                          onUpdateLayer(layer.id, (cur) => ({
                            ...cur,
                            color: e.target.value,
                          }))
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })
            )}
          </div>
        </div>
      ) : subTab === "setup" ? (
        <div className="sidebar-scroll-body">
          <div className="section-block">
            <div className="cam-section-title">{t("cam.setup.project")}</div>
            <div className="cam-param-row">
              <span className="cam-param-label">{t("cam.setup.name")}</span>
              <input
                type="text"
                className="cam-text-input"
                value={project.project_name}
                onChange={(e) => onChangeProjectName(e.target.value)}
              />
            </div>

            <div className="cam-param-row">
              <span className="cam-param-label">{t("cam.setup.post")}</span>
              <select
                className="cam-select-input"
                style={{ width: 154 }}
                value={project.post_preset}
                onChange={(e) => onChangePostPreset(e.target.value as PostPreset)}
              >
                <option value="standard_nc">{t("cam.post.standardNc")}</option>
                <option value="relief_tap">{t("cam.post.reliefTap")}</option>
                <option value="grbl_gcode">{t("cam.post.grblGcode")}</option>
              </select>
            </div>
            {(onSaveProject || onLoadProject) && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 6 }}>
                <input
                  ref={projFileInputRef}
                  type="file"
                  accept=".shibanc,.json"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f && onLoadProject) onLoadProject(f);
                    e.target.value = "";
                  }}
                />
                {onSaveProject && (
                  <button
                    type="button"
                    className="sh-btn ghost"
                    style={{ height: 25, fontSize: 11, justifyContent: "center" }}
                    onClick={onSaveProject}
                  >
                    {t("cam.project.save")}
                  </button>
                )}
                {onLoadProject && (
                  <button
                    type="button"
                    className="sh-btn ghost"
                    style={{ height: 25, fontSize: 11, justifyContent: "center" }}
                    onClick={() => projFileInputRef.current?.click()}
                  >
                    {t("cam.project.load")}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="section-divider" />

          <div className="section-block">
            <div className="cam-stack-header">
              <div className="cam-section-title" style={{ marginBottom: 0 }}>
                {t("cam.setup.stock")}
              </div>
              {project.layers.some((l) => l.paths.length > 0) && (
                <button
                  type="button"
                  className="sh-btn ghost cam-merge-btn"
                  title={t("cam.setup.fitStockTip")}
                  onClick={onFitStockToVectors}
                >
                  <Maximize2 size={11} />
                  <span>{t("cam.setup.fitStock")}</span>
                </button>
              )}
            </div>
            <StockDiagram
              stock={project.stock}
              xyOriginMode={xyOriginMode}
              zDatumAnchor={zDatumAnchor}
              materialId={materialId}
            />
            <NumInputRow
              label={t("params.dimX")}
              value={stockX}
              min={5}
              max={10000}
              step={5}
              onChange={(v) => updateStockDim(0, v)}
            />
            <NumInputRow
              label={t("params.dimY")}
              value={stockY}
              min={5}
              max={10000}
              step={5}
              onChange={(v) => updateStockDim(1, v)}
            />
            <NumInputRow
              label={t("params.dimZ")}
              value={stockZ}
              min={0.5}
              max={500}
              step={1}
              onChange={(v) => updateStockDim(2, v)}
            />

            <div className="inline-form-row">
              <span className="inline-row-label">{t("params.origin")}</span>
              <div
                className="sh-tabs inline-row-control"
                style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }}
              >
                <button
                  type="button"
                  className={`sh-tab ${xyOriginMode === "corner" ? "active" : ""}`}
                  onClick={() => onChangeXyOrigin("corner")}
                >
                  {t("params.origin.corner")}
                </button>
                <button
                  type="button"
                  className={`sh-tab ${xyOriginMode === "center" ? "active" : ""}`}
                  onClick={() => onChangeXyOrigin("center")}
                >
                  {t("params.origin.center")}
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
                  type="button"
                  className={`sh-tab ${zDatumAnchor === "top" ? "active" : ""}`}
                  onClick={() => onChangeZDatum("top")}
                >
                  {t("params.datum.top")}
                </button>
                <button
                  type="button"
                  className={`sh-tab ${zDatumAnchor === "bottom" ? "active" : ""}`}
                  onClick={() => onChangeZDatum("bottom")}
                >
                  {t("params.datum.bottom")}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="sidebar-scroll-body">
          {/* Visual 2x2 Graphical Operation Type Cards */}
          <div className="cam-section-title">{t("cam.sidebar.addOp")}</div>
          <OperationAddGrid onAdd={onAddOp} />

          <div className="section-divider" />

          <div className="cam-stack-header">
            <div className="cam-section-title" style={{ marginBottom: 0 }}>
              {t("cam.sidebar.opStack")}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                type="button"
                className="sh-btn ghost cam-merge-btn"
                disabled={project.operations.length === 0}
                title={t("cam.op.optimizeTip")}
                onClick={onOptimizeOrder}
              >
                <span>{t("cam.op.optimize")}</span>
              </button>
              <button
                type="button"
                className="sh-btn ghost cam-merge-btn"
                disabled={mergeTargetIds.length < 2}
                title={t("cam.op.mergeTip")}
                onClick={() => onMergeOps(mergeTargetIds)}
              >
                <Merge size={12} />
                <span>
                  {t("cam.op.merge")}
                  {validChecked.length >= 2 ? ` (${validChecked.length})` : ""}
                </span>
              </button>
            </div>
          </div>

          {/* Preview Scope Switcher: All | Checked Only | Single Solo */}
          <div className="sh-tabs cam-scope-bar">
            <button
              type="button"
              className={`sh-tab ${previewScope === "all" ? "active" : ""}`}
              onClick={() => onChangePreviewScope("all")}
            >
              {t("cam.previewScope.all")}
            </button>
            <button
              type="button"
              className={`sh-tab ${previewScope === "checked" ? "active" : ""}`}
              onClick={() => onChangePreviewScope("checked")}
            >
              {t("cam.previewScope.checked")}
              {validChecked.length > 0 ? ` (${validChecked.length})` : ""}
            </button>
            <button
              type="button"
              className={`sh-tab ${previewScope === "single" ? "active" : ""}`}
              onClick={() => onChangePreviewScope("single")}
            >
              {t("cam.previewScope.single")}
            </button>
          </div>

          <div className="cam-op-list">
            {project.operations.length === 0 ? (
              <div className="cam-empty-hint">{t("cam.ops.empty")}</div>
            ) : (
            project.operations.map((op, idx) => {
              const isSel = selectedOpId === op.id;
              const isChecked = validChecked.includes(op.id);
              const layer = project.layers.find((l) => l.id === op.layer_id);
              const layerVisible = layer ? layer.visible : true;
              return (
                <div
                  key={op.id}
                  className={`cam-op-item ${isSel ? "selected" : ""} ${
                    op.enabled && layerVisible ? "" : "disabled"
                  }`}
                  style={{
                    borderLeft: `3px solid ${layer?.color ?? "#0ea5e9"}`,
                  }}
                  onClick={() => onSelectOp(op.id)}
                >
                  <input
                    type="checkbox"
                    className="cam-op-check"
                    checked={isChecked}
                    title={t("cam.op.selectMergeTip")}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => onToggleCheckedOp(op.id)}
                  />
                  <div className="cam-op-glyph-mini">
                    <OperationGlyph kind={op.kind} size={22} />
                  </div>
                  <div className="cam-op-meta">
                    <span className="cam-op-name">
                      <span className="cam-op-seq">#{idx + 1}</span> {op.name}
                    </span>
                    <span className="cam-op-sub">
                      {t(`cam.op.${op.kind === "relief_raster" ? "relief" : op.kind}`)} · D
                      {op.tool.diameter} · Z-{op.cut_depth}
                    </span>
                  </div>
                  <div className="cam-op-actions">
                    <button
                      type="button"
                      className="cam-op-icon-btn"
                      title={t("cam.previewScope.soloTip")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSoloPreviewOp(op.id);
                      }}
                    >
                      <Play size={11} />
                    </button>
                    <button
                      type="button"
                      className="cam-op-icon-btn"
                      title={t("cam.op.duplicate")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateOp(op.id);
                      }}
                    >
                      <Copy size={11} />
                    </button>
                    <button
                      type="button"
                      className="cam-op-icon-btn"
                      title={op.enabled ? t("cam.op.disable") : t("cam.op.enable")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateOp(op.id, (cur) => ({ ...cur, enabled: !cur.enabled }));
                      }}
                    >
                      {op.enabled ? <Eye size={12} /> : <EyeOff size={12} />}
                    </button>
                    <button
                      type="button"
                      className="cam-op-icon-btn"
                      disabled={idx === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveOpOrder(op.id, -1);
                      }}
                    >
                      <ArrowUp size={11} />
                    </button>
                    <button
                      type="button"
                      className="cam-op-icon-btn"
                      disabled={idx === project.operations.length - 1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMoveOpOrder(op.id, 1);
                      }}
                    >
                      <ArrowDown size={11} />
                    </button>
                    <button
                      type="button"
                      className="cam-op-icon-btn danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteOp(op.id);
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              );
            })
            )}
          </div>
        </div>
      )}

      <footer className="sidebar-statusbar">
        <div className="sb-status-left">
          <span className="sb-dot" />
          {lastResult ? (
            <span>
              {(lastResult.stats.cut_length_mm / 1000).toFixed(1)}m ·{" "}
              {lastResult.generation_time_ms.toFixed(0)}ms
            </span>
          ) : (
            <span>
              <Grid size={11} style={{ marginRight: 4, verticalAlign: "-1px" }} />
              {t("cam.status.ready")}
            </span>
          )}
        </div>
        {lastResult && (
          <span className="sb-status-right">
            {t("status.lines", {
              count: lastResult.stats.total_lines.toLocaleString(),
            })}
          </span>
        )}
      </footer>
    </aside>
  );
};
