import { describe, expect, it } from "bun:test";
import app from "./index";
import {
  CLASS_CONFIG,
  computeLayerMetrics,
  generateCompositeMaskRgb,
  generateIsolatedLayerRgba,
  generateOverlayBlended,
} from "../src/lib/segmentation";

describe("1:1 Parity with dental_segmenter_app.py", () => {
  it("matches CLASS_CONFIG colors and filenames", () => {
    expect(CLASS_CONFIG[1].hex).toBe("#00e676");
    expect(CLASS_CONFIG[1].file_name).toBe("01_enamel.png");
    expect(CLASS_CONFIG[2].hex).toBe("#ffd740");
    expect(CLASS_CONFIG[3].hex).toBe("#ff1744");
    expect(CLASS_CONFIG[4].hex).toBe("#2979ff");
    expect(CLASS_CONFIG[5].hex).toBe("#b0bec5");
  });

  it("computes exact pixel counts and area percentages", () => {
    // 2x2 mask: [0, 1, 2, 3]
    const mask = new Uint8Array([0, 1, 2, 3]);
    const metrics = computeLayerMetrics(mask, 2, 2);
    expect(metrics["Enamel"].pixel_count).toBe(1);
    expect(metrics["Enamel"].area_percentage).toBe(25);
    expect(metrics["PDL"].pixel_count).toBe(0);
    expect(metrics["PDL"].area_percentage).toBe(0);
  });

  it("generates exact isolated RGBA, composite RGB, and blended overlay", () => {
    const raw = new Uint8Array([100, 100]);
    const mask = new Uint8Array([0, 1]);

    const rgba = generateIsolatedLayerRgba(mask, 1);
    expect(Array.from(rgba)).toEqual([0, 0, 0, 0, 0, 230, 118, 255]);

    const comp = generateCompositeMaskRgb(mask);
    expect(Array.from(comp)).toEqual([0, 0, 0, 0, 230, 118]);

    const overlay = generateOverlayBlended(raw, mask, 0.55);
    // Pixel 0 (mask=0) stays raw=100; Pixel 1 (mask=1): 0.45*100 + 0.55*[0, 230, 118] = [45, 172, 110]
    expect(Array.from(overlay)).toEqual([100, 100, 100, 45, 172, 110]);
  });

  it("responds to /api/health, /api/segment (precomputed mask), and /api/export-zip", async () => {
    const hRes = await app.request("/api/health");
    expect(hRes.status).toBe(200);
    const hJson = (await hRes.json()) as { ok: boolean; device_mode: string };
    expect(hJson.ok).toBe(true);
    expect(hJson.device_mode).toBe("CPU Mode Locked");

    const rawB64 = btoa(String.fromCharCode(100, 120, 140, 160));
    const maskB64 = btoa(String.fromCharCode(0, 1, 2, 3));

    const segRes = await app.request("/api/segment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        case_id: "test_case",
        filename: "test_case.png",
        width: 2,
        height: 2,
        raw_gray_b64: rawB64,
        pred_mask_b64: maskB64,
        inference_time_seconds: 0.41,
      }),
    });
    expect(segRes.status).toBe(200);
    const segJson = (await segRes.json()) as {
      metadata: { resolution: string; exported_files: string[] };
    };
    expect(segJson.metadata.resolution).toBe("2x2");
    expect(segJson.metadata.exported_files).toHaveLength(9);

    const zipRes = await app.request("/api/export-zip", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        case_id: "test_case",
        filename: "test_case.png",
        width: 2,
        height: 2,
        raw_gray_b64: rawB64,
        pred_mask_b64: maskB64,
        inference_time_seconds: 0.41,
        alpha: 0.55,
      }),
    });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get("Content-Type")).toBe("application/zip");
  });
});
