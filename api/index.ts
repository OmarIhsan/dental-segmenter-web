import { Hono } from "hono";
import { cors } from "hono/cors";
import { PNG } from "pngjs";
import JSZip from "jszip";
import {
  CLASS_CONFIG,
  EXPORTED_FILES_LIST,
  FOREGROUND_CLASSES,
  SUPPORTED_EXTENSIONS,
  buildMetadataJson,
  computeLayerMetrics,
  generateCompositeMaskRgb,
  generateIsolatedLayerRgba,
  generateOverlayBlended,
} from "../src/lib/segmentation";

const app = new Hono().basePath("/api");

app.use("*", cors());

function decodeBase64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function encodeUint8ToBase64(arr: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    bin += String.fromCharCode(...arr.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function encodeGrayscalePng(gray: Uint8Array, width: number, height: number): Buffer {
  const png = new PNG({ width, height, colorType: 0, inputColorType: 0 });
  for (let i = 0; i < width * height; i++) {
    const v = gray[i];
    const o = i * 4;
    png.data[o] = v;
    png.data[o + 1] = v;
    png.data[o + 2] = v;
    png.data[o + 3] = 255;
  }
  return PNG.sync.write(png);
}

function encodeRgbPng(rgb: Uint8Array, width: number, height: number): Buffer {
  const png = new PNG({ width, height, colorType: 2 });
  for (let i = 0; i < width * height; i++) {
    const s = i * 3;
    const d = i * 4;
    png.data[d] = rgb[s];
    png.data[d + 1] = rgb[s + 1];
    png.data[d + 2] = rgb[s + 2];
    png.data[d + 3] = 255;
  }
  return PNG.sync.write(png);
}

function encodeRgbaPng(rgba: Uint8Array, width: number, height: number): Buffer {
  const png = new PNG({ width, height, colorType: 6 });
  png.data.set(rgba);
  return PNG.sync.write(png);
}

app.get("/health", async (c) => {
  const inferenceUrl = process.env.INFERENCE_API_URL || "";
  let bridgeReachable = false;

  if (inferenceUrl) {
    try {
      const res = await fetch(`${inferenceUrl.replace(/\/$/, "")}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      bridgeReachable = res.ok;
    } catch {
      bridgeReachable = false;
    }
  }

  return c.json({
    ok: true,
    runtime: typeof Bun !== "undefined" ? `bun/${Bun.version}` : "node",
    device_mode: "CPU Mode Locked",
    inference_api_configured: Boolean(inferenceUrl),
    inference_bridge_reachable: bridgeReachable,
    supported_extensions: Array.from(SUPPORTED_EXTENSIONS),
    class_config: CLASS_CONFIG,
    exported_files: EXPORTED_FILES_LIST,
  });
});

interface SegmentRequestBody {
  case_id: string;
  filename: string;
  width: number;
  height: number;
  raw_gray_b64: string;
  pred_mask_b64?: string;
  inference_time_seconds?: number;
}

app.post("/segment", async (c) => {
  const t0 = performance.now();
  const body = await c.req.json<SegmentRequestBody>();

  const { case_id, filename, width, height, raw_gray_b64 } = body;
  if (!case_id || !width || !height || !raw_gray_b64) {
    return c.json({ error: "INVALID_INPUT", message: "Missing case_id, width, height, or raw_gray_b64." }, 400);
  }

  const rawGray = decodeBase64ToUint8(raw_gray_b64);
  if (rawGray.length !== width * height) {
    return c.json(
      { error: "SHAPE_MISMATCH", message: `Expected ${width * height} grayscale pixels, got ${rawGray.length}.` },
      400
    );
  }

  let predMask: Uint8Array;
  let inferenceTimeSeconds = body.inference_time_seconds ?? 0;

  if (body.pred_mask_b64) {
    predMask = decodeBase64ToUint8(body.pred_mask_b64);
    if (predMask.length !== width * height) {
      return c.json(
        { error: "MASK_SHAPE_MISMATCH", message: `Expected ${width * height} mask pixels, got ${predMask.length}.` },
        400
      );
    }
  } else {
    const inferenceUrl = process.env.INFERENCE_API_URL;
    if (!inferenceUrl) {
      return c.json(
        {
          error: "INFERENCE_BRIDGE_UNAVAILABLE",
          message:
            "INFERENCE_API_URL is not configured. Start python_bridge/inference_bridge.py locally or load one of the bundled sample cases.",
        },
        503
      );
    }

    const upstreamRes = await fetch(`${inferenceUrl.replace(/\/$/, "")}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ case_id, filename, width, height, raw_gray_b64 }),
    });

    if (!upstreamRes.ok) {
      const errText = await upstreamRes.text();
      return c.json(
        { error: "UPSTREAM_INFERENCE_ERROR", message: errText || upstreamRes.statusText },
        502
      );
    }

    const upstreamJson = (await upstreamRes.json()) as {
      pred_mask_b64: string;
      inference_time_seconds?: number;
    };
    predMask = decodeBase64ToUint8(upstreamJson.pred_mask_b64);
    inferenceTimeSeconds = upstreamJson.inference_time_seconds ?? (performance.now() - t0) / 1000;
  }

  const metrics = computeLayerMetrics(predMask, width, height);
  const metadata = buildMetadataJson({
    caseId: case_id,
    sourcePath: filename || `${case_id}.png`,
    width,
    height,
    inferenceTimeSeconds: inferenceTimeSeconds || (performance.now() - t0) / 1000,
    metrics,
  });

  return c.json({
    case_id,
    width,
    height,
    inference_time_seconds: metadata.inference_time_seconds,
    pred_mask_b64: encodeUint8ToBase64(predMask),
    metrics,
    metadata,
  });
});

