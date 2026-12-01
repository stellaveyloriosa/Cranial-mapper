import { jsPDF } from "jspdf";
import type { SensorAnalysis } from "./analysis";
import { attenuationDb, msi } from "./dsp";
import { validatedResponses, type Finding, type Validation } from "./interpretation";
import type { DataSource, Experiment, Settings } from "./types";

/** Standard PDF fonts only cover WinAnsi; map scientific glyphs to safe text so nothing renders as garbage. */
export function pdfSafe(t: string) {
  return String(t)
    .replace(/ζ/g, "zeta").replace(/δ/g, "delta").replace(/Δ/g, "d").replace(/Σ/g, "sum").replace(/√/g, "sqrt")
    .replace(/≈/g, "~").replace(/[−–]/g, "-").replace(/≥/g, ">=").replace(/≤/g, "<=").replace(/²/g, "^2").replace(/π/g, "pi")
    .replace(/[→]/g, "->").replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF—•·×]/g, "?");
}

export interface ReportTiming { analysisStart: number; analysisEnd: number; reportAt: number }
// Preserve the existing caller contract; detailed interpretation, timing and images are not printed.
export interface ReportInput { exp: Experiment; sensors: SensorAnalysis[]; st: Settings; source: DataSource | null; unit: string; mapPng: string | null; findings: Finding[]; validation: Validation; timing: ReportTiming }

/** Only eligible measurement values enter the four-row MRP table. */
export function reportMeasurements({ sensors, st, exp, validation: v }: ReportInput) {
  const usable = v.usable;
  const peak = usable.reduce((max, s) => Number.isFinite(s.peak) ? Math.max(max, s.peak) : max, -Infinity);
  const [a, b] = st.msiPair;
  const A = usable.find((s) => s.id === a), B = usable.find((s) => s.id === b);
  const symmetry = A && B && a !== b && v.comparable ? msi(A.rmsVib, B.rmsVib) : NaN;
  const ref = usable.find((s) => s.id === st.referenceSensor && s.rmsVib > 0);
  const attenuation = ref && v.comparable ? usable.filter((s) => s.id !== ref.id && s.rmsVib > 0).map((s) => ({ id: s.id, db: attenuationDb(ref.rmsVib, s.rmsVib) })).filter((x) => Number.isFinite(x.db)) : [];
  const response = validatedResponses(v, st, exp).filter((s) => new Set(s.points.map((p) => p.freq)).size >= 3);
  // A verified response maximum is still a candidate of the measured system, not a clinical resonance.
  const resonances = response.map((s) => ({ id: s.id, freq: s.points.reduce((best, p) => p.rms > best.rms ? p : best).freq }));
  return { peak: Number.isFinite(peak) ? peak : null, symmetry: Number.isFinite(symmetry) ? symmetry : null, attenuation, resonances, hasResponse: response.length > 0, referenceId: ref?.id ?? null };
}

