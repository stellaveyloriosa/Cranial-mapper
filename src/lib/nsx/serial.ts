/* Web Serial connection manager for the ESP32. */
import { LineBuffer, parseLine } from "./parser";
import { get, log, newExperiment, set } from "./store";
import type { Sample } from "./types";
import { G } from "./types";

// Minimal Web Serial typings
interface SPort {
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo(): { usbVendorId?: number; usbProductId?: number };
}
let port: SPort | null = null;
let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
let keepReading = false;

const PREVIEW_MAX = 9000;

export async function connect() {
  const st = get();
  if (!st.serial.supported) throw new Error("Web Serial is not available in this browser.");
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    port = (await (navigator as any).serial.requestPort()) as SPort;
  } catch (e) {
    const msg = (e as Error).name === "NotFoundError" ? "No port selected." : (e as Error).message;
    set({ serial: { ...get().serial, error: msg } });
    return;
  }
  try {
    await port.open({ baudRate: st.settings.baud });
  } catch (e) {
    const err = e as Error;
    const msg = /already open|Failed to open|NetworkError|InvalidState/i.test(err.message + err.name)
      ? "Could not open the port. It is probably in use by Arduino Serial Monitor or another application — close it and try again."
      : err.message;
    set({ serial: { ...get().serial, error: msg } });
    log("error", msg);
    port = null;
    return;
  }
  const info = port.getInfo();
  const label = info.usbVendorId ? `USB ${info.usbVendorId.toString(16).padStart(4, "0")}:${(info.usbProductId ?? 0).toString(16).padStart(4, "0")}` : "Serial port";
  const now = new Date().toISOString();
  localStorage.setItem("nsx.lastConnected", now);
  set({
    serial: { ...get().serial, connected: true, error: null, portLabel: label, lastConnected: now, lines: 0, validSamples: 0, parseErrors: 0, textLines: 0, sensorStatus: {}, lastSampleAt: {} },
    preview: [],
    console: [],
  });
  log("info", `Connected ${label} @ ${st.settings.baud} baud`);
  readLoop();
}

async function readLoop() {
  if (!port?.readable) return;
  keepReading = true;
  const buf = new LineBuffer();
  const dec = new TextDecoder();
  while (port?.readable && keepReading) {
    reader = port.readable.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) handleLines(buf.push(dec.decode(value, { stream: true })));
      }
    } catch (e) {
      log("error", `Serial read error: ${(e as Error).message}`);
      set({ serial: { ...get().serial, error: `Read error: ${(e as Error).message}` } });
      keepReading = false;
    } finally {
      reader.releaseLock();
      reader = null;
    }
  }
  if (get().serial.connected) await disconnect();
}

function handleLines(lines: string[]) {
  const s = get();
  const cfg = s.settings;
  const serial = { ...s.serial };
  const con = s.console;
  const scale = cfg.inputUnit === "ms2" ? 1 / G : 1;
  const newSamples: Sample[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    serial.lines++;
    con.push(line);
    const r = parseLine(line, cfg);
    switch (r.kind) {
      case "sample": {
        const x = scale === 1 ? r.sample : { ...r.sample, ax: r.sample.ax * scale, ay: r.sample.ay * scale, az: r.sample.az * scale };
        newSamples.push(x);
        serial.validSamples++;
        serial.lastSampleAt = { ...serial.lastSampleAt, [x.s]: Date.now() };
        break;
      }
      case "status": serial.sensorStatus = { ...serial.sensorStatus, ...r.sensors }; log("info", `Firmware status: ${line}`); break;
      case "firmware": serial.firmware = r.version; break;
      case "rate": serial.reportedRate = r.hz; break;
      case "excitation": s.excitations.push({ hz: r.hz, t: r.t, at: new Date().toISOString() }); break;
      case "text": serial.textLines++; break;
      case "error": serial.parseErrors++; if (serial.parseErrors < 50 || serial.parseErrors % 100 === 0) log("warn", `Parse error: ${r.error} — "${r.line.slice(0, 80)}"`); break;
    }
  }
  if (con.length > 400) con.splice(0, con.length - 400);
  const preview = s.preview;
  preview.push(...newSamples);
  if (preview.length > PREVIEW_MAX) preview.splice(0, preview.length - PREVIEW_MAX);
  if (s.acquiring && !s.paused && newSamples.length) s.samples.push(...newSamples);
  set({ serial, console: con, preview, samples: s.samples });
}

export async function disconnect() {
  keepReading = false;
  try { await reader?.cancel(); } catch { /* noop */ }
  try { await port?.close(); } catch (e) { log("warn", `Close: ${(e as Error).message}`); }
  port = null;
  if (get().acquiring) stopAcquisition();
  set({ serial: { ...get().serial, connected: false } });
  log("info", "Serial port released");
}

export async function sendCommand(cmd: string) {
  if (!port?.writable) throw new Error("Not connected");
  const w = port.writable.getWriter();
  await w.write(new TextEncoder().encode(cmd + "\n"));
  w.releaseLock();
  log("info", `TX: ${cmd}`);
}

export function startAcquisition() {
  const s = get();
  if (!s.serial.connected) throw new Error("Connect the ESP32 first");
  const exp = newExperiment({ acqStart: new Date().toISOString(), source: "live", nominalRateHz: s.settings.nominalRateHz });
  set({ experiment: exp, samples: [], source: "live", acquiring: true, paused: false, acqStartedAt: Date.now(), excitations: [] });
  log("info", `Acquisition started: ${exp.id}`);
}
export function pauseAcquisition(p: boolean) {
  set({ paused: p });
  log("info", p ? "Acquisition paused" : "Acquisition resumed");
}
export function stopAcquisition() {
  const s = get();
  set({ acquiring: false, paused: false, experiment: s.experiment ? { ...s.experiment, acqEnd: new Date().toISOString() } : null });
  log("info", `Acquisition stopped (${s.samples.length} samples). Save the experiment to persist it.`);
}
