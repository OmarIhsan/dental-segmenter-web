import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { paintGrayToCanvas, paintRgbToCanvas } from "@/lib/image-io";
import {
  CLASS_CONFIG,
  generateCompositeMaskRgb,
  generateIsolatedLayerRgbOnBlack,
  generateOverlayBlended,
  type ForegroundClassId,
} from "@/lib/segmentation";

export type ViewMode = "overlay" | "composite" | "raw" | ForegroundClassId;

interface DentalViewportProps {
  width: number | null;
  height: number | null;
  rawGray: Uint8Array | null;
  predMask: Uint8Array | null;
  viewMode: ViewMode;
  alphaPercent: number;
  sideBySide: boolean;
  fitSignal: number;
  actualSizeSignal: number;
  onZoomChange?: (zoomPct: number) => void;
}

export function DentalViewport({
  width,
  height,
  rawGray,
  predMask,
  viewMode,
  alphaPercent,
  sideBySide,
  fitSignal,
  actualSizeSignal,
  onZoomChange,
}: DentalViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const primaryCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rawCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  // Paint primary and side-by-side canvases whenever buffer/mode/alpha changes
  useEffect(() => {
    if (!width || !height || !rawGray) return;
    const primary = primaryCanvasRef.current;
    if (!primary) return;

    if (!predMask || viewMode === "raw") {
      paintGrayToCanvas(primary, rawGray, width, height);
    } else if (viewMode === "overlay") {
      const rgb = generateOverlayBlended(rawGray, predMask, alphaPercent / 100);
      paintRgbToCanvas(primary, rgb, width, height);
    } else if (viewMode === "composite") {
      const rgb = generateCompositeMaskRgb(predMask);
      paintRgbToCanvas(primary, rgb, width, height);
    } else {
      const rgb = generateIsolatedLayerRgbOnBlack(predMask, viewMode);
      paintRgbToCanvas(primary, rgb, width, height);
    }

    if (sideBySide && rawCanvasRef.current) {
      paintGrayToCanvas(rawCanvasRef.current, rawGray, width, height);
    }
  }, [width, height, rawGray, predMask, viewMode, alphaPercent, sideBySide]);

  // Fit-to-view helper (matches QGraphicsView.fitInView KeepAspectRatio)
  const fitToView = React.useCallback(() => {
    const el = containerRef.current;
    if (!el || !width || !height) return;
    const rect = el.getBoundingClientRect();
    const contentW = sideBySide ? width * 2 + 16 : width;
    const pad = 40;
    const s = Math.min((rect.width - pad) / contentW, (rect.height - pad) / height);
    const clamped = Math.max(0.25, Math.min(12, s));
    setScale(clamped);
    setPan({ x: 0, y: 0 });
    onZoomChange?.(Math.round(clamped * 100));
  }, [width, height, sideBySide, onZoomChange]);

  useEffect(() => {
    fitToView();
  }, [fitSignal, fitToView]);

  useEffect(() => {
    if (actualSizeSignal === 0) return;
    setScale(1);
    setPan({ x: 0, y: 0 });
    onZoomChange?.(100);
  }, [actualSizeSignal, onZoomChange]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!width || !height) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = e.clientX - rect.left - rect.width / 2;
    const cy = e.clientY - rect.top - rect.height / 2;

    setScale((prev) => {
      const next = Math.max(0.2, Math.min(20, prev * factor));
      const ratio = next / prev;
      setPan((p) => ({
        x: cx - (cx - p.x) * ratio,
        y: cy - (cy - p.y) * ratio,
      }));
      onZoomChange?.(Math.round(next * 100));
      return next;
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !rawGray) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    setPan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const stopDrag = () => {
    dragRef.current.active = false;
  };

  const activeLabel =
    typeof viewMode === "number"
      ? `${CLASS_CONFIG[viewMode].name} (Class ${viewMode})`
      : viewMode === "overlay"
        ? `Merged Overlay (${alphaPercent}%)`
        : viewMode === "composite"
          ? "Full Composite"
          : "Raw Slice";

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={stopDrag}
      onMouseLeave={stopDrag}
      className="relative flex-1 overflow-hidden rounded-lg border border-[#1F2937] bg-[#0B0E11] select-none cursor-grab active:cursor-grabbing"
    >
      {/* Subtle radiographic grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            "radial-gradient(#1F2937 1px, transparent 1px)",
          backgroundSize: "20px 20px",
        }}
      />

      {!rawGray ? (
        <div className="relative z-10 flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
          <div className="rounded-full border border-[#22D3EE]/30 bg-[#22D3EE]/10 px-3 py-1 text-[11px] font-semibold text-[#22D3EE]">
            VIEWPORT READY
          </div>
          <p className="font-display text-base font-semibold text-[#F4F4F5]">
            Select or drop dental CBCT slice(s) to begin
          </p>
          <p className="max-w-md text-xs text-[#9CA3AF]">
            Supports PNG, JPG, TIFF, and BMP slices, or load a pre-computed validation slice from the sidebar.
            Mouse-wheel zooms under cursor; drag pans.
          </p>
        </div>
      ) : (
        <div className="relative flex h-full w-full items-center justify-center">
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
              transformOrigin: "center center",
            }}
            className="flex items-center gap-4 transition-transform duration-75 ease-out"
          >
            {sideBySide && (
              <div className="flex flex-col items-center gap-1">
                <canvas
                  ref={rawCanvasRef}
                  className="rounded border border-[#1F2937] shadow-lg"
                  style={{ imageRendering: scale >= 3 ? "pixelated" : "auto" }}
                />
                <span className="font-mono-tech text-[9px] text-[#9CA3AF]">RAW CBCT</span>
              </div>
            )}
            <div className="flex flex-col items-center gap-1">
              <canvas
                ref={primaryCanvasRef}
                className="rounded border border-[#1F2937] shadow-lg"
                style={{ imageRendering: scale >= 3 ? "pixelated" : "auto" }}
              />
              {sideBySide && (
                <span className="font-mono-tech text-[9px] text-[#22D3EE]">{activeLabel.toUpperCase()}</span>
              )}
            </div>
          </div>
        </div>
      )}

      {rawGray && (
        <div className="pointer-events-none absolute bottom-2.5 left-3 z-10 flex items-center gap-2 rounded-md border border-[#1F2937] bg-[#12171D]/90 px-2.5 py-1 text-[11px] text-[#9CA3AF]">
          <span className="font-semibold text-[#F4F4F5]">{activeLabel}</span>
          <span>•</span>
          <span className="font-mono-tech">
            {width}×{height} px
          </span>
        </div>
      )}
    </div>
  );
}
