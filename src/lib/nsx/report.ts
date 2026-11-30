import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { SensorAnalysis } from "./analysis";
import { attenuationDb, msi } from "./dsp";
import { CLINICAL_FOLLOW_UP, overallConfidence, type Finding, type Validation } from "./interpretation";
import type { DataSource, Experiment, Settings } from "./types";

/** Standard PDF fonts only cover WinAnsi; map scientific glyphs to safe text so nothing renders as garbage. */
export function pdfSafe(t: string) {
  return String(t)
    .replace(/ζ/g, "zeta").replace(/δ/g, "delta").replace(/Δ/g, "d").replace(/Σ/g, "sum").replace(/√/g, "sqrt")
    .replace(/≈/g, "~").replace(/[−–]/g, "-").replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/²/g, "^2").replace(/π/g, "pi")
    .replace(/[→]/g, "->").replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF—•·×]/g, "?");
}

const mm = (a: number[]) => { let lo = Infinity, hi = -Infinity; for (const v of a) if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };

export interface ReportTiming { analysisStart: number; analysisEnd: number; reportAt: number }
export interface ReportInput { exp: Experiment; sensors: SensorAnalysis[]; st: Settings; source: DataSource | null; unit: string; mapPng: string | null; findings: Finding[]; validation: Validation; timing: ReportTiming }

