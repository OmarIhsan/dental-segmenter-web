import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FolderOpen,
  Lock,
  RotateCcw,
  ShieldCheck,
  Undo2,
  XCircle,
} from "lucide-react";
import {
  AppMode,
  CLASS_INFO,
  CLASS_ORDER,
  StageStatus,
  ToolMode,
  UNDO_DEPTH,
  applyConstraintsToState,
  applyThresholdMask,
  auditClassStructure,
  compileMulticlassMask,
  createInitialState,
  decodeImageFile,
  exportMaskAsPng,
  fillHoles,
  generatePdlBand,
  getActiveClass,
  morphClose,
  type AuditResult,
  type ClassId,
  type ImageAnnotationState,
} from "./lib/segmenterEngine";
import { AnnotationCanvas } from "./components/AnnotationCanvas";

const SUPPORTED_EXT_RE = /\.(png|tif|tiff|jpg|jpeg|bmp)$/i;

export function App() {
  const [images, setImages] = useState<ImageAnnotationState[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [appMode, setAppMode] = useState<AppMode>(AppMode.ANNOTATE);
  const [editLayer, setEditLayer] = useState<ClassId>(1);
  const [toolMode, setToolMode] = useState<ToolMode>(ToolMode.THRESHOLD);
  const [brushSize, setBrushSize] = useState<number>(12);
  const [thresholdVal, setThresholdVal] = useState<number>(160);
  const [floodTolerance, setFloodTolerance] = useState<number>(15);
  const [pdlBandWidth, setPdlBandWidth] = useState<number>(3);
  const [auditResult, setAuditResult] = useState<AuditResult | null>(null);
  const [renderVersion, setRenderVersion] = useState<number>(0);
  const [statusBanner, setStatusBanner] = useState<string>(
    "Load dental CBCT / X-ray PNGs to start the 5-stage Structure-Gated Annotation Pipeline."
  );

  const currentState = images[currentIndex] ?? null;
  const activeClass = currentState ? getActiveClass(currentState) : null;
  const targetClass: ClassId | null =
    appMode === AppMode.EDIT ? editLayer : activeClass;

  const bumpRender = useCallback(() => {
    setRenderVersion((v) => v + 1);
  }, []);

  // Auto-select default tool when active class changes in Annotate Mode
  useEffect(() => {
    if (appMode === AppMode.ANNOTATE && activeClass) {
      setToolMode(CLASS_INFO[activeClass].tools[0]);
    }
  }, [appMode, activeClass]);

  const handleLoadFiles = async (fileList: FileList | null) => {
    if (!fileList) return;
    const files = Array.from(fileList)
      .filter((f) => SUPPORTED_EXT_RE.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (files.length === 0) {
      setStatusBanner("No supported image files found (.png, .tif, .jpg, .bmp).");
      return;
    }

    const loaded: ImageAnnotationState[] = [];
    for (const file of files) {
      const { gray, width, height } = await decodeImageFile(file);
      loaded.push(createInitialState(file.name, gray, width, height));
    }
    setImages(loaded);
    setCurrentIndex(0);
    setAppMode(AppMode.ANNOTATE);
    setAuditResult(null);
    setStatusBanner(`Loaded ${loaded.length} slice(s). Stage 1: Annotate Enamel.`);
    bumpRender();
  };

  const handlePushUndo = useCallback(
    (cls: ClassId) => {
      if (!currentState) return;
      const stack = currentState.undoStacks[cls];
      stack.push(currentState.masks[cls].slice());
      if (stack.length > UNDO_DEPTH) stack.shift();
    },
    [currentState]
  );

  const handleMaskMutated = useCallback(() => {
    if (!currentState) return;
    applyConstraintsToState(currentState);
    setAuditResult(null);
    bumpRender();
  }, [currentState, bumpRender]);

  const handleUndo = useCallback(() => {
    if (!currentState || !targetClass) return;
    const stack = currentState.undoStacks[targetClass];
    const prev = stack.pop();
    if (!prev) {
      setStatusBanner("Nothing to undo on current layer.");
      return;
    }
    currentState.masks[targetClass] = prev;
    setAuditResult(null);
    setStatusBanner(`Undid last action on ${CLASS_INFO[targetClass].name}.`);
    bumpRender();
  }, [currentState, targetClass, bumpRender]);

  const handleResetMask = useCallback(() => {
    if (!currentState || !targetClass) return;
    handlePushUndo(targetClass);
    currentState.masks[targetClass].fill(0);
    setAuditResult(null);
    setStatusBanner(`Reset ${CLASS_INFO[targetClass].name} mask.`);
    bumpRender();
  }, [currentState, targetClass, handlePushUndo, bumpRender]);

  const handleRunAudit = useCallback(() => {
    if (!currentState || !targetClass) return;
    applyConstraintsToState(currentState);
    const res = auditClassStructure(targetClass, currentState);
    setAuditResult(res);
    setStatusBanner(res.summary);
    bumpRender();
  }, [currentState, targetClass, bumpRender]);

  const handleApproveStage = useCallback(() => {
    if (!currentState || !activeClass) return;
    applyConstraintsToState(currentState);
    const res = auditClassStructure(activeClass, currentState);
    setAuditResult(res);
    if (!res.passed) {
      setStatusBanner(`Cannot approve ${CLASS_INFO[activeClass].name}: ${res.summary}`);
      bumpRender();
      return;
    }
    currentState.approved[activeClass] = true;
    currentState.status[activeClass] = StageStatus.APPROVED;
    const idx = CLASS_ORDER.indexOf(activeClass);
    if (idx + 1 < CLASS_ORDER.length) {
      const nextCls = CLASS_ORDER[idx + 1];
      currentState.status[nextCls] = StageStatus.ACTIVE;
      setStatusBanner(
        `Approved ${CLASS_INFO[activeClass].name}. Unlocked Stage ${nextCls}: ${CLASS_INFO[nextCls].name}.`
      );
    } else {
      setStatusBanner("All 5 anatomical stages approved! Ready to export multi-class mask.");
    }
    setAuditResult(null);
    bumpRender();
  }, [currentState, activeClass, bumpRender]);

  const handleApplyThreshold = (val: number) => {
    setThresholdVal(val);
    if (!currentState || !targetClass) return;
    handlePushUndo(targetClass);
    currentState.masks[targetClass] = applyThresholdMask(
      currentState.gray,
      currentState.width,
      currentState.height,
      val
    );
    handleMaskMutated();
  };

  const handleMorphCloseFill = () => {
    if (!currentState || !targetClass) return;
    handlePushUndo(targetClass);
    const closed = morphClose(
      currentState.masks[targetClass],
      currentState.width,
      currentState.height,
      3
    );
    currentState.masks[targetClass] = fillHoles(
      closed,
      currentState.width,
      currentState.height
    );
    handleMaskMutated();
    setStatusBanner("Applied Morph Close + Fill Holes.");
  };

  const handleGeneratePdlBand = () => {
    if (!currentState) return;
    handlePushUndo(4);
    currentState.masks[4] = generatePdlBand(
      currentState.gray,
      currentState.masks[1],
      currentState.masks[2],
      currentState.width,
      currentState.height,
      pdlBandWidth
    );
    handleMaskMutated();
    setStatusBanner(`Generated PDL band (width ${pdlBandWidth} px) around Dentin.`);
  };

  const handleExportCompiled = () => {
    if (!currentState) return;
    applyConstraintsToState(currentState);
    const compiled = compileMulticlassMask(currentState);
    const stem = currentState.filename.replace(/\.[^.]+$/, "");
    exportMaskAsPng(
      compiled,
      currentState.width,
      currentState.height,
      `${stem}_multiclass.png`
    );
    setStatusBanner(`Exported compiled 6-class uint8 PNG: ${stem}_multiclass.png`);
  };

  // Keyboard shortcuts matching structure_gated_segmenter.py
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();
      if (k === "a") {
        setCurrentIndex((i) => Math.max(0, i - 1));
        setAuditResult(null);
      } else if (k === "d") {
        setCurrentIndex((i) => Math.min(images.length - 1, i + 1));
        setAuditResult(null);
      } else if (k === "v") {
        handleRunAudit();
      } else if (k === "s") {
        handleApproveStage();
      } else if (k === "z") {
        handleUndo();
      } else if (k === "r") {
        handleResetMask();
      } else if (k === "f") {
        setAppMode((m) => {
          const next = m === AppMode.ANNOTATE ? AppMode.EDIT : AppMode.ANNOTATE;
          setToolMode(next === AppMode.EDIT ? ToolMode.BRUSH : ToolMode.BRUSH);
          return next;
        });
      } else if (k === "[") {
        setBrushSize((b) => Math.max(1, b - 2));
      } else if (k === "]") {
        setBrushSize((b) => Math.min(40, b + 2));
      } else if (appMode === AppMode.EDIT) {
        if (["1", "2", "3", "4", "5"].includes(k)) {
          setEditLayer(Number(k) as ClassId);
        } else if (k === "b") {
          setToolMode(ToolMode.BRUSH);
        } else if (k === "e") {
          setToolMode(ToolMode.ERASE);
        } else if (k === "x") {
          setToolMode(ToolMode.CUT);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    images.length,
    appMode,
    handleRunAudit,
    handleApproveStage,
    handleUndo,
    handleResetMask,
  ]);

  const availableTools: ToolMode[] =
    appMode === AppMode.EDIT
      ? [ToolMode.BRUSH, ToolMode.ERASE, ToolMode.CUT]
      : targetClass
        ? CLASS_INFO[targetClass].tools
        : [];

  return (
    <div className="min-h-screen bg-[#0B0E11] text-[#F4F4F5]">
      {/* Top Toolbar */}
      <header className="border-b border-[#1F2937] bg-[#12171D]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#1F2937] bg-[#0B0E11] px-2.5 py-0.5 font-mono text-[10px] text-[#22D3EE]">
              <span>structure_gated_segmenter.py · v2.0 (React Port)</span>
            </div>
            <h1 className="mt-1 text-lg font-bold tracking-tight sm:text-xl">
              Structure-Gated Dental Annotation Suite
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#38BDF8] bg-[#38BDF8] px-3 py-1.5 font-semibold text-[#0B0E11] hover:opacity-90">
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Load Images</span>
              <input
                type="file"
                multiple
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleLoadFiles(e.target.files)}
              />
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#0B0E11] px-3 py-1.5 text-[#F4F4F5] hover:border-[#22D3EE]">
              <FolderOpen className="h-3.5 w-3.5 text-[#22D3EE]" aria-hidden="true" />
              <span>Folder</span>
              <input
                type="file"
                multiple
                {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                className="hidden"
                onChange={(e) => void handleLoadFiles(e.target.files)}
              />
            </label>

            {images.length > 0 && (
              <div className="flex items-center gap-1 rounded-lg border border-[#1F2937] bg-[#0B0E11] px-2 py-1">
                <button
                  type="button"
                  onClick={() => {
                    setCurrentIndex((i) => Math.max(0, i - 1));
                    setAuditResult(null);
                  }}
                  disabled={currentIndex === 0}
                  className="p-0.5 text-[#9CA3AF] hover:text-[#F4F4F5] disabled:opacity-30"
                  title="Previous (A)"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-1 text-[11px] text-[#F4F4F5]">
                  {currentIndex + 1}/{images.length} · {currentState?.filename}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCurrentIndex((i) => Math.min(images.length - 1, i + 1));
                    setAuditResult(null);
                  }}
                  disabled={currentIndex >= images.length - 1}
                  className="p-0.5 text-[#9CA3AF] hover:text-[#F4F4F5] disabled:opacity-30"
                  title="Next (D)"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}

            <button
              type="button"
              disabled={!currentState}
              onClick={() => {
                setAppMode((m) =>
                  m === AppMode.ANNOTATE ? AppMode.EDIT : AppMode.ANNOTATE
                );
                setToolMode(ToolMode.BRUSH);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 transition-colors disabled:opacity-40 ${
                appMode === AppMode.EDIT
                  ? "border-[#FFCD56] bg-[#FFCD56]/15 text-[#FFCD56]"
                  : "border-[#1F2937] bg-[#0B0E11] text-[#9CA3AF] hover:text-[#F4F4F5]"
              }`}
              title="Toggle Edit Mode (F)"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>{appMode === AppMode.EDIT ? "Edit Mode (F)" : "Annotate Mode"}</span>
            </button>

            <button
              type="button"
              disabled={!currentState}
              onClick={handleExportCompiled}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#0B0E11] px-3 py-1.5 text-[#22D3EE] hover:border-[#22D3EE] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Compile &amp; Export PNG</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="mx-auto grid max-w-7xl gap-4 px-4 py-5 sm:px-6 lg:grid-cols-12">
        {/* Left Sidebar: 5-Stage Gated Pipeline */}
        <aside className="space-y-4 lg:col-span-4">
          <div className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4">
            <h2 className="text-sm font-semibold text-[#F4F4F5]">
              {appMode === AppMode.EDIT
                ? "Edit Mode — Select Layer (1–5)"
                : "5-Stage Gated Pipeline"}
            </h2>
            <p className="mt-0.5 text-xs text-[#9CA3AF]">
              {appMode === AppMode.EDIT
                ? "Refine any layer post-approval with Brush (B), Eraser (E), or Scissors (X)."
                : "Stages unlock sequentially after Audit (V) & Approve (S)."}
            </p>

            <div className="mt-3 space-y-2">
              {CLASS_ORDER.map((cls) => {
                const info = CLASS_INFO[cls];
                const st = currentState?.status[cls] ?? StageStatus.LOCKED;
                const isSelected =
                  appMode === AppMode.EDIT
                    ? editLayer === cls
                    : st === StageStatus.ACTIVE;

                let pxCount = 0;
                if (currentState) {
                  for (let i = 0; i < currentState.masks[cls].length; i++) {
                    if (currentState.masks[cls][i] > 0) pxCount++;
                  }
                }

                return (
                  <button
                    key={cls}
                    type="button"
                    disabled={appMode === AppMode.ANNOTATE}
                    onClick={() => {
                      if (appMode === AppMode.EDIT) setEditLayer(cls);
                    }}
                    className={`w-full rounded-lg border p-3 text-left transition-colors ${
                      isSelected
                        ? "border-[#22D3EE] bg-[#22D3EE]/10"
                        : "border-[#1F2937] bg-[#0B0E11]"
                    } ${appMode === AppMode.EDIT ? "cursor-pointer hover:border-[#22D3EE]/60" : "cursor-default"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: info.hexColor }}
                        />
                        <span className="text-xs font-semibold text-[#F4F4F5]">
                          {cls}. {info.name}
                        </span>
                      </div>

                      <span className="inline-flex items-center gap-1 font-mono text-[10px]">
                        {st === StageStatus.APPROVED && (
                          <span className="inline-flex items-center gap-1 text-[#00E673]">
                            <CheckCircle2 className="h-3 w-3" /> APPROVED
                          </span>
                        )}
                        {st === StageStatus.ACTIVE && (
                          <span className="text-[#22D3EE]">ACTIVE</span>
                        )}
                        {st === StageStatus.LOCKED && (
                          <span className="inline-flex items-center gap-1 text-[#9CA3AF]">
                            <Lock className="h-3 w-3" /> LOCKED
                          </span>
                        )}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[#9CA3AF]">{info.desc}</p>
                    <p className="mt-1 font-mono text-[10px] text-[#9CA3AF]">
                      {pxCount.toLocaleString()} px · {info.folder}/
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tool Controls */}
          <div className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4 space-y-3">
            <h2 className="text-sm font-semibold text-[#F4F4F5]">
              Active Tools {targetClass ? `(${CLASS_INFO[targetClass].name})` : ""}
            </h2>

            <div className="flex flex-wrap gap-1.5 font-mono text-xs">
              {availableTools.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setToolMode(t)}
                  className={`rounded-md border px-2.5 py-1 capitalize transition-colors ${
                    toolMode === t
                      ? "border-[#22D3EE] bg-[#22D3EE]/15 text-[#22D3EE]"
                      : "border-[#1F2937] bg-[#0B0E11] text-[#9CA3AF] hover:text-[#F4F4F5]"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            {(toolMode === ToolMode.BRUSH || toolMode === ToolMode.ERASE) && (
              <div>
                <div className="flex justify-between font-mono text-[11px] text-[#9CA3AF]">
                  <span>Brush Radius ([ / ])</span>
                  <span>{brushSize} px</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={40}
                  value={brushSize}
                  onChange={(e) => setBrushSize(Number(e.target.value))}
                  className="mt-1 h-1.5 w-full cursor-pointer accent-[#22D3EE]"
                />
              </div>
            )}

            {toolMode === ToolMode.THRESHOLD && (
              <div className="space-y-2">
                <div className="flex justify-between font-mono text-[11px] text-[#9CA3AF]">
                  <span>Enamel Intensity Threshold</span>
                  <span>{thresholdVal}</span>
                </div>
                <input
                  type="range"
                  min={60}
                  max={245}
                  value={thresholdVal}
                  onChange={(e) => handleApplyThreshold(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-[#22D3EE]"
                />
                <button
                  type="button"
                  disabled={!currentState}
                  onClick={handleMorphCloseFill}
                  className="w-full rounded-md border border-[#1F2937] bg-[#0B0E11] py-1.5 font-mono text-xs text-[#F4F4F5] hover:border-[#22D3EE] disabled:opacity-40"
                >
                  Morph Close &amp; Fill Holes
                </button>
              </div>
            )}

            {toolMode === ToolMode.FLOODFILL && (
              <div>
                <div className="flex justify-between font-mono text-[11px] text-[#9CA3AF]">
                  <span>FloodFill Intensity Tolerance</span>
                  <span>±{floodTolerance}</span>
                </div>
                <input
                  type="range"
                  min={3}
                  max={60}
                  value={floodTolerance}
                  onChange={(e) => setFloodTolerance(Number(e.target.value))}
                  className="mt-1 h-1.5 w-full cursor-pointer accent-[#22D3EE]"
                />
                <p className="mt-1 font-mono text-[10px] text-[#9CA3AF]">
                  Click inside Pulp or Bone region on the canvas to flood-fill.
                </p>
              </div>
            )}

            {toolMode === ToolMode.BAND && (
              <div className="space-y-2">
                <div className="flex justify-between font-mono text-[11px] text-[#9CA3AF]">
                  <span>PDL Band Width</span>
                  <span>{pdlBandWidth} px</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={12}
                  value={pdlBandWidth}
                  onChange={(e) => setPdlBandWidth(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-[#22D3EE]"
                />
                <button
                  type="button"
                  disabled={!currentState}
                  onClick={handleGeneratePdlBand}
                  className="w-full rounded-md border border-[#22D3EE] bg-[#22D3EE]/15 py-1.5 font-mono text-xs font-semibold text-[#22D3EE] hover:bg-[#22D3EE]/25 disabled:opacity-40"
                >
                  Generate PDL Band Around Dentin
                </button>
              </div>
            )}

            {/* Action Buttons */}
            <div className="grid grid-cols-2 gap-2 border-t border-[#1F2937] pt-3 font-mono text-xs">
              <button
                type="button"
                disabled={!currentState}
                onClick={handleUndo}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-[#1F2937] bg-[#0B0E11] py-1.5 text-[#9CA3AF] hover:text-[#F4F4F5] disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" /> Undo (Z)
              </button>
              <button
                type="button"
                disabled={!currentState}
                onClick={handleResetMask}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-[#1F2937] bg-[#0B0E11] py-1.5 text-[#9CA3AF] hover:text-[#FF3C3C] disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset (R)
              </button>
              <button
                type="button"
                disabled={!currentState || !targetClass}
                onClick={handleRunAudit}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-[#22D3EE] bg-[#22D3EE]/10 py-1.5 font-semibold text-[#22D3EE] hover:bg-[#22D3EE]/20 disabled:opacity-40"
              >
                <ShieldCheck className="h-3.5 w-3.5" /> Audit (V)
              </button>
              <button
                type="button"
                disabled={!currentState || !activeClass || appMode === AppMode.EDIT}
                onClick={handleApproveStage}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-[#00E673] bg-[#00E673]/15 py-1.5 font-semibold text-[#00E673] hover:bg-[#00E673]/25 disabled:opacity-40"
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Approve (S)
              </button>
            </div>
          </div>
        </aside>

        {/* Right Canvas & Audit Output */}
        <section className="space-y-4 lg:col-span-8">
          <AnnotationCanvas
            state={currentState}
            appMode={appMode}
            editLayer={editLayer}
            toolMode={toolMode}
            brushSize={brushSize}
            floodTolerance={floodTolerance}
            auditResult={auditResult}
            renderVersion={renderVersion}
            onPushUndo={handlePushUndo}
            onMaskMutated={handleMaskMutated}
          />

          {/* Status & Audit Panel */}
          <div className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4">
            <p className="font-mono text-xs text-[#22D3EE]">{statusBanner}</p>

            {auditResult && (
              <div className="mt-3 space-y-2 border-t border-[#1F2937] pt-3">
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(auditResult.checks).map(([k, ok]) => (
                    <span
                      key={k}
                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] ${
                        ok
                          ? "border-[#00E673]/40 bg-[#00E673]/10 text-[#00E673]"
                          : "border-[#FF3C3C]/40 bg-[#FF3C3C]/10 text-[#FF3C3C]"
                      }`}
                    >
                      {ok ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <XCircle className="h-3 w-3" />
                      )}
                      {k}
                    </span>
                  ))}
                </div>
                <ul className="space-y-1 font-mono text-xs text-[#9CA3AF]">
                  {auditResult.messages.map((m) => (
                    <li
                      key={m}
                      className={m.startsWith("FAIL") ? "text-[#FF9999]" : ""}
                    >
                      • {m}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
