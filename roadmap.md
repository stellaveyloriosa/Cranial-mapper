# Sensor pipeline repair
- [x] Inspect firmware, parser, state, downstream consumers and settings.
- [x] Unify validated samples, mapping, units, timestamps and diagnostics.
- [x] Repair acquisition lifecycle, persistence and live sensor timeouts.
- [x] Add and run protocol/acquisition regression tests; verify UI with simulated serial input, clearly separate from real hardware verification.

Real hardware verification remains unavailable: no physical ESP32 stream or flashed firmware source was supplied. The documented example is one-based/ms/g; actual device ID base and acceleration units must be confirmed from firmware or a real capture.