import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Columns2,
  Download,
  FileJson,
  FolderOpen,
  Maximize2,
  Play,
  Scan,
  Trash2,
  Upload,
} from "lucide-react";
import { DentalViewport, type ViewMode } from "@/components/DentalViewport";
import { LayerGallery } from "@/components/LayerGallery";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, Progress, Separator } from "@/components/ui/feedback";
import { Slider } from "@/components/ui/slider";
import {
  base64ToUint8,
  buildClientExportZip,
  decodeImageToGrayscale,
  decodeMaskPng,
  triggerDownload,
} from "@/lib/image-io";
import {
  SUPPORTED_EXTENSIONS,
  type CaseMetadata,
  type ClassMetric,
  type ForegroundClassId,
} from "@/lib/segmentation";
import { cn } from "@/lib/utils";

interface QueueItem {
  id: string;
  fileName: string;
  caseId: string;
  width: number;
  height: number;
  rawGray: Uint8Array;
  rawGrayB64: string;
  presetMask?: Uint8Array;
  status: "Pending" | "Processing" | "Completed" | "Error";
  errorMsg?: string;
  result?: {
    predMask: Uint8Array;
    predMaskB64: string;
    metrics: Record<string, ClassMetric>;
    metadata: CaseMetadata;
    inferenceTime: number;
  };
}

interface HealthInfo {
  ok: boolean;
  runtime: string;
  device_mode: string;
  inference_api_configured: boolean;
  inference_bridge_reachable: boolean;
}

const SAMPLE_CASES = [
  { id: "dental_016_0000", label: "Sample: dental_016" },
  { id: "dental_004_0000", label: "Sample: dental_004" },
] as const;

