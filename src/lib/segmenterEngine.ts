export type ClassId = 1 | 2 | 3 | 4 | 5;

export interface ClassMeta {
  id: ClassId;
  name: string;
  folder: string;
  rgba: [number, number, number, number];
  hexColor: string;
  desc: string;
  tools: ToolMode[];
  prerequisite: ClassId | null;
}

export const UNDO_DEPTH = 25;
export const MIN_COVERAGE = 0.003; // 0.3% of image pixels
export const OVERLAY_ALPHA = 0.30;
export const ACTIVE_ALPHA = 0.58;

export enum StageStatus {
  LOCKED = 0,
  ACTIVE = 1,
  APPROVED = 2,
}

export enum ToolMode {
  NONE = "none",
  BRUSH = "brush",
  ERASE = "erase",
  LASSO = "lasso",
  THRESHOLD = "threshold",
  FLOODFILL = "floodfill",
  BAND = "band",
  CUT = "cut",
}

export enum AppMode {
  ANNOTATE = "annotate",
  EDIT = "edit",
}

export const CLASS_ORDER: ClassId[] = [1, 2, 3, 4, 5];

export const CLASS_INFO: Record<ClassId, ClassMeta> = {
  1: {
    id: 1,
    name: "Enamel",
    folder: "masks_enamel",
    rgba: [0, 230, 115, 200],
    hexColor: "#00E673",
    desc: "Highest radiopacity — outer crown cap (CEJ to DEJ)",
    tools: [ToolMode.THRESHOLD, ToolMode.LASSO, ToolMode.BRUSH, ToolMode.ERASE],
    prerequisite: null,
  },
  2: {
    id: 2,
    name: "Dentin",
    folder: "masks_dentin",
    rgba: [255, 205, 86, 200],
    hexColor: "#FFCD56",
    desc: "Intermediate gray — envelops pulp; outer root contour",
    tools: [ToolMode.LASSO, ToolMode.BRUSH, ToolMode.ERASE],
    prerequisite: 1,
  },
  3: {
    id: 3,
    name: "Pulp Canal",
    folder: "masks_pulp",
    rgba: [255, 60, 60, 200],
    hexColor: "#FF3C3C",
    desc: "Radiolucent lumen — MUST reside inside Dentin (hard-enforced)",
    tools: [ToolMode.FLOODFILL, ToolMode.BRUSH, ToolMode.ERASE],
    prerequisite: 2,
  },
  4: {
    id: 4,
    name: "PDL Space",
    folder: "masks_pdl",
    rgba: [0, 195, 255, 200],
    hexColor: "#00C3FF",
    desc: "Narrow radiolucent band ~0.2-0.5mm around root cementum",
    tools: [ToolMode.BAND, ToolMode.BRUSH, ToolMode.ERASE],
    prerequisite: 2,
  },
  5: {
    id: 5,
    name: "Alveolar Bone",
    folder: "masks_bone",
    rgba: [185, 110, 230, 200],
    hexColor: "#B96EE6",
    desc: "Trabecular & cortical support — excludes tooth (hard-enforced)",
    tools: [ToolMode.FLOODFILL, ToolMode.BRUSH, ToolMode.ERASE],
    prerequisite: 4,
  },
};

export interface AuditResult {
  passed: boolean;
  checks: Record<string, boolean>;
  messages: string[];
  violationMask: Uint8Array | null;
  summary: string;
}

export interface ImageAnnotationState {
  filename: string;
  width: number;
  height: number;
  gray: Uint8Array;
  masks: Record<ClassId, Uint8Array>;
  approved: Record<ClassId, boolean>;
  status: Record<ClassId, StageStatus>;
  undoStacks: Record<ClassId, Uint8Array[]>;
}

export function createInitialState(
  filename: string,
  gray: Uint8Array,
  width: number,
  height: number
): ImageAnnotationState {
  const n = width * height;
  return {
    filename,
    width,
    height,
    gray,
    masks: {
      1: new Uint8Array(n),
      2: new Uint8Array(n),
      3: new Uint8Array(n),
      4: new Uint8Array(n),
      5: new Uint8Array(n),
    },
    approved: { 1: false, 2: false, 3: false, 4: false, 5: false },
    status: {
      1: StageStatus.ACTIVE,
      2: StageStatus.LOCKED,
      3: StageStatus.LOCKED,
      4: StageStatus.LOCKED,
      5: StageStatus.LOCKED,
    },
    undoStacks: { 1: [], 2: [], 3: [], 4: [], 5: [] },
  };
}

