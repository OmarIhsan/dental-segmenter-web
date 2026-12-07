export const CLASS_NAMES: Record<number, string> = {
  0: "Background",
  1: "Enamel",
  2: "Dentin",
  3: "Pulp",
  4: "PDL Space",
  5: "Alveolar Bone",
};

export const VALID_CLASSES = [0, 1, 2, 3, 4, 5] as const;

export const COLOR_PALETTE: Record<number, [number, number, number]> = {
  0: [15, 15, 20],
  1: [0, 230, 115],
  2: [255, 205, 86],
  3: [255, 60, 60],
  4: [0, 195, 255],
  5: [185, 110, 230],
};

export const HEX_COLORS: Record<number, string> = {
  0: "#0F0F14",
  1: "#00E673",
  2: "#FFCD56",
  3: "#FF3C3C",
  4: "#00C3FF",
  5: "#B96EE6",
};

export type Verdict = "PASS" | "WARN" | "FAIL";

export interface ClassFrequencyResult {
  uniqueValues: number[];
  outOfRangeValues: number[];
  hasDisplayColorArtifacts: boolean;
  classPixelCounts: Record<number, number>;
  classVolumePct: Record<number, number>;
  missingCriticalStructures: string[];
  isEmptySlice: boolean;
  totalPixels: number;
  anomalies: string[];
}

export interface PulpContainmentResult {
  pulpPresent: boolean;
  touchesImageBorder: boolean;
  touchesBackground: boolean;
  bgLeakPixelCount: number;
  nonDentinEnvelopeCount: number;
  containmentPassed: boolean;
  anomalies: string[];
  errorMask: Uint8Array;
}

export interface EnamelBoundaryResult {
  enamelPresent: boolean;
  coronalRatio: number;
  apicalBreach: boolean;
  apicalBreachPixelCount: number;
  touchesAlveolarBone: boolean;
  boneContactCount: number;
  enamelPassed: boolean;
  anomalies: string[];
  errorMask: Uint8Array;
}

export interface PulpFragmentationResult {
  pulpPresent: boolean;
  componentCount: number;
  mainCanalArea: number;
  spuriousIslandCount: number;
  spuriousIslandPixels: number;
  fragmentationPassed: boolean;
  anomalies: string[];
  islandMask: Uint8Array;
}

export interface SliceAuditRecord {
  filename: string;
  verdict: Verdict;
  width: number;
  height: number;
  rawWidth: number | null;
  rawHeight: number | null;
  dimAligned: boolean | null;
  rawGray: Uint8Array | null;
  maskArray: Uint8Array;
  frequency: ClassFrequencyResult;
  pulpContainment: PulpContainmentResult;
  enamelBoundary: EnamelBoundaryResult;
  pulpFragmentation: PulpFragmentationResult;
  passedChecks: string[];
  failedInvariants: string[];
  anomalies: string[];
  outOfRangeMask: Uint8Array;
}

export async function decodeBlobToGrayscale(
  blob: Blob
): Promise<{ data: Uint8Array; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob);
  const width = bitmap.width;
  const height = bitmap.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Unable to acquire 2D canvas context.");
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const imgData = ctx.getImageData(0, 0, width, height);
  const rgba = imgData.data;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    gray[i] = rgba[i * 4];
  }
  return { data: gray, width, height };
}

export function auditClassFrequencies(
  mask: Uint8Array,
  width: number,
  height: number
): ClassFrequencyResult {
  const totalPixels = width * height;
  const seen = new Set<number>();
  const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  for (let i = 0; i < totalPixels; i++) {
    const v = mask[i];
    seen.add(v);
    if (v >= 0 && v <= 5) {
      counts[v] += 1;
    }
  }

  const uniqueValues = Array.from(seen).sort((a, b) => a - b);
  const outOfRangeValues = uniqueValues.filter((v) => v < 0 || v > 5);
  const hasDisplayColorArtifacts = uniqueValues.some((v) => v > 5);

  const classVolumePct: Record<number, number> = {};
  for (let c = 0; c <= 5; c++) {
    classVolumePct[c] = Number(((counts[c] / totalPixels) * 100).toFixed(4));
  }

  const missingCriticalStructures: string[] = [];
  if (counts[2] === 0) missingCriticalStructures.push("Dentin (Class 2)");
  if (counts[3] === 0) missingCriticalStructures.push("Pulp (Class 3)");

  const isEmptySlice = counts[0] === totalPixels;
  const anomalies: string[] = [];

  if (outOfRangeValues.length > 0) {
    anomalies.push(
      `Out-of-range label values detected: [${outOfRangeValues.join(", ")}]. Valid classes are 0..5.`
    );
  }
  if (hasDisplayColorArtifacts) {
    anomalies.push(
      "Detected pixel values > 5 (e.g. 255). Mask was likely saved as visual display graphic."
    );
  }

  return {
    uniqueValues,
    outOfRangeValues,
    hasDisplayColorArtifacts,
    classPixelCounts: counts,
    classVolumePct,
    missingCriticalStructures,
    isEmptySlice,
    totalPixels,
    anomalies,
  };
}

