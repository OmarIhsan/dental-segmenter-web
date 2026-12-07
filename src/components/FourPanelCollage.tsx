import { useEffect, useRef } from "react";
import { COLOR_PALETTE, type SliceAuditRecord } from "../lib/auditor";

interface PanelCanvasProps {
  width: number;
  height: number;
  render: (rgba: Uint8ClampedArray) => void;
  title: string;
  subtitle?: string;
}

function PanelCanvas({ width, height, render, title, subtitle }: PanelCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const imgData = ctx.createImageData(width, height);
    render(imgData.data);
    ctx.putImageData(imgData, 0, 0);
  }, [width, height, render]);

  return (
    <div className="flex flex-col rounded-lg border border-[#1F2937] bg-[#12171D] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[#F4F4F5]">{title}</span>
        {subtitle && (
          <span className="font-mono text-[10px] text-[#9CA3AF]">{subtitle}</span>
        )}
      </div>
      <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-md border border-[#1F2937] bg-[#0B0E11] p-2">
        <canvas
          ref={canvasRef}
          style={{ imageRendering: "pixelated" }}
          className="max-h-64 w-full object-contain"
        />
      </div>
    </div>
  );
}

export function FourPanelCollage({
  record,
  alphaPct,
}: {
  record: SliceAuditRecord;
  alphaPct: number;
}) {
  const { width, height, rawGray, maskArray } = record;
  const total = width * height;
  const alpha = alphaPct / 100;

  const hasSpatialErrors =
    record.pulpContainment.errorMask.some((v) => v > 0) ||
    record.pulpFragmentation.islandMask.some((v) => v > 0) ||
    record.enamelBoundary.errorMask.some((v) => v > 0) ||
    record.outOfRangeMask.some((v) => v > 0);

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {/* Panel 1: Raw Slice */}
      <PanelCanvas
        width={width}
        height={height}
        title="1. Raw Cross-Sectional Slice"
        subtitle={`${width}x${height}`}
        render={(rgba) => {
          for (let i = 0; i < total; i++) {
            const v = rawGray ? rawGray[i] : 40;
            const o = i * 4;
            rgba[o] = v;
            rgba[o + 1] = v;
            rgba[o + 2] = v;
            rgba[o + 3] = 255;
          }
        }}
      />

      {/* Panel 2: Color-mapped Mask */}
      <PanelCanvas
        width={width}
        height={height}
        title="2. Multi-Class Mask"
        subtitle="Classes 0–5"
        render={(rgba) => {
          for (let i = 0; i < total; i++) {
            const cid = maskArray[i];
            const rgb = COLOR_PALETTE[cid] ?? [255, 0, 255];
            const o = i * 4;
            rgba[o] = rgb[0];
            rgba[o + 1] = rgb[1];
            rgba[o + 2] = rgb[2];
            rgba[o + 3] = 255;
          }
        }}
      />

      {/* Panel 3: Alpha Overlay */}
      <PanelCanvas
        width={width}
        height={height}
        title={`3. Alpha Overlay (${alphaPct}%)`}
        subtitle="Raw + Mask"
        render={(rgba) => {
          for (let i = 0; i < total; i++) {
            const raw = rawGray ? rawGray[i] : 40;
            const cid = maskArray[i];
            const rgb = COLOR_PALETTE[cid] ?? [255, 0, 255];
            const o = i * 4;
            rgba[o] = Math.round(raw * (1 - alpha) + rgb[0] * alpha);
            rgba[o + 1] = Math.round(raw * (1 - alpha) + rgb[1] * alpha);
            rgba[o + 2] = Math.round(raw * (1 - alpha) + rgb[2] * alpha);
            rgba[o + 3] = 255;
          }
        }}
      />

      {/* Panel 4: Spatial Topology & Boundary Error Map */}
      <div className="flex flex-col rounded-lg border border-[#1F2937] bg-[#12171D] p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#F4F4F5]">
            4. Topology Error Map
          </span>
          <span
            className={`font-mono text-[10px] ${
              hasSpatialErrors ? "text-[#FF3C3C]" : "text-[#00E673]"
            }`}
          >
            {hasSpatialErrors ? "BREACHES" : "0 BREACHES"}
          </span>
        </div>
        <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-md border border-[#1F2937] bg-[#0B0E11] p-2">
          <ErrorMapCanvas record={record} />
          {!hasSpatialErrors && (
            <div className="pointer-events-none absolute inset-x-3 bottom-3 rounded-md border border-[#00E673] bg-[#0B2B1B]/90 px-2 py-1 text-center font-mono text-[10px] font-semibold text-[#00FF88]">
              VERIFIED: 0 Topological Invariants Breached
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ErrorMapCanvas({ record }: { record: SliceAuditRecord }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { width, height, rawGray, pulpContainment, pulpFragmentation, enamelBoundary, outOfRangeMask } =
    record;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const imgData = ctx.createImageData(width, height);
    const rgba = imgData.data;
    const total = width * height;

    for (let i = 0; i < total; i++) {
      const base = Math.round((rawGray ? rawGray[i] : 40) * 0.25);
      let r = base;
      let g = base;
      let b = base;

      if (pulpContainment.errorMask[i]) {
        r = 255; g = 0; b = 85; // #FF0055
      }
      if (pulpFragmentation.islandMask[i]) {
        r = 255; g = 255; b = 0; // #FFFF00
      }
      if (enamelBoundary.errorMask[i]) {
        r = 0; g = 255; b = 255; // #00FFFF
      }
      if (outOfRangeMask[i]) {
        r = 255; g = 0; b = 255; // #FF00FF
      }

      const o = i * 4;
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = 255;
    }

    ctx.putImageData(imgData, 0, 0);
  }, [width, height, rawGray, pulpContainment, pulpFragmentation, enamelBoundary, outOfRangeMask]);

  return (
    <canvas
      ref={canvasRef}
      style={{ imageRendering: "pixelated" }}
      className="max-h-64 w-full object-contain"
    />
  );
}
