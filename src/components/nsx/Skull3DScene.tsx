import { Canvas, useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import type { SensorId } from "@/lib/nsx/types";
import { POSITIONS } from "./HeadMap";
import type { MapValue } from "./HeadMap";

/** Map a schematic top-view position onto the unit cranium surface (front = +z). */
export function sensorPoint(posKey: string): THREE.Vector3 {
  const p = POSITIONS[posKey] ?? POSITIONS.vertex;
  const x = (p.x - 150) / 112, z = -(p.y - 150) / 128;
  const y = Math.sqrt(Math.max(0.05, 1 - x * x - z * z));
  return new THREE.Vector3(x, y, z).normalize();
}

// Perceptual-ish heat ramp: deep blue → cyan → yellow → red.
const RAMP = ["#1e3a8a", "#0ea5e9", "#facc15", "#dc2626"].map((c) => new THREE.Color(c));
function heat(t: number, out: THREE.Color) {
  const x = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  return out.copy(RAMP[i]).lerp(RAMP[i + 1], x - i);
}

const SCALE = new THREE.Vector3(0.78, 0.8, 0.95);

function Skull({ values, positions }: { values: MapValue[]; positions: Record<SensorId, string> }) {
  const group = useRef<THREE.Group>(null);
  const drag = useRef<{ x: number; rot: number } | null>(null);
  const finite = values.filter((v) => isFinite(v.value));
  const max = finite.length ? Math.max(...finite.map((v) => v.value)) : 0;
  const pts = useMemo(() => finite.map((v) => ({ dir: sensorPoint(positions[v.id]), t: max > 0 ? v.value / max : 0, id: v.id })), [finite.map((v) => `${v.id}:${v.value}`).join(), positions, max]);

  const cranium = useMemo(() => {
    const g = new THREE.SphereGeometry(1, 96, 64);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const v = new THREE.Vector3(), c = new THREE.Color();
    const bone = new THREE.Color("#d9d2c3");
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).normalize();
      if (!pts.length) c.copy(bone);
      else {
        let ws = 0, acc = 0;
        for (const p of pts) { const d = Math.max(1e-3, v.distanceToSquared(p.dir)); const w = 1 / (d * d); ws += w; acc += w * p.t; }
        const near = Math.min(...pts.map((p) => v.distanceTo(p.dir)));
        heat(acc / ws, c).lerp(bone, Math.min(0.75, near * 0.55)); // fade away from measured points
      }
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return g;
  }, [pts]);

  useFrame((_, dt) => { if (group.current && !drag.current) group.current.rotation.y += Math.min(dt, 0.05) * 0.25; });

  return (
    <group ref={group} rotation={[0.15, -0.6, 0]}
      onPointerDown={(e) => { drag.current = { x: e.clientX, rot: group.current!.rotation.y }; (e.target as Element)?.setPointerCapture?.(e.pointerId); }}
      onPointerMove={(e) => { if (drag.current && group.current) group.current.rotation.y = drag.current.rot + (e.clientX - drag.current.x) * 0.01; }}
      onPointerUp={() => { drag.current = null; }}>
      <mesh geometry={cranium} scale={SCALE} position={[0, 0.25, 0]}>
        <meshStandardMaterial vertexColors roughness={0.65} />
      </mesh>
      {/* face / maxilla */}
      <mesh position={[0, -0.32, 0.3]} scale={[0.62, 0.62, 0.62]}>
        <sphereGeometry args={[1, 48, 32]} /><meshStandardMaterial color="#d9d2c3" roughness={0.7} />
      </mesh>
      {/* jaw */}
      <mesh position={[0, -0.82, 0.38]} scale={[0.46, 0.24, 0.44]}>
        <sphereGeometry args={[1, 40, 24]} /><meshStandardMaterial color="#cfc7b6" roughness={0.75} />
      </mesh>
      {[-0.24, 0.24].map((x) => (
        <mesh key={x} position={[x, -0.12, 0.84]} scale={[0.17, 0.15, 0.08]}>
          <sphereGeometry args={[1, 24, 16]} /><meshStandardMaterial color="#1f1b16" />
        </mesh>
      ))}
      <mesh position={[0, -0.4, 0.9]} scale={[0.07, 0.11, 0.05]}><sphereGeometry args={[1, 16, 12]} /><meshStandardMaterial color="#1f1b16" /></mesh>
      {pts.map((p) => (
        <mesh key={p.id} position={p.dir.clone().multiply(SCALE).multiplyScalar(1.02).add(new THREE.Vector3(0, 0.25, 0))}>
          <sphereGeometry args={[0.05, 16, 12]} /><meshStandardMaterial color="#ffffff" emissive="#ffffff" emissiveIntensity={0.4} />
        </mesh>
      ))}
    </group>
  );
}

export default function Skull3DScene({ values, positions }: { values: MapValue[]; positions: Record<SensorId, string> }) {
  return (
    <Canvas camera={{ position: [0, 0.3, 3.4], fov: 40 }} dpr={[1, 2]} onCreated={({ gl }) => gl.domElement.parentElement?.parentElement?.setAttribute("data-scene-ready", "1")}>
      <ambientLight intensity={0.55} />
      <directionalLight position={[3, 4, 5]} intensity={1.4} />
      <directionalLight position={[-4, 1, -3]} intensity={0.5} />
      <Skull values={values} positions={positions} />
    </Canvas>
  );
}
