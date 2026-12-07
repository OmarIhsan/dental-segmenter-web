/**
 * 1:1 Port of CLASS_CONFIG, colorization utilities, metrics calculation, and
 * metadata export schema from D:\projects\nnu\dental_segmenter_app.py.
 */

export type ClassId = 0 | 1 | 2 | 3 | 4 | 5;
export type ForegroundClassId = 1 | 2 | 3 | 4 | 5;

export interface ClassDefinition {
  name: string;
  color_rgb: readonly [number, number, number];
  hex: string;
  file_name: string | null;
  description: string;
}

export const CLASS_CONFIG: Record<ClassId, ClassDefinition> = {
  0: {
    name: "Background",
    color_rgb: [0, 0, 0],
    hex: "#000000",
    file_name: null,
    description: "Surrounding medium / air",
  },
  1: {
    name: "Enamel",
    color_rgb: [0, 230, 118],
    hex: "#00e676",
    file_name: "01_enamel.png",
    description: "Outer coronal calcified layer",
  },
  2: {
    name: "Dentin",
    color_rgb: [255, 215, 64],
    hex: "#ffd740",
    file_name: "02_dentin.png",
    description: "Core mineralized tooth bulk",
  },
  3: {
    name: "Pulp Canal",
    color_rgb: [255, 23, 68],
    hex: "#ff1744",
    file_name: "03_pulp.png",
    description: "Endodontic canal & pulp chamber",
  },
  4: {
    name: "PDL",
    color_rgb: [41, 121, 255],
    hex: "#2979ff",
    file_name: "04_pdl.png",
    description: "Periodontal ligament space",
  },
  5: {
    name: "Alveolar Bone",
    color_rgb: [176, 190, 197],
    hex: "#b0bec5",
    file_name: "05_bone.png",
    description: "Supporting alveolar process bone",
  },
};

export const FOREGROUND_CLASSES: ForegroundClassId[] = [1, 2, 3, 4, 5];

export const SUPPORTED_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".tif",
  ".tiff",
  ".bmp",
]);

export const EXPORTED_FILES_LIST = [
  "00_raw_slice.png",
  "01_enamel.png",
  "02_dentin.png",
  "03_pulp.png",
  "04_pdl.png",
  "05_bone.png",
  "composite_segmentation.png",
  "overlay_merged.png",
  "prediction_raw_mask.png",
] as const;

export interface ClassMetric {
  class_id: ForegroundClassId;
  pixel_count: number;
  area_percentage: number;
  color_rgb: readonly [number, number, number];
  hex: string;
}

export interface CaseMetadata {
  case_id: string;
  source_path: string;
  resolution: string;
  timestamp: string;
  inference_time_seconds: number;
  anatomical_classes: Record<string, ClassMetric>;
  exported_files: string[];
}

/**
 * Generates an RGBA buffer (H*W*4) where target class has color_rgb and alpha=255,
 * and all other regions are transparent (0, 0, 0, 0).
 * Exact match to generate_isolated_layer_rgba in dental_segmenter_app.py.
 */
