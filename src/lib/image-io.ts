import JSZip from "jszip";
import {
  CLASS_CONFIG,
  FOREGROUND_CLASSES,
  generateCompositeMaskRgb,
  generateIsolatedLayerRgba,
  generateOverlayBlended,
  type CaseMetadata,
} from "./segmentation";

export interface DecodedGrayscaleImage {
  width: number;
  height: number;
  rawGray: Uint8Array;
  rawGrayB64: string;
}

export function uint8ToBase64(arr: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    bin += String.fromCharCode(...arr.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Decodes a File or Blob to 8-bit grayscale using Pillow's ITU-R 601-2 luma transform:
 * L = round(0.299*R + 0.587*G + 0.114*B)
 */
export async function decodeImageToGrayscale(file: Blob): Promise<DecodedGrayscaleImage> {
  const bitmap = await createImageBitmap(file);
  const width = bitmap.width;
  const height = bitmap.height;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas context unavailable.");

  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const imgData = ctx.getImageData(0, 0, width, height).data;
  const rawGray = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const r = imgData[o];
    const g = imgData[o + 1];
    const b = imgData[o + 2];
    rawGray[i] = r === g && g === b ? r : Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }

  return {
    width,
    height,
    rawGray,
    rawGrayB64: uint8ToBase64(rawGray),
  };
}

/**
 * Decodes a single-channel integer mask PNG (0..5) where R=G=B=class_id.
 */
export async function decodeMaskPng(file: Blob): Promise<{ width: number; height: number; mask: Uint8Array }> {
  const bitmap = await createImageBitmap(file);
  const width = bitmap.width;
  const height = bitmap.height;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas context unavailable.");

  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const imgData = ctx.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    mask[i] = imgData[i * 4];
  }
  return { width, height, mask };
}

export function paintRgbToCanvas(
  canvas: HTMLCanvasElement,
  rgb: Uint8Array,
  width: number,
  height: number
): void {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const imgData = ctx.createImageData(width, height);
  const d = imgData.data;
  for (let i = 0; i < width * height; i++) {
    const s = i * 3;
    const o = i * 4;
    d[o] = rgb[s];
    d[o + 1] = rgb[s + 1];
    d[o + 2] = rgb[s + 2];
    d[o + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
}

export function paintGrayToCanvas(
  canvas: HTMLCanvasElement,
  gray: Uint8Array,
  width: number,
  height: number
): void {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const imgData = ctx.createImageData(width, height);
  const d = imgData.data;
  for (let i = 0; i < width * height; i++) {
    const v = gray[i];
    const o = i * 4;
    d[o] = v;
    d[o + 1] = v;
    d[o + 2] = v;
    d[o + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to encode PNG blob."));
    }, "image/png");
  });
}

function rgbaToPngBlob(rgba: Uint8Array, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);
  return canvasToBlob(canvas);
}

function rgbToPngBlob(rgb: Uint8Array, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  paintRgbToCanvas(canvas, rgb, width, height);
  return canvasToBlob(canvas);
}

function grayToPngBlob(gray: Uint8Array, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  paintGrayToCanvas(canvas, gray, width, height);
  return canvasToBlob(canvas);
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function buildClientExportZip(params: {
  caseId: string;
  width: number;
  height: number;
  rawGray: Uint8Array;
  predMask: Uint8Array;
  alpha: number;
  metadata: CaseMetadata;
}): Promise<Blob> {
  const { caseId, width, height, rawGray, predMask, alpha, metadata } = params;
  const zip = new JSZip();
  const folder = zip.folder(caseId) ?? zip;

  folder.file("00_raw_slice.png", await grayToPngBlob(rawGray, width, height));

  for (const cid of FOREGROUND_CLASSES) {
    const conf = CLASS_CONFIG[cid];
    if (!conf.file_name) continue;
    const rgba = generateIsolatedLayerRgba(predMask, cid, conf.color_rgb);
    folder.file(conf.file_name, await rgbaToPngBlob(rgba, width, height));
  }

  const compositeRgb = generateCompositeMaskRgb(predMask);
  folder.file("composite_segmentation.png", await rgbToPngBlob(compositeRgb, width, height));

  const overlayRgb = generateOverlayBlended(rawGray, predMask, alpha);
  folder.file("overlay_merged.png", await rgbToPngBlob(overlayRgb, width, height));

  folder.file("prediction_raw_mask.png", await grayToPngBlob(predMask, width, height));
  folder.file("metadata.json", JSON.stringify(metadata, null, 2));

  return zip.generateAsync({ type: "blob" });
}
