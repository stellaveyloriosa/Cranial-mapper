import { analyseDataset, type SensorAnalysis } from "./analysis";
import { attenuationDb, dampingEstimate, frequencyResponse, msi, toUnit } from "./dsp";
import type { Experiment, Sample, Settings } from "./types";

export type Confidence = "High" | "Moderate" | "Low" | "Insufficient Data";
export interface Finding {
  parameter: string;
  facts: string;
  explanation: string;
  alternatives: string;
  limitations: string;
  furtherTesting: string;
  confidence: Confidence;
}
export interface ValidationItem { check: string; result: string; ok: boolean }
export interface Validation {
  items: ValidationItem[];
  validMaxHz: number;
  bandwidthHz: number | null;
  fs: number;
  usable: SensorAnalysis[];
  spectral: SensorAnalysis[];
  comparable: boolean;
}
export const CLINICAL_FOLLOW_UP = "Based on clinical symptoms and examination, further evaluation through appropriate medical imaging, such as CT or MRI, may be considered by a qualified healthcare professional. Imaging decisions must be made by the treating clinician and cannot be determined from Cranial Mapper measurements alone.";

/** Only a declared firmware revision or an operator-confirmed configuration establishes bandwidth. */
export function sensorBandwidthHz(exp: Experiment | null): number | null {
  const verified = exp?.sensorBandwidthHz;
  if (verified != null && Number.isFinite(verified) && verified > 0 && verified <= 260) return verified;
  return exp?.acquisitionProtocol?.firmware === "NSX-raw-1.0" ? 21 : null;
}

/** Validate BEFORE interpreting. A sampling limit alone does not validate an unknown sensor bandwidth. */
export function validateData(sensors: SensorAnalysis[], st: Settings, exp: Experiment | null): Validation {
  const withData = sensors.filter((s) => s.q.n > 0);
  const usable = sensors.filter((s) => (s.qualityStatus === "good" || s.qualityStatus === "warning") && !s.q.invalid && !s.q.saturated && !s.q.duplicates && !s.q.nonMonotonic && Number.isFinite(s.fs) && s.fs > 0);
  const rates = withData.map((s) => s.fs).filter((r) => Number.isFinite(r) && r > 0);
  const fs = rates.length ? Math.min(...rates) : NaN;
  const bandwidthHz = sensorBandwidthHz(exp);
  const alias = 0.4 * fs;
  const validMaxHz = bandwidthHz != null && Number.isFinite(fs) ? Math.min(bandwidthHz, alias) : NaN;
  // Existing FFT assumes evenly spaced samples: do not interpret it across gaps or excessive jitter.
  const spectral = usable.filter((s) => !!s.sp && s.sp.n >= st.fftSize && !s.q.gaps && Number.isFinite(s.q.jitterPct) && s.q.jitterPct <= 20 && bandwidthHz != null);
  const nominal = exp?.nominalRateHz ?? st.nominalRateHz;
  const rateOk = nominal > 0 && rates.length === withData.length && rates.length > 0 && rates.every((r) => Math.abs(r - nominal) / nominal <= 0.1);
  const gaps = sensors.reduce((a, s) => a + s.q.gaps, 0), invalid = sensors.reduce((a, s) => a + s.q.invalid, 0);
  const starts = withData.flatMap((s) => s.t.length ? [s.t[0]] : []), ends = withData.flatMap((s) => s.t.length ? [s.t[s.t.length - 1]] : []);
  const skew = starts.length > 1 ? Math.max(...starts) - Math.min(...starts) : NaN;
  const overlap = starts.length > 1 ? (Math.min(...ends) - Math.max(...starts)) / 1000 : NaN;
  // RMS comparisons need matching intervals; mere overlap is not enough.
  const tolerance = Number.isFinite(fs) ? 2 * 1000 / fs : 0;
  const comparable = withData.length >= 2 && overlap > 0 && skew <= tolerance && Math.max(...ends) - Math.min(...ends) <= tolerance && !withData.some((s) => s.q.gaps);
  const items: ValidationItem[] = [
    { check: "Sampling frequency", ok: rateOk, result: rates.length ? `Measured ${withData.map((s) => `S${s.id} ${s.fs.toFixed(2)} Hz`).join(", ")}; configured ${nominal} Hz${rateOk ? "" : " — rate mismatch or unavailable timestamps"}` : "No valid timestamps — cannot be measured" },
    { check: "Sensor bandwidth", ok: bandwidthHz != null, result: bandwidthHz != null ? `MPU6050 configured bandwidth ${bandwidthHz} Hz (${exp?.sensorBandwidthHz ? "operator-confirmed" : "NSX-raw-1.0 sketch"}). Interpretation limit: ${Number.isFinite(validMaxHz) ? validMaxHz.toFixed(1) : "unavailable"} Hz (min of bandwidth and 0.4 × fs).` : `DLPF bandwidth unknown. Spectral frequencies and resonance are NOT reported as measured. Sampling-only ceiling: ${Number.isFinite(alias) ? alias.toFixed(1) : "unavailable"} Hz.` },
    { check: "Signal quality", ok: usable.length === 3 && usable.every((s) => s.qualityStatus === "good"), result: sensors.map((s) => `S${s.id} ${s.qualityStatus}${s.issues.length ? ` (${s.issues.join("; ")})` : ""}`).join("; ") },
    { check: "Missing samples", ok: withData.length > 0 && gaps === 0 && invalid === 0, result: `${gaps} estimated missing (from timestamp gaps); ${invalid} invalid stored values. Rejected serial lines are not stored as samples and cannot be reconstructed.` },
    { check: "Measurement synchronization", ok: comparable && withData.length === 3, result: withData.length < 2 ? "Fewer than two sensors with data — comparisons unavailable" : `Start skew ${skew.toFixed(1)} ms; common interval ${overlap.toFixed(2)} s. ${comparable ? "Intervals agree within two sample periods." : "Intervals do not match — RMS comparisons withheld."} Multiplexed, sequential reads are NOT simultaneous; no phase/arrival-time inference.` },
    { check: "FFT eligibility", ok: spectral.length === 3, result: `${spectral.length} of 3 sensors: full ${st.fftSize}-sample FFT window, no gaps/invalid/duplicate/saturated samples, jitter ≤20%, and known bandwidth. Others withheld from spectral interpretation.` },
  ];
  return { items, validMaxHz, bandwidthHz, fs, usable, spectral, comparable };
}
const num = (v: number, digits = 4) => Number.isFinite(v) ? v.toPrecision(digits) : "unavailable";
const insufficient = (parameter: string, reason: string, furtherTesting: string): Finding => ({ parameter, facts: "Not available", explanation: reason, alternatives: "No explanation is justified by the available data.", limitations: reason, furtherTesting, confidence: "Insufficient Data" });
const confidence = (sensors: SensorAnalysis[], v: Validation): Confidence => sensors.length === 0 ? "Insufficient Data" : sensors.every((s) => s.qualityStatus === "good") && v.items.every((i) => i.ok) ? "High" : sensors.every((s) => !s.q.gaps && s.qualityStatus === "good") ? "Moderate" : "Low";

