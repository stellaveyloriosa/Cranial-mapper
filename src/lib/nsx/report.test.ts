import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { demoSamples } from "./io";
import { buildReport, pdfSafe, reportMeasurements, type ReportInput } from "./report";
import { experimentJson, experimentSheets } from "./exports";
import { defaultSettings, newExperiment } from "./store";
import { runTimedAnalysis } from "./interpretation";

const exp = newExperiment({ title: "Long title ".repeat(12), objective: "Objective text that is very long. ".repeat(60), source: "demo", decayStartMs: 14000,
  processingLog: Array.from({ length: 80 }, (_, i) => ({ at: new Date(0).toISOString(), op: `op${i}`, settings: { cutoffHz: i, note: "x".repeat(120) } })) });

describe("report & exports", () => {
  const inputFor = (samples: ReturnType<typeof demoSamples>): ReportInput => {
    const analysis = runTimedAnalysis(samples, defaultSettings, exp, "g");
    return { exp, sensors: analysis.sensors, st: defaultSettings, source: "demo", unit: "g", mapPng: null,
      findings: analysis.findings, validation: analysis.validation,
      timing: { analysisStart: analysis.analysisStart, analysisEnd: analysis.analysisEnd, reportAt: Date.now() } };
  };
  it("withholds RF without a valid sweep instead of substituting an FFT peak", () => {
    expect(reportMeasurements(inputFor(demoSamples())).resonances).toEqual([]);
  });
  it("withholds unavailable measurements for an empty recording", () => {
    const values = reportMeasurements(inputFor([]));
    expect(values.peak).toBeNull();
    expect(values.symmetry).toBeNull();
    expect(values.attenuation).toEqual([]);
    expect(buildReport(inputFor([])).getNumberOfPages()).toBe(1);
  });
  it("uses the actual valid peak and RMS symmetry values", () => {
    const input = inputFor(demoSamples());
    const actual = reportMeasurements(input);
    expect(actual.peak).toBe(Math.max(...input.validation.usable.map((s) => s.peak)));
    const a = input.sensors[0].rmsVib, b = input.sensors[1].rmsVib;
    expect(actual.symmetry).toBeCloseTo(1 - Math.abs(a - b) / (a + b), 10);
  });
  it("keeps large data and long metadata in a single-page PDF", () => {
    const samples = [...demoSamples(), ...demoSamples().map((s) => ({ ...s, timestamp: s.timestamp + 20000 })), ...demoSamples().map((s) => ({ ...s, timestamp: s.timestamp + 40000 }))];
    const analysis = runTimedAnalysis(samples, defaultSettings, exp, "g");
    const doc = buildReport({
      exp, sensors: analysis.sensors, st: defaultSettings, source: "demo", unit: "g", mapPng: null,
      findings: analysis.findings, validation: analysis.validation,
      timing: { analysisStart: analysis.analysisStart, analysisEnd: analysis.analysisEnd, reportAt: Date.now() },
    });
    const buf = Buffer.from(doc.output("arraybuffer"));
    writeFileSync("/tmp/nsx-report-test.pdf", buf);
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(doc.getNumberOfPages()).toBe(1);
  });
  it("exports preserve timestamps, sensor IDs and values", () => {
    const samples = demoSamples();
    const j = JSON.parse(experimentJson(exp, samples));
    expect(j.raw.samples[5]).toEqual([samples[5].timestamp, samples[5].sensorId, samples[5].ax, samples[5].ay, samples[5].az]);
    const sheets = experimentSheets(exp, samples);
    const wb = XLSX.utils.book_new();
    sheets.forEach((s) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([s.header, ...s.rows]), s.name));
    const back = XLSX.read(XLSX.write(wb, { type: "array", bookType: "xlsx" }), { type: "array" });
    const rows = XLSX.utils.sheet_to_json<number[]>(back.Sheets["Raw data (g)"], { header: 1 });
    expect(rows.length).toBe(samples.length + 1);
    expect(rows[1]).toEqual([samples[0].timestamp, samples[0].sensorId, samples[0].ax, samples[0].ay, samples[0].az]);
  });
  it("maps unsupported PDF glyphs to readable text", () => {
    expect(pdfSafe("ζ=δ/√(4π²)")).toBe("zeta=delta/sqrt(4pi^2)");
  });
  it("prints the product name as Cranial Mapper and never the legacy name", () => {
    const text = Buffer.from(buildReport(inputFor(demoSamples())).output("arraybuffer")).toString("latin1");
    expect(text).toContain("Cranial Mapper");
    expect(/neurosense/i.test(text)).toBe(false);
  });
});
