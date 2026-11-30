import type { SensorAnalysis } from "./analysis";
import { analyseDataset } from "./analysis";
import { attenuationDb, dampingEstimate, frequencyResponse, msi } from "./dsp";
import type { Experiment, Sample, Settings } from "./types";

export type Confidence = "High" | "Moderate" | "Low" | "Insufficient Data";
export interface Finding {
  parameter: string;
  facts: string; // measured, numerical evidence
  explanation: string; // possible technical reasons (interpretation, not fact)
  alternatives: string;
  limitations: string;
  furtherTesting: string;
  confidence: Confidence;
}
export interface ValidationItem { check: string; result: string; ok: boolean }
export interface Validation { items: ValidationItem[]; validMaxHz: number; bandwidthHz: number | null; fs: number; usable: SensorAnalysis[] }

export const CLINICAL_FOLLOW_UP = "Based on clinical symptoms and examination, further evaluation through appropriate medical imaging, such as CT or MRI, may be considered by a qualified healthcare professional. Imaging decisions must be made by the treating clinician and cannot be determined from NeuroSense-X measurements alone.";

/** DLPF bandwidth is known only when the NeuroSense-X sketch (DLPF 21 Hz) announced itself. */
export function sensorBandwidthHz(exp: Experiment | null): number | null {
  return /neurosense/i.test(exp?.acquisitionProtocol?.firmware ?? "") ? 21 : null;
}

/** Pre-interpretation checks: sampling, bandwidth, quality, missing samples, synchronization. */
export function validateData(sensors: SensorAnalysis[], st: Settings, exp: Experiment | null): Validation {
  const withData = sensors.filter((s) => s.q.n > 0);
  const usable = sensors.filter((s) => s.qualityStatus === "good" || s.qualityStatus === "warning");
  const rates = withData.map((s) => s.fs).filter(isFinite);
  const fs = rates.length ? Math.min(...rates) : NaN;
  const bw = sensorBandwidthHz(exp);
  const alias = 0.4 * fs;
  const validMaxHz = isFinite(fs) ? (bw != null ? Math.min(bw, alias) : alias) : NaN;
  const items: ValidationItem[] = [];
  const nominal = exp?.nominalRateHz ?? st.nominalRateHz;
  const rateOk = rates.length > 0 && rates.every((r) => Math.abs(r - nominal) / nominal <= 0.1);
  items.push({ check: "Sampling frequency", ok: rateOk, result: rates.length ? `Measured ${withData.map((s) => `S${s.id} ${s.fs.toFixed(2)} Hz`).join(", ")}; configured ${nominal} Hz${rateOk ? "" : " — deviation > 10%"}` : "No timestamps — cannot be measured" });
  items.push({ check: "Sensor bandwidth", ok: bw != null, result: bw != null ? `MPU6050 DLPF ${bw} Hz (firmware-reported sketch). Frequencies above ${validMaxHz.toFixed(1)} Hz are not reported as measured.` : `DLPF bandwidth not reported by firmware. Validated band limited to 0.4 × fs = ${isFinite(alias) ? alias.toFixed(1) : "—"} Hz.` });
  items.push({ check: "Signal quality", ok: usable.length === 3 && usable.every((s) => s.qualityStatus === "good"), result: sensors.map((s) => `S${s.id} ${s.qualityStatus}`).join(", ") });
  const gaps = sensors.reduce((a, s) => a + s.q.gaps, 0), inv = sensors.reduce((a, s) => a + s.q.invalid, 0);
  items.push({ check: "Missing samples", ok: gaps === 0 && inv === 0, result: `${gaps} estimated missing (gaps), ${inv} invalid values across all sensors` });
  const starts = withData.map((s) => s.t[0]).filter(isFinite), ends = withData.map((s) => s.t.at(-1)!).filter(isFinite);
  const skew = starts.length > 1 ? Math.max(...starts) - Math.min(...starts) : NaN;
  const overlap = starts.length > 1 ? (Math.min(...ends) - Math.max(...starts)) / 1000 : NaN;
  items.push({ check: "Measurement synchronization", ok: withData.length === 3 && overlap > 0, result: withData.length < 2 ? "Fewer than two sensors with data" : `Start skew ${skew.toFixed(1)} ms, common window ${overlap.toFixed(2)} s. Sensors are read sequentially via the multiplexer — not simultaneous.` });
  return { items, validMaxHz, bandwidthHz: bw, fs, usable };
}

const conf = (n: number, allGood: boolean): Confidence => (n === 0 ? "Insufficient Data" : n === 3 && allGood ? "High" : n >= 2 ? "Moderate" : "Low");
const g = (v: number, d = 4) => (isFinite(v) ? v.toPrecision(d) : "—");

