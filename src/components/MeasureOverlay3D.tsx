import { Html, Line } from '@react-three/drei';
import { X } from 'lucide-react';
import {
  computeMeasurementMetrics,
  type MeasurementLine,
  type MeasurementPoint,
} from '../lib/snapAndMeasure';

interface MeasureOverlay3DProps {
  measurements: MeasurementLine[];
  pendingStart: MeasurementPoint | null;
  hoverPoint: MeasurementPoint | null;
  onDeleteMeasurement: (id: string) => void;
}

const LIFT_Y = 0.015;

export function MeasureOverlay3D({
  measurements,
  pendingStart,
  hoverPoint,
  onDeleteMeasurement,
}: MeasureOverlay3DProps) {
  const previewMetrics =
    pendingStart && hoverPoint ? computeMeasurementMetrics(pendingStart, hoverPoint) : null;

  return (
    <group name="measure-overlay-3d">
      {measurements.map((m) => {
        const metrics = computeMeasurementMetrics(m.start, m.end);
        const p1: [number, number, number] = [m.start.x, m.start.y + LIFT_Y, m.start.z];
        const p2: [number, number, number] = [m.end.x, m.end.y + LIFT_Y, m.end.z];
        return (
          <group key={m.id}>
            <Line points={[p1, p2]} color="#0284c7" lineWidth={2.5} />

            {/* Start & end pins */}
            <mesh position={p1}>
              <sphereGeometry args={[0.045, 14, 14]} />
              <meshStandardMaterial color="#0ea5e9" emissive="#0284c7" emissiveIntensity={0.5} />
            </mesh>
            <mesh position={p2}>
              <sphereGeometry args={[0.045, 14, 14]} />
              <meshStandardMaterial color="#0ea5e9" emissive="#0284c7" emissiveIntensity={0.5} />
            </mesh>

            {/* Dimension badge with ΔX / ΔY / ΔZ & click-to-delete */}
            <Html
              position={[metrics.midpoint.x, metrics.midpoint.y + 0.18, metrics.midpoint.z]}
              center
              zIndexRange={[25, 0]}
            >
              <div className="pointer-events-auto flex items-start gap-1.5 px-2 py-1 rounded-lg bg-slate-900/94 text-white border border-sky-400/60 shadow-lg whitespace-nowrap">
                <div className="leading-tight">
                  <div className="text-[11px] font-bold text-sky-200 tracking-tight">
                    {metrics.formattedDistance}
                  </div>
                  <div className="text-[9px] font-mono text-slate-300 mt-0.5">
                    {metrics.formattedDelta}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteMeasurement(m.id);
                  }}
                  title="Delete measurement"
                  className="mt-0.5 p-0.5 rounded hover:bg-rose-500/80 text-slate-300 hover:text-white transition cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </Html>
          </group>
        );
      })}

      {/* Pending first anchor point */}
      {pendingStart && (
        <mesh position={[pendingStart.x, pendingStart.y + LIFT_Y, pendingStart.z]}>
          <sphereGeometry args={[0.055, 16, 16]} />
          <meshStandardMaterial color="#f59e0b" emissive="#d97706" emissiveIntensity={0.7} />
        </mesh>
      )}

      {/* Live rubber-band preview line while picking point B */}
      {pendingStart && hoverPoint && previewMetrics && previewMetrics.distanceM > 0.005 && (
        <group>
          <Line
            points={[
              [pendingStart.x, pendingStart.y + LIFT_Y, pendingStart.z],
              [hoverPoint.x, hoverPoint.y + LIFT_Y, hoverPoint.z],
            ]}
            color="#f59e0b"
            lineWidth={2}
            dashed
            dashSize={0.12}
            gapSize={0.07}
          />
          <mesh position={[hoverPoint.x, hoverPoint.y + LIFT_Y, hoverPoint.z]}>
            <sphereGeometry args={[0.04, 12, 12]} />
            <meshStandardMaterial color="#fbbf24" emissive="#f59e0b" emissiveIntensity={0.5} />
          </mesh>
          <Html
            position={[
              previewMetrics.midpoint.x,
              previewMetrics.midpoint.y + 0.18,
              previewMetrics.midpoint.z,
            ]}
            center
            zIndexRange={[25, 0]}
          >
            <div className="pointer-events-none px-2 py-1 rounded-lg bg-amber-950/92 text-amber-100 border border-amber-400/70 shadow-md whitespace-nowrap leading-tight">
              <div className="text-[11px] font-bold">{previewMetrics.formattedDistance}</div>
              <div className="text-[9px] font-mono text-amber-200/85 mt-0.5">
                {previewMetrics.formattedDelta}
              </div>
            </div>
          </Html>
        </group>
      )}
    </group>
  );
}