export function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("overlay");
  const [alphaPercent, setAlphaPercent] = useState<number>(55);
  const [sideBySide, setSideBySide] = useState<boolean>(false);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [fitSignal, setFitSignal] = useState<number>(0);
  const [actualSizeSignal, setActualSizeSignal] = useState<number>(0);

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [statusText, setStatusText] = useState<string>("Ready. Select dental slices to begin.");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  const selectedItem = queue.find((item) => item.id === selectedId) ?? null;

  useEffect(() => {
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: HealthInfo | null) => {
        if (data) setHealth(data);
      })
      .catch(() => {
        setHealth(null);
      });
  }, []);

  const addFilesToQueue = useCallback(async (files: FileList | File[]) => {
    setErrorBanner(null);
    const list = Array.from(files);
    const added: QueueItem[] = [];

    for (const file of list) {
      const extMatch = file.name.toLowerCase().match(/\.[^.]+$/);
      const ext = extMatch ? extMatch[0] : "";
      if (!SUPPORTED_EXTENSIONS.has(ext)) {
        continue;
      }

      const decoded = await decodeImageToGrayscale(file);
      const caseId = file.name.replace(/\.[^.]+$/, "");
      added.push({
        id: `${file.name}__${file.size}__${file.lastModified}`,
        fileName: file.name,
        caseId,
        width: decoded.width,
        height: decoded.height,
        rawGray: decoded.rawGray,
        rawGrayB64: decoded.rawGrayB64,
        status: "Pending",
      });
    }

    if (added.length === 0) {
      setErrorBanner("No supported dental slice files found (.png, .jpg, .jpeg, .tif, .tiff, .bmp).");
      return;
    }

    setQueue((prev) => {
      const existingIds = new Set(prev.map((p) => p.id));
      const uniqueNew = added.filter((a) => !existingIds.has(a.id));
      const next = [...prev, ...uniqueNew];
      setStatusText(`${next.length} slice(s) in queue. Ready to segment.`);
      return next;
    });

    if (added[0]) {
      setSelectedId((prev) => prev ?? added[0].id);
      setFitSignal((s) => s + 1);
    }
  }, []);

  const loadSampleCase = async (sampleId: string) => {
    setErrorBanner(null);
    setStatusText(`Loading sample ${sampleId}...`);
    try {
      const [rawRes, maskRes] = await Promise.all([
        fetch(`/samples/${sampleId}/00_raw_slice.png`),
        fetch(`/samples/${sampleId}/prediction_raw_mask.png`),
      ]);
      if (!rawRes.ok || !maskRes.ok) {
        throw new Error(`Sample ${sampleId} assets unavailable.`);
      }
      const [rawBlob, maskBlob] = await Promise.all([rawRes.blob(), maskRes.blob()]);
      const [decodedRaw, decodedMask] = await Promise.all([
        decodeImageToGrayscale(rawBlob),
        decodeMaskPng(maskBlob),
      ]);

      const newItem: QueueItem = {
        id: `sample__${sampleId}`,
        fileName: `${sampleId}.png`,
        caseId: sampleId,
        width: decodedRaw.width,
        height: decodedRaw.height,
        rawGray: decodedRaw.rawGray,
        rawGrayB64: decodedRaw.rawGrayB64,
        presetMask: decodedMask.mask,
        status: "Pending",
      };

      setQueue((prev) => {
        const filtered = prev.filter((item) => item.id !== newItem.id);
        return [...filtered, newItem];
      });
      setSelectedId(newItem.id);
      setFitSignal((s) => s + 1);
      setStatusText(`Sample ${sampleId} queued. Click Run Multi-Class Segmentation.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to load sample case.");
    }
  };

  const handleClearQueue = () => {
    setQueue([]);
    setSelectedId(null);
    setProgress(0);
    setStatusText("Queue cleared.");
    setErrorBanner(null);
  };

  const handleRunSegmentation = async () => {
    if (queue.length === 0) {
      setErrorBanner("No slices queued. Please select or drop at least one dental CBCT image to segment.");
      return;
    }

    setErrorBanner(null);
    setIsRunning(true);
    setProgress(5);
    const batchT0 = performance.now();
    let processedCount = 0;

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      const pctBase = Math.round((i / queue.length) * 80) + 10;
      setProgress(pctBase);
      setStatusText(`Processing (${i + 1}/${queue.length}): ${item.fileName}...`);

      setQueue((prev) =>
        prev.map((q) => (q.id === item.id ? { ...q, status: "Processing", errorMsg: undefined } : q))
      );

      try {
        let predMaskB64: string | undefined;
        if (item.presetMask) {
          let bin = "";
          const chunk = 0x8000;
          for (let k = 0; k < item.presetMask.length; k += chunk) {
            bin += String.fromCharCode(...item.presetMask.subarray(k, k + chunk));
          }
          predMaskB64 = btoa(bin);
        }

        const res = await fetch("/api/segment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            case_id: item.caseId,
            filename: item.fileName,
            width: item.width,
            height: item.height,
            raw_gray_b64: item.rawGrayB64,
            pred_mask_b64: predMaskB64,
          }),
        });

        const payload = await res.json();
        if (!res.ok) {
          throw new Error(payload?.message || payload?.error || `HTTP ${res.status}`);
        }

        const predMask = base64ToUint8(payload.pred_mask_b64);
        const resultObj = {
          predMask,
          predMaskB64: payload.pred_mask_b64 as string,
          metrics: payload.metrics as Record<string, ClassMetric>,
          metadata: payload.metadata as CaseMetadata,
          inferenceTime: payload.inference_time_seconds as number,
        };

        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: "Completed", result: resultObj } : q
          )
        );
        setSelectedId(item.id);
        setFitSignal((s) => s + 1);
        processedCount++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Inference failed.";
        setQueue((prev) =>
          prev.map((q) =>
            q.id === item.id ? { ...q, status: "Error", errorMsg: msg } : q
          )
        );
        setErrorBanner(msg);
        setStatusText(`Inference error on ${item.fileName}`);
      }
    }

    const elapsedSec = ((performance.now() - batchT0) / 1000).toFixed(2);
    setProgress(100);
    setStatusText(`✓ Successfully processed ${processedCount} slice(s) in ${elapsedSec} seconds.`);
    setIsRunning(false);
  };

  const handleExportMetadata = () => {
    if (!selectedItem?.result) return;
    const blob = new Blob([JSON.stringify(selectedItem.result.metadata, null, 2)], {
      type: "application/json",
    });
    triggerDownload(blob, `${selectedItem.caseId}_metadata.json`);
  };

  const handleExportZip = async () => {
    if (!selectedItem?.result) return;
    setIsExporting(true);
    try {
      const res = await fetch("/api/export-zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          case_id: selectedItem.caseId,
          filename: selectedItem.fileName,
          width: selectedItem.width,
          height: selectedItem.height,
          raw_gray_b64: selectedItem.rawGrayB64,
          pred_mask_b64: selectedItem.result.predMaskB64,
          inference_time_seconds: selectedItem.result.inferenceTime,
          alpha: alphaPercent / 100,
          timestamp: selectedItem.result.metadata.timestamp,
        }),
      });
      if (res.ok) {
        const blob = await res.blob();
        triggerDownload(blob, `${selectedItem.caseId}_segmentation_assets.zip`);
      } else {
        throw new Error("Server zip failed");
      }
    } catch {
      const blob = await buildClientExportZip({
        caseId: selectedItem.caseId,
        width: selectedItem.width,
        height: selectedItem.height,
        rawGray: selectedItem.rawGray,
        predMask: selectedItem.result.predMask,
        alpha: alphaPercent / 100,
        metadata: selectedItem.result.metadata,
      });
      triggerDownload(blob, `${selectedItem.caseId}_segmentation_assets.zip`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleSelectClass = (classId: ForegroundClassId) => {
    setViewMode(classId);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0B0E11] text-[#F4F4F5] lg:flex-row">
      {/* ── LEFT SIDEBAR: CONTROL & BATCH QUEUE PANEL ─────────────────────────── */}
      <aside className="flex w-full shrink-0 flex-col gap-3 border-b border-[#1F2937] bg-[#0B0E11] p-3 lg:h-full lg:w-[370px] lg:border-r lg:border-b-0">
        {/* Brand Header */}
        <Card>
          <CardHeader className="p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scan className="size-4 text-[#22D3EE]" />
                <CardTitle className="text-sm text-[#00e676] tracking-wide">
                  CBCT SEGMENTATION WORKSTATION
                </CardTitle>
              </div>
              <Badge variant={health?.inference_bridge_reachable ? "emerald" : "default"}>
                {health?.inference_bridge_reachable ? "CPU Bridge Live" : "CPU Mode Locked"}
              </Badge>
            </div>
            <p className="text-[11px] text-[#9CA3AF]">
              nnU-Net v2 Multi-Class Dental CBCT Engine • 6 Anatomical Classes
            </p>
          </CardHeader>
        </Card>

        {/* Drag-and-Drop & File Actions */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files.length > 0) {
              void addFilesToQueue(e.dataTransfer.files);
            }
          }}
          className={cn(
            "flex flex-col gap-2 rounded-lg border border-dashed p-3 transition-colors",
            isDragging
              ? "border-[#22D3EE] bg-[#22D3EE]/10"
              : "border-[#1F2937] bg-[#12171D]"
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".png,.jpg,.jpeg,.tif,.tiff,.bmp"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                void addFilesToQueue(e.target.files);
                e.target.value = "";
              }
            }}
          />

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              disabled={isRunning}
              onClick={() => fileInputRef.current?.click()}
            >
              <FolderOpen data-icon="inline-start" />
              Select Image(s)
            </Button>
            <Button
              variant="outline"
              disabled={isRunning || queue.length === 0}
              onClick={handleClearQueue}
            >
              <Trash2 data-icon="inline-start" />
              Clear
            </Button>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
            <span className="flex items-center gap-1">
              <Upload className="size-3 text-[#22D3EE]" />
              Drop PNG, JPG, TIFF, BMP
            </span>
            <div className="flex items-center gap-1">
              {SAMPLE_CASES.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => void loadSampleCase(sc.id)}
                  className="rounded border border-[#1F2937] bg-[#171E26] px-1.5 py-0.5 text-[10px] font-medium text-[#22D3EE] hover:border-[#22D3EE]/50 cursor-pointer"
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Primary CTA */}
        <Button
          variant="emerald"
          size="lg"
          disabled={isRunning || queue.length === 0}
          onClick={() => void handleRunSegmentation()}
          className="w-full"
        >
          <Play data-icon="inline-start" />
          {isRunning ? "Segmenting..." : "Run Multi-Class Segmentation"}
        </Button>

        {errorBanner && (
          <Alert variant="error" title="Pipeline Notice">
            {errorBanner}
          </Alert>
        )}

        {/* Batch File Queue Table */}
        <div className="flex min-h-0 flex-1 flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-wider text-[#9CA3AF] uppercase">
              Batch File Queue ({queue.length})
            </span>
          </div>

          <div className="flex-1 overflow-auto rounded-lg border border-[#1F2937] bg-[#12171D]">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="sticky top-0 bg-[#0B0E11] text-[10px] font-bold text-[#9CA3AF] uppercase border-b border-[#1F2937]">
                <tr>
                  <th className="px-2.5 py-2">File Name</th>
                  <th className="px-2 py-2 text-center">Dimensions</th>
                  <th className="px-2.5 py-2 text-center">Status</th>
                </tr>
              </thead>
              <tbody>
                {queue.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-3 py-8 text-center text-[#5C5852]">
                      No slices queued
                    </td>
                  </tr>
                ) : (
                  queue.map((item) => {
                    const isSel = item.id === selectedId;
                    return (
                      <tr
                        key={item.id}
                        onClick={() => {
                          setSelectedId(item.id);
                          setFitSignal((s) => s + 1);
                        }}
                        className={cn(
                          "border-b border-[#1F2937]/60 cursor-pointer transition-colors",
                          isSel ? "bg-[#22D3EE]/12" : "hover:bg-[#171E26]"
                        )}
                      >
                        <td className="max-w-[155px] truncate px-2.5 py-2 font-medium text-[#F4F4F5]">
                          {item.fileName}
                        </td>
                        <td className="font-mono-tech px-2 py-2 text-center text-[#9CA3AF]">
                          {item.width}×{item.height}
                        </td>
                        <td className="px-2.5 py-2 text-center font-semibold">
                          <span
                            className={cn(
                              item.status === "Completed" && "text-[#00e676]",
                              item.status === "Pending" && "text-[#ffd740]",
                              item.status === "Processing" && "text-[#22D3EE]",
                              item.status === "Error" && "text-[#FF1744]"
                            )}
                          >
                            {item.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Status & Progress Area */}
        <Card>
          <CardContent className="flex flex-col gap-2 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#F4F4F5] leading-snug">
                {statusText}
              </span>
              <span className="font-mono-tech text-[10px] text-[#22D3EE]">{progress}%</span>
            </div>
            <Progress value={progress} />
          </CardContent>
        </Card>

        {/* Export & Metrics Summary */}
        <Card>
          <CardContent className="flex flex-col gap-2 p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#9CA3AF]">Case Resolution</span>
              <span className="font-mono-tech font-semibold text-[#F4F4F5]">
                {selectedItem ? `${selectedItem.width}×${selectedItem.height} px` : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#9CA3AF]">Inference Time</span>
              <span className="font-mono-tech font-semibold text-[#00e676]">
                {selectedItem?.result ? `${selectedItem.result.inferenceTime} s` : "—"}
              </span>
            </div>
            <Separator />
            <div className="flex items-center gap-2">
              <Button
                variant="default"
                size="sm"
                className="flex-1"
                disabled={!selectedItem?.result || isExporting}
                onClick={() => void handleExportZip()}
              >
                <Download data-icon="inline-start" />
                {isExporting ? "Packing..." : "Export All (ZIP)"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={!selectedItem?.result}
                onClick={handleExportMetadata}
              >
                <FileJson data-icon="inline-start" />
                JSON
              </Button>
            </div>
          </CardContent>
        </Card>
      </aside>

      {/* ── RIGHT PANEL: VIEWPORT & ANATOMICAL LAYER GALLERY ──────────────────── */}
      <main className="flex min-h-0 flex-1 flex-col gap-2.5 p-3">
        {/* Top Control Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1F2937] bg-[#12171D] px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[#F4F4F5]">View Mode:</span>
            <div className="flex items-center rounded-lg border border-[#1F2937] bg-[#0B0E11] p-0.5">
              {(
                [
                  { id: "overlay", label: "Merged Overlay" },
                  { id: "composite", label: "Full Composite" },
                  { id: "raw", label: "Raw Slice" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewMode(m.id)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer",
                    viewMode === m.id
                      ? "bg-[#22D3EE] text-[#0B0E11]"
                      : "text-[#9CA3AF] hover:text-[#F4F4F5]"
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <Button
              variant={sideBySide ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setSideBySide((v) => !v);
                setFitSignal((s) => s + 1);
              }}
            >
              <Columns2 data-icon="inline-start" />
              Side-by-Side
            </Button>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#9CA3AF]">Overlay Alpha:</span>
              <div className="w-24">
                <Slider
                  min={10}
                  max={95}
                  step={1}
                  value={[alphaPercent]}
                  onValueChange={(vals) => {
                    if (vals[0] !== undefined) setAlphaPercent(vals[0]);
                  }}
                />
              </div>
              <span className="font-mono-tech w-9 text-right text-[11px] font-bold text-[#00e676]">
                {alphaPercent}%
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="font-mono-tech text-[11px] text-[#9CA3AF]">
                {zoomPercent}%
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setFitSignal((s) => s + 1)}
              >
                <Maximize2 data-icon="inline-start" />
                Fit
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setActualSizeSignal((s) => s + 1)}
              >
                1:1
              </Button>
            </div>
          </div>
        </div>

        {/* High-Resolution Interactive Viewport */}
        <DentalViewport
          width={selectedItem?.width ?? null}
          height={selectedItem?.height ?? null}
          rawGray={selectedItem?.rawGray ?? null}
          predMask={selectedItem?.result?.predMask ?? null}
          viewMode={viewMode}
          alphaPercent={alphaPercent}
          sideBySide={sideBySide}
          fitSignal={fitSignal}
          actualSizeSignal={actualSizeSignal}
          onZoomChange={setZoomPercent}
        />

        {/* Bottom Anatomical Layer Decomposition Gallery */}
        <LayerGallery
          width={selectedItem?.width ?? null}
          height={selectedItem?.height ?? null}
          predMask={selectedItem?.result?.predMask ?? null}
          metrics={selectedItem?.result?.metrics ?? null}
          viewMode={viewMode}
          onSelectClass={handleSelectClass}
        />

        {/* Footer Status Strip */}
        <div className="flex items-center justify-between px-1 text-[10px] text-[#9CA3AF]">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="size-3 text-[#00e676]" />
            100% Raw nnU-Net Integer Mask Parity (0–5) • Zero Synthetic Filtering
          </span>
          <span className="font-mono-tech">
            Runtime: {health?.runtime ?? "bun"} • Palette: #0B0E11 / #22D3EE
          </span>
        </div>
      </main>
    </div>
  );
}

export default App;
