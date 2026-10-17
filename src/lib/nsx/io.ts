import { parseLine, type ProtocolConfig } from "./parser";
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
  return toCsv(["timestamp_ms", "sensor_id", "ax_g", "ay_g", "az_g"], samples.map((s) => [s.timestamp, s.sensorId, s.ax, s.ay, s.az]));
}

/** CSV import shares the serial validator; header explicitly supplies field/time mapping. */
export function parseCsv(text: string, cfg: ProtocolConfig = { delimiter: ",", columns: "t,id,ax,ay,az" }): { samples: Sample[]; errors: string[]; unit: "g" | "ms2" | "unknown" } {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim());
  if (!lines.length) return { samples: [], errors: ["File is empty"], unit: "unknown" };
  const header = lines[0].toLowerCase().split(",").map((h) => h.trim());
  const hasHeader = header.some((h) => /^(timestamp(?:_ms|_us|_s)?|t)$/.test(h));
  const unit = hasHeader && header.some((h) => /^a[xyz]_ms2$/.test(h)) ? "ms2" : hasHeader && header.some((h) => /^a[xyz]_g$/.test(h)) ? "g" : cfg.inputUnit ?? "unknown";
  const canonicalExport = header.join(",") === "timestamp_ms,sensor_id,ax_g,ay_g,az_g";
  const protocol = { ...cfg, ...(hasHeader ? { columns: header.join(","), delimiter: "," } : {}), ...(canonicalExport ? { sensorIdBase: 1 as const } : {}), inputUnit: unit === "unknown" ? "g" as const : unit };
  const samples: Sample[] = [], errors: string[] = [];
  for (let i = hasHeader ? 1 : 0; i < lines.length; i++) {
    const result = parseLine(lines[i], protocol);
    if (result.kind === "sample") samples.push(result.sample);
    else if (result.kind === "error" && errors.length < 20) errors.push(`Line ${i + 1}: ${result.error}`);
  }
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
      out.push({ timestamp: t, sensorId: s, ax: v * 0.4 + 0.002 * rnd(), ay: v * 0.3 + 0.002 * rnd(), az: 1 + v });
    }
  }
  return out;
}