export function getActiveClass(state: ImageAnnotationState): ClassId | null {
  for (const cls of CLASS_ORDER) {
    if (state.status[cls] === StageStatus.ACTIVE) return cls;
  }
  return null;
}

export async function decodeImageFile(
  file: File
): Promise<{ gray: Uint8Array; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const width = bitmap.width;
  const height = bitmap.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Could not initialize 2D canvas context.");
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const data = ctx.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    gray[i] = Math.round(0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]);
  }
  return { gray, width, height };
}

// =============================================================================
// MORPHOLOGICAL & RASTER HELPERS (Port of OpenCV / SciPy ops)
// =============================================================================

export function erodeEllipse(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  const out = new Uint8Array(width * height);
  const r2 = radius * radius;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let ok = true;
      for (let dy = -radius; dy <= radius && ok; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) {
          ok = false;
          break;
        }
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy > r2) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width || mask[ny * width + nx] === 0) {
            ok = false;
            break;
          }
        }
      }
      if (ok) out[y * width + x] = 1;
    }
  }
  return out;
}

export function dilateEllipse(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  const out = new Uint8Array(width * height);
  const r2 = radius * radius;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] === 0) continue;
      for (let dy = -radius; dy <= radius; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy > r2) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          out[ny * width + nx] = 1;
        }
      }
    }
  }
  return out;
}

export function morphClose(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  return erodeEllipse(dilateEllipse(mask, width, height, radius), width, height, radius);
}

export function fillHoles(
  mask: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const n = width * height;
  const visited = new Uint8Array(n);
  const queue: number[] = [];

  for (let x = 0; x < width; x++) {
    const top = x;
    const bot = (height - 1) * width + x;
    if (mask[top] === 0 && !visited[top]) {
      visited[top] = 1;
      queue.push(top);
    }
    if (mask[bot] === 0 && !visited[bot]) {
      visited[bot] = 1;
      queue.push(bot);
    }
  }
  for (let y = 0; y < height; y++) {
    const left = y * width;
    const right = y * width + (width - 1);
    if (mask[left] === 0 && !visited[left]) {
      visited[left] = 1;
      queue.push(left);
    }
    if (mask[right] === 0 && !visited[right]) {
      visited[right] = 1;
      queue.push(right);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    const cy = Math.floor(idx / width);
    const cx = idx % width;
    const neighbors = [
      cy > 0 ? idx - width : -1,
      cy < height - 1 ? idx + width : -1,
      cx > 0 ? idx - 1 : -1,
      cx < width - 1 ? idx + 1 : -1,
    ];
    for (const nIdx of neighbors) {
      if (nIdx >= 0 && mask[nIdx] === 0 && !visited[nIdx]) {
        visited[nIdx] = 1;
        queue.push(nIdx);
      }
    }
  }

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = visited[i] ? 0 : 1;
  }
  return out;
}

export function paintCircle(
  mask: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  value: 0 | 1
) {
  const r2 = radius * radius;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r2) {
        mask[y * width + x] = value;
      }
    }
  }
}

export function fillPolygon(
  mask: Uint8Array,
  width: number,
  height: number,
  vertices: { x: number; y: number }[],
  value: 0 | 1
) {
  if (vertices.length < 3) return;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(vertices[0].x, vertices[0].y);
  for (let i = 1; i < vertices.length; i++) {
    ctx.lineTo(vertices[i].x, vertices[i].y);
  }
  ctx.closePath();
  ctx.fill();

  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4] > 127) {
      mask[i] = value;
    }
  }
}

export function applyThresholdMask(
  gray: Uint8Array,
  width: number,
  height: number,
  threshold: number
): Uint8Array {
  const raw = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    if (gray[i] >= threshold) raw[i] = 1;
  }
  return morphClose(raw, width, height, 2);
}