/** Single Letter page, with coordinates and typography matching the supplied MRP form. */
export function buildReport(input: ReportInput) {
  const { exp, source, unit, mapPng, validation: v } = input;
  const doc = new jsPDF({ unit: "mm", format: "letter" });
  const scale = 0.2645833333; // Reference PDF's 0.75-scaled point coordinates -> mm.
  const x = 79.68 * scale, width = 645 * scale;
  const measurements = reportMeasurements(input);
  const available = v.usable.length > 0;
  const simulated = source === "demo" || exp.source === "demo";
  const mapAvailable = !!mapPng && available;
  const fftAvailable = v.spectral.length > 0;
  const na = "Not Available";
  const n = (q: number) => q.toPrecision(3);
  const font = (size: number, italic = false) => { doc.setFont("helvetica", italic ? "bolditalic" : "bold"); doc.setFontSize(size); doc.setTextColor(0); };
  // Each text block has a fixed region: wrap first, then fit its real content to that region.
  const block = (text: string, top: number, height: number, left = x, w = width, size = 8.44, italic = false) => {
    const safe = pdfSafe(text);
    let lines: string[] = [], lineHeight = 0;
    for (let attempt = 0; attempt < 100; attempt++) {
      font(size, italic);
      lines = doc.splitTextToSize(safe, w) as string[];
      lineHeight = size * 0.352778 * 1.15;
      if (lines.length * lineHeight <= height) break;
      size *= 0.94;
    }
    doc.text(lines, left, top + size * 0.352778 * 0.82, { lineHeightFactor: 1.15 });
  };
  const line = (y: number, from = x, to = x + width) => { doc.setDrawColor(140); doc.setLineWidth(0.2); doc.line(from, y, to, y); };
  doc.setProperties({ title: `Mechanical Resonance Profile — ${exp.id}`, author: "Cranial Mapper", subject: "Single-page research MRP" });
  doc.setDrawColor(0); doc.setLineWidth(0.35); doc.rect(17.3, 8.3, 181.3, 262.8);
  font(14.97); doc.text("Cranial Mapper", 107.95, 64 * scale, { align: "center" });
  block("Mechanical Resonance Profile (MRP)", 91 * scale, 4);

  const pt = exp.patient ?? {};
  const blank = (s?: string) => s?.trim() || "______________________";
  const date = exp.acqStart ?? exp.createdAt;
  const scanDate = date && Number.isFinite(Date.parse(date)) ? new Date(date).toLocaleDateString() : blank();
  const patientLines = [
    `Patient ID: ${blank(pt.id)}`, `Patient Name: ${blank(pt.name)}`,
    `Age / Gender: ${pt.age || pt.gender ? `${pt.age || "—"} / ${pt.gender || "—"}` : blank()}`,
    `Date of Scan: ${scanDate}`, `Scan ID: ${exp.id}`,
  ];
  patientLines.forEach((t, i) => block(t, (116 + i * 16) * scale, 4));
  if (simulated) block("SIMULATED — synthetic data, not measurements", 51.2, 3.4, 102, 87, 7.3);

  // Measured Parameters: four rows, no added metrics or interpretation columns.
  doc.setDrawColor(0); doc.setLineWidth(0.25); doc.rect(19, 54.4, 177.7, 4.8);
  block("Measured Parameters", 55.2, 3.2, 20.1);
  const resultX = 602.88 * scale, resultW = x + width - resultX;
  block("Parameter", 241 * scale, 3.2, x + 1);
  block("Result", 241 * scale, 3.2, resultX, resultW);
  line(62.7, x + 1, x + width - 6); line(67.3, x + 1, x + width - 6);
  const rf = measurements.resonances.length ? measurements.resonances.map((r) => `S${r.id}: ${n(r.freq)} Hz`).join("; ") + " (candidate)" : na;
  const sa = measurements.attenuation.length ? measurements.attenuation.map((a) => `S${a.id}: ${a.db.toFixed(1)} dB`).join("; ") + ` re S${measurements.referenceId}` : na;
  const rows = [
    ["Resonance Frequency (RF)", rf],
    ["Peak Vibration Amplitude (PVA)", measurements.peak != null ? `${n(measurements.peak)} ${unit}` : na],
    ["Mechanical Symmetry Index (MSI)", measurements.symmetry != null ? `${(measurements.symmetry * 100).toFixed(1)}%` : na],
    ["Signal Attenuation (SA)", sa],
  ];
  rows.forEach(([label, value], i) => {
    const top = 70.7 + i * 8.9;
    block(label, top, 6.7, x + 1, resultX - x - 3);
    block(value, top, 6.7, resultX, resultW - 2);
    line(top + 7.6, x + 1, x + width - 6);
  });
  line(110.2);

  block("Generated Outputs", 431 * scale, 4);
  const outputs: [string, boolean][] = [
    ["Mechanical Resonance Map (MRM)", mapAvailable],
    ["Frequency Response Curve", measurements.hasResponse],
    ["FFT Spectrum Analysis", fftAvailable],
    ["Multi-Point Cranial Vibration Mapping", mapAvailable && v.usable.length >= 2],
    ["AI-Based Mechanical Resonance Profile", available],
  ];
  outputs.forEach(([name, ok], i) => {
    const top = (459 + i * 28) * scale;
    doc.setFillColor(0, 0, 0); doc.circle(102.24 * scale, top + 1.5, 0.55, "F");
    block(`${name}${ok ? "" : ` — ${na}`}`, top, 4.8, 124.8 * scale, width - 12, 8.1);
  });
  block("AI Analysis Summary", 597 * scale, 4);
  const summary = available
    ? `The acquired vibration signals were analyzed using multi-point MEMS accelerometer measurements${fftAvailable ? ", Fast Fourier Transform (FFT)" : ""}, and rule-based AI-assisted analysis. The generated Mechanical Resonance Profile represents the vibration characteristics observed at ${v.usable.length} sensor location(s) during the scan.`
    : "No valid measurement results are available for this scan. The Mechanical Resonance Profile cannot be determined from the available data.";
  block(summary, 623 * scale, 13);

  block("Overall Mechanical Resonance Profile", 681 * scale, 4);
  const overall = [
    `Mechanical Resonance Status: ${measurements.resonances.length ? "Candidate response maximum observed" : na}`,
    `Mechanical Symmetry: ${measurements.symmetry != null ? `MSI ${(measurements.symmetry * 100).toFixed(1)}% (measured RMS comparison)` : na}`,
    `Frequency Response: ${measurements.hasResponse ? "Measured from verified sweep steps" : na}`,
    `Resonance Mapping: ${mapAvailable ? "Successfully Generated" : na}`,
  ];
  overall.forEach((t, i) => block(t, (707 + i * 26) * scale, 5));
  const rms = v.usable.map((s) => `S${s.id} ${n(s.rmsVib)} ${unit}`).join("; ");
  block(`AI Observation: ${available ? `Measured RMS vibration: ${rms}. No clinical conclusion is drawn.` : "Not Available — no valid measurements."}`, 810 * scale, 7);
  block("Notice", 837 * scale, 4);
  const notice = "This report describes surface mechanical vibration measured using MEMS accelerometers and digital signal processing. AI-assisted analysis is rule-based. This prototype is intended for biomedical engineering research and education, not diagnosis. It does not replace CT, MRI or clinically validated evaluation. Unavailable results are marked Not Available.";
  block(notice + (simulated ? " SIMULATED: all results are synthetic, not patient measurements." : ""), 863 * scale, 23);
  line(964 * scale);
  block("Cranial Mapper v1.0", 979 * scale, 4);
  block("AI-Based Cranial Mechanical Resonance Mapping System", 995 * scale, 4, x, width, 8.44, true);
  return doc;
}
