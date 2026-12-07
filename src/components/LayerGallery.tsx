import { useEffect, useRef } from "react";
import { paintRgbToCanvas } from "@/lib/image-io";
import {
  CLASS_CONFIG,
  FOREGROUND_CLASSES,
  generateIsolatedLayerRgbOnBlack,
  type ClassMetric,
  type ForegroundClassId,
} from "@/lib/segmentation";
import { cn } from "@/lib/utils";
import type { ViewMode } from "./DentalViewport";

interface LayerCardProps {
  classId: ForegroundClassId;
  width: number | null;
  height: number | null;
  predMask: Uint8Array | null;
  metric?: ClassMetric;
  selected: boolean;
  onSelect: (classId: ForegroundClassId) => void;
}

function LayerThumbnailCard({
  classId,
  width,
  height,
  predMask,
  metric,
  selected,
  onSelect,
}: LayerCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const conf = CLASS_CONFIG[classId];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !predMask || !width || !height) return;
    const rgb = generateIsolatedLayerRgbOnBlack(predMask, classId, conf.color_rgb);
    paintRgbToCanvas(canvas, rgb, width, height);
  }, [predMask, width, height, classId, conf.color_rgb]);

  const statsText = metric
    ? `${metric.pixel_count.toLocaleString()} px (${metric.area_percentage}%)`
    : "0 px (0.0%)";

  return (
    <button
      type="button"
      onClick={() => onSelect(classId)}
      style={{ borderColor: selected ? conf.hex : undefined }}
      className={cn(
        "flex w-[142px] shrink-0 flex-col gap-1.5 rounded-lg border p-2 text-left transition-colors cursor-pointer",
        selected
          ? "border-2 bg-[#1B222C]"
          : "border-[#1F2937] bg-[#12171D] hover:border-[#374151] hover:bg-[#171E26]"
      )}
      title={`Click to isolate ${conf.name}: ${conf.description}`}
    >
      <div className="flex items-center gap-1.5">
        <span
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: conf.hex }}
        />
        <span className="truncate text-[11px] font-bold text-[#F4F4F5]">
          {conf.name}
        </span>
      </div>

      <div className="flex h-[88px] w-full items-center justify-center overflow-hidden rounded border border-[#1F2937] bg-[#0B0E11]">
        {predMask && width && height ? (
          <canvas
            ref={canvasRef}
            className="max-h-full max-w-full object-contain"
          />
        ) : (
          <span className="font-mono-tech text-[10px] text-[#5C5852]">No mask</span>
        )}
      </div>

      <div className="font-mono-tech truncate text-center text-[10px] text-[#9CA3AF]">
        {statsText}
      </div>
    </button>
  );
}

export function LayerGallery({
  width,
  height,
  predMask,
  metrics,
  viewMode,
  onSelectClass,
}: {
  width: number | null;
  height: number | null;
  predMask: Uint8Array | null;
  metrics: Record<string, ClassMetric> | null;
  viewMode: ViewMode;
  onSelectClass: (classId: ForegroundClassId) => void;
}) {
  return (
    <div className="rounded-lg border border-[#1F2937] bg-[#12171D] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-bold tracking-wider text-[#9CA3AF] uppercase">
          Anatomical Layer Decomposition (Click Thumbnail to Preview)
        </span>
        <span className="font-mono-tech text-[10px] text-[#9CA3AF]">
          6-Class Raw nnU-Net Output
        </span>
      </div>
      <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
        {FOREGROUND_CLASSES.map((cid) => {
          const conf = CLASS_CONFIG[cid];
          return (
            <LayerThumbnailCard
              key={cid}
              classId={cid}
              width={width}
              height={height}
              predMask={predMask}
              metric={metrics?.[conf.name]}
              selected={viewMode === cid}
              onSelect={onSelectClass}
            />
          );
        })}
      </div>
    </div>
  );
}