export function generateIsolatedLayerRgba(
  mask: Uint8Array,
  classId: ForegroundClassId,
  colorRgb: readonly [number, number, number] = CLASS_CONFIG[classId].color_rgb
): Uint8Array {
  const n = mask.length;
  const rgba = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    if (mask[i] === classId) {
      const o = i * 4;
      rgba[o] = colorRgb[0];
      rgba[o + 1] = colorRgb[1];
      rgba[o + 2] = colorRgb[2];
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

/**
 * Generates an RGB buffer (H*W*3) with the isolated anatomical structure on solid black.
 * Exact match to generate_isolated_layer_rgb_on_black in dental_segmenter_app.py.
 */
export function generateIsolatedLayerRgbOnBlack(
  mask: Uint8Array,
  classId: ForegroundClassId,
  colorRgb: readonly [number, number, number] = CLASS_CONFIG[classId].color_rgb
): Uint8Array {
  const n = mask.length;
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    if (mask[i] === classId) {
      const o = i * 3;
      rgb[o] = colorRgb[0];
      rgb[o + 1] = colorRgb[1];
      rgb[o + 2] = colorRgb[2];
    }
  }
  return rgb;
}

/**
 * Generates pure multi-color composite mask RGB (H*W*3) of all anatomical layers on black.
 * Exact match to generate_composite_mask_rgb in dental_segmenter_app.py.
 */
export function generateCompositeMaskRgb(mask: Uint8Array): Uint8Array {
  const n = mask.length;
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const cid = mask[i];
    if (cid >= 1 && cid <= 5) {
      const col = CLASS_CONFIG[cid as ForegroundClassId].color_rgb;
      const o = i * 3;
      rgb[o] = col[0];
      rgb[o + 1] = col[1];
      rgb[o + 2] = col[2];
    }
  }
  return rgb;
}

/**
 * Generates high-contrast alpha-blended RGB overlay (H*W*3) of raw CBCT + colorized classes.
 * Exact match to generate_overlay_blended in dental_segmenter_app.py (default alpha = 0.55).
 */
export function generateOverlayBlended(
  rawGray: Uint8Array,
  mask: Uint8Array,
  alpha = 0.55
): Uint8Array {
  const n = rawGray.length;
  const out = new Uint8Array(n * 3);
  const invAlpha = 1.0 - alpha;

  for (let i = 0; i < n; i++) {
    const g = rawGray[i];
    const cid = mask[i];
    const o = i * 3;
    if (cid >= 1 && cid <= 5) {
      const col = CLASS_CONFIG[cid as ForegroundClassId].color_rgb;
      out[o] = Math.min(255, Math.max(0, Math.round(invAlpha * g + alpha * col[0])));
      out[o + 1] = Math.min(255, Math.max(0, Math.round(invAlpha * g + alpha * col[1])));
      out[o + 2] = Math.min(255, Math.max(0, Math.round(invAlpha * g + alpha * col[2])));
    } else {
      out[o] = g;
      out[o + 1] = g;
      out[o + 2] = g;
    }
  }
  return out;
}

/**
 * Computes exact per-class pixel counts and area percentages rounded to 2 decimals,
 * matching lines 356-363 of dental_segmenter_app.py.
 */
export function computeLayerMetrics(
  mask: Uint8Array,
  width: number,
  height: number
): Record<string, ClassMetric> {
  const totalPixels = width * height;
  const counts = new Uint32Array(6);
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i];
    if (v <= 5) counts[v]++;
  }

  const metrics: Record<string, ClassMetric> = {};
  for (const cid of FOREGROUND_CLASSES) {
    const conf = CLASS_CONFIG[cid];
    const pxCount = counts[cid];
    metrics[conf.name] = {
      class_id: cid,
      pixel_count: pxCount,
      area_percentage: totalPixels > 0 ? Math.round((pxCount / totalPixels) * 100 * 100) / 100 : 0,
      color_rgb: conf.color_rgb,
      hex: conf.hex,
    };
  }
  return metrics;
}

/**
 * Builds the exact metadata.json structure from lines 387-405 of dental_segmenter_app.py.
 */
export function buildMetadataJson(params: {
  caseId: string;
  sourcePath: string;
  width: number;
  height: number;
  inferenceTimeSeconds: number;
  metrics: Record<string, ClassMetric>;
  timestamp?: string;
}): CaseMetadata {
  return {
    case_id: params.caseId,
    source_path: params.sourcePath,
    resolution: `${params.width}x${params.height}`,
    timestamp: params.timestamp ?? new Date().toISOString(),
    inference_time_seconds: Math.round(params.inferenceTimeSeconds * 1000) / 1000,
    anatomical_classes: params.metrics,
    exported_files: [...EXPORTED_FILES_LIST],
  };
}