export function applyFloodFill(
  gray: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  startX: number,
  startY: number,
  tolerance: number
) {
  if (startX < 0 || startX >= width || startY < 0 || startY >= height) return;
  const startIdx = startY * width + startX;
  const seedVal = 255 - gray[startIdx];
  const visited = new Uint8Array(width * height);
  const queue: number[] = [startIdx];
  visited[startIdx] = 1;

  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    mask[idx] = 1;
    const cy = Math.floor(idx / width);
    const cx = idx % width;
    const neighbors = [
      cy > 0 ? idx - width : -1,
      cy < height - 1 ? idx + width : -1,
      cx > 0 ? idx - 1 : -1,
      cx < width - 1 ? idx + 1 : -1,
    ];
    for (const nIdx of neighbors) {
      if (nIdx >= 0 && !visited[nIdx]) {
        const inv = 255 - gray[nIdx];
        if (Math.abs(inv - seedVal) <= tolerance) {
          visited[nIdx] = 1;
          queue.push(nIdx);
        }
      }
    }
  }
}

export function generatePdlBand(
  gray: Uint8Array,
  enamel: Uint8Array,
  dentin: Uint8Array,
  width: number,
  height: number,
  bandWidth: number
): Uint8Array {
  const n = width * height;
  const bw = Math.max(1, bandWidth);
  const dilated = dilateEllipse(dentin, width, height, bw);
  const band = new Uint8Array(n);

  const extVals: number[] = [];
  for (let i = 0; i < n; i++) {
    if (dentin[i] === 0 && enamel[i] === 0) {
      extVals.push(gray[i]);
    }
  }
  let pdlThresh = 255;
  if (extVals.length > 0) {
    extVals.sort((a, b) => a - b);
    pdlThresh = extVals[Math.floor(extVals.length * 0.65)];
  }

  for (let i = 0; i < n; i++) {
    if (dilated[i] > 0 && dentin[i] === 0 && gray[i] <= pdlThresh) {
      band[i] = 1;
    }
  }
  return band;
}

// =============================================================================
// HARD ANATOMICAL CONSTRAINTS & AUDIT ENGINE
// =============================================================================

export function applyConstraintsToState(state: ImageAnnotationState) {
  const { width, height, masks } = state;
  const n = width * height;

  // Pulp_final = Pulp AND Erode(Dentin, 3x3)
  let dentinAny = false;
  for (let i = 0; i < n; i++) {
    if (masks[2][i] > 0) {
      dentinAny = true;
      break;
    }
  }
  if (dentinAny) {
    const eroded = erodeEllipse(masks[2], width, height, 1);
    for (let i = 0; i < n; i++) {
      if (masks[3][i] > 0 && eroded[i] === 0) masks[3][i] = 0;
    }
  }

  // Bone must not overlap Dentin union Enamel
  for (let i = 0; i < n; i++) {
    if (masks[5][i] > 0 && (masks[1][i] > 0 || masks[2][i] > 0)) {
      masks[5][i] = 0;
    }
  }
}