interface ExportZipBody {
  case_id: string;
  filename: string;
  width: number;
  height: number;
  raw_gray_b64: string;
  pred_mask_b64: string;
  inference_time_seconds: number;
  alpha?: number;
  timestamp?: string;
}

app.post("/export-zip", async (c) => {
  const body = await c.req.json<ExportZipBody>();
  const { case_id, filename, width, height, raw_gray_b64, pred_mask_b64, inference_time_seconds } = body;
  const alpha = typeof body.alpha === "number" ? body.alpha : 0.55;

  const rawGray = decodeBase64ToUint8(raw_gray_b64);
  const predMask = decodeBase64ToUint8(pred_mask_b64);
  const metrics = computeLayerMetrics(predMask, width, height);
  const metadata = buildMetadataJson({
    caseId: case_id,
    sourcePath: filename,
    width,
    height,
    inferenceTimeSeconds: inference_time_seconds,
    metrics,
    timestamp: body.timestamp,
  });

  const zip = new JSZip();
  const folder = zip.folder(case_id) ?? zip;

  folder.file("00_raw_slice.png", encodeGrayscalePng(rawGray, width, height));

  for (const cid of FOREGROUND_CLASSES) {
    const conf = CLASS_CONFIG[cid];
    if (!conf.file_name) continue;
    const rgba = generateIsolatedLayerRgba(predMask, cid, conf.color_rgb);
    folder.file(conf.file_name, encodeRgbaPng(rgba, width, height));
  }

  const compositeRgb = generateCompositeMaskRgb(predMask);
  folder.file("composite_segmentation.png", encodeRgbPng(compositeRgb, width, height));

  const overlayRgb = generateOverlayBlended(rawGray, predMask, alpha);
  folder.file("overlay_merged.png", encodeRgbPng(overlayRgb, width, height));

  folder.file("prediction_raw_mask.png", encodeGrayscalePng(predMask, width, height));
  folder.file("metadata.json", JSON.stringify(metadata, null, 2));

  const zipBuf = await zip.generateAsync({ type: "arraybuffer" });

  return new Response(zipBuf, {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${case_id}_segmentation_assets.zip"`,
    },
  });
});

export default app;
