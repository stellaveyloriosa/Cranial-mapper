# Raw streaming protocol repair
- [x] Inspect parser and downstream consumers; classify supplied serial output as summaries, not raw samples.
- [ ] Provide a complete ESP32 streaming sketch and matching microsecond/g/one-based protocol without changing layout.
- [ ] Test configured parsing, per-sensor updates, recording ownership and downstream analysis using simulated serial input.
- [ ] Flash and verify against physical hardware (blocked: original sketch, wiring confirmation and device access unavailable).