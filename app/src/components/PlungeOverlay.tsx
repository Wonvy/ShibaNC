import React, { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PlungePoint } from "../gpu/plungePoints";
import { PaneDescriptor } from "./MultiViewOverlay";
import { useI18n } from "../i18n/I18nContext";

interface ProjectedPt {
  x: number;
  y: number;
  visible: boolean;
}

interface PlungeOverlayProps {
  plunges: PlungePoint[];
  activeSegments: number;
  activePlungeIndex: number | null;
  panes: PaneDescriptor[];
  projectInPane: (pane: PaneDescriptor, pt: [number, number, number]) => ProjectedPt;
  onSelectPlunge: (plunge: PlungePoint) => void;
  showNavBar?: boolean;
  /** When true, displays crisp circular sequence numbers (1 -> 2 -> 3) & jump arrows, collapsing same-XY Z passes */
  showSequenceNumbers?: boolean;
  darkMode: boolean;
}

const MAX_RENDERED_MARKERS = 400;
const MAX_SEQUENCE_BUBBLES = 120;

export const PlungeOverlay: React.FC<PlungeOverlayProps> = ({
  plunges,
  activeSegments,
  activePlungeIndex,
  panes,
  projectInPane,
  onSelectPlunge,
  showNavBar = true,
  showSequenceNumbers = false,
  darkMode,
}) => {
  const { t } = useI18n();
  const [hovered, setHovered] = useState<{
    plunge: PlungePoint;
    x: number;
    y: number;
  } | null>(null);

  // Filter plunges visible up to the current playback scrubber position
  const visiblePlunges = useMemo(() => {
    if (plunges.length === 0 || activeSegments <= 0) return [];
    // Binary search for last plunge with startSegmentIndex < activeSegments
    let lo = 0;
    let hi = plunges.length - 1;
    let lastValid = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (plunges[mid].startSegmentIndex < activeSegments) {
        lastValid = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return lastValid >= 0 ? plunges.slice(0, lastValid + 1) : [];
  }, [plunges, activeSegments]);

  // Cap SVG marker density for ultra-dense drilling/V-carve files while keeping active plunge visible
  const { renderedPlunges, isCapped } = useMemo(() => {
    if (visiblePlunges.length <= MAX_RENDERED_MARKERS) {
      return { renderedPlunges: visiblePlunges, isCapped: false };
    }
    const stride = Math.ceil(visiblePlunges.length / MAX_RENDERED_MARKERS);
    const sampled: PlungePoint[] = [];
    let hasActive = false;
    for (let i = 0; i < visiblePlunges.length; i += stride) {
      const p = visiblePlunges[i];
      if (p.index === activePlungeIndex) hasActive = true;
      sampled.push(p);
    }
    if (activePlungeIndex !== null && !hasActive) {
      const activePt = visiblePlunges.find((p) => p.index === activePlungeIndex);
      if (activePt) sampled.push(activePt);
    }
    return { renderedPlunges: sampled, isCapped: true };
  }, [visiblePlunges, activePlungeIndex]);

  // Collapse consecutive same-XY Z-stepdown plunges into distinct machining steps for clean 1 -> 2 -> 3 sequence display
  const distinctSequence = useMemo(() => {
    if (!showSequenceNumbers) return [];
    const steps: { seqNum: number; plunge: PlungePoint }[] = [];
    for (const p of visiblePlunges) {
      const prev = steps[steps.length - 1]?.plunge;
      if (
        prev &&
        Math.hypot(p.bottom[0] - prev.bottom[0], p.bottom[1] - prev.bottom[1]) < 0.6
      ) {
        continue;
      }
      steps.push({ seqNum: steps.length + 1, plunge: p });
    }
    if (steps.length <= MAX_SEQUENCE_BUBBLES) return steps;
    const stride = Math.ceil(steps.length / MAX_SEQUENCE_BUBBLES);
    return steps.filter(
      (_, idx) => idx === 0 || idx === steps.length - 1 || idx % stride === 0
    );
  }, [showSequenceNumbers, visiblePlunges]);

  const showLabels = renderedPlunges.length <= 40;
  const strokeHalo = darkMode ? "rgba(9, 9, 11, 0.88)" : "rgba(255, 255, 255, 0.94)";

  const handleStep = (delta: number) => {
    if (plunges.length === 0) return;
    let nextZeroIdx: number;
    if (activePlungeIndex === null) {
      nextZeroIdx = delta > 0 ? 0 : plunges.length - 1;
    } else {
      const curZero = activePlungeIndex - 1;
      nextZeroIdx = (curZero + delta + plunges.length) % plunges.length;
    }
    onSelectPlunge(plunges[nextZeroIdx]);
  };

  const kindLabel = (kind: PlungePoint["kind"]) => {
    if (kind === "vertical") return t("plunge.kind.vertical");
    if (kind === "ramp") return t("plunge.kind.ramp");
    return t("plunge.kind.entry");
  };

  return (
    <div className="plunge-layer">
      <svg className="plunge-svg" width="100%" height="100%">
        {panes.map((pane) => {
          // Sequence Mode: crisp numbered circular badges (1 -> 2 -> 3) + dashed jump arrows
          if (showSequenceNumbers) {
            const seqProjected = distinctSequence.map(({ seqNum, plunge }) => {
              const anchor = plunge.kind === "ramp" ? plunge.top : plunge.bottom;
              return { seqNum, pt: plunge, sAnchor: projectInPane(pane, anchor) };
            });

            // Screen-space de-cluttering so dense bubbles don't overlap into a blob
            const placed: { x: number; y: number }[] = [];
            return (
              <g key={pane.paneId}>
                {/* Dashed jump arrows connecting consecutive steps (1 -> 2 -> 3) */}
                {seqProjected.slice(0, -1).map((cur, idx) => {
                  const next = seqProjected[idx + 1];
                  if (!cur.sAnchor.visible || !next.sAnchor.visible) return null;
                  const dx = next.sAnchor.x - cur.sAnchor.x;
                  const dy = next.sAnchor.y - cur.sAnchor.y;
                  if (Math.hypot(dx, dy) < 16) return null;
                  const mx = (cur.sAnchor.x + next.sAnchor.x) * 0.5;
                  const my = (cur.sAnchor.y + next.sAnchor.y) * 0.5;
                  const angDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
                  return (
                    <g key={`seq-jump-${pane.paneId}-${cur.seqNum}`} style={{ pointerEvents: "none" }}>
                      <line
                        x1={cur.sAnchor.x}
                        y1={cur.sAnchor.y}
                        x2={next.sAnchor.x}
                        y2={next.sAnchor.y}
                        stroke="#f59e0b"
                        strokeOpacity="0.68"
                        strokeWidth="1.4"
                        strokeDasharray="4 3"
                      />
                      <polygon
                        points="5,0 -3.5,-3 -1.8,0 -3.5,3"
                        fill="#f59e0b"
                        fillOpacity="0.92"
                        transform={`translate(${mx}, ${my}) rotate(${angDeg})`}
                      />
                    </g>
                  );
                })}

                {/* Circular Numbered Sequence Badges (1, 2, 3...) */}
                {seqProjected.map(({ seqNum, pt, sAnchor }, idx) => {
                  if (!sAnchor.visible) return null;
                  const isActive = activePlungeIndex === pt.index;
                  const isHov = hovered?.plunge.index === pt.index;
                  const isFirst = seqNum === 1;
                  const isLast = idx === seqProjected.length - 1;

                  if (!isFirst && !isLast && !isActive && !isHov) {
                    const tooClose = placed.some(
                      (p) => Math.hypot(p.x - sAnchor.x, p.y - sAnchor.y) < 18
                    );
                    if (tooClose) return null;
                  }
                  placed.push({ x: sAnchor.x, y: sAnchor.y });

                  const text = String(seqNum);
                  const r = isActive || isHov ? 11 : text.length >= 3 ? 10.5 : text.length === 2 ? 9.5 : 8.5;
                  const fill = isActive
                    ? "#f59e0b"
                    : isFirst
                    ? "#10b981"
                    : "#0ea5e9";

                  return (
                    <g
                      key={`seq-badge-${pane.paneId}-${seqNum}`}
                      className="plunge-marker-group"
                      onMouseEnter={() =>
                        setHovered({ plunge: pt, x: sAnchor.x, y: sAnchor.y })
                      }
                      onMouseLeave={() =>
                        setHovered((prev) =>
                          prev?.plunge.index === pt.index ? null : prev
                        )
                      }
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectPlunge(pt);
                      }}
                    >
                      {isActive && (
                        <circle
                          cx={sAnchor.x}
                          cy={sAnchor.y}
                          r={r + 4.5}
                          fill="rgba(245, 158, 11, 0.24)"
                          stroke="#fbbf24"
                          strokeWidth="1.5"
                          style={{ pointerEvents: "none" }}
                        />
                      )}
                      <circle
                        cx={sAnchor.x}
                        cy={sAnchor.y}
                        r={r}
                        fill={fill}
                        stroke={strokeHalo}
                        strokeWidth="1.8"
                      />
                      <text
                        x={sAnchor.x}
                        y={sAnchor.y + 0.5}
                        fill="#ffffff"
                        fontSize={text.length >= 3 ? "8.5" : "9.5"}
                        fontWeight="700"
                        textAnchor="middle"
                        dominantBaseline="central"
                        style={{ pointerEvents: "none", userSelect: "none" }}
                      >
                        {text}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          }

          // Standard Plunge Mode: plunge markers + jump lines
          const projected = renderedPlunges.map((pt) => {
            const anchor = pt.kind === "ramp" ? pt.top : pt.bottom;
            return { pt, sAnchor: projectInPane(pane, anchor) };
          });
          const drawJumpLines = projected.length >= 2 && projected.length <= 120;

          return (
          <g key={pane.paneId}>
            {drawJumpLines &&
              projected.slice(0, -1).map((cur, idx) => {
                const next = projected[idx + 1];
                if (!cur.sAnchor.visible || !next.sAnchor.visible) return null;
                const dx = next.sAnchor.x - cur.sAnchor.x;
                const dy = next.sAnchor.y - cur.sAnchor.y;
                const dist = Math.hypot(dx, dy);
                if (dist < 14) return null;
                const mx = (cur.sAnchor.x + next.sAnchor.x) * 0.5;
                const my = (cur.sAnchor.y + next.sAnchor.y) * 0.5;
                const angDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
                return (
                  <g key={`jump-${pane.paneId}-${cur.pt.index}`} style={{ pointerEvents: "none" }}>
                    <line
                      x1={cur.sAnchor.x}
                      y1={cur.sAnchor.y}
                      x2={next.sAnchor.x}
                      y2={next.sAnchor.y}
                      stroke="#38bdf8"
                      strokeOpacity="0.48"
                      strokeWidth="1.2"
                      strokeDasharray="4 3"
                    />
                    <polygon
                      points="4,0 -3,-2.8 -1.5,0 -3,2.8"
                      fill="#38bdf8"
                      fillOpacity="0.82"
                      transform={`translate(${mx}, ${my}) rotate(${angDeg})`}
                    />
                  </g>
                );
              })}

            {projected.map(({ pt, sAnchor }) => {
              if (!sAnchor.visible) return null;

              const hasDrop = Math.abs(pt.top[2] - pt.bottom[2]) > 0.05;
              const sOther = hasDrop
                ? projectInPane(pane, pt.kind === "ramp" ? pt.bottom : pt.top)
                : null;

              const isActive = activePlungeIndex === pt.index;
              const isHov = hovered?.plunge.index === pt.index;
              const accent = isActive ? "#fbbf24" : "#f59e0b";
              const r = isActive ? 5.6 : isHov ? 5.0 : 3.8;

              return (
                <g
                  key={`${pane.paneId}-${pt.index}`}
                  className="plunge-marker-group"
                  onMouseEnter={() =>
                    setHovered({ plunge: pt, x: sAnchor.x, y: sAnchor.y })
                  }
                  onMouseLeave={() =>
                    setHovered((prev) =>
                      prev?.plunge.index === pt.index ? null : prev
                    )
                  }
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectPlunge(pt);
                  }}
                >
                  {/* Vertical / ramp plunge drop guide line */}
                  {hasDrop && sOther?.visible && (
                    <>
                      <line
                        x1={sOther.x}
                        y1={sOther.y}
                        x2={sAnchor.x}
                        y2={sAnchor.y}
                        stroke={strokeHalo}
                        strokeWidth={isActive ? 3.2 : 2.4}
                        strokeLinecap="round"
                        style={{ pointerEvents: "none" }}
                      />
                      <line
                        x1={sOther.x}
                        y1={sOther.y}
                        x2={sAnchor.x}
                        y2={sAnchor.y}
                        stroke={accent}
                        strokeWidth={isActive ? 1.8 : 1.25}
                        strokeDasharray="3 2.2"
                        strokeLinecap="round"
                        strokeOpacity={isActive || isHov ? 0.98 : 0.78}
                        style={{ pointerEvents: "none" }}
                      />
                      <circle
                        cx={sOther.x}
                        cy={sOther.y}
                        r={isActive ? 2.6 : 2.0}
                        fill={accent}
                        stroke={strokeHalo}
                        strokeWidth="1.2"
                        style={{ pointerEvents: "none" }}
                      />
                    </>
                  )}

                  {/* Active pulse outer ring */}
                  {isActive && (
                    <circle
                      cx={sAnchor.x}
                      cy={sAnchor.y}
                      r={10.5}
                      fill="rgba(245, 158, 11, 0.22)"
                      stroke="#fbbf24"
                      strokeWidth="1.5"
                      style={{ pointerEvents: "none" }}
                    />
                  )}

                  {/* Invisible generous hit target for effortless clicking */}
                  <circle
                    cx={sAnchor.x}
                    cy={sAnchor.y}
                    r={10}
                    fill="transparent"
                  />

                  {/* Crisp downward-entry chevron pin / target dot */}
                  <circle
                    cx={sAnchor.x}
                    cy={sAnchor.y}
                    r={r}
                    fill={accent}
                    stroke={strokeHalo}
                    strokeWidth={isActive ? 2.0 : 1.6}
                  />
                  {/* Small downward triangle indicator above marker */}
                  <polygon
                    points={`${sAnchor.x},${sAnchor.y - r - 2} ${sAnchor.x - 3.6},${sAnchor.y - r - 7.5} ${sAnchor.x + 3.6},${sAnchor.y - r - 7.5}`}
                    fill={accent}
                    stroke={strokeHalo}
                    strokeWidth="0.9"
                    strokeLinejoin="round"
                    style={{ pointerEvents: "none" }}
                  />

                  {/* Sequential #N label (when sparse, or always for active/hovered) */}
                  {(showLabels || isActive || isHov) && (
                    <text
                      x={sAnchor.x + r + 4}
                      y={sAnchor.y + 3.5}
                      className={`plunge-svg-label ${isActive ? "active" : ""}`}
                      style={{ pointerEvents: "none" }}
                    >
                      #{pt.index}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
          );
        })}
      </svg>

      {/* Hover inspection tooltip */}
      {hovered && (
        <div
          className="plunge-tooltip"
          style={{
            left: hovered.x + 14,
            top: Math.max(hovered.y - 10, 12),
          }}
        >
          <div className="plunge-tooltip-head">
            <span className="plunge-tooltip-idx">#{hovered.plunge.index}</span>
            <span className="plunge-tooltip-kind">
              {kindLabel(hovered.plunge.kind)}
            </span>
            <span className="plunge-tooltip-line">
              Ln {hovered.plunge.lineNumber}
            </span>
          </div>
          <div className="plunge-tooltip-coords">
            <span>
              X {hovered.plunge.bottom[0].toFixed(2)} · Y{" "}
              {hovered.plunge.bottom[1].toFixed(2)}
            </span>
            <span>
              Z {hovered.plunge.top[2].toFixed(2)} →{" "}
              <b>{hovered.plunge.bottom[2].toFixed(2)}</b> mm
              {Math.abs(hovered.plunge.top[2] - hovered.plunge.bottom[2]) > 0.01 &&
                ` (Δ${Math.abs(
                  hovered.plunge.top[2] - hovered.plunge.bottom[2]
                ).toFixed(2)})`}
            </span>
            {hovered.plunge.feedrate > 0 && (
              <span>F {Math.round(hovered.plunge.feedrate)} mm/min</span>
            )}
          </div>
          <div className="plunge-tooltip-hint">{t("plunge.clickHint")}</div>
        </div>
      )}

      {/* Compact Plunge Stepper / Troubleshoot Navigator Bar */}
      {showNavBar && plunges.length > 0 && (
        <div
          className="plunge-nav-pill"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <span className="plunge-nav-dot" />
          <span className="plunge-nav-text">
            {activePlungeIndex !== null
              ? t("plunge.activeBadge", {
                  cur: activePlungeIndex,
                  total: plunges.length,
                })
              : t("plunge.badge", {
                  visible: visiblePlunges.length,
                  total: plunges.length,
                })}
          </span>
          {isCapped && (
            <span
              className="plunge-capped-tag"
              title={t("plunge.cappedHint", { max: MAX_RENDERED_MARKERS })}
            >
              {MAX_RENDERED_MARKERS}+
            </span>
          )}
          <div className="plunge-nav-btns">
            <button
              type="button"
              className="plunge-nav-btn"
              onClick={() => handleStep(-1)}
              title={t("plunge.prevTip")}
            >
              <ChevronLeft size={13} />
            </button>
            <button
              type="button"
              className="plunge-nav-btn"
              onClick={() => handleStep(1)}
              title={t("plunge.nextTip")}
            >
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
