import React from "react";
import {
  CamOperation,
  CutDirection,
  EntryMode,
  EntryPosition,
  OperationKind,
  ProfileSide,
  ReliefDirection,
} from "../../cam/types";
import { useI18n } from "../../i18n/I18nContext";

export type CamParamHintKey =
  | "none"
  | "profile_side"
  | "cut_direction"
  | "entry_mode"
  | "entry_position"
  | "cut_depth"
  | "stepdown"
  | "stepover"
  | "tabs"
  | "safe_z"
  | "diameter"
  | "relief_dir";

/** Crisp graphical CNC schematic icon for an operation kind */
export const OperationGlyph: React.FC<{
  kind: OperationKind;
  size?: number;
}> = ({ kind, size = 30 }) => {
  if (kind === "profile") {
    return (
      <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <rect
          x="10"
          y="10"
          width="16"
          height="16"
          rx="3"
          fill="currentColor"
          fillOpacity="0.14"
          stroke="currentColor"
          strokeOpacity="0.65"
          strokeWidth="1.4"
        />
        <rect
          x="5.5"
          y="5.5"
          width="25"
          height="25"
          rx="5.5"
          stroke="#0ea5e9"
          strokeWidth="1.6"
          strokeDasharray="3.2 2.2"
        />
        <circle cx="30.5" cy="14" r="2.6" fill="#0ea5e9" />
      </svg>
    );
  }
  if (kind === "pocket") {
    return (
      <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
        <rect
          x="5"
          y="6"
          width="26"
          height="24"
          rx="4"
          fill="#0ea5e9"
          fillOpacity="0.10"
          stroke="currentColor"
          strokeOpacity="0.6"
          strokeWidth="1.4"
        />
        <rect x="8.5" y="9.5" width="19" height="17" rx="2.5" stroke="#0ea5e9" strokeWidth="1.35" />
        <rect x="12" y="13" width="12" height="10" rx="1.6" stroke="#0ea5e9" strokeWidth="1.35" strokeOpacity="0.82" />
        <line x1="15.5" y1="18" x2="20.5" y2="18" stroke="#0ea5e9" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === "drill") {
    return (
      <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
        {[
          [11.5, 11.5],
          [24.5, 11.5],
          [11.5, 24.5],
          [24.5, 24.5],
        ].map(([cx, cy], idx) => (
          <g key={idx}>
            <circle
              cx={cx}
              cy={cy}
              r="3.8"
              fill="#0ea5e9"
              fillOpacity="0.2"
              stroke="#0ea5e9"
              strokeWidth="1.4"
            />
            <circle cx={cx} cy={cy} r="1.1" fill="currentColor" fillOpacity="0.8" />
          </g>
        ))}
        <path
          d="M11.5 11.5 L24.5 11.5 L24.5 24.5 L11.5 24.5"
          stroke="#f59e0b"
          strokeWidth="1"
          strokeDasharray="2 2"
          strokeOpacity="0.7"
        />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path
        d="M4 25 C10 25, 11 11, 18 11 C25 11, 26 25, 32 25"
        stroke="#0ea5e9"
        strokeWidth="1.6"
        fill="#0ea5e9"
        fillOpacity="0.14"
      />
      <path
        d="M4 20 C10 20, 12 14, 18 14 C24 14, 26 20, 32 20"
        stroke="#0ea5e9"
        strokeWidth="1.2"
        strokeOpacity="0.75"
      />
      <path
        d="M4 15.5 C11 15.5, 13 17.5, 18 17.5 C23 17.5, 25 15.5, 32 15.5"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.1"
        strokeDasharray="2.2 1.8"
      />
      <line x1="4" y1="28" x2="32" y2="28" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
    </svg>
  );
};

/** Mini visual icon for Outside / Inside / On-Line contour buttons */
export const ProfileSideGlyph: React.FC<{ side: ProfileSide }> = ({ side }) => (
  <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <rect
      x="5"
      y="5"
      width="8"
      height="8"
      rx="1.5"
      fill="currentColor"
      fillOpacity="0.18"
      stroke="currentColor"
      strokeOpacity="0.75"
      strokeWidth="1.2"
    />
    {side === "outside" && (
      <rect x="2" y="2" width="14" height="14" rx="3" stroke="#0ea5e9" strokeWidth="1.4" strokeDasharray="2.2 1.4" />
    )}
    {side === "inside" && (
      <rect x="7" y="7" width="4" height="4" rx="0.8" stroke="#0ea5e9" strokeWidth="1.4" />
    )}
    {side === "on_line" && (
      <rect x="5" y="5" width="8" height="8" rx="1.5" stroke="#0ea5e9" strokeWidth="1.6" strokeDasharray="2.2 1.4" />
    )}
  </svg>
);

/** Mini visual icon for Clockwise (CW) / Counter-Clockwise (CCW) direction buttons */
export const CutDirectionGlyph: React.FC<{ dir: CutDirection }> = ({ dir }) => (
  <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    {dir === "cw" ? (
      <>
        <path
          d="M14 9 A5 5 0 1 1 11.5 4.6"
          stroke="#0ea5e9"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M11.8 2.2 L12.3 5.2 L9.3 5.3"
          stroke="#0ea5e9"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    ) : (
      <>
        <path
          d="M4 9 A5 5 0 1 0 6.5 4.6"
          stroke="#0ea5e9"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M6.2 2.2 L5.7 5.2 L8.7 5.3"
          stroke="#0ea5e9"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    )}
  </svg>
);

/** Mini visual icon for Plunge / Ramp / Spiral entry buttons */
export const EntryModeGlyph: React.FC<{ mode: EntryMode }> = ({ mode }) => (
  <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
    <line x1="2" y1="14" x2="16" y2="14" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
    {mode === "plunge" && (
      <>
        <line x1="9" y1="3" x2="9" y2="13" stroke="#10b981" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M6.5 10.5 L9 13 L11.5 10.5" stroke="#10b981" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </>
    )}
    {mode === "ramp" && (
      <>
        <path d="M3 4 L13 13 L16 13" stroke="#10b981" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="13" cy="13" r="1.4" fill="#10b981" />
      </>
    )}
    {mode === "spiral" && (
      <path
        d="M5 4 C13 4, 13 7, 5 7 C13 7, 13 10, 5 10 C13 10, 13 13, 9 13"
        stroke="#10b981"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    )}
  </svg>
);

/** 2x2 Visual Operation Add Cards */
export const OperationAddGrid: React.FC<{
  onAdd: (kind: OperationKind) => void;
}> = ({ onAdd }) => {
  const { t } = useI18n();
  const items: { kind: OperationKind; title: string; desc: string }[] = [
    { kind: "profile", title: t("cam.op.profile"), desc: t("cam.op.profileDesc") },
    { kind: "pocket", title: t("cam.op.pocket"), desc: t("cam.op.pocketDesc") },
    { kind: "drill", title: t("cam.op.drill"), desc: t("cam.op.drillDesc") },
    { kind: "relief_raster", title: t("cam.op.relief"), desc: t("cam.op.reliefDesc") },
  ];

  return (
    <div className="cam-visual-add-grid">
      {items.map((item) => (
        <button
          key={item.kind}
          type="button"
          className="cam-visual-op-card"
          onClick={() => onAdd(item.kind)}
          title={`${item.title} — ${item.desc}`}
        >
          <div className="cam-visual-op-glyph">
            <OperationGlyph kind={item.kind} size={28} />
          </div>
          <div className="cam-visual-op-text">
            <span className="cam-visual-op-title">+ {item.title}</span>
            <span className="cam-visual-op-desc">{item.desc}</span>
          </div>
        </button>
      ))}
    </div>
  );
};

function getEntryDotCoords(
  rect: { x: number; y: number; w: number; h: number },
  pos: EntryPosition
): [number, number] {
  switch (pos) {
    case "top_left":
      return [rect.x, rect.y];
    case "top_mid":
      return [rect.x + rect.w * 0.5, rect.y];
    case "top_right":
      return [rect.x + rect.w, rect.y];
    case "mid_left":
      return [rect.x, rect.y + rect.h * 0.5];
    case "center":
      return [rect.x + rect.w * 0.5, rect.y + rect.h * 0.5];
    case "mid_right":
      return [rect.x + rect.w, rect.y + rect.h * 0.5];
    case "bottom_mid":
      return [rect.x + rect.w * 0.5, rect.y + rect.h];
    case "bottom_right":
      return [rect.x + rect.w, rect.y + rect.h];
    case "bottom_left":
    default:
      return [rect.x, rect.y + rect.h];
  }
}

/** Interactive 9-point visual workpiece entry position preview map */
export const EntryPositionPicker: React.FC<{
  value: EntryPosition;
  onChange: (pos: EntryPosition) => void;
}> = ({ value, onChange }) => {
  const { t } = useI18n();
  const points: { id: EntryPosition; label: string; x: number; y: number }[] = [
    { id: "top_left", label: t("cam.entry.tl"), x: 22, y: 16 },
    { id: "top_mid", label: t("cam.entry.tm"), x: 76, y: 16 },
    { id: "top_right", label: t("cam.entry.tr"), x: 130, y: 16 },
    { id: "mid_left", label: t("cam.entry.ml"), x: 22, y: 44 },
    { id: "center", label: t("cam.entry.center"), x: 76, y: 44 },
    { id: "mid_right", label: t("cam.entry.mr"), x: 130, y: 44 },
    { id: "bottom_left", label: t("cam.entry.bl"), x: 22, y: 72 },
    { id: "bottom_mid", label: t("cam.entry.bm"), x: 76, y: 72 },
    { id: "bottom_right", label: t("cam.entry.br"), x: 130, y: 72 },
  ];

  const activePoint = points.find((p) => p.id === value) ?? points[6];

  return (
    <div className="cam-entry-map-card">
      <svg
        width="152"
        height="88"
        viewBox="0 0 152 88"
        fill="none"
        className="cam-entry-map-svg"
      >
        {/* Workpiece outline */}
        <rect
          x="22"
          y="16"
          width="108"
          height="56"
          rx="6"
          fill="#0ea5e9"
          fillOpacity="0.08"
          stroke="#0ea5e9"
          strokeOpacity="0.65"
          strokeWidth="1.4"
          strokeDasharray="4 2.5"
        />
        {/* Crosshair center guides */}
        <line x1="76" y1="16" x2="76" y2="72" stroke="currentColor" strokeOpacity="0.14" strokeWidth="1" />
        <line x1="22" y1="44" x2="130" y2="44" stroke="currentColor" strokeOpacity="0.14" strokeWidth="1" />

        {/* 9 Interactive Entry Dots */}
        {points.map((pt) => {
          const isSel = pt.id === value;
          return (
            <g
              key={pt.id}
              className="cam-entry-dot-group"
              onClick={() => onChange(pt.id)}
              style={{ cursor: "pointer" }}
            >
              <title>{pt.label}</title>
              {/* Invisible generous hit target */}
              <circle cx={pt.x} cy={pt.y} r="11" fill="transparent" />
              {isSel && (
                <circle cx={pt.x} cy={pt.y} r="8.5" fill="#10b981" fillOpacity="0.26" />
              )}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={isSel ? "4.6" : "3.4"}
                fill={isSel ? "#10b981" : "var(--background)"}
                stroke={isSel ? "#ffffff" : "currentColor"}
                strokeOpacity={isSel ? 1 : 0.5}
                strokeWidth={isSel ? "1.6" : "1.3"}
              />
            </g>
          );
        })}
      </svg>
      <div className="cam-entry-map-footer">
        <span className="cam-entry-map-badge">
          <span className="cam-caption-dot active" />
          {activePoint.label}
        </span>
        <span className="cam-entry-map-tip">{t("cam.entry.pickTip")}</span>
      </div>
    </div>
  );
};

/**
 * Unified Dual-View Live Parameter & Entry Schematic:
 * Left: Top XY view (contour offset + entry point S + tabs + stepover)
 * Right: Side XZ cross-section (Safe Z + Plunge/Ramp/Spiral entry trajectory + Z passes + total cut depth)
 * Dynamically highlights whichever parameter the user hovers or edits!
 */
export const OperationSchematicBanner: React.FC<{
  op: CamOperation;
  activeParam?: CamParamHintKey;
}> = ({ op, activeParam = "none" }) => {
  const { t } = useI18n();

  const hl = (key: CamParamHintKey) => activeParam === key;
  const passCount = Math.min(
    4,
    Math.max(1, Math.ceil(op.cut_depth / Math.max(op.stepdown, 0.1)))
  );

  // Compute top-view path rectangle for Profile
  const profPath =
    op.profile_side === "outside"
      ? { x: 16, y: 12, w: 72, h: 48, rx: 7 }
      : op.profile_side === "inside"
      ? { x: 32, y: 24, w: 40, h: 24, rx: 3 }
      : { x: 24, y: 18, w: 56, h: 36, rx: 5 };

  const [entryX, entryY] = getEntryDotCoords(
    op.kind === "profile" ? profPath : { x: 20, y: 16, w: 64, h: 40 },
    op.entry_position ?? "bottom_left"
  );

  const renderTopView = () => (
    <svg width="104" height="72" viewBox="0 0 104 72" fill="none">
      {/* Subtle label */}
      <text x="5" y="9" fill="currentColor" fillOpacity="0.45" fontSize="7.5" fontWeight="600">
        XY
      </text>

      {op.kind === "profile" && (
        <>
          {/* Part contour */}
          <rect
            x="24"
            y="18"
            width="56"
            height="36"
            rx="5"
            fill="currentColor"
            fillOpacity="0.12"
            stroke="currentColor"
            strokeOpacity="0.72"
            strokeWidth="1.4"
          />
          {/* Toolpath contour */}
          <rect
            x={profPath.x}
            y={profPath.y}
            width={profPath.w}
            height={profPath.h}
            rx={profPath.rx}
            stroke={hl("profile_side") ? "#38bdf8" : "#0ea5e9"}
            strokeWidth={hl("profile_side") ? "2.2" : "1.5"}
            strokeDasharray="3.8 2.2"
          />
          {/* Offset dimension indicator when profile_side or diameter is hovered */}
          {(hl("profile_side") || hl("diameter")) && (
            <g>
              <circle
                cx={profPath.x + profPath.w}
                cy={profPath.y + profPath.h * 0.5}
                r="5"
                fill="#0ea5e9"
                fillOpacity="0.28"
                stroke="#38bdf8"
                strokeWidth="1.3"
              />
              <circle
                cx={profPath.x + profPath.w}
                cy={profPath.y + profPath.h * 0.5}
                r="1.8"
                fill="#38bdf8"
              />
            </g>
          )}
          {/* Holding tabs */}
          {(op.tab_count > 0 || hl("tabs")) && (
            <g>
              <rect
                x="47"
                y={profPath.y - 2}
                width="10"
                height="4.5"
                rx="1"
                fill="#f59e0b"
                stroke={hl("tabs") ? "#fef08a" : "none"}
                strokeWidth="1"
              />
              <rect
                x="47"
                y={profPath.y + profPath.h - 2.5}
                width="10"
                height="4.5"
                rx="1"
                fill="#f59e0b"
                stroke={hl("tabs") ? "#fef08a" : "none"}
                strokeWidth="1"
              />
            </g>
          )}
        </>
      )}

      {op.kind === "pocket" && (
        <>
          <rect
            x="14"
            y="13"
            width="76"
            height="46"
            rx="5"
            fill="#0ea5e9"
            fillOpacity="0.09"
            stroke="currentColor"
            strokeOpacity="0.65"
            strokeWidth="1.3"
          />
          <rect
            x="21"
            y="19"
            width="62"
            height="34"
            rx="3.5"
            stroke={hl("stepover") ? "#38bdf8" : "#0ea5e9"}
            strokeWidth={hl("stepover") ? "1.8" : "1.25"}
          />
          <rect
            x="28"
            y="25"
            width="48"
            height="22"
            rx="2.5"
            stroke={hl("stepover") ? "#38bdf8" : "#0ea5e9"}
            strokeWidth={hl("stepover") ? "1.8" : "1.25"}
            strokeOpacity="0.85"
          />
          <rect
            x="35"
            y="31"
            width="34"
            height="10"
            rx="1.5"
            stroke="#0ea5e9"
            strokeWidth="1.25"
            strokeOpacity="0.7"
          />
        </>
      )}

      {op.kind === "drill" && (
        <>
          {[
            [28, 22],
            [76, 22],
            [28, 52],
            [76, 52],
          ].map(([hx, hy], idx) => (
            <g key={idx}>
              <circle
                cx={hx}
                cy={hy}
                r={hl("diameter") ? 7 : 5.5}
                fill="#0ea5e9"
                fillOpacity="0.22"
                stroke="#0ea5e9"
                strokeWidth="1.4"
              />
              <circle cx={hx} cy={hy} r="1.4" fill="#10b981" />
            </g>
          ))}
          <path
            d="M28 22 L76 22 L76 52 L28 52"
            stroke="#f59e0b"
            strokeWidth="1"
            strokeDasharray="2.5 2"
          />
        </>
      )}

      {op.kind === "relief_raster" && (
        <>
          <rect
            x="14"
            y="14"
            width="76"
            height="44"
            rx="4"
            fill="#0ea5e9"
            fillOpacity="0.1"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1.2"
          />
          {(op.relief_direction === "horizontal_x" || op.relief_direction === "cross") &&
            [22, 30, 38, 46, 52].map((y) => (
              <line
                key={`rx${y}`}
                x1="18"
                y1={y}
                x2="86"
                y2={y}
                stroke={hl("relief_dir") || hl("stepover") ? "#38bdf8" : "#0ea5e9"}
                strokeWidth={hl("relief_dir") || hl("stepover") ? "1.6" : "1.1"}
              />
            ))}
          {(op.relief_direction === "vertical_y" || op.relief_direction === "cross") &&
            [24, 38, 52, 66, 80].map((x) => (
              <line
                key={`ry${x}`}
                x1={x}
                y1="17"
                x2={x}
                y2="55"
                stroke="#f59e0b"
                strokeWidth={hl("relief_dir") ? "1.5" : "1.1"}
                strokeOpacity="0.8"
              />
            ))}
        </>
      )}

      {/* Entry Position Marker (Green S dot) + CW/CCW Direction Arrowheads */}
      {(op.kind === "profile" || op.kind === "pocket") && (
        <g>
          {/* Direction arrows on top & bottom edges of XY path */}
          {(() => {
            const isCw = (op.cut_direction ?? "cw") === "cw";
            const box = op.kind === "profile" ? profPath : { x: 21, y: 19, w: 62, h: 34 };
            const mx = box.x + box.w * 0.5;
            const col = hl("cut_direction") ? "#f59e0b" : "#38bdf8";
            // Top edge: CW goes right (→), CCW goes left (←)
            // Bottom edge: CW goes left (←), CCW goes right (→)
            const topPts = isCw
              ? `${mx - 3},${box.y - 3.2} ${mx + 3.5},${box.y} ${mx - 3},${box.y + 3.2}`
              : `${mx + 3},${box.y - 3.2} ${mx - 3.5},${box.y} ${mx + 3},${box.y + 3.2}`;
            const botY = box.y + box.h;
            const botPts = isCw
              ? `${mx + 3},${botY - 3.2} ${mx - 3.5},${botY} ${mx + 3},${botY + 3.2}`
              : `${mx - 3},${botY - 3.2} ${mx + 3.5},${botY} ${mx - 3},${botY + 3.2}`;
            return (
              <>
                <polygon points={topPts} fill={col} />
                <polygon points={botPts} fill={col} />
              </>
            );
          })()}
          <circle
            cx={entryX}
            cy={entryY}
            r={hl("entry_position") || hl("entry_mode") ? 6.2 : 4.2}
            fill="#10b981"
            fillOpacity="0.28"
          />
          <circle
            cx={entryX}
            cy={entryY}
            r="3"
            fill="#10b981"
            stroke="#ffffff"
            strokeWidth="1"
          />
        </g>
      )}
    </svg>
  );

  const renderSideEntryView = () => {
    const stockTopY = 26;
    const stockBotY = 62;
    const cutBotY = stockTopY + 26;
    const safeY = 12;

    return (
      <svg width="114" height="72" viewBox="0 0 114 72" fill="none">
        <text x="5" y="9" fill="currentColor" fillOpacity="0.45" fontSize="7.5" fontWeight="600">
          XZ {t("cam.schematic.entryLabel")}
        </text>

        {/* Safe Z clearance plane */}
        <line
          x1="10"
          y1={safeY}
          x2="104"
          y2={safeY}
          stroke={hl("safe_z") ? "#f87171" : "#ef4444"}
          strokeWidth={hl("safe_z") ? "1.8" : "1"}
          strokeDasharray="3 2"
          strokeOpacity={hl("safe_z") ? "1" : "0.6"}
        />

        {/* Stock slab */}
        <rect
          x="12"
          y={stockTopY}
          width="90"
          height={stockBotY - stockTopY}
          rx="2"
          fill="currentColor"
          fillOpacity="0.11"
          stroke="currentColor"
          strokeOpacity="0.55"
          strokeWidth="1.2"
        />

        {/* Carved pocket / trench */}
        <rect
          x="26"
          y={stockTopY}
          width="62"
          height={cutBotY - stockTopY}
          fill="#0ea5e9"
          fillOpacity="0.14"
        />

        {/* Z stepdown pass layers */}
        {Array.from({ length: passCount }).map((_, idx) => {
          const py = stockTopY + ((idx + 1) / passCount) * (cutBotY - stockTopY);
          return (
            <line
              key={idx}
              x1="28"
              y1={py}
              x2="86"
              y2={py}
              stroke={hl("stepdown") ? "#38bdf8" : "#0ea5e9"}
              strokeWidth={hl("stepdown") ? "1.7" : "1"}
              strokeOpacity={hl("stepdown") ? "1" : "0.65"}
            />
          );
        })}

        {/* Holding tab bridge at bottom */}
        {op.kind === "profile" && (op.tab_count > 0 || hl("tabs")) && (
          <rect
            x="51"
            y={cutBotY - 6}
            width="14"
            height="6"
            rx="1"
            fill="#f59e0b"
            fillOpacity={hl("tabs") ? "0.95" : "0.75"}
          />
        )}

        {/* Entry Trajectory (Plunge / Ramp / Spiral) */}
        {op.entry_mode === "ramp" ? (
          <g>
            <path
              d={`M28 ${safeY} L28 ${stockTopY} L50 ${cutBotY}`}
              stroke="#10b981"
              strokeWidth={hl("entry_mode") ? "2.4" : "1.7"}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="50" cy={cutBotY} r="2.3" fill="#10b981" />
          </g>
        ) : op.entry_mode === "spiral" ? (
          <g>
            <path
              d={`M34 ${safeY} L34 ${stockTopY} C46 ${stockTopY + 3}, 26 ${stockTopY + 9}, 38 ${stockTopY + 13} C46 ${stockTopY + 16}, 26 ${stockTopY + 21}, 36 ${cutBotY}`}
              stroke="#10b981"
              strokeWidth={hl("entry_mode") ? "2.3" : "1.6"}
              strokeLinecap="round"
            />
            <circle cx="36" cy={cutBotY} r="2.2" fill="#10b981" />
          </g>
        ) : (
          <g>
            <line
              x1="34"
              y1={safeY}
              x2="34"
              y2={cutBotY}
              stroke="#10b981"
              strokeWidth={hl("entry_mode") ? "2.4" : "1.7"}
              strokeLinecap="round"
            />
            <path
              d={`M30.5 ${cutBotY - 4.5} L34 ${cutBotY} L37.5 ${cutBotY - 4.5}`}
              stroke="#10b981"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        )}

        {/* Total Cut Depth Dimension Arrow */}
        <g opacity={hl("cut_depth") ? 1 : 0.65}>
          <line
            x1="95"
            y1={stockTopY}
            x2="95"
            y2={cutBotY}
            stroke={hl("cut_depth") ? "#f59e0b" : "currentColor"}
            strokeWidth={hl("cut_depth") ? "1.8" : "1"}
          />
          <line x1="92" y1={stockTopY} x2="98" y2={stockTopY} stroke={hl("cut_depth") ? "#f59e0b" : "currentColor"} strokeWidth="1" />
          <line x1="92" y1={cutBotY} x2="98" y2={cutBotY} stroke={hl("cut_depth") ? "#f59e0b" : "currentColor"} strokeWidth="1" />
        </g>
      </svg>
    );
  };

  const getActiveCaption = (): string => {
    if (activeParam === "profile_side") return t(`cam.schematic.profile.${op.profile_side}`);
    if (activeParam === "cut_direction") return t(`cam.schematic.dir.${op.cut_direction ?? "cw"}`);
    if (activeParam === "entry_mode") return t(`cam.schematic.entry.${op.entry_mode ?? "plunge"}`);
    if (activeParam === "entry_position") return t("cam.schematic.hint.entryPos");
    if (activeParam === "cut_depth") return t("cam.schematic.hint.cutDepth", { z: op.cut_depth });
    if (activeParam === "stepdown") return t("cam.schematic.hint.stepdown", { d: op.stepdown, n: passCount });
    if (activeParam === "stepover") return t("cam.schematic.hint.stepover", { pct: op.stepover_pct });
    if (activeParam === "tabs") return t("cam.schematic.hint.tabs");
    if (activeParam === "safe_z") return t("cam.schematic.hint.safeZ", { z: op.safe_z });
    if (activeParam === "diameter") return t("cam.schematic.hint.diameter", { d: op.tool.diameter });
    if (activeParam === "relief_dir") return t("cam.schematic.relief");
    if (op.kind === "profile") return t(`cam.schematic.profile.${op.profile_side}`);
    if (op.kind === "pocket") return t("cam.schematic.pocket");
    if (op.kind === "drill") return t("cam.schematic.drill");
    return t("cam.schematic.relief");
  };

  return (
    <div className="cam-live-preview-card">
      <div className="cam-live-preview-svgs">
        <div className="cam-live-svg-box">{renderTopView()}</div>
        <div className="cam-live-svg-box">{renderSideEntryView()}</div>
      </div>
      <div className="cam-live-preview-caption">
        <span className={`cam-caption-dot ${activeParam !== "none" ? "active" : ""}`} />
        <span className="cam-caption-text">{getActiveCaption()}</span>
      </div>
    </div>
  );
};
