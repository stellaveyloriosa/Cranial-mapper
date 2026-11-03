import { lazy, Suspense, useEffect, useState } from "react";
import type { SensorId } from "@/lib/nsx/types";
import type { MapValue } from "./HeadMap";
import { fmt } from "./ui";

const Scene = lazy(() => import("./Skull3DScene"));

/** 3D skull with an interpolated heat overlay from the three measured sensor locations. */
export function Skull3D({ values, positions, unit, metricName, height = 320 }: { values: MapValue[]; positions: Record<SensorId, string>; unit: string; metricName: string; height?: number }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const has = values.some((v) => isFinite(v.value));
  return (
    <div className="flex flex-col gap-2">
      <div className="relative w-full overflow-hidden rounded-lg border border-panel-border bg-secondary/40" style={{ height }}>
        {mounted && <Suspense fallback={<div className="grid h-full place-items-center text-xs text-muted-foreground">Loading 3D skull…</div>}><Scene values={values} positions={positions} /></Suspense>}
        {!has && <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-xs text-muted-foreground">No measured values — heat overlay hidden</div>}
      </div>
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <span>low</span><span className="h-2 flex-1 rounded" style={{ background: "linear-gradient(90deg,#1e3a8a,#0ea5e9,#facc15,#dc2626)" }} /><span>high</span>
      </div>
      <div className="flex flex-wrap gap-3 font-mono text-[11px]">
        {values.map((v) => <span key={v.id}>S{v.id}: {fmt(v.value)} {unit}</span>)}
      </div>
      <p className="text-[11px] text-muted-foreground">{metricName}. White dots = the 3 measured sensor locations. Colour between them is inverse-distance interpolation for visualisation only — not measured, not internal anatomy, not diagnostic. Drag to rotate.</p>
    </div>
  );
}