export function auditPulpContainment(
  mask: Uint8Array,
  width: number,
  height: number,
  foramenTolerancePixels = 0
): PulpContainmentResult {
  const n = width * height;
  const errorMask = new Uint8Array(n);
  let pulpCount = 0;
  let borderContactCount = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (mask[idx] === 3) {
        pulpCount++;
        if (y === 0 || y === height - 1 || x === 0 || x === width - 1) {
          borderContactCount++;
          errorMask[idx] = 1;
        }
      }
    }
  }

  if (pulpCount === 0) {
    return {
      pulpPresent: false,
      touchesImageBorder: false,
      touchesBackground: false,
      bgLeakPixelCount: 0,
      nonDentinEnvelopeCount: 0,
      containmentPassed: true,
      anomalies: [],
      errorMask,
    };
  }

  let bgLeakPixelCount = 0;
  let nonDentinEnvelopeCount = 0;

  // 3x3 8-neighborhood dilation of pulp
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const val = mask[idx];
      if (val === 2 || val === 3) continue;

      let touchesPulp = false;
      for (let dy = -1; dy <= 1 && !touchesPulp; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          if (mask[ny * width + nx] === 3) {
            touchesPulp = true;
            break;
          }
        }
      }

      if (touchesPulp) {
        nonDentinEnvelopeCount++;
        errorMask[idx] = 1;
        if (val === 0) {
          bgLeakPixelCount++;
        }
      }
    }
  }

  const touchesImageBorder = borderContactCount > 0;
  const touchesBackground = bgLeakPixelCount > 0;
  const anomalies: string[] = [];

  if (touchesImageBorder) {
    anomalies.push(
      `Pulp Canal contacts the external image border (${borderContactCount} border pixels).`
    );
  }
  if (touchesBackground) {
    anomalies.push(
      `Pulp Canal contacts radiographic Background (${bgLeakPixelCount} perimeter contact pixels).`
    );
  }

  const containmentPassed =
    !touchesImageBorder && bgLeakPixelCount <= foramenTolerancePixels;

  return {
    pulpPresent: true,
    touchesImageBorder,
    touchesBackground,
    bgLeakPixelCount,
    nonDentinEnvelopeCount,
    containmentPassed,
    anomalies,
    errorMask,
  };
}