/** Reuse the central DSP function; require verified excitation, in-band data and complete response intervals. */
export function validatedResponses(v: Validation, st: Settings, exp: Experiment | null) {
  const steps = exp?.sweepSteps ?? [];
  return v.spectral.map((s) => ({ id: s.id, points: steps.flatMap((step) => {
    const hz = step.actualHz ?? step.requestedHz;
    if (!step.verified || !Number.isFinite(hz) || hz <= 0 || hz > v.validMaxHz || step.tEndMs <= step.tStartMs) return [];
    const seg = s.series.filter((x) => x.timestamp >= step.tStartMs && x.timestamp <= step.tEndMs);
    const dt = 1000 / s.fs;
    if (seg.length < st.fftSize || seg[0].timestamp - step.tStartMs > dt * 2 || step.tEndMs - seg[seg.length - 1].timestamp > dt * 2) return [];
    const r = frequencyResponse(s.series, "res", [step], s.fs / 2)[0];
    return r?.status === "valid" && Number.isFinite(r.rms) ? [{ freq: r.freq, rms: toUnit(r.rms, st.displayUnit), n: r.n }] : [];
  }).sort((a, b) => a.freq - b.freq) }));
}

/** Deterministic evidence-backed research interpretation, not a clinical classifier or trained AI model. */
export function interpret(sensors: SensorAnalysis[], st: Settings, exp: Experiment | null, unit: string, v: Validation): Finding[] {
  const u = v.usable;
  const out: Finding[] = [];
  if (u.length) {
    const sorted = [...u].sort((a, b) => b.rmsVib - a.rmsVib), hi = sorted[0], lo = sorted[sorted.length - 1];
    const ratio = lo.rmsVib > 0 ? hi.rmsVib / lo.rmsVib : NaN;
    out.push({ parameter: "Vibration amplitude (RMS)", facts: u.map((s) => `S${s.id} RMS ${num(s.rmsVib)} ${unit}; P-P ${num(s.p2p)} ${unit}`).join("; "),
      explanation: v.comparable && Number.isFinite(ratio) ? `Highest/lowest RMS ratio: ${ratio.toFixed(2)} (S${hi.id}/S${lo.id}). A difference could reflect coupling pressure, location or source distance; it is not a diagnostic finding.` : "Inter-sensor ratio withheld: unmatched intervals, zero response or fewer than two sensors.",
      alternatives: "Strap/cable movement, subject motion or residual gravity may contribute; these causes were not measured.", limitations: "RMS depends on baseline/filter settings. No normative range or instrument-calibrated uncertainty is available.", furtherTesting: "Repeat under fixed mounting conditions and compare with an excitation-off baseline.", confidence: confidence(u, v) });
  } else out.push(insufficient("Vibration amplitude (RMS)", "No sensor passed time-domain quality checks.", "Acquire valid, unsaturated samples with monotonic timestamps."));

  const peaks = v.spectral.flatMap((s) => {
    const p = s.peaks.find((p) => p.freq > 0 && p.freq <= v.validMaxHz);
    return p && s.sp ? [{ s, p, df: s.sp.df }] : [];
  });
  if (peaks.length) {
    const frequencies = peaks.map((x) => x.p.freq), spread = Math.max(...frequencies) - Math.min(...frequencies), df = Math.max(...peaks.map((x) => x.df));
    out.push({ parameter: "FFT dominant frequency", facts: peaks.map(({ s, p, df }) => `S${s.id} ${p.freq.toFixed(3)} Hz, ${num(p.mag)} ${unit}, bin width ${df.toFixed(3)} Hz`).join("; "),
      explanation: peaks.length > 1 && spread <= 2 * df ? "Dominant in-band peaks coincide within two bins, consistent with a common source; source identity is not established." : "In-band peaks differ or only one sensor is eligible. Local mounting motion is one possible reason.",
      alternatives: "Ambient vibration, subject motion or electrical interference may also produce spectral peaks.", limitations: `No frequency above ${v.validMaxHz.toFixed(1)} Hz is treated as measured. A spectral peak alone is NOT a resonance.`, furtherTesting: "Record a longer quiet baseline and a verified sweep within the validated band.", confidence: confidence(peaks.map((x) => x.s), v) });
  } else out.push(insufficient("FFT dominant frequency", "No eligible in-band peak. Full FFT window, known hardware bandwidth and gap-free samples are required.", "Confirm the MPU6050 DLPF bandwidth, and record a complete, uniform FFT window."));

  const response = validatedResponses(v, st, exp).filter((s) => new Set(s.points.map((p) => p.freq)).size >= 3);
  if (response.length) {
    const summary = response.map((s) => { const best = s.points.reduce((a, b) => b.rms > a.rms ? b : a); return `S${s.id}: ${s.points.length} verified steps, maximum RMS ${num(best.rms)} ${unit} at ${best.freq} Hz`; }).join("; ");
    out.push({ parameter: "Resonance (frequency response)", facts: summary, explanation: "The maximum observed sweep response is a candidate of the measured head/mounting/transducer system, not a confirmed tissue resonance. Boundary maxima may require a wider in-band sweep.", alternatives: "Actuator output and contact force may vary with frequency; a maximum may originate in the actuator.", limitations: "Step spacing limits accuracy. No independent actuator-output reference or repeatability uncertainty was measured.", furtherTesting: "Repeat a finer sweep around an interior maximum and record an independent source reference.", confidence: "Low" });
    out.push({ parameter: "Frequency response", facts: response.map((s) => `S${s.id}: ${s.points.map((p) => `${p.freq} Hz → ${num(p.rms)} ${unit}`).join(", ")}`).join("; "), explanation: "This is an RMS-versus-excitation response, not a normalized transfer function. Differences can reflect both the source and measurement coupling.", alternatives: "Nonuniform source output or motion during a step.", limitations: "Only operator/firmware-verified, fully recorded steps within the validated band are included.", furtherTesting: "Repeat each step and measure source amplitude to form a transfer function.", confidence: "Moderate" });
  } else {
    out.push(insufficient("Resonance (frequency response)", "No valid frequency response with at least three distinct verified in-band steps. Resonance is not calculated.", "Run a verified in-band sweep with a full FFT window per step."));
    out.push(insufficient("Frequency response", "Fewer than three distinct, verified, fully recorded in-band steps.", "Document excitation and step intervals; record complete response windows."));
  }

  const decayStart = exp?.decayStartMs;
  const decaySensors = v.spectral.filter((s) => decayStart != null && s.t[0] <= decayStart && s.t[s.t.length - 1] > decayStart);
  const damping = decayStart == null ? [] : decaySensors.flatMap((s) => {
    const d = dampingEstimate(s.t, s.processed, decayStart);
    return d.ok && Number.isFinite(d.zeta) && d.fd <= v.validMaxHz ? [{ s, d }] : [];
  });
  if (damping.length) out.push({ parameter: "Damping behaviour", facts: damping.map(({ s, d }) => `S${s.id} zeta ${d.zeta.toFixed(4)}, log decrement ${d.delta.toFixed(4)}, R² ${d.r2.toFixed(3)}`).join("; "), explanation: "The documented free-decay interval passed the existing DSP exponential-envelope checks. Damping is an estimate of this setup, not a tissue-specific property.", alternatives: "Mounting/transducer decay or multiple modes may affect the envelope.", limitations: "A recorded decay-start annotation is required; driven steady oscillation is not a free-decay measurement.", furtherTesting: "Repeat clean impulse responses after removing drive; verify the envelope and repeatability.", confidence: "Low" });
  else out.push(insufficient("Damping behaviour", decayStart == null ? "No documented free-decay interval — damping not calculated." : "The documented interval did not pass quality, bandwidth or exponential-decay checks.", "Record a clean free decay after excitation stops and mark its start."));

  const ref = sensors.find((s) => s.id === st.referenceSensor);
  const others = ref ? u.filter((s) => s.id !== ref.id && s.rmsVib > 0) : [];
  if (ref && u.includes(ref) && ref.rmsVib > 0 && others.length && v.comparable) out.push({ parameter: "Attenuation", facts: others.map((s) => `S${s.id} ${attenuationDb(ref.rmsVib, s.rmsVib).toFixed(2)} dB re S${ref.id}`).join("; "), explanation: "Positive attenuation means a lower broadband RMS than the reference; negative attenuation means a higher response.", alternatives: "Coupling and source-distance differences may explain RMS ratios without propagation loss.", limitations: `20 log10(A_ref/A_sensor), relative to S${ref.id}, NOT to the source. No distance-dependent attenuation or noise-floor correction is inferred.`, furtherTesting: "Use an excitation-off baseline, a source reference and verified sensor distances for frequency-specific attenuation.", confidence: "Low" });
  else out.push(insufficient("Attenuation", "A positive reference/response RMS and matched, valid intervals are required.", "Record matched intervals on the reference and comparison sensors."));

  const [a, b] = st.msiPair, A = sensors.find((s) => s.id === a), B = sensors.find((s) => s.id === b);
  const m = A && B ? msi(A.rmsVib, B.rmsVib) : NaN;
  if (A && B && a !== b && u.includes(A) && u.includes(B) && v.comparable && Number.isFinite(m)) out.push({ parameter: "Mechanical symmetry (MSI)", facts: `S${a} RMS ${num(A.rmsVib)} ${unit}; S${b} RMS ${num(B.rmsVib)} ${unit}; MSI ${m.toFixed(3)} (${(m * 100).toFixed(1)}%).`, explanation: `MSI = 1 - |A-B|/(A+B). Equality is 1; the observed relative RMS difference is ${((1 - m) * 100).toFixed(1)}%. No "normal", "high" or "abnormal" range is assigned.`, alternatives: "Unequal placement, coupling or distance to the source can produce a difference.", limitations: "Project-defined, non-clinical index. Meaningful only for verified mirror-image placement; anatomical symmetry was not measured.", furtherTesting: "Verify mirror placement, swap sensors between sides and repeat.", confidence: "Low" });
  else out.push(insufficient("Mechanical symmetry (MSI)", "Two distinct, valid mirror-pair sensors with matched intervals and nonzero combined RMS are required.", "Record both sensors over the same interval and verify mirror placement."));
  return out;
}

export function overallConfidence(findings: Finding[]): Confidence {
  const available = findings.filter((f) => f.confidence !== "Insufficient Data");
  if (!available.length) return "Insufficient Data";
  if (available.some((f) => f.confidence === "Low") || available.length < findings.length) return "Low";
  return available.every((f) => f.confidence === "High") ? "High" : "Moderate";
}

export function runTimedAnalysis(samples: Sample[], st: Settings, exp: Experiment, unit: string) {
  const analysisStart = Date.now();
  const perfStart = performance.now();
  const sensors = analyseDataset(samples, st, "res", exp.sensorLabels ?? st.sensorLabels, exp.calibration?.applied ? exp.calibration.offsets : undefined);
  const validation = validateData(sensors, st, exp);
  const findings = interpret(sensors, st, exp, unit, validation);
  const durationMs = performance.now() - perfStart;
  return { sensors, validation, findings, analysisStart, analysisEnd: Date.now(), durationMs };
}
