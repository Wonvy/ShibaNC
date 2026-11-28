export type PlungeKind = "vertical" | "ramp" | "entry";

export interface PlungePoint {
  /** 1-based sequential plunge index */
  index: number;
  /** 1-based segment count (activeSegments value at the end/bottom of this plunge) */
  segmentIndex: number;
  /** 0-based first segment index belonging to this plunge */
  startSegmentIndex: number;
  /** 1-based G-code source line number */
  lineNumber: number;
  /** Starting 3D point of the plunge / entry move */
  top: [number, number, number];
  /** Landing 3D point where the plunge reaches target depth */
  bottom: [number, number, number];
  /** Classification of the plunge/entry motion */
  kind: PlungeKind;
  /** Plunge / entry feedrate in mm/min */
  feedrate: number;
}

const XY_VERT_EPS = 0.02;
const Z_DROP_EPS = 0.02;
const Z_CONT_EPS = 1e-4;
const MAX_RAMP_MERGE_SEGS = 256;

/**
 * Extract all plunge / entry points from the packed 32-byte GpuSegment binary buffer.
 *
 * Detects:
 * 1. Vertical plunges after rapid (G0 -> G1 Z-) or in-place step-down plunges during cutting
 * 2. Ramp / helical entries (G0 -> descending G1/G2/G3 with XY+Z motion)
 * 3. Flat cutting entries (G0 -> horizontal G1/G2/G3)
 *
 * Contiguous subdivided segments of the same plunge are collapsed into a single PlungePoint.
 */
export function extractPlungePoints(rawBuffer: ArrayBuffer): PlungePoint[] {
  const totalSegments = Math.floor(rawBuffer.byteLength / 32);
  if (totalSegments <= 0) return [];

  const f32 = new Float32Array(rawBuffer, 0, totalSegments * 8);
  const u32 = new Uint32Array(rawBuffer, 0, totalSegments * 8);

  const result: PlungePoint[] = [];
  let prevWasCut = false;
  let prevWasVerticalPlunge = false;

  let i = 0;
  while (i < totalSegments) {
    const base = i * 8;
    const x0 = f32[base];
    const y0 = f32[base + 1];
    const z0 = f32[base + 2];
    const kindAndTool = u32[base + 3];
    const x1 = f32[base + 4];
    const y1 = f32[base + 5];
    const z1 = f32[base + 6];
    const lineNumber = u32[base + 7];

    const isCut = (kindAndTool & 0xff) !== 0;
    if (!isCut) {
      prevWasCut = false;
      prevWasVerticalPlunge = false;
      i++;
      continue;
    }

    const feedrate = (kindAndTool >>> 16) * 2.0;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const xyDist = Math.hypot(dx, dy);

    const isVerticalPlunge = xyDist <= XY_VERT_EPS && dz < -Z_DROP_EPS;
    const isDescendingCut = dz < -Z_DROP_EPS;

    // Case 1: Vertical plunge (after rapid OR in-place Z step-down during continuous cutting)
    if (isVerticalPlunge && (!prevWasCut || !prevWasVerticalPlunge)) {
      const startIdx = i;
      let endIdx = i;
      let botX = x1;
      let botY = y1;
      let botZ = z1;

      while (endIdx + 1 < totalSegments) {
        const nb = (endIdx + 1) * 8;
        const nIsCut = (u32[nb + 3] & 0xff) !== 0;
        if (!nIsCut) break;
        const nx0 = f32[nb];
        const ny0 = f32[nb + 1];
        const nz0 = f32[nb + 2];
        const nx1 = f32[nb + 4];
        const ny1 = f32[nb + 5];
        const nz1 = f32[nb + 6];
        const nXy = Math.hypot(nx1 - nx0, ny1 - ny0);
        const sameXy = Math.hypot(nx0 - botX, ny0 - botY) <= XY_VERT_EPS;
        const nDz = nz1 - nz0;
        if (sameXy && nXy <= XY_VERT_EPS && nDz < -Z_CONT_EPS) {
          endIdx++;
          botX = nx1;
          botY = ny1;
          botZ = nz1;
        } else {
          break;
        }
      }

      result.push({
        index: result.length + 1,
        segmentIndex: endIdx + 1,
        startSegmentIndex: startIdx,
        lineNumber: Math.max(1, lineNumber),
        top: [x0, y0, z0],
        bottom: [botX, botY, botZ],
        kind: "vertical",
        feedrate,
      });

      prevWasCut = true;
      prevWasVerticalPlunge = true;
      i = endIdx + 1;
      continue;
    }

    // Case 2: Rapid -> Cut transition (ramp / spiral entry, or horizontal entry)
    if (!prevWasCut) {
      if (isDescendingCut) {
        const startIdx = i;
        let endIdx = i;
        let botX = x1;
        let botY = y1;
        let botZ = z1;
        let steps = 1;

        while (endIdx + 1 < totalSegments && steps < MAX_RAMP_MERGE_SEGS) {
          const nb = (endIdx + 1) * 8;
          const nIsCut = (u32[nb + 3] & 0xff) !== 0;
          if (!nIsCut) break;
          const nz0 = f32[nb + 2];
          const nz1 = f32[nb + 6];
          if (nz1 - nz0 < -Z_CONT_EPS) {
            endIdx++;
            botX = f32[nb + 4];
            botY = f32[nb + 5];
            botZ = nz1;
            steps++;
          } else {
            break;
          }
        }

        result.push({
          index: result.length + 1,
          segmentIndex: endIdx + 1,
          startSegmentIndex: startIdx,
          lineNumber: Math.max(1, lineNumber),
          top: [x0, y0, z0],
          bottom: [botX, botY, botZ],
          kind: "ramp",
          feedrate,
        });

        prevWasCut = true;
        prevWasVerticalPlunge = false;
        i = endIdx + 1;
        continue;
      }

      // Flat cut entry right after G0 rapid (e.g. G0 already at Z-depth)
      result.push({
        index: result.length + 1,
        segmentIndex: i + 1,
        startSegmentIndex: i,
        lineNumber: Math.max(1, lineNumber),
        top: [x0, y0, z0],
        bottom: [x0, y0, z0],
        kind: "entry",
        feedrate,
      });
    }

    prevWasCut = true;
    prevWasVerticalPlunge = isVerticalPlunge;
    i++;
  }

  return result;
}