export function auditEnamelCoronalBoundary(
  mask: Uint8Array,
  width: number,
  height: number,
  coronalRatioThreshold = 0.65
): EnamelBoundaryResult {
  const n = width * height;
  const errorMask = new Uint8Array(n);

  let enamelCount = 0;
  let enamelYSum = 0;
  let dentinCount = 0;
  let dentinYSum = 0;
  let toothYMin = height;
  let toothYMax = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const val = mask[y * width + x];
      if (val >= 1 && val <= 4) {
        if (y < toothYMin) toothYMin = y;
        if (y > toothYMax) toothYMax = y;
      }
      if (val === 1) {
        enamelCount++;
        enamelYSum += y;
      } else if (val === 2) {
        dentinCount++;
        dentinYSum += y;
      }
    }
  }

  if (enamelCount === 0) {
    return {
      enamelPresent: false,
      coronalRatio: 0,
      apicalBreach: false,
      apicalBreachPixelCount: 0,
      touchesAlveolarBone: false,
      boneContactCount: 0,
      enamelPassed: true,
      anomalies: [],
      errorMask,
    };
  }

  const toothHeight = Math.max(1, toothYMax - toothYMin + 1);
  const enamelMeanY = enamelYSum / enamelCount;
  const crownIsTop =
    dentinCount > 0
      ? enamelMeanY <= dentinYSum / dentinCount
      : enamelMeanY <= (toothYMin + toothYMax) / 2.0;

  let apicalBreachPixelCount = 0;
  if (crownIsTop) {
    const apicalBoundary = toothYMin + Math.floor(coronalRatioThreshold * toothHeight);
    for (let y = apicalBoundary + 1; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (mask[idx] === 1) {
          apicalBreachPixelCount++;
          errorMask[idx] = 1;
        }
      }
    }
  } else {
    const apicalBoundary = toothYMax - Math.floor(coronalRatioThreshold * toothHeight);
    for (let y = 0; y < apicalBoundary; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (mask[idx] === 1) {
          apicalBreachPixelCount++;
          errorMask[idx] = 1;
        }
      }
    }
  }

  const apicalBreach = apicalBreachPixelCount > 0;
  const anomalies: string[] = [];

  if (apicalBreach) {
    const pct = ((apicalBreachPixelCount / enamelCount) * 100).toFixed(1);
    anomalies.push(
      `Enamel detected in apical root territory (${apicalBreachPixelCount} pixels, ${pct}% of enamel).`
    );
  }

  // Enamel 3x3 dilation contact with Alveolar Bone (Class 5)
  let boneContactCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (mask[idx] !== 5) continue;
      let touchesEnamel = false;
      for (let dy = -1; dy <= 1 && !touchesEnamel; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          if (mask[ny * width + nx] === 1) {
            touchesEnamel = true;
            break;
          }
        }
      }
      if (touchesEnamel) {
        boneContactCount++;
        errorMask[idx] = 1;
      }
    }
  }

  const touchesAlveolarBone = boneContactCount > 0;
  if (touchesAlveolarBone) {
    anomalies.push(
      `Enamel directly contacts Alveolar Bone (${boneContactCount} interface pixels).`
    );
  }

  return {
    enamelPresent: true,
    coronalRatio: toothHeight,
    apicalBreach,
    apicalBreachPixelCount,
    touchesAlveolarBone,
    boneContactCount,
    enamelPassed: !apicalBreach && !touchesAlveolarBone,
    anomalies,
    errorMask,
  };
}

export function auditPulpFragmentation(
  mask: Uint8Array,
  width: number,
  height: number
): PulpFragmentationResult {
  const n = width * height;
  const islandMask = new Uint8Array(n);
  const visited = new Uint8Array(n);
  const components: number[][] = [];

  for (let i = 0; i < n; i++) {
    if (mask[i] !== 3 || visited[i]) continue;
    const comp: number[] = [];
    const queue: number[] = [i];
    visited[i] = 1;
    let head = 0;

    while (head < queue.length) {
      const curr = queue[head++];
      comp.push(curr);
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
          if (mask[nIdx] === 3 && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue.push(nIdx);
          }
        }
      }
    }
    components.push(comp);
  }

  if (components.length === 0) {
    return {
      pulpPresent: false,
      componentCount: 0,
      mainCanalArea: 0,
      spuriousIslandCount: 0,
      spuriousIslandPixels: 0,
      fragmentationPassed: true,
      anomalies: [],
      islandMask,
    };
  }

  if (components.length === 1) {
    return {
      pulpPresent: true,
      componentCount: 1,
      mainCanalArea: components[0].length,
      spuriousIslandCount: 0,
      spuriousIslandPixels: 0,
      fragmentationPassed: true,
      anomalies: [],
      islandMask,
    };
  }

  let mainIdx = 0;
  for (let i = 1; i < components.length; i++) {
    if (components[i].length > components[mainIdx].length) {
      mainIdx = i;
    }
  }

  const mainCanalArea = components[mainIdx].length;
  let spuriousIslandPixels = 0;
  for (let i = 0; i < components.length; i++) {
    if (i === mainIdx) continue;
    spuriousIslandPixels += components[i].length;
    for (const px of components[i]) {
      islandMask[px] = 1;
    }
  }

  const spuriousIslandCount = components.length - 1;
  return {
    pulpPresent: true,
    componentCount: components.length,
    mainCanalArea,
    spuriousIslandCount,
    spuriousIslandPixels,
    fragmentationPassed: false,
    anomalies: [
      `Pulp fragmentation detected: ${components.length} disconnected components found. Main canal = ${mainCanalArea} px, ${spuriousIslandCount} spurious floating islands (${spuriousIslandPixels} px total).`,
    ],
    islandMask,
  };
}

