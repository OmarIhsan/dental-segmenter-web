import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  FolderOpen,
  Layers,
  Play,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  CLASS_NAMES,
  HEX_COLORS,
  VALID_CLASSES,
  auditSlice,
  decodeBlobToGrayscale,
  type SliceAuditRecord,
} from "./lib/auditor";
import { FourPanelCollage } from "./components/FourPanelCollage";

const SUPPORTED_EXT_RE = /\.(png|tif|tiff|jpg|jpeg|bmp)$/i;

function getStem(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(0, dot).toLowerCase() : filename.toLowerCase();
}

function findCorrespondingImage(
  maskFilename: string,
  rawFiles: File[]
): File | null {
  if (rawFiles.length === 0) return null;
  const exact = rawFiles.find(
    (f) => f.name.toLowerCase() === maskFilename.toLowerCase()
  );
  if (exact) return exact;

  const maskStem = getStem(maskFilename);
  return rawFiles.find((f) => getStem(f.name) === maskStem) ?? null;
}

export function App() {
  const [maskFiles, setMaskFiles] = useState<File[]>([]);
  const [rawFiles, setRawFiles] = useState<File[]>([]);
  const [records, setRecords] = useState<SliceAuditRecord[]>([]);
  const [selectedFilename, setSelectedFilename] = useState<string | null>(null);
  const [isAuditing, setIsAuditing] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [alphaPct, setAlphaPct] = useState<number>(40);
  const [coronalThreshold, setCoronalThreshold] = useState<number>(0.65);
  const [foramenTolerance, setForamenTolerance] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSelectMasks = (fileList: FileList | null) => {
    if (!fileList) return;
    const filtered = Array.from(fileList)
      .filter((f) => SUPPORTED_EXT_RE.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    setMaskFiles(filtered);
    setErrorMsg(
      filtered.length === 0
        ? "No supported image files (.png, .tif, .jpg, .bmp) found in selected masks."
        : null
    );
  };

  const handleSelectRawImages = (fileList: FileList | null) => {
    if (!fileList) return;
    const filtered = Array.from(fileList)
      .filter((f) => SUPPORTED_EXT_RE.test(f.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    setRawFiles(filtered);
  };

  const handleRunAudit = async () => {
    if (maskFiles.length === 0) {
      setErrorMsg("Select at least one mask file or masks directory (--masks-dir) first.");
      return;
    }

    setIsAuditing(true);
    setErrorMsg(null);
    setProgress(0);

    const results: SliceAuditRecord[] = [];
    try {
      for (let i = 0; i < maskFiles.length; i++) {
        const maskFile = maskFiles[i];
        const rawFile = findCorrespondingImage(maskFile.name, rawFiles);

        const maskDecoded = await decodeBlobToGrayscale(maskFile);
        const rawDecoded = rawFile ? await decodeBlobToGrayscale(rawFile) : null;

        const record = auditSlice({
          filename: maskFile.name,
          maskArray: maskDecoded.data,
          width: maskDecoded.width,
          height: maskDecoded.height,
          rawGray: rawDecoded ? rawDecoded.data : null,
          rawWidth: rawDecoded ? rawDecoded.width : null,
          rawHeight: rawDecoded ? rawDecoded.height : null,
          coronalRatioThreshold: coronalThreshold,
          foramenTolerance,
        });

        results.push(record);
        setProgress(Math.round(((i + 1) / maskFiles.length) * 100));
      }

      setRecords(results);
      if (results.length > 0) {
        setSelectedFilename(results[0].filename);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to run dataset audit."
      );
    } finally {
      setIsAuditing(false);
    }
  };

  const handleReset = () => {
    setMaskFiles([]);
    setRawFiles([]);
    setRecords([]);
    setSelectedFilename(null);
    setProgress(0);
    setErrorMsg(null);
  };

  const summary = useMemo(() => {
    const total = records.length;
    const passed = records.filter((r) => r.verdict === "PASS").length;
    const warned = records.filter((r) => r.verdict === "WARN").length;
    const failed = records.filter((r) => r.verdict === "FAIL").length;

    const totalPixels = records.reduce(
      (acc, r) => acc + r.frequency.totalPixels,
      0
    );
    const classBreakdown = VALID_CLASSES.map((cid) => {
      const px = records.reduce(
        (acc, r) => acc + (r.frequency.classPixelCounts[cid] ?? 0),
        0
      );
      const slicesPresent = records.filter(
        (r) => (r.frequency.classPixelCounts[cid] ?? 0) > 0
      ).length;
      return {
        cid,
        name: CLASS_NAMES[cid],
        hex: HEX_COLORS[cid],
        pixels: px,
        pct: totalPixels > 0 ? ((px / totalPixels) * 100).toFixed(2) : "0.00",
        slicesPresent,
      };
    });

    const readiness =
      total === 0
        ? "AWAITING INPUT (--masks-dir)"
        : failed === 0 && warned === 0
          ? "READY FOR nnU-Net TRAINING"
          : failed === 0
            ? "CONDITIONALLY READY (WARNINGS PRESENT)"
            : "BLOCKED: TOPOLOGY / ENCODING ERRORS DETECTED";

    return { total, passed, warned, failed, classBreakdown, readiness };
  }, [records]);

  const selectedRecord = useMemo(
    () =>
      records.find((r) => r.filename === selectedFilename) ?? records[0] ?? null,
    [records, selectedFilename]
  );

  const handleExportReport = () => {
    const payload = {
      audit_metadata: {
        timestamp_utc: new Date().toISOString(),
        tool_version: "1.0.0-nnUNet-MedicalImagingAuditor-Web",
        total_slices: summary.total,
        passed_slices: summary.passed,
        warning_slices: summary.warned,
        failed_slices: summary.failed,
        dataset_readiness: summary.readiness,
      },
      class_taxonomy: CLASS_NAMES,
      class_frequency_breakdown: summary.classBreakdown,
      slice_audit_matrix: records.map((r) => ({
        filename: r.filename,
        verdict: r.verdict,
        shape: [r.height, r.width],
        dim_aligned: r.dimAligned,
        unique_values: r.frequency.uniqueValues,
        class_pixel_counts: r.frequency.classPixelCounts,
        class_volume_pct: r.frequency.classVolumePct,
        pulp_containment_passed: r.pulpContainment.containmentPassed,
        enamel_coronal_passed: r.enamelBoundary.enamelPassed,
        pulp_fragmentation_passed: r.pulpFragmentation.fragmentationPassed,
        passed_checks: r.passedChecks,
        failed_invariants: r.failedInvariants,
        anomalies: r.anomalies,
      })),
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "dataset_audit_report.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#0B0E11] text-[#F4F4F5]">
      {/* Header */}
      <header className="border-b border-[#1F2937] bg-[#12171D]/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#1F2937] bg-[#0B0E11] px-3 py-0.5 font-mono text-[11px] text-[#22D3EE]">
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              <span>audit_multiclass_masks.py · React Port</span>
            </div>
            <h1 className="mt-2 text-xl font-bold tracking-tight text-[#F4F4F5] sm:text-2xl">
              Dental CBCT Multi-Class Mask Quality Auditor
            </h1>
            <p className="mt-0.5 text-xs text-[#9CA3AF]">
              Select your masks &amp; raw slice folders to run 6-class topological invariant verification, volume profiling, and 4-panel diagnostic collages in your browser.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleRunAudit()}
              disabled={isAuditing || maskFiles.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#38BDF8] bg-[#38BDF8] px-3.5 py-2 text-xs font-semibold text-[#0B0E11] transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {isAuditing
                  ? `Auditing (${progress}%)...`
                  : `Run Audit (${maskFiles.length} masks)`}
              </span>
            </button>

            <button
              type="button"
              onClick={handleExportReport}
              disabled={records.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#12171D] px-3.5 py-2 text-xs font-medium text-[#F4F4F5] transition-colors hover:border-[#22D3EE] hover:text-[#22D3EE] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export JSON Report</span>
            </button>

            {(maskFiles.length > 0 || records.length > 0) && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#12171D] px-3 py-2 text-xs font-medium text-[#9CA3AF] transition-colors hover:border-[#FF3C3C] hover:text-[#FF3C3C]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {errorMsg && (
          <div className="rounded-lg border border-[#FF3C3C]/50 bg-[#FF3C3C]/10 px-4 py-3 font-mono text-xs text-[#FF9999]">
            {errorMsg}
          </div>
        )}

        {/* Input Directories & Parameters (Mirrors CLI arguments) */}
        <section className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F4F4F5]">
              1. Dataset Inputs &amp; Auditor Parameters
            </h2>
            <span className="font-mono text-[11px] text-[#9CA3AF]">
              100% client-side · files stay in your browser
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            {/* --masks-dir */}
            <div className="rounded-lg border border-[#1F2937] bg-[#0B0E11] p-3.5">
              <p className="font-mono text-[10px] text-[#22D3EE]">
                --masks-dir (Required)
              </p>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                {maskFiles.length > 0
                  ? `${maskFiles.length} mask file(s) selected`
                  : "Select masks folder or PNG files"}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2 font-mono text-[11px]">
                <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#1F2937] bg-[#12171D] px-2.5 py-1 text-[#F4F4F5] hover:border-[#22D3EE]">
                  <FolderOpen className="h-3 w-3 text-[#22D3EE]" aria-hidden="true" />
                  <span>Folder</span>
                  <input
                    type="file"
                    multiple
                    {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                    className="hidden"
                    onChange={(e) => handleSelectMasks(e.target.files)}
                  />
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#1F2937] bg-[#12171D] px-2.5 py-1 text-[#9CA3AF] hover:border-[#22D3EE] hover:text-[#F4F4F5]">
                  <span>Files</span>
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleSelectMasks(e.target.files)}
                  />
                </label>
              </div>
            </div>

            {/* --images-dir */}
            <div className="rounded-lg border border-[#1F2937] bg-[#0B0E11] p-3.5">
              <p className="font-mono text-[10px] text-[#22D3EE]">
                --images-dir (Optional)
              </p>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                {rawFiles.length > 0
                  ? `${rawFiles.length} raw image(s) selected`
                  : "Select raw slices folder or files"}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2 font-mono text-[11px]">
                <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#1F2937] bg-[#12171D] px-2.5 py-1 text-[#F4F4F5] hover:border-[#22D3EE]">
                  <FolderOpen className="h-3 w-3 text-[#22D3EE]" aria-hidden="true" />
                  <span>Folder</span>
                  <input
                    type="file"
                    multiple
                    {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                    className="hidden"
                    onChange={(e) => handleSelectRawImages(e.target.files)}
                  />
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#1F2937] bg-[#12171D] px-2.5 py-1 text-[#9CA3AF] hover:border-[#22D3EE] hover:text-[#F4F4F5]">
                  <span>Files</span>
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleSelectRawImages(e.target.files)}
                  />
                </label>
              </div>
            </div>

            {/* --coronal-ratio */}
            <div className="rounded-lg border border-[#1F2937] bg-[#0B0E11] p-3.5">
              <p className="font-mono text-[10px] text-[#9CA3AF]">
                --coronal-ratio
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-[#F4F4F5]">
                {coronalThreshold.toFixed(2)}
              </p>
              <input
                type="range"
                min={0.5}
                max={0.85}
                step={0.05}
                value={coronalThreshold}
                onChange={(e) => setCoronalThreshold(Number(e.target.value))}
                className="mt-2.5 h-1.5 w-full cursor-pointer accent-[#22D3EE]"
              />
            </div>

            {/* --foramen-tolerance */}
            <div className="rounded-lg border border-[#1F2937] bg-[#0B0E11] p-3.5">
              <p className="font-mono text-[10px] text-[#9CA3AF]">
                --foramen-tolerance (px)
              </p>
              <p className="mt-1 font-mono text-sm font-semibold text-[#F4F4F5]">
                {foramenTolerance} px
              </p>
              <input
                type="range"
                min={0}
                max={20}
                step={1}
                value={foramenTolerance}
                onChange={(e) => setForamenTolerance(Number(e.target.value))}
                className="mt-2.5 h-1.5 w-full cursor-pointer accent-[#22D3EE]"
              />
            </div>
          </div>
        </section>

        {/* Top KPI Bar */}
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
              Total Slices Audited
            </p>
            <p className="mt-1.5 font-mono text-2xl font-bold text-[#F4F4F5]">
              {summary.total}
            </p>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
              Passed Slices
            </p>
            <p className="mt-1.5 font-mono text-2xl font-bold text-[#00E673]">
              {summary.passed}
            </p>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
              Warnings / Failed
            </p>
            <p className="mt-1.5 font-mono text-2xl font-bold text-[#FFCD56]">
              {summary.warned}{" "}
              <span className="text-sm text-[#9CA3AF]">/</span>{" "}
              <span className="text-[#FF3C3C]">{summary.failed}</span>
            </p>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4 lg:col-span-2">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
              Dataset Readiness Verdict
            </p>
            <p className="mt-1.5 flex items-center gap-2 font-mono text-sm font-semibold text-[#22D3EE]">
              <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{summary.readiness}</span>
            </p>
          </div>
        </section>

        {/* 6-Class Taxonomy & Volumetric Breakdown */}
        <section className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#22D3EE]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#F4F4F5]">
                6-Class Anatomical Taxonomy &amp; Frequency Profile
              </h2>
            </div>
            <span className="font-mono text-[11px] text-[#9CA3AF]">
              Discrete uint8 labels (0..5)
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {summary.classBreakdown.map((cls) => (
              <div
                key={cls.cid}
                className="rounded-lg border border-[#1F2937] bg-[#0B0E11] p-3"
              >
                <div className="flex items-center justify-between">
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-white/20"
                    style={{ backgroundColor: cls.hex }}
                  />
                  <span className="font-mono text-[10px] text-[#9CA3AF]">
                    Class {cls.cid}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-semibold text-[#F4F4F5]">
                  {cls.name}
                </p>
                <p className="mt-0.5 font-mono text-xs text-[#22D3EE]">
                  {cls.pct}%
                </p>
                <p className="font-mono text-[10px] text-[#9CA3AF]">
                  {cls.pixels.toLocaleString()} px · {cls.slicesPresent}/{summary.total}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Interactive 4-Panel Diagnostic Collage */}
        {selectedRecord ? (
          <section className="space-y-4 rounded-lg border border-[#1F2937] bg-[#12171D] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1F2937] pb-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-semibold text-[#F4F4F5]">
                    Slice Audit: {selectedRecord.filename}
                  </h2>
                  <VerdictBadge verdict={selectedRecord.verdict} />
                </div>
                <p className="mt-1 font-mono text-xs text-[#9CA3AF]">
                  Resolution: {selectedRecord.width}x{selectedRecord.height} ·
                  Classes: [{selectedRecord.frequency.uniqueValues.join(", ")}]
                </p>
              </div>

              <div className="flex items-center gap-2">
                <SlidersHorizontal
                  className="h-3.5 w-3.5 text-[#9CA3AF]"
                  aria-hidden="true"
                />
                <label
                  htmlFor="alpha-slider"
                  className="font-mono text-xs text-[#9CA3AF]"
                >
                  Overlay: {alphaPct}%
                </label>
                <input
                  id="alpha-slider"
                  type="range"
                  min={10}
                  max={90}
                  value={alphaPct}
                  onChange={(e) => setAlphaPct(Number(e.target.value))}
                  className="h-1.5 w-24 cursor-pointer accent-[#22D3EE]"
                />
              </div>
            </div>

            <FourPanelCollage record={selectedRecord} alphaPct={alphaPct} />

            {/* Invariant Details for Selected Slice */}
            <div className="grid gap-3 pt-1 lg:grid-cols-2">
              <div className="rounded-lg border border-[#1F2937] bg-[#0B0E11] p-3.5">
                <p className="mb-2 font-mono text-[11px] font-semibold text-[#00E673]">
                  PASSED CHECKS ({selectedRecord.passedChecks.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {selectedRecord.passedChecks.map((chk) => (
                    <span
                      key={chk}
                      className="rounded border border-[#00E673]/30 bg-[#00E673]/10 px-2 py-0.5 font-mono text-[10px] text-[#00E673]"
                    >
                      {chk}
                    </span>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-[#1F2937] bg-[#0B0E11] p-3.5">
                <p className="mb-2 font-mono text-[11px] font-semibold text-[#9CA3AF]">
                  ANOMALIES &amp; INVARIANT DIAGNOSTICS
                </p>
                {selectedRecord.anomalies.length === 0 ? (
                  <p className="font-mono text-xs text-[#00E673]">
                    0 topological or encoding anomalies detected.
                  </p>
                ) : (
                  <ul className="space-y-1 font-mono text-xs text-[#FF9999]">
                    {selectedRecord.anomalies.map((anom) => (
                      <li key={anom}>• {anom}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        ) : (
          <section className="rounded-lg border border-dashed border-[#1F2937] bg-[#12171D]/50 p-10 text-center">
            <p className="font-mono text-xs text-[#9CA3AF]">
              No audit results yet. Select your masks folder/files above and click{" "}
              <span className="text-[#22D3EE]">Run Audit</span>.
            </p>
          </section>
        )}

        {/* Slice Audit Matrix Table */}
        {records.length > 0 && (
          <section className="rounded-lg border border-[#1F2937] bg-[#12171D] p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#F4F4F5]">
                Slice Audit Matrix ({records.length} Slices)
              </h2>
              <span className="font-mono text-[11px] text-[#9CA3AF]">
                Click any row to inspect its 4-panel collage
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead>
                  <tr className="border-b border-[#1F2937] text-[11px] text-[#9CA3AF]">
                    <th className="py-2 pr-4">Slice</th>
                    <th className="py-2 pr-4">Verdict</th>
                    <th className="py-2 pr-4">Dims</th>
                    <th className="py-2 pr-4">Pulp Containment</th>
                    <th className="py-2 pr-4">Enamel Boundary</th>
                    <th className="py-2 pr-4">Single Lumen</th>
                    <th className="py-2">Classes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1F2937]/60">
                  {records.map((r) => {
                    const isSelected = r.filename === selectedRecord?.filename;
                    return (
                      <tr
                        key={r.filename}
                        onClick={() => setSelectedFilename(r.filename)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-[#22D3EE]/10"
                            : "hover:bg-[#1F2937]/40"
                        }`}
                      >
                        <td className="py-2 pr-4 font-semibold text-[#F4F4F5]">
                          {r.filename}
                        </td>
                        <td className="py-2 pr-4">
                          <VerdictBadge verdict={r.verdict} />
                        </td>
                        <td className="py-2 pr-4 text-[#9CA3AF]">
                          {r.width}x{r.height}
                        </td>
                        <td className="py-2 pr-4">
                          {r.pulpContainment.containmentPassed ? (
                            <span className="text-[#00E673]">PASS</span>
                          ) : (
                            <span className="text-[#FF3C3C]">
                              FAIL ({r.pulpContainment.bgLeakPixelCount} px)
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-4">
                          {r.enamelBoundary.enamelPassed ? (
                            <span className="text-[#00E673]">PASS</span>
                          ) : (
                            <span className="text-[#FF3C3C]">FAIL</span>
                          )}
                        </td>
                        <td className="py-2 pr-4">
                          {r.pulpFragmentation.fragmentationPassed ? (
                            <span className="text-[#00E673]">PASS (1 CC)</span>
                          ) : (
                            <span className="text-[#FF3C3C]">
                              FAIL ({r.pulpFragmentation.componentCount} CCs)
                            </span>
                          )}
                        </td>
                        <td className="py-2 text-[#9CA3AF]">
                          [{r.frequency.uniqueValues.join(", ")}]
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function VerdictBadge({ verdict }: { verdict: "PASS" | "WARN" | "FAIL" }) {
  if (verdict === "PASS") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#00E673]/40 bg-[#00E673]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#00E673]">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        PASS
      </span>
    );
  }
  if (verdict === "WARN") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#FFCD56]/40 bg-[#FFCD56]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#FFCD56]">
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
        WARN
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#FF3C3C]/40 bg-[#FF3C3C]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#FF3C3C]">
      <XCircle className="h-3 w-3" aria-hidden="true" />
      FAIL
    </span>
  );
}
