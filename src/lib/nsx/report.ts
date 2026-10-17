import { jsPDF } from "jspdf";
import type { SensorAnalysis } from "./analysis";
import { attenuationDb, dampingEstimate, frequencyResponse, msi } from "./dsp";
import { observations } from "./observations";
import type { DataSource, Experiment, Settings } from "./types";

/** Builds a PDF report only from available data; unavailable sections are labelled as such. */
export function buildReport(exp: Experiment, sensors: SensorAnalysis[], st: Settings, source: DataSource | null, unit: string, mapPng: string | null) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, M = 16;
  let y = 20;
  const ensure = (h: number) => { if (y + h > 280) { doc.addPage(); y = 20; } };
  const h1 = (t: string) => { ensure(14); doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(30, 40, 80); doc.text(t, M, y); y += 7; };
  const p = (t: string, size = 9) => { doc.setFont("helvetica", "normal"); doc.setFontSize(size); doc.setTextColor(40, 40, 50); const lines = doc.splitTextToSize(t, W - 2 * M); ensure(lines.length * 4.2); doc.text(lines, M, y); y += lines.length * 4.2 + 2; };
  const na = (t: string) => p(`NOT AVAILABLE — ${t}`);
  const plot = (title: string, series: { xs: number[]; ys: number[]; color: [number, number, number]; name: string }[], xl: string, yl: string) => {
    const valid = series.filter((s) => s.xs.length > 1);
    if (!valid.length) return na(`${title}: no data`);
    ensure(66);
    const x0 = M + 10, w = W - 2 * M - 12, h = 48, yTop = y;
    const xs = valid.flatMap((s) => s.xs), ys = valid.flatMap((s) => s.ys).filter(isFinite);
    const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
    doc.setDrawColor(180); doc.rect(x0, yTop, w, h);
    valid.forEach((s) => {
      doc.setDrawColor(...s.color); doc.setLineWidth(0.25);
      const step = Math.max(1, Math.floor(s.xs.length / 800));
      for (let i = step; i < s.xs.length; i += step) {
        const X = (v: number) => x0 + ((v - xmin) / (xmax - xmin || 1)) * w, Y = (v: number) => yTop + h - ((v - ymin) / (ymax - ymin || 1)) * h;
        if (isFinite(s.ys[i]) && isFinite(s.ys[i - step])) doc.line(X(s.xs[i - step]), Y(s.ys[i - step]), X(s.xs[i]), Y(s.ys[i]));
      }
    });
    doc.setFontSize(7); doc.setTextColor(90);
    doc.text(`${ymax.toPrecision(3)}`, M, yTop + 3); doc.text(`${ymin.toPrecision(3)}`, M, yTop + h);
    doc.text(`${xmin.toPrecision(4)}`, x0, yTop + h + 4); doc.text(`${xmax.toPrecision(4)} ${xl}`, x0 + w, yTop + h + 4, { align: "right" });
    doc.text(yl, x0 + 1, yTop - 1);
    doc.text(valid.map((s) => s.name).join("   "), x0 + w, yTop - 1, { align: "right" });
    y = yTop + h + 7;
    p(`Figure: ${title}. Experiment ${exp.id}.`, 8);
  };
  const colors: [number, number, number][] = [[20, 160, 200], [20, 150, 130], [70, 100, 210]];
  const table = (head: string[], rows: string[][]) => {
    doc.setFontSize(8); const cw = (W - 2 * M) / head.length;
    ensure(6 + rows.length * 5);
    doc.setFont("helvetica", "bold"); head.forEach((hh, i) => doc.text(hh, M + i * cw, y)); y += 4.5;
    doc.setFont("helvetica", "normal");
    rows.forEach((r) => { ensure(5); r.forEach((c, i) => doc.text(String(c).slice(0, 28), M + i * cw, y)); y += 4.5; });
    y += 2;
  };
  const f = (v: number, d = 4) => (isFinite(v) ? v.toFixed(d) : "—");
  const fs = sensors.find((s) => isFinite(s.fs))?.fs ?? NaN;

  // 1 Cover
  doc.setFont("helvetica", "bold"); doc.setFontSize(22); doc.setTextColor(30, 40, 80); doc.text("NeuroSense-X", M, 50);
  doc.setFontSize(12); doc.text("AI-Based Cranial Mechanical Resonance Mapping and Analysis System", M, 60);
  doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.text(`Experiment report: ${exp.id} — ${exp.title}`, M, 75);
  doc.text(`Generated: ${new Date().toLocaleString()}`, M, 83);
  doc.text(`Data source: ${source === "demo" ? "DEMO DATA (synthetic — not a measurement)" : source === "imported" ? "Imported experiment data" : "Live hardware data"}`, M, 91);
  doc.setFontSize(9); doc.text(doc.splitTextToSize("Research-prototype disclaimer: NeuroSense-X is an educational and research prototype. It is not a medical device, has no clinical validation and provides no diagnosis. Results describe mechanical vibration measured at three surface locations under the stated configuration.", W - 2 * M), M, 110);
  doc.addPage(); y = 20;

  h1("2. Project Information"); p("NeuroSense-X measures acceleration at three MPU6050 sensors to characterise mechanical vibration response.");
  h1("3. Experiment Identification"); p(`ID ${exp.id}; title ${exp.title}; created ${exp.createdAt}; acquisition ${exp.acqStart ?? "—"} to ${exp.acqEnd ?? "—"}; quality status ${exp.quality}.`);
  h1("4. Experiment Summary"); p(`${sensors.reduce((a, s) => a + s.q.n, 0)} samples across ${sensors.filter((s) => s.q.n).length} sensors at a measured ${f(fs, 2)} Hz.`);
  h1("5. Objective"); exp.objective ? p(exp.objective) : na("objective not recorded");
  h1("6. Hardware Configuration"); p("ESP32-WROOM-32; TCA9548A I2C multiplexer; 3 × MPU6050; USB serial; PAM8403 amplifier; bone-conduction transducer (8 Ω, 1 W RMS, 300 Hz–19 kHz, specified resonance ≈1.6 kHz). Sensor labels: " + [1, 2, 3].map((i) => `S${i}=${exp.sensorLabels[i as 1]}`).join(", "));
  h1("7. Software Configuration"); p(`Parser columns "${st.columns}", delimiter "${st.delimiter}", input unit ${st.inputUnit}, display unit ${unit}.`);
  h1("8. Data Acquisition Method"); p("Sensors read sequentially via the TCA9548A multiplexer and streamed as timestamp_ms,sensor_id,ax,ay,az. Samples from different sensors are not simultaneous.");
  h1("9. Sampling Configuration"); p(`Configured ${exp.nominalRateHz} Hz; measured ${sensors.map((s) => `S${s.id} ${f(s.fs, 2)} Hz`).join(", ")}. Nyquist ${f(fs / 2, 2)} Hz.`);
  h1("10. Data Quality Assessment"); table(["Sensor", "N", "Gaps", "Dupl.", "Invalid", "Sat.", "Status"], sensors.map((s) => [`S${s.id}`, String(s.q.n), String(s.q.gaps), String(s.q.duplicates), String(s.q.invalid), String(s.q.saturated), s.qualityStatus]));
  const t0 = Math.min(...sensors.filter((s) => s.t.length).map((s) => s.t[0]));
  h1("11. Raw Sensor Signals"); plot("Raw resultant acceleration", sensors.map((s, i) => ({ xs: s.t.map((t) => (t - t0) / 1000), ys: s.raw, color: colors[i], name: `S${s.id}` })), "s", unit);
  h1("12. Processed Signals"); plot("Processed resultant acceleration", sensors.map((s, i) => ({ xs: s.t.map((t) => (t - t0) / 1000), ys: s.processed, color: colors[i], name: `S${s.id}` })), "s", unit);
  h1("13. Noise Filtering Details"); p(`Baseline: ${st.baseline}. Filter: ${st.filter.type}${st.filter.type === "movingavg" ? ` (${st.filter.taps} taps)` : st.filter.type !== "none" ? ` (cutoff ${st.filter.cutoffHz} Hz, 1st-order IIR)` : ""}. Raw data preserved.`);
  h1("14. FFT Methodology"); p(`Single-sided amplitude spectrum A=2|X(k)|/Σw over the last ${st.fftSize} (or largest power of 2 available) processed samples, mean removed, ${st.windowFn} window. Δf = fs/N.`);
  h1("15. Frequency Spectrum Graphs"); plot("Amplitude spectrum", sensors.map((s, i) => ({ xs: s.sp?.freq ?? [], ys: s.sp?.mag ?? [], color: colors[i], name: `S${s.id}` })), "Hz", unit);
  h1("16. Spectral Peak Table"); const pk = sensors.flatMap((s) => s.peaks.map((x) => [`S${s.id}`, x.freq.toFixed(3), x.mag.toPrecision(4), x.threshold.toPrecision(3), "candidate"])); pk.length ? table(["Sensor", "Hz", `Amp (${unit})`, "Threshold", "Status"], pk) : na("no peaks above threshold");
  h1("17. RMS Acceleration Results"); table(["Sensor", `RMS raw`, `RMS vib.`, "Unit"], sensors.map((s) => [`S${s.id}`, f(s.rmsRaw), f(s.rmsVib), unit]));
  h1("18. Peak-to-Peak Results"); table(["Sensor", "P-P", "Peak |a|", "Unit"], sensors.map((s) => [`S${s.id}`, f(s.p2p), f(s.peak), unit]));
  h1("19. Frequency Response Analysis");
  if (exp.sweepSteps.length) table(["Hz", "S1", "S2", "S3", "Status"], exp.sweepSteps.map((stp, i) => { const r = sensors.map((s) => frequencyResponse(s.series, "res", [stp], s.fs / 2)[0]); return [String(stp.actualHz ?? stp.requestedHz), ...r.map((x) => f(x.rms)), r[0].status]; void i; }));
  else na("no documented excitation steps; a validated frequency response cannot be calculated");
  h1("20. Resonance Analysis"); p(exp.excitationHz != null || exp.sweepSteps.length ? "Excitation documented; spectral peaks are candidate resonances pending sweep confirmation." : "No controlled excitation was documented. Spectral peaks are not confirmed mechanical resonances. The transducer's specified resonance is not that of the test object.");
  const ref = sensors[st.referenceSensor - 1];
  h1("21. Signal Attenuation Analysis"); table(["Sensor", `SA vs S${ref.id} (dB)`], sensors.map((s) => [`S${s.id}`, s.id === ref.id ? "ref" : f(attenuationDb(ref.rmsVib, s.rmsVib), 2)]));
  const [a, b] = st.msiPair;
  h1("22. Mechanical Symmetry Index"); p(`Project-defined MSI = 1 − |A−B|/(A+B) on RMS vibration, S${a} vs S${b}: ${f(msi(sensors[a - 1].rmsVib, sensors[b - 1].rmsVib), 3)}. Not a clinical metric; valid only for mirror-image placement.`);
  h1("23. Mechanical Resonance Map");
  if (mapPng) { ensure(80); doc.addImage(mapPng, "PNG", M, y, 70, 70); y += 74; p("Figure: three-location RMS response map. Only measured values; no interpolation.", 8); } else na("map image not captured");
  h1("24. Sensor Comparison"); p("Sensors sampled sequentially; no phase/delay analysis performed.");
  h1("25. AI-Assisted Research Observations"); const ob = observations(sensors, st, exp, unit); ob.obs.forEach((o) => p(`• [${o.category}] ${o.text} Evidence: ${o.evidence}`)); ob.blocked.forEach((x) => p(`• ${x}`));
  h1("Damping");
  if (exp.decayStartMs != null) sensors.forEach((s) => { const d = s.t.length ? dampingEstimate(s.t, s.processed, exp.decayStartMs!) : null; p(`S${s.id}: ${d?.ok ? `ζ=${d.zeta.toFixed(5)}, δ=${d.delta.toFixed(4)}, R²=${d.r2.toFixed(3)}` : `insufficient data (${d?.reason ?? "no samples"})`}`); });
  else na("no documented free-decay interval");
  h1("26. Results and Discussion"); p("Results are reported above with methods; interpretation is limited to mechanical vibration at three sensor locations.");
  h1("27. Limitations"); p(`Nyquist ${f(fs / 2, 1)} Hz limits measurable frequency; transducer band (300 Hz–19 kHz) is not measurable. Non-simultaneous multiplexed sampling. Software baseline correction is not metrological calibration. ${source === "demo" ? "DATA ARE SYNTHETIC DEMO DATA." : ""}`);
  h1("28. Conclusion"); p("See results; no medical conclusions are drawn.");
  h1("29. References and Methods"); p("Resultant a=√(ax²+ay²+az²); RMS=√(Σx²/N); P-P=max−min; Δf=fs/N; Nyquist=fs/2; SA=20log10(A_ref/A); log-decrement damping ζ=δ/√(4π²+δ²).");
  h1("30. Appendix"); p(`Processing log: ${exp.processingLog.length ? exp.processingLog.map((l) => `${l.at} ${l.op} ${JSON.stringify(l.settings)}`).join(" | ") : "none recorded"}. Notes: ${exp.notes || "—"}`);
  return doc;
}