/** Mechanical Resonance Profile (MRP) report: black-and-white form layout from the reference, values from data only. */
export function buildReport({ exp, sensors, st, source, unit, mapPng, findings, validation: v, timing }: ReportInput) {
  const doc = new jsPDF({ unit: "mm", format: "letter" });
  const W = 215.9, H = 279.4, M = 16, TOP = 16, BOTTOM = H - 24, CW = W - 2 * M;
  let y = TOP;
  const border = () => { doc.setDrawColor(0); doc.setLineWidth(0.3); doc.rect(8, 8, W - 16, H - 16); };
  border();
  const newPage = () => { doc.addPage(); border(); y = TOP; };
  const ensure = (h: number) => { if (y + h > BOTTOM) newPage(); };
  const text = (t: string, size = 8.5, style: "normal" | "bold" | "italic" | "bolditalic" = "bold", gap = 1.6) => {
    doc.setFont("helvetica", style); doc.setFontSize(size); doc.setTextColor(0);
    const lh = size * 0.42;
    for (const line of doc.splitTextToSize(pdfSafe(t), CW) as string[]) { ensure(lh); doc.text(line, M, y + lh * 0.8); y += lh; }
    y += gap;
  };
  const heading = (t: string) => { y += 2.5; ensure(14); text(t, 9, "bold", 2.2); };
  const f = (n: number, d = 3) => (isFinite(n) ? n.toPrecision(d) : "—");
  const blank = (s?: string) => (s && s.trim() ? s.trim() : "______________________");
  const u = v.usable;
  const fd = (name: string) => findings.find((x) => x.parameter.startsWith(name));

  // Title
  doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.text("Neuro Sense-X", W / 2, y + 5, { align: "center" }); y += 13;
  text("Mechanical Resonance Profile (MRP)", 8.5, "bold", 4);
  if (source === "demo") text("SIMULATED — SYNTHETIC DEMONSTRATION DATA. NOT A MEASUREMENT.", 9, "bold", 3);

  // Patient details
  const pt = exp.patient ?? {};
  const scanDate = exp.acqStart ?? exp.createdAt;
  text(`Patient ID: ${blank(pt.id)}`, 8.5, "bold", 0.8);
  text(`Patient Name: ${blank(pt.name)}`, 8.5, "bold", 0.8);
  text(`Age / Gender: ${pt.age || pt.gender ? `${pt.age || "—"} / ${pt.gender || "—"}` : blank()}`, 8.5, "bold", 0.8);
  text(`Date of Scan: ${scanDate ? new Date(scanDate).toLocaleDateString() : blank()}`, 8.5, "bold", 0.8);
  text(`Scan ID: ${exp.id}`, 8.5, "bold", 3);

  // Measured parameters
  ensure(12); doc.setLineWidth(0.3); doc.rect(M, y, CW, 6); doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.text("Measured Parameters", M + 1.5, y + 4.2); y += 9;
  const rf = fd("Resonance"), fft = fd("FFT"), damp = fd("Damping"), fr = fd("Frequency response");
  const pva = u.length ? Math.max(...u.map((s) => s.peak)) : NaN;
  const pvaS = u.length ? u.reduce((a, b) => (b.peak > a.peak ? b : a)) : null;
  const [ma, mb] = st.msiPair; const mA = sensors[ma - 1], mB = sensors[mb - 1];
  const msiV = u.includes(mA) && u.includes(mB) ? msi(mA.rmsVib, mB.rmsVib) : NaN;
  const ref = sensors[st.referenceSensor - 1];
  const sa = u.includes(ref) ? u.filter((s) => s.id !== ref.id).map((s) => `S${s.id} ${attenuationDb(ref.rmsVib, s.rmsVib).toFixed(1)} dB`) : [];
  const rows: [string, string][] = [
    ["Resonance Frequency (RF)", rf && rf.confidence !== "Insufficient Data" ? rf.facts : `Not available — ${rf?.explanation ?? "no valid frequency response"}${fft && fft.confidence !== "Insufficient Data" ? ` (FFT dominant, not resonance: ${fft.facts})` : ""}`],
    ["Peak Vibration Amplitude (PVA)", pvaS ? `${f(pva)} ${unit} (S${pvaS.id})` : "Not available — no valid sensor data"],
    ["Mechanical Symmetry Index (MSI)", isFinite(msiV) ? `${(msiV * 100).toFixed(1)}% (S${ma}/S${mb})` : "Not available — mirror pair lacks valid data"],
    ["Signal Attenuation (SA)", sa.length ? `${sa.join("; ")} re S${ref.id}` : "Not available — reference sensor has no valid data"],
    ["Frequency Response", fr && fr.confidence !== "Insufficient Data" ? fr.facts : "Not available — no verified excitation steps"],
    ["Damping Behaviour", damp && damp.confidence !== "Insufficient Data" ? damp.facts : "Not available — no documented free-decay data"],
  ];
  autoTable(doc, {
    startY: y, head: [["Parameter", "Result"]], body: rows.map((r) => r.map(pdfSafe)), margin: { left: M + 2, right: M + 2, top: TOP, bottom: H - BOTTOM },
    theme: "plain", showHead: "everyPage", rowPageBreak: "avoid",
    styles: { font: "helvetica", fontStyle: "bold", fontSize: 7.5, textColor: 0, cellPadding: { top: 2.2, bottom: 2.2, left: 1, right: 1 }, overflow: "linebreak", lineColor: 120, lineWidth: { bottom: 0.2 } },
    headStyles: { fillColor: false as never, textColor: 0, lineWidth: { bottom: 0.2, top: 0.2 } },
    columnStyles: { 0: { cellWidth: 92 } },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  doc.setDrawColor(200); doc.line(M, y - 2, M + CW, y - 2);

  // Generated outputs
  heading("Generated Outputs");
  const outputs: [string, boolean, string][] = [
    ["Mechanical Resonance Map (MRM)", !!mapPng && u.length > 0, "map image unavailable or no valid sensors"],
    ["Frequency Response Curve", !!fr && fr.confidence !== "Insufficient Data", "no verified sweep"],
    ["FFT Spectrum Analysis", u.some((s) => s.sp), "fewer than 16 samples"],
    ["Multi-Point Cranial Vibration Mapping", u.length >= 2, "fewer than 2 valid sensors"],
    ["AI-Based Mechanical Resonance Profile", findings.some((x) => x.confidence !== "Insufficient Data"), "no parameter had sufficient data"],
  ];
  doc.setFont("helvetica", "bold"); doc.setFontSize(8);
  outputs.forEach(([n, ok, why]) => { ensure(7); doc.circle(M + 8, y + 1.6, 0.7, "F"); doc.text(pdfSafe(`${n} — ${ok ? "generated" : `not generated (${why})`}`), M + 13, y + 2.6); y += 6.5; });

  // AI analysis summary
  heading("AI Analysis Summary");
  text(`The acquired vibration signals (${sensors.reduce((a, s) => a + s.q.n, 0)} samples, ${u.length} of 3 sensors valid) were analysed using multi-point MEMS accelerometer measurements, Fast Fourier Transform (FFT) and deterministic rule-based pattern analysis. ${exp.excitationHz != null ? `Documented excitation: ${exp.excitationHz} Hz ${exp.excitationWaveform}.` : "No controlled excitation was documented."} Measured facts are listed separately from possible explanations. Overall confidence: ${overallConfidence(findings)}.`, 8, "bold");
  autoTable(doc, {
    startY: y, head: [["Parameter", "Measured facts", "Possible explanations / alternatives", "Limitations / further testing", "Confidence"]],
    body: findings.map((x) => [x.parameter, x.facts, `${x.explanation} Alternative: ${x.alternatives}`, `${x.limitations} Next: ${x.furtherTesting}`, x.confidence].map(pdfSafe)),
    margin: { left: M, right: M, top: TOP + 4, bottom: H - BOTTOM }, theme: "grid", showHead: "everyPage", rowPageBreak: "avoid",
    styles: { font: "helvetica", fontSize: 6.8, textColor: 0, cellPadding: 1.3, overflow: "linebreak", lineColor: 0, lineWidth: 0.15 },
    headStyles: { fillColor: 255, textColor: 0, fontStyle: "bold" }, columnStyles: { 0: { cellWidth: 26, fontStyle: "bold" }, 1: { cellWidth: 42 }, 4: { cellWidth: 20, fontStyle: "bold" } },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;
  text("Data validation (performed before interpretation)", 8, "bold", 1);
  autoTable(doc, {
    startY: y, head: [["Check", "Result", "Status"]], body: v.items.map((i) => [i.check, i.result, i.ok ? "Pass" : "Check"].map(pdfSafe)),
    margin: { left: M, right: M, top: TOP + 4, bottom: H - BOTTOM }, theme: "grid", showHead: "everyPage", rowPageBreak: "avoid",
    styles: { font: "helvetica", fontSize: 7, textColor: 0, cellPadding: 1.3, overflow: "linebreak", lineColor: 0, lineWidth: 0.15 },
    headStyles: { fillColor: 255, textColor: 0, fontStyle: "bold" }, columnStyles: { 0: { cellWidth: 38, fontStyle: "bold" }, 2: { cellWidth: 16 } },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;
  const dt = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }) + `.${String(ms % 1000).padStart(3, "0")}`;
  text(`Analysis Start Time: ${dt(timing.analysisStart)}`, 8, "bold", 0.6);
  text(`Analysis Completion Time: ${dt(timing.analysisEnd)}`, 8, "bold", 0.6);
  text(`Total Processing Duration: ${(timing.analysisEnd - timing.analysisStart).toFixed(0)} ms`, 8, "bold", 0.6);
  text(`Report Generation Time: ${dt(timing.reportAt)}`, 8, "bold", 2.5);
  text(`Clinical follow-up: ${CLINICAL_FOLLOW_UP}`, 8, "bold", 2);

  // Overall profile
  heading("Overall Mechanical Resonance Profile");
  const avail = findings.filter((x) => x.confidence !== "Insufficient Data").length;
  text(`Mechanical Resonance Status: ${avail ? `${avail} of ${findings.length} parameters evaluated (confidence ${overallConfidence(findings)})` : "Not determined — insufficient data"}`, 8.5, "bold", 2.2);
  text(`Mechanical Symmetry: ${isFinite(msiV) ? `MSI ${(msiV * 100).toFixed(1)}% (project-defined; no reference range)` : "Not available"}`, 8.5, "bold", 2.2);
  text(`Frequency Response: ${fr && fr.confidence !== "Insufficient Data" ? "Measured from verified sweep steps" : "Not measured"}`, 8.5, "bold", 2.2);
  text(`Resonance Mapping: ${outputs[0][1] ? `Generated from ${u.length} measured sensor location(s)` : "Not generated"}`, 8.5, "bold", 2.2);
  const top = findings.filter((x) => x.confidence !== "Insufficient Data").map((x) => `${x.parameter}: ${x.facts}`)[0];
  text(`AI Observation: ${avail ? `${top}. ${fd("Mechanical symmetry")?.confidence !== "Insufficient Data" ? fd("Mechanical symmetry")!.explanation : ""} These are mechanical measurements only and carry no diagnostic meaning.` : "No observation could be made — the data did not pass validation."}`, 8.5, "bold", 2);

  heading("Notice");
  text("This report is generated from mechanical vibration measurements obtained using MEMS accelerometers" + (exp.excitationHz != null ? " and documented bone-conduction excitation" : "") + ". The results are processed using digital signal processing (FFT) and deterministic rule-based analysis to produce the Mechanical Resonance Profile (MRP). Unavailable or unsupported calculations are marked as such. This prototype is intended for biomedical engineering research and educational purposes and should be interpreted alongside established clinical evaluation methods. It is not intended to replace CT, MRI, or other clinically validated diagnostic techniques.", 8, "bold");

  // Appendix figures (actual data only)
  const fig = (title: string, series: { xs: number[]; ys: number[]; name: string }[], xl: string, yl: string) => {
    const valid = series.filter((s) => s.xs.length > 1);
    if (!valid.length) return;
    const h = 55; ensure(h + 18); text(title, 8, "bold", 1);
    const x0 = M + 14, w = CW - 16, yTop = y + 3;
    const [xmin, xmax] = mm(valid.flatMap((s) => mm(s.xs))), [ymin, ymax] = mm(valid.flatMap((s) => mm(s.ys)));
    const X = (q: number) => x0 + ((q - xmin) / (xmax - xmin || 1)) * w, Y = (q: number) => yTop + h - ((q - ymin) / (ymax - ymin || 1)) * h;
    doc.setDrawColor(0); doc.setLineWidth(0.2); doc.rect(x0, yTop, w, h);
    const dash = [[], [1.2, 0.8], [0.4, 0.6]];
    valid.forEach((s, k) => { doc.setLineDashPattern(dash[k % 3], 0); doc.setLineWidth(0.25); const step = Math.max(1, Math.floor(s.xs.length / 900));
      for (let i = step; i < s.xs.length; i += step) if (isFinite(s.ys[i]) && isFinite(s.ys[i - step])) doc.line(X(s.xs[i - step]), Y(s.ys[i - step]), X(s.xs[i]), Y(s.ys[i])); });
    doc.setLineDashPattern([], 0);
    doc.setFont("helvetica", "normal"); doc.setFontSize(6.5);
    doc.text(ymax.toPrecision(3), x0 - 1, yTop + 2, { align: "right" }); doc.text(ymin.toPrecision(3), x0 - 1, yTop + h, { align: "right" });
    doc.text(xmin.toPrecision(4), x0, yTop + h + 3.5); doc.text(`${xmax.toPrecision(4)} ${xl}`, x0 + w, yTop + h + 3.5, { align: "right" });
    doc.text(pdfSafe(`${yl} — ${valid.map((s, k) => `${s.name} ${["solid", "dashed", "dotted"][k % 3]}`).join(", ")}`), x0, yTop - 1);
    y = yTop + h + 8;
  };
  if (u.length || mapPng) {
    newPage(); heading("Appendix — Generated Output Figures (measured data)");
    if (mapPng && u.length) { const ip = doc.getImageProperties(mapPng); const iw = 70, ih = Math.min(90, (iw * ip.height) / ip.width); ensure(ih + 8); doc.addImage(mapPng, "PNG", M + (CW - iw) / 2, y, iw, ih, undefined, "FAST"); y += ih + 3; text("Mechanical Resonance Map: measured RMS at sensor locations only; no interpolation.", 7, "italic"); }
    fig(`FFT Spectrum Analysis (validated band <= ${isFinite(v.validMaxHz) ? v.validMaxHz.toFixed(1) : "—"} Hz)`, u.map((s) => { const k = s.sp ? s.sp.freq.findIndex((q) => q > v.validMaxHz) : -1; const e = k < 0 ? undefined : k; return { xs: s.sp?.freq.slice(0, e) ?? [], ys: s.sp?.mag.slice(0, e) ?? [], name: `S${s.id}` }; }), "Hz", unit);
    const t0 = u.length ? Math.min(...u.map((s) => s.t[0])) : 0;
    fig("Processed resultant acceleration", u.map((s) => ({ xs: s.t.map((t) => (t - t0) / 1000), ys: s.processed, name: `S${s.id}` })), "s", unit);
  }

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setDrawColor(150); doc.setLineWidth(0.2); doc.line(M, H - 21, W - M, H - 21);
    doc.setTextColor(0); doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.text("NeuroSense-X v1.0", M, H - 16.5);
    doc.setFont("helvetica", "bolditalic"); doc.text("AI-Based Cranial Mechanical Resonance Mapping System", M, H - 13);
    doc.setFont("helvetica", "normal"); doc.text(`${exp.id} · Page ${i} of ${n}`, W - M, H - 13, { align: "right" });
  }
  return doc;
}