/** Evidence-based interpretation of each measured parameter. Never invents ranges or diagnoses. */
export function interpret(sensors: SensorAnalysis[], st: Settings, exp: Experiment | null, unit: string, v: Validation): Finding[] {
  const u = v.usable, good = u.every((s) => s.qualityStatus === "good");
  const out: Finding[] = [];
  const none = (parameter: string, reason: string, test: string): Finding => ({ parameter, facts: "Not available", explanation: reason, alternatives: "—", limitations: reason, furtherTesting: test, confidence: "Insufficient Data" });

  // Vibration amplitude (RMS)
  if (u.length) {
    const s = [...u].sort((a, b) => b.rmsVib - a.rmsVib), hi = s[0], lo = s.at(-1)!;
    const ratio = hi.rmsVib / lo.rmsVib;
    out.push({ parameter: "Vibration amplitude (RMS)", facts: u.map((x) => `S${x.id} ${g(x.rmsVib)} ${unit} (P-P ${g(x.p2p)})`).join("; "),
      explanation: u.length > 1 && ratio > 2 ? `S${hi.id} is ${ratio.toFixed(2)}× S${lo.id}. Possible technical reasons: different sensor coupling/contact pressure, distance from the vibration source, or local motion artefact.` : u.length > 1 ? `Amplitudes are within a factor of ${ratio.toFixed(2)} across sensors.` : "Only one sensor available — no comparison possible.",
      alternatives: "Cable/strap movement, subject motion, or residual gravity after baseline removal can raise RMS.",
      limitations: "Uncalibrated MEMS accelerometer; RMS depends on filter and baseline settings.", furtherTesting: "Repeat with fixed mounting pressure and a baseline (excitation-off) recording.", confidence: conf(u.length, good) });
  } else out.push(none("Vibration amplitude (RMS)", "No sensor has valid data.", "Acquire a valid recording."));

  // FFT / dominant frequency
  const peaks = u.filter((s) => s.peaks[0]).map((s) => ({ s, p: s.peaks[0] }));
  const inBand = peaks.filter((x) => x.p.freq <= v.validMaxHz), outBand = peaks.filter((x) => x.p.freq > v.validMaxHz);
  if (inBand.length) {
    const fs = inBand.map((x) => x.p.freq), df = inBand[0].s.sp!.df, spread = Math.max(...fs) - Math.min(...fs);
    out.push({ parameter: "FFT dominant frequency", facts: inBand.map((x) => `S${x.s.id} ${x.p.freq.toFixed(3)} Hz`).join("; ") + `. Resolution ${df.toFixed(3)} Hz.`,
      explanation: spread <= 2 * df && inBand.length > 1 ? "Peaks coincide across sensors within 2 bins, suggesting a common vibration source." : "Peaks differ between sensors; sources may be local (motion, mounting) rather than shared.",
      alternatives: "Mains/electrical interference, breathing or pulse motion, or mechanical noise of the setup.",
      limitations: `Only frequencies ≤ ${v.validMaxHz.toFixed(1)} Hz are within the validated band.${outBand.length ? ` Excluded (unsupported): ${outBand.map((x) => `S${x.s.id} ${x.p.freq.toFixed(2)} Hz`).join(", ")}.` : ""}`,
      furtherTesting: "Record longer for finer resolution; compare against an excitation-off baseline.", confidence: conf(inBand.length, good) });
  } else out.push(none("FFT dominant frequency", outBand.length ? `All peaks lie above the validated band (${v.validMaxHz.toFixed(1)} Hz) — not reported as measured.` : "No spectral peak above threshold within the validated band.", "Increase recording length or excitation level."));

  // Resonance
  const steps = exp?.sweepSteps.filter((x) => x.verified) ?? [];
  if (steps.length >= 3 && u.length) {
    const resp = steps.map((stp) => ({ f: stp.actualHz ?? stp.requestedHz, r: u.map((s) => frequencyResponse(s.series, "res", [stp], s.fs / 2)[0].rms) }));
    const valid = resp.filter((r) => r.f <= v.validMaxHz);
    if (valid.length >= 3) {
      const best = valid.reduce((a, b) => (Math.max(...b.r) > Math.max(...a.r) ? b : a));
      out.push({ parameter: "Resonance (frequency response)", facts: `${valid.length} verified sweep steps in band; maximum response at ${best.f} Hz (${best.r.map((x, i) => `S${u[i].id} ${g(x)}`).join(", ")} ${unit}).`,
        explanation: "The step with maximum response is the candidate resonance of the measured system (head + mounting + transducer).", alternatives: "Transducer output may vary with frequency; maximum may reflect the actuator, not the head.",
        limitations: "Step resolution limits accuracy; transducer output not independently measured.", furtherTesting: "Finer sweep around the maximum; measure transducer output with REF sensor.", confidence: valid.length >= 6 && good ? "Moderate" : "Low" });
    } else out.push(none("Resonance (frequency response)", "Fewer than 3 verified sweep steps within the validated band.", "Run a verified stepped-sine sweep within the validated band."));
  } else out.push(none("Resonance (frequency response)", "No valid frequency-response measurement (needs ≥ 3 verified sweep steps). Resonance is not calculated.", "Run a verified stepped-sine sweep."));

  // Damping
  if (exp?.decayStartMs != null && u.length) {
    const d = u.map((s) => ({ s, d: dampingEstimate(s.t, s.processed, exp.decayStartMs!) })).filter((x) => x.d.ok) as { s: SensorAnalysis; d: { ok: true; zeta: number; r2: number } }[];
    if (d.length) out.push({ parameter: "Damping behaviour", facts: d.map((x) => `S${x.s.id} ζ = ${x.d.zeta.toFixed(4)} (R² ${x.d.r2.toFixed(2)})`).join("; "),
      explanation: "Estimated from logarithmic decrement of the documented free-decay interval.", alternatives: "Low R² indicates non-exponential decay or noise-dominated peaks.",
      limitations: "Single decay event; sequential sampling.", furtherTesting: "Repeat impulse tests (≥ 5) and average.", confidence: d.every((x) => x.d.r2 > 0.9) && d.length >= 2 ? "Moderate" : "Low" });
    else out.push(none("Damping behaviour", "Decay interval documented but no sensor gave a valid exponential fit.", "Repeat with a clean impulse/tap excitation."));
  } else out.push(none("Damping behaviour", "No documented free-decay interval. Damping is not calculated.", "Record an impulse/tap response and mark the decay start."));

  // Attenuation
  const ref = sensors[st.referenceSensor - 1];
  const others = u.filter((s) => s.id !== ref.id);
  if (u.includes(ref) && others.length) out.push({ parameter: "Attenuation", facts: others.map((s) => `S${s.id} ${attenuationDb(ref.rmsVib, s.rmsVib).toFixed(2)} dB re S${ref.id}`).join("; "),
    explanation: "Positive dB = lower amplitude than the reference sensor.", alternatives: "Differences in coupling rather than propagation loss.",
    limitations: `Relative to S${ref.id}, not to the source.`, furtherTesting: "Use a REF sensor at the transducer and a baseline recording.", confidence: conf(others.length + 1, good) === "High" ? "Moderate" : "Low" });
  else out.push(none("Attenuation", `Reference sensor S${ref.id} has no valid data.`, "Ensure the reference sensor records valid data."));

  // Symmetry
  const [a, b] = st.msiPair, A = sensors[a - 1], B = sensors[b - 1];
  const m = msi(A.rmsVib, B.rmsVib);
  if (u.includes(A) && u.includes(B) && isFinite(m)) out.push({ parameter: "Mechanical symmetry (MSI)", facts: `MSI S${a}/S${b} = ${m.toFixed(3)} (1 = equal RMS).`,
    explanation: m < 0.8 ? "Notable left/right RMS difference. Possible technical reasons: asymmetric placement or contact." : "Left/right RMS responses are similar.", alternatives: "Unequal distance to the transducer.",
    limitations: "Project-defined metric; no reference range exists. Valid only for mirror-image placement.", furtherTesting: "Swap sensors between sides and repeat.", confidence: good ? "Moderate" : "Low" });
  else out.push(none("Mechanical symmetry (MSI)", `S${a} or S${b} lacks valid data.`, "Record valid data on both mirror sensors."));

  // Frequency response
  if (!(steps.length >= 3)) out.push(none("Frequency response", "No verified excitation steps; a frequency response cannot be calculated.", "Run a verified sweep."));
  else out.push({ ...out.find((f) => f.parameter.startsWith("Resonance"))!, parameter: "Frequency response" });
  return out;
}

export function overallConfidence(f: Finding[]): Confidence {
  const avail = f.filter((x) => x.confidence !== "Insufficient Data");
  if (!avail.length) return "Insufficient Data";
  if (avail.some((x) => x.confidence === "Low") || avail.length < f.length / 2) return "Low";
  return avail.every((x) => x.confidence === "High") ? "High" : "Moderate";
}

/** Timed, fresh analysis run from the stored samples, used by report generation. */
export function runTimedAnalysis(samples: Sample[], st: Settings, exp: Experiment, unit: string) {
  const analysisStart = Date.now();
  const cal = exp.calibration?.applied ? exp.calibration.offsets : undefined;
  const sensors = analyseDataset(samples, st, "res", exp.sensorLabels ?? st.sensorLabels, cal);
  const validation = validateData(sensors, st, exp);
  const findings = interpret(sensors, st, exp, unit, validation);
  return { sensors, validation, findings, analysisStart, analysisEnd: Date.now() };
}
