import type { Experiment, Sample, SensorId } from "./types";

export function download(name: string, content: BlobPart, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const fname = (exp: Experiment | null, kind: string, ext: string) =>
  `NeuroSenseX_${(exp?.id ?? "Unsaved").replace(/[^\w-]/g, "_")}_${kind}.${ext}`;

export function toCsv(header: string[], rows: (string | number)[][]) {
  return [header.join(","), ...rows.map((r) => r.map((v) => (typeof v === "number" ? (isFinite(v) ? v : "") : `"${String(v).replace(/"/g, '""')}"`)).join(","))].join("\n");
}

export function rawCsv(samples: Sample[]) {
  return toCsv(["timestamp_ms", "sensor_id", "ax_g", "ay_g", "az_g"], samples.map((s) => [s.t, s.s, s.ax, s.ay, s.az]));
}

/** Import CSV with header containing timestamp/sensor/ax/ay/az (case-insensitive) or 5 unlabeled columns. */
export function parseCsv(text: string): { samples: Sample[]; errors: string[]; unit: "g" | "ms2" | "unknown" } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const errors: string[] = [];
  if (!lines.length) return { samples: [], errors: ["File is empty"], unit: "unknown" };
  let idx = { t: 0, s: 1, ax: 2, ay: 3, az: 4 };
  let start = 0;
  let unit: "g" | "ms2" | "unknown" = "unknown";
  const head = lines[0].toLowerCase().split(",").map((h) => h.trim());
  if (head.some((h) => /[a-z]/.test(h))) {
    const find = (re: RegExp) => head.findIndex((h) => re.test(h));
    idx = { t: find(/time|^t$|ms/), s: find(/sensor|^id$|^s$/), ax: find(/^ax|x/), ay: find(/^ay|y/), az: find(/^az|z/) };
    if (Object.values(idx).some((v) => v < 0)) return { samples: [], errors: [`Header must contain timestamp, sensor id, ax, ay, az. Found: ${head.join(", ")}`], unit };
    unit = head.some((h) => /m\/?s|ms2/.test(h) && /a[xyz]/.test(h)) ? "ms2" : head.some((h) => /_g$|\(g\)/.test(h)) ? "g" : "unknown";
    start = 1;
  }
  const samples: Sample[] = [];
  for (let i = start; i < lines.length; i++) {
    const p = lines[i].split(",");
    const v = { t: +p[idx.t], s: +p[idx.s], ax: +p[idx.ax], ay: +p[idx.ay], az: +p[idx.az] };
    if (![v.t, v.s, v.ax, v.ay, v.az].every(isFinite) || ![1, 2, 3].includes(v.s)) {
      if (errors.length < 20) errors.push(`Line ${i + 1}: invalid row "${lines[i].slice(0, 60)}"`);
      continue;
    }
    samples.push({ ...v, s: v.s as SensorId });
  }
  if (errors.length >= 20) errors.push("…further errors suppressed");
  return { samples, errors, unit };
}

/** Deterministic, clearly-labelled synthetic dataset for UI demonstration only. */
export function demoSamples(): Sample[] {
  let seed = 42;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const out: Sample[] = [];
  const amp = { 1: 0.05, 2: 0.038, 3: 0.022 } as const;
  for (let i = 0; i < 2000; i++) {
    for (const s of [1, 2, 3] as SensorId[]) {
      const t = i * 10 + (s - 1) * 3; // multiplexed offset
      const ts = t / 1000;
      const decay = ts > 14 ? Math.exp(-(ts - 14) * 1.2) : 1;
      const v = amp[s] * decay * Math.sin(2 * Math.PI * 12.5 * ts) + 0.01 * Math.sin(2 * Math.PI * 4 * ts) + 0.004 * rnd();
      out.push({ t, s, ax: v * 0.4 + 0.002 * rnd(), ay: v * 0.3 + 0.002 * rnd(), az: 1 + v });
    }
  }
  return out;
}