export function auditSlice(params: {
  filename: string;
  maskArray: Uint8Array;
  width: number;
  height: number;
  rawGray: Uint8Array | null;
  rawWidth: number | null;
  rawHeight: number | null;
  coronalRatioThreshold?: number;
  foramenTolerance?: number;
}): SliceAuditRecord {
  const {
    filename,
    maskArray,
    width,
    height,
    rawGray,
    rawWidth,
    rawHeight,
    coronalRatioThreshold = 0.65,
    foramenTolerance = 0,
  } = params;

  const dimAligned =
    rawWidth !== null && rawHeight !== null
      ? rawWidth === width && rawHeight === height
      : null;

  const frequency = auditClassFrequencies(maskArray, width, height);
  const pulpContainment = auditPulpContainment(
    maskArray,
    width,
    height,
    foramenTolerance
  );
  const enamelBoundary = auditEnamelCoronalBoundary(
    maskArray,
    width,
    height,
    coronalRatioThreshold
  );
  const pulpFragmentation = auditPulpFragmentation(maskArray, width, height);

  const passedChecks: string[] = ["STORAGE_ENCODING_VALID"];
  const failedInvariants: string[] = [];
  const anomalies: string[] = [];

  if (dimAligned === true) {
    passedChecks.push("DIMENSION_ALIGNMENT_PASS");
  } else if (dimAligned === false) {
    failedInvariants.push("DIMENSION_MISMATCH");
    anomalies.push(
      `Spatial dimension mismatch: Raw slice is (${rawHeight}x${rawWidth}) while mask is (${height}x${width}).`
    );
  }

  if (frequency.outOfRangeValues.length === 0) {
    passedChecks.push("LABEL_SPECTRUM_VALID");
  } else {
    failedInvariants.push("OUT_OF_RANGE_LABELS");
    anomalies.push(...frequency.anomalies);
  }

  if (frequency.missingCriticalStructures.length === 0) {
    passedChecks.push("CORE_TOOTH_STRUCTURES_PRESENT");
  } else {
    anomalies.push(
      `Missing core anatomy: ${frequency.missingCriticalStructures.join(", ")}`
    );
  }

  if (pulpContainment.containmentPassed) {
    passedChecks.push("PULP_CONTAINMENT_INVARIANT_PASS");
  } else {
    failedInvariants.push("PULP_CONTAINMENT_INVARIANT_FAIL");
    anomalies.push(...pulpContainment.anomalies);
  }

  if (enamelBoundary.enamelPassed) {
    passedChecks.push("ENAMEL_CORONAL_INVARIANT_PASS");
  } else {
    failedInvariants.push("ENAMEL_CORONAL_INVARIANT_FAIL");
    anomalies.push(...enamelBoundary.anomalies);
  }

  if (pulpFragmentation.fragmentationPassed) {
    passedChecks.push("PULP_SINGLE_LUMEN_PASS");
  } else {
    failedInvariants.push("PULP_FRAGMENTATION_ANOMALY");
    anomalies.push(...pulpFragmentation.anomalies);
  }

  let verdict: Verdict = "PASS";
  if (failedInvariants.length > 0) {
    verdict = "FAIL";
  } else if (
    frequency.missingCriticalStructures.length > 0 ||
    rawGray === null
  ) {
    verdict = "WARN";
  }

  const outOfRangeMask = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    if (maskArray[i] > 5) outOfRangeMask[i] = 1;
  }

  return {
    filename,
    verdict,
    width,
    height,
    rawWidth,
    rawHeight,
    dimAligned,
    rawGray,
    maskArray,
    frequency,
    pulpContainment,
    enamelBoundary,
    pulpFragmentation,
    passedChecks,
    failedInvariants,
    anomalies,
    outOfRangeMask,
  };
}
