import { useCallback, useEffect, useRef, useState } from "react";
import {
  ACTIVE_ALPHA,
  AppMode,
  CLASS_INFO,
  CLASS_ORDER,
  OVERLAY_ALPHA,
  StageStatus,
  ToolMode,
  applyFloodFill,
  fillPolygon,
  getActiveClass,
  paintCircle,
  type AuditResult,
  type ClassId,
  type ImageAnnotationState,
} from "../lib/segmenterEngine";

interface AnnotationCanvasProps {
  state: ImageAnnotationState | null;
  appMode: AppMode;
  editLayer: ClassId;
  toolMode: ToolMode;
  brushSize: number;
  floodTolerance: number;
  auditResult: AuditResult | null;
  renderVersion: number;
  onPushUndo: (cls: ClassId) => void;
  onMaskMutated: () => void;
}

export function AnnotationCanvas({
  state,
  appMode,
  editLayer,
  toolMode,
  brushSize,
  floodTolerance,
  auditResult,
  renderVersion,
  onPushUndo,
  onMaskMutated,
}: AnnotationCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [panLast, setPanLast] = useState({ x: 0, y: 0 });
  const [lassoVertices, setLassoVertices] = useState<{ x: number; y: number }[]>([]);
  const [flashOn, setFlashOn] = useState(false);

  const targetClass: ClassId | null = state
    ? appMode === AppMode.EDIT
      ? editLayer
      : getActiveClass(state)
    : null;

  // Fit image when a new image is loaded
  useEffect(() => {
    if (!state || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const fitScale = Math.min(
      (rect.width - 32) / state.width,
      (rect.height - 32) / state.height
    );
    const s = Math.max(0.25, Math.min(fitScale, 8));
    setScale(s);
    setOffset({
      x: (rect.width - state.width * s) / 2,
      y: (rect.height - state.height * s) / 2,
    });
    setLassoVertices([]);
  }, [state?.filename, state?.width, state?.height]);

  // Flashing violation overlay timer (420ms, matching structure_gated_segmenter.py)
  useEffect(() => {
    if (!auditResult || auditResult.passed || !auditResult.violationMask) {
      setFlashOn(false);
      return;
    }
    setFlashOn(true);
    const id = window.setInterval(() => setFlashOn((f) => !f), 420);
    return () => window.clearInterval(id);
  }, [auditResult]);

  // Spacebar pan + Enter/Esc for polygon lasso
  const commitPolygon = useCallback(
    (verts: { x: number; y: number }[]) => {
      if (!state || !targetClass || verts.length < 3) return;
      onPushUndo(targetClass);
      const val: 0 | 1 = toolMode === ToolMode.CUT ? 0 : 1;
      fillPolygon(state.masks[targetClass], state.width, state.height, verts, val);
      setLassoVertices([]);
      onMaskMutated();
    },
    [state, targetClass, toolMode, onPushUndo, onMaskMutated]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        setSpaceHeld(true);
      } else if (
        (e.key === "Enter" || e.key === "Return") &&
        lassoVertices.length >= 3
      ) {
        e.preventDefault();
        commitPolygon(lassoVertices);
      } else if (e.key === "Escape" && lassoVertices.length > 0) {
        e.preventDefault();
        setLassoVertices([]);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpaceHeld(false);
        setIsPanning(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [lassoVertices, commitPolygon]);

  // Composite grayscale + masks + violation + polygon preview onto canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width));
    canvas.height = Math.max(1, Math.floor(rect.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#0B0E11";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (!state) return;

    if (!offscreenRef.current) {
      offscreenRef.current = document.createElement("canvas");
    }
    const off = offscreenRef.current;
    off.width = state.width;
    off.height = state.height;
    const octx = off.getContext("2d");
    if (!octx) return;

    const imgData = octx.createImageData(state.width, state.height);
    const rgba = imgData.data;
    const n = state.width * state.height;

    for (let i = 0; i < n; i++) {
      const g = state.gray[i];
      let r = g;
      let gr = g;
      let b = g;

      // Overlay prior approved / locked / active masks
      for (const cls of CLASS_ORDER) {
        if (state.masks[cls][i] === 0) continue;
        const isCurrentTarget = cls === targetClass;
        const isVisible =
          isCurrentTarget ||
          state.status[cls] === StageStatus.APPROVED ||
          appMode === AppMode.EDIT;
        if (!isVisible) continue;

        const alpha = isCurrentTarget ? ACTIVE_ALPHA : OVERLAY_ALPHA;
        const [cr, cg, cb] = CLASS_INFO[cls].rgba;
        r = Math.round(r * (1 - alpha) + cr * alpha);
        gr = Math.round(gr * (1 - alpha) + cg * alpha);
        b = Math.round(b * (1 - alpha) + cb * alpha);
      }

      // Flashing violation overlay
      if (flashOn && auditResult?.violationMask && auditResult.violationMask[i] > 0) {
        r = Math.round(r * 0.2 + 255 * 0.8);
        gr = Math.round(gr * 0.2 + 30 * 0.8);
        b = Math.round(b * 0.2 + 30 * 0.8);
      }

      const o = i * 4;
      rgba[o] = r;
      rgba[o + 1] = gr;
      rgba[o + 2] = b;
      rgba[o + 3] = 255;
    }

    octx.putImageData(imgData, 0, 0);

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      off,
      offset.x,
      offset.y,
      state.width * scale,
      state.height * scale
    );

    // Draw Polygon Lasso / Cut preview
    if (lassoVertices.length > 0) {
      const isCut = toolMode === ToolMode.CUT;
      ctx.strokeStyle = isCut ? "#FF00C8" : "#FFE600";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      lassoVertices.forEach((v, idx) => {
        const sx = v.x * scale + offset.x;
        const sy = v.y * scale + offset.y;
        if (idx === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.stroke();
      ctx.setLineDash([]);

      lassoVertices.forEach((v, idx) => {
        const sx = v.x * scale + offset.x;
        const sy = v.y * scale + offset.y;
        ctx.beginPath();
        ctx.arc(sx, sy, idx === 0 ? 6 : 3, 0, Math.PI * 2);
        ctx.fillStyle =
          idx === 0
            ? isCut
              ? "#FFFFFF"
              : "#FF5050"
            : isCut
              ? "#FF00C8"
              : "#FFE600";
        ctx.fill();
      });
    }
  }, [
    state,
    scale,
    offset,
    targetClass,
    appMode,
    flashOn,
    auditResult,
    lassoVertices,
    toolMode,
    renderVersion,
  ]);

  const toImageCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.floor((clientX - rect.left - offset.x) / scale),
      y: Math.floor((clientY - rect.top - offset.y) / scale),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!state) return;
    if (spaceHeld || e.button === 1) {
      setIsPanning(true);
      setPanLast({ x: e.clientX, y: e.clientY });
      return;
    }

    if (!targetClass) return;
    const pt = toImageCoords(e.clientX, e.clientY);

    if (toolMode === ToolMode.BRUSH || toolMode === ToolMode.ERASE) {
      onPushUndo(targetClass);
      setIsDrawing(true);
      paintCircle(
        state.masks[targetClass],
        state.width,
        state.height,
        pt.x,
        pt.y,
        brushSize,
        toolMode === ToolMode.ERASE ? 0 : 1
      );
      onMaskMutated();
    } else if (toolMode === ToolMode.FLOODFILL) {
      onPushUndo(targetClass);
      applyFloodFill(
        state.gray,
        state.masks[targetClass],
        state.width,
        state.height,
        pt.x,
        pt.y,
        floodTolerance
      );
      onMaskMutated();
    } else if (toolMode === ToolMode.LASSO || toolMode === ToolMode.CUT) {
      if (lassoVertices.length >= 3) {
        const first = lassoVertices[0];
        if (Math.abs(pt.x - first.x) < 14 && Math.abs(pt.y - first.y) < 14) {
          commitPolygon(lassoVertices);
          return;
        }
      }
      setLassoVertices((prev) => [...prev, pt]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPanning) {
      const dx = e.clientX - panLast.x;
      const dy = e.clientY - panLast.y;
      setOffset((o) => ({ x: o.x + dx, y: o.y + dy }));
      setPanLast({ x: e.clientX, y: e.clientY });
      return;
    }
    if (!isDrawing || !state || !targetClass) return;
    if (toolMode === ToolMode.BRUSH || toolMode === ToolMode.ERASE) {
      const pt = toImageCoords(e.clientX, e.clientY);
      paintCircle(
        state.masks[targetClass],
        state.width,
        state.height,
        pt.x,
        pt.y,
        brushSize,
        toolMode === ToolMode.ERASE ? 0 : 1
      );
      onMaskMutated();
    }
  };

  const handlePointerUp = () => {
    setIsPanning(false);
    setIsDrawing(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const newScale = Math.max(0.15, Math.min(20, scale * factor));
    setOffset({
      x: mx - ((mx - offset.x) / scale) * newScale,
      y: my - ((my - offset.y) / scale) * newScale,
    });
    setScale(newScale);
  };

  return (
    <div
      ref={containerRef}
      className="relative h-[520px] w-full overflow-hidden rounded-lg border border-[#1F2937] bg-[#0B0E11]"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onWheel={handleWheel}
        className={`h-full w-full touch-none ${
          spaceHeld || isPanning ? "cursor-grab" : "cursor-crosshair"
        }`}
      />
      {!state && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
          <p className="font-mono text-sm font-semibold text-[#F4F4F5]">
            No CBCT / Dental Slice Loaded
          </p>
          <p className="mt-1 max-w-md font-mono text-xs text-[#9CA3AF]">
            Load one or more cropped dental X-ray / CBCT PNG images above to start the 5-stage Structure-Gated Annotation Pipeline.
          </p>
        </div>
      )}
      {state && (
        <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-md border border-[#1F2937] bg-[#12171D]/90 px-2.5 py-1 font-mono text-[10px] text-[#9CA3AF]">
          <span>Zoom: {(scale * 100).toFixed(0)}%</span>
          <span>·</span>
          <span>Space+Drag: Pan</span>
          {(toolMode === ToolMode.LASSO || toolMode === ToolMode.CUT) && (
            <>
              <span>·</span>
              <span className="text-[#22D3EE]">
                Click vertices, Enter or click 1st point to close ({lassoVertices.length})
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