export function auditClassStructure(
  cls: ClassId,
  state: ImageAnnotationState
): AuditResult {
  const mask = state.masks[cls];
  const { width, height } = state;
  const n = width * height;
  const checks: Record<string, boolean> = {};
  const messages: string[] = [];
  let violationMask: Uint8Array | null = null;

  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i] > 0) sum++;
  }

  if (sum === 0) {
    checks.non_empty = false;
    messages.push("FAIL: Mask is empty — annotate the structure first");
    return {
      passed: false,
      checks,
      messages,
      violationMask,
      summary: "AUDIT FAIL — Mask is empty",
    };
  }
  checks.non_empty = true;

  const coverage = sum / n;
  if (coverage < MIN_COVERAGE) {
    checks.coverage = false;
    messages.push(
      `FAIL: Coverage ${(coverage * 100).toFixed(2)}% < ${(MIN_COVERAGE * 100).toFixed(1)}% minimum`
    );
  } else {
    checks.coverage = true;
  }

  // Connected components (4/8-connectivity)
  const visited = new Uint8Array(n);
  const compIds = new Int32Array(n);
  const compSizes: number[] = [];

  for (let i = 0; i < n; i++) {
    if (mask[i] === 0 || visited[i]) continue;
    const cid = compSizes.length + 1;
    const queue: number[] = [i];
    visited[i] = 1;
    compIds[i] = cid;
    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++];
      const cy = Math.floor(curr / width);
      const cx = curr % width;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dy === 0 && dx === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= width) continue;
          const nIdx = ny * width + nx;
          if (mask[nIdx] > 0 && !visited[nIdx]) {
            visited[nIdx] = 1;
            compIds[nIdx] = cid;
            queue.push(nIdx);
          }
        }
      }
    }
    compSizes.push(queue.length);
  }

  checks.connectivity = true;
  if (compSizes.length === 0) {
    checks.connectivity = false;
    messages.push("FAIL: No connected components found");
  } else if (cls === 3 && compSizes.length > 1) {
    const mainSz = Math.max(...compSizes);
    const mainId = compSizes.indexOf(mainSz) + 1;
    const noiseRatio = (sum - mainSz) / sum;
    if (noiseRatio > 0.05) {
      checks.connectivity = false;
      violationMask = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (compIds[i] !== 0 && compIds[i] !== mainId) violationMask[i] = 1;
      }
      messages.push(
        `FAIL: Pulp has ${compSizes.length} components — ${(noiseRatio * 100).toFixed(1)}% spurious islands`
      );
    } else {
      messages.push(
        `INFO: ${compSizes.length} components; noise ratio ${(noiseRatio * 100).toFixed(2)}% (acceptable)`
      );
    }
  }

  // Pulp containment & border leak
  if (cls === 3) {
    const dentin = state.masks[2];
    let dentinAny = false;
    for (let i = 0; i < n; i++) {
      if (dentin[i] > 0) {
        dentinAny = true;
        break;
      }
    }
    if (dentinAny) {
      const eroded = erodeEllipse(dentin, width, height, 1);
      let leakCount = 0;
      for (let i = 0; i < n; i++) {
        if (mask[i] > 0 && eroded[i] === 0) {
          leakCount++;
          if (!violationMask) violationMask = new Uint8Array(n);
          violationMask[i] = 1;
        }
      }
      if (leakCount > 0) {
        checks.containment = false;
        messages.push(
          `FAIL: Pulp leaks outside Dentin wall (${((leakCount / sum) * 100).toFixed(1)}% of pulp pixels)`
        );
      } else {
        checks.containment = true;
      }
    } else {
      checks.containment = true;
      messages.push("INFO: Dentin mask not yet available for check");
    }

    let touchesBorder = false;
    for (let y = 0; y < height && !touchesBorder; y++) {
      for (let x = 0; x < width; x++) {
        if (
          (y === 0 || y === height - 1 || x === 0 || x === width - 1) &&
          mask[y * width + x] > 0
        ) {
          touchesBorder = true;
          break;
        }
      }
    }
    if (touchesBorder) {
      checks.no_border_leak = false;
      messages.push("FAIL: Pulp touches image border — boundary leakage");
    } else {
      checks.no_border_leak = true;
    }
  }

  // PDL / Bone outside tooth
  if (cls === 4 || cls === 5) {
    let overlapCount = 0;
    for (let i = 0; i < n; i++) {
      if (mask[i] > 0 && (state.masks[1][i] > 0 || state.masks[2][i] > 0)) {
        overlapCount++;
        if (!violationMask) violationMask = new Uint8Array(n);
        violationMask[i] = 1;
      }
    }
    if (overlapCount > 0) {
      checks.containment = false;
      messages.push(
        `FAIL: ${CLASS_INFO[cls].name} overlaps tooth (${((overlapCount / sum) * 100).toFixed(1)}%)`
      );
    } else {
      checks.containment = true;
    }
  }

  const fails = Object.values(checks).filter((v) => !v).length;
  const passed = fails === 0;
  if (passed && messages.length === 0) {
    messages.push("All checks passed");
  }
  const failMsgs = messages.filter((m) => m.startsWith("FAIL"));
  const summary = passed
    ? "AUDIT PASS — Topologically valid"
    : `AUDIT FAIL — ${failMsgs.join(" | ") || "See details"}`;

  return { passed, checks, messages, violationMask, summary };
}

export function compileMulticlassMask(state: ImageAnnotationState): Uint8Array {
  const { width, height, masks } = state;
  const n = width * height;
  const compiled = new Uint8Array(n);

  // Order matches structure_gated_segmenter.py compile: 5 -> 4 -> 2 -> 1 -> 3
  const order: ClassId[] = [5, 4, 2, 1, 3];
  for (const cls of order) {
    const m = masks[cls];
    for (let i = 0; i < n; i++) {
      if (m[i] > 0) compiled[i] = cls;
    }
  }
  return compiled;
}

export function exportMaskAsPng(
  mask: Uint8Array,
  width: number,
  height: number,
  filename: string
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const imgData = ctx.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    const v = mask[i];
    const o = i * 4;
    imgData.data[o] = v;
    imgData.data[o + 1] = v;
    imgData.data[o + 2] = v;
    imgData.data[o + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, "image/png");
}
