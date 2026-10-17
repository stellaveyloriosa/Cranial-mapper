import { createFileRoute } from "@tanstack/react-router";
import { Page, Panel } from "@/components/nsx/ui";
import { useAnalysis } from "@/lib/nsx/analysis";
import { head } from "@/lib/nsx/head";

export const Route = createFileRoute("/firmware")({
  head: head("Firmware & Protocol", "ESP32 firmware modules and the documented NeuroSense-X serial protocol."),
  component: Fw,
});

const SKETCH = `// Minimal compatible ESP32 output (Arduino)
Serial.begin(115200);
Serial.println("FW,1.0.0");
Serial.println("RATE,100");
Serial.printf("STATUS,S1=%s,S2=%s,S3=%s\\n", ok1?"OK":"FAIL", ok2?"OK":"FAIL", ok3?"OK":"FAIL");
// every 10 ms, for ch = 0..2 :
tcaSelect(ch); mpu.getAcceleration(&ax,&ay,&az);   // raw counts
Serial.printf("%lu,%d,%.5f,%.5f,%.5f\\n", millis(), ch+1, ax/16384.0, ay/16384.0, az/16384.0); // g at ±2 g`;

function Fw() {
  const { sensors, state } = useAnalysis("res");
  const sr = state.serial;
  const mods = [
    ["A. ESP32 firmware", "Initialises I2C, multiplexer, sensors and serial; reports FW version."],
    ["B. Sensor driver", "MPU6050 register access per TCA9548A channel; ±2 g range → 16384 LSB/g."],
    ["C. Multi-sensor acquisition", "Sequential channel switching; sensors are not sampled simultaneously."],
    ["D. Serial communication", "Line-oriented ASCII, one sample per line, newline-terminated."],
    ["E. Calibration", "Performed in software on this site; firmware sends uncorrected values."],
    ["F. Frequency sweep control", "Not implemented in current firmware. Future: EXC,<hz>,<t_ms> report lines."],
    ["G. Acquisition timing", "Compatibility example uses millis() timestamps and nominal 100 Hz; actual device output and achieved rate are not hardware-verified."],
  ];
  return (
    <Page title="Firmware & Protocol" subtitle="The website does not change ESP32 settings; no configuration commands are implemented in the current firmware.">
      <Panel title="Reported parameters">
        <table className="tbl"><tbody>
          <tr><td className="font-sans">Firmware version</td><td>{sr.firmware ?? "not reported"}</td></tr>
          <tr><td className="font-sans">Sensor count / identifiers</td><td>3 · Sensor 1, Sensor 2, Sensor 3</td></tr>
          <tr><td className="font-sans">Sensor communication</td><td>{[1, 2, 3].map((i) => `S${i}: ${sr.sensorStatus[i as 1] === undefined ? "not reported" : sr.sensorStatus[i as 1] ? "OK" : "FAIL"}`).join(" · ")}</td></tr>
          <tr><td className="font-sans">Sampling rate (reported / measured)</td><td>{sr.reportedRate ?? "—"} Hz / {sensors.map((s) => (isFinite(s.fs) ? s.fs.toFixed(1) : "—")).join(", ")} Hz</td></tr>
          <tr><td className="font-sans">Baud rate (host)</td><td>{state.settings.baud}</td></tr>
          <tr><td className="font-sans">Parse error count</td><td>{sr.parseErrors}</td></tr>
        </tbody></table>
      </Panel>
      <Panel title="Embedded modules"><table className="tbl"><tbody>{mods.map(([a, b]) => <tr key={a}><td className="font-sans font-semibold">{a}</td><td className="font-sans">{b}</td></tr>)}</tbody></table></Panel>
      <Panel title="Serial protocol">
        <table className="tbl"><thead><tr><th>Line</th><th>Meaning</th></tr></thead><tbody>
          <tr><td>timestamp_ms,sensor_id,ax,ay,az</td><td className="font-sans">Data sample; id 1–3; acceleration in g (or m/s² if configured). Column order configurable in Settings.</td></tr>
          <tr><td>timestamp_us,sample,sensor_id,ax,ay,az,gx,gy,gz,temperature_C</td><td className="font-sans">Extended CSV preset in Settings. Timestamp in microseconds; choose actual firmware ID base (0–2 or 1–3) and acceleration unit. Sample index, gyro and temperature are ignored, not acceleration data.</td></tr>
          <tr><td>STATUS,S1=OK,S2=OK,S3=FAIL</td><td className="font-sans">Sensor detection status</td></tr>
          <tr><td>FW,1.0.0</td><td className="font-sans">Firmware version</td></tr>
          <tr><td>RATE,100</td><td className="font-sans">Firmware-configured sampling rate (Hz)</td></tr>
          <tr><td>EXC,12.5,30500</td><td className="font-sans">Excitation actually generated at 12.5 Hz from t=30500 ms (future)</td></tr>
          <tr><td># any text</td><td className="font-sans">Diagnostic text, logged only</td></tr>
        </tbody></table>
        <p className="mt-2 text-[11px] text-muted-foreground">Arbitrary diagnostic output (e.g. "MPU6050 found on channel 2") cannot be interpreted as measurements. Update the firmware to print the format above.</p>
        <p className="mt-2 text-[11px] text-muted-foreground">Compatibility example only, not the flashed sketch. STATUS uses the configured firmware ID base; initialization flags must come from actual sensor checks. Firmware/version/status remain unreported until these messages arrive.</p>
        <pre className="mt-3 overflow-auto rounded-md bg-secondary p-3 font-mono text-[11px]">{SKETCH}</pre>
      </Panel>
    </Page>
  );
}
