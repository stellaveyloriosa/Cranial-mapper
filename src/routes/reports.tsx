import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { HeadMap } from "@/components/nsx/HeadMap";
import { Empty, Page, Panel, SourceTag } from "@/components/nsx/ui";
import { useAnalysis } from "@/lib/nsx/analysis";
import { unitLabel } from "@/lib/nsx/dsp";
import { head } from "@/lib/nsx/head";
import { download, fname, rawCsv, toCsv } from "@/lib/nsx/io";
import { buildReport } from "@/lib/nsx/report";
import { svgToPng } from "./map";

export const Route = createFileRoute("/reports")({
  head: head("Reports", "Generate PDF research reports and export raw, processed, FFT, metadata and calibration files."),
  component: Reports,
});

function Reports() {
  const { sensors, source, state, samples } = useAnalysis("res");
  const exp = state.experiment;
  const st = state.settings;
  const unit = unitLabel(st.displayUnit);
  const u = st.displayUnit;
  if (!exp || !samples.length) return <Page title="Reports"><Empty title="Open an experiment with data to generate reports" /></Page>;
  const pdf = async () => {
    try { const png = await svgToPng("nsx-report-map"); buildReport(exp, sensors, st, source, unit, png).save(fname(exp, "Report", "pdf")); toast.success("PDF generated"); }
    catch (e) { toast.error((e as Error).message); }
  };
  const files = [
    ["Raw sensor data CSV", () => download(fname(exp, "Raw", "csv"), rawCsv(samples), "text/csv")],
    ["Processed sensor data CSV", () => download(fname(exp, "Processed", "csv"), toCsv(["timestamp_ms", "sensor_id", `resultant_raw_${u}`, `resultant_processed_${u}`], sensors.flatMap((s) => s.t.map((t, i) => [t, s.id, s.raw[i], s.processed[i]]))), "text/csv")],
    ["FFT spectrum CSV", () => download(fname(exp, "FFT", "csv"), toCsv(["sensor_id", "frequency_Hz", `amplitude_${u}`], sensors.flatMap((s) => (s.sp ? s.sp.freq.map((f, i) => [s.id, f, s.sp!.mag[i]]) : []))), "text/csv")],
    ["Experiment metadata JSON", () => download(fname(exp, "Metadata", "json"), JSON.stringify({ ...exp, settings: st, measured: sensors.map((s) => ({ id: s.id, n: s.q.n, fs: s.fs, quality: s.q })) }, null, 2), "application/json")],
    ["Calibration configuration JSON", () => exp.calibration ? download(fname(exp, "Calibration", "json"), JSON.stringify(exp.calibration, null, 2), "application/json") : toast.error("No calibration saved for this experiment")],
    ["Mechanical Resonance Map PNG", async () => { const p = await svgToPng("nsx-report-map"); if (p) { const a = document.createElement("a"); a.href = p; a.download = fname(exp, "ResonanceMap", "png"); a.click(); } }],
  ] as const;
  return (
    <Page title="Reports & Export" subtitle={`${exp.id} · ${exp.title}`} actions={<><SourceTag source={source} /><button className="btn btn-primary" onClick={pdf}>Download PDF report</button></>}>
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Panel title="Data exports">
          <div className="grid gap-2 md:grid-cols-2">{files.map(([l, f]) => <button key={l} className="btn justify-start" onClick={() => f()}>{l}</button>)}</div>
          <p className="mt-3 text-[11px] text-muted-foreground">Chart PNGs: use the save icon in each chart's toolbar. Frequency-response CSV is on the Frequency Response view when excitation steps exist. The PDF contains 30 sections; sections without supporting data are explicitly marked NOT AVAILABLE.</p>
        </Panel>
        <Panel title="Map included in report"><HeadMap id="nsx-report-map" values={sensors.map((s) => ({ id: s.id, label: s.label, value: s.rmsVib, quality: s.qualityStatus }))} positions={st.sensorPositions} unit={unit} metricName="RMS vibration" /></Panel>
      </div>
    </Page>
  );
}
