import { useExtendedTables, withExtension } from '../../lib/tableExtension';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Html, Line } from '@react-three/drei';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { HouseMeta, PlacedItem } from '../../types';
import { computeClearances, type ClearanceBadge } from '../../lib/snapAndMeasure';
import { FurnitureItem3D } from './FurnitureItem3D';
import { MergeStatic } from '../MergeStatic';
import { useQuality } from '../../lib/qualityState';
import { itemDragLock } from '../../lib/itemDragLock';
import {
  FLOOR_TOP_Y,
  snapCeilingPosition,
  snapFloorPosition,
  snapWallPosition,
  worldToHouseLocal,
} from './snapping';

interface HouseFurnitureLayerProps {
  house: HouseMeta;
  baseY: number;
  items: PlacedItem[];
  selectedItemId: number | null;
  canEdit: boolean;
  magneticSnap: boolean;
  measureMode?: boolean;

  kitchenFinishByRoom?: Map<string, string>;
  defaultKitchenFinishId?: string | null;
  onSelectItem: (item: PlacedItem) => void;
  onPreviewTransform: (id: number, patch: Partial<PlacedItem>) => void;
  onCommitTransform: (item: PlacedItem, patch: Partial<PlacedItem>) => void;
  onDragActiveChange: (active: boolean) => void;
  onMeasurePick?: (pt: THREE.Vector3) => void;
  onMeasureHover?: (pt: THREE.Vector3) => void;
}

export function HouseFurnitureLayer({
  house,
  baseY,
  items: storedItems,
  selectedItemId,
  canEdit,
  magneticSnap,
  measureMode = false,

  kitchenFinishByRoom,
  defaultKitchenFinishId = null,
  onSelectItem,
  onPreviewTransform,
  onCommitTransform,
  onDragActiveChange,
  onMeasurePick,
  onMeasureHover,
}: HouseFurnitureLayerProps) {
  const { camera, gl, controls } = useThree();
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const roomOfRef = useRef(new Map<number, string>());
  const { bevels } = useQuality();
  const extendedTables = useExtendedTables();
  // Items as drawn: extended tables are longer, so snapping and clearances see the leaf too.
  const items = useMemo(
    () => storedItems.map((it) => withExtension(it, extendedTables.has(it.id))),
    [storedItems, extendedTables]
  );
  const [dragHint, setDragHint] = useState<string | null>(null);
  const [activeClearances, setActiveClearances] = useState<ClearanceBadge[]>([]);

  const dragRef = useRef<{
    item: PlacedItem;
    plane: THREE.Plane;
    offsetLocalX: number;
    offsetLocalZ: number;
    startClientY: number;
    startLocalY: number;
    latestPatch: Partial<PlacedItem> | null;
    moved: boolean;
  } | null>(null);

  const raycaster = useRef(new THREE.Raycaster());
  const ndc = useRef(new THREE.Vector2());
  const hitPoint = useRef(new THREE.Vector3());

  const startDrag = (item: PlacedItem, e: ThreeEvent<PointerEvent>) => {
    if (measureMode || !canEdit || item.isLocked) return;

    const planeWorldY =
      item.mountType === 'wall'
        ? baseY + item.y
        : item.mountType === 'ceiling'
          ? baseY + item.y
          : baseY + FLOOR_TOP_Y;

    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeWorldY);
    const localHit = worldToHouseLocal(house, baseY, e.point.x, e.point.y, e.point.z);

    dragRef.current = {
      item,
      plane,
      offsetLocalX: item.x - localHit.x,
      offsetLocalZ: item.z - localHit.z,
      startClientY: e.nativeEvent.clientY,
      startLocalY: item.y,
      latestPatch: null,
      moved: false,
    };
    setDraggingId(item.id);
    if (item.mountType === 'floor') {
      setActiveClearances(computeClearances(house, item.x, item.z, item, items));
    } else {
      setActiveClearances([]);
    }
    setDragHint(
      item.mountType === 'wall'
        ? 'Drag along wall · Shift+drag height'
        : 'Dragging… (Alt = free)'
    );
    onDragActiveChange(true);

    // Freeze the camera now, not a few frames later: orbit controls and walk mouse-look both
    // already received this pointerdown. Released on the first pointerup/cancel, wherever it lands.
    itemDragLock.active = true;
    const ctrl = controls as unknown as { enabled: boolean } | null;
    const disabledCtrl = ctrl && ctrl.enabled ? ctrl : null;
    if (disabledCtrl) disabledCtrl.enabled = false;
    const release = () => {
      itemDragLock.active = false;
      if (disabledCtrl) disabledCtrl.enabled = true;
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
  };

  useEffect(() => {
    if (draggingId === null) return;
    const dom = gl.domElement;

    const onPointerMove = (ev: PointerEvent) => {
      const st = dragRef.current;
      if (!st) return;

      const rect = dom.getBoundingClientRect();
      ndc.current.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.current.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.current.setFromCamera(ndc.current, camera);

      const hit = raycaster.current.ray.intersectPlane(st.plane, hitPoint.current);
      if (!hit) return;

      const local = worldToHouseLocal(house, baseY, hit.x, hit.y, hit.z);
      const rawX = local.x + st.offsetLocalX;
      const rawZ = local.z + st.offsetLocalZ;
      const useSnap = magneticSnap && !ev.altKey;

      let patch: Partial<PlacedItem>;
      if (st.item.mountType === 'floor') {
        const res = snapFloorPosition(house, rawX, rawZ, st.item, items, useSnap);
        patch = {
          x: Number(res.x.toFixed(3)),
          y: res.y,
          z: Number(res.z.toFixed(3)),
          roomId: res.room?.id ?? st.item.roomId,
          roomName: res.room?.name ?? st.item.roomName,
        };
        setActiveClearances(res.clearances);
        const base = res.snappedTo
          ? `Snapped to ${res.snappedTo}${res.room ? ` · ${res.room.name}` : ''}`
          : res.room
            ? `${res.room.name}`
            : 'Floor';
        // Furniture may overlap other furniture, but say so; walls always stop it (pushedFromWall).
        const warn = res.overlaps.length && !st.item.isPlanar
          ? ` · ⚠ Overlaps ${res.overlaps.slice(0, 2).join(', ')}${res.overlaps.length > 2 ? ` +${res.overlaps.length - 2}` : ''}`
          : '';
        setDragHint(`${res.pushedFromWall ? 'Against the wall · ' : ''}${base}${warn}`);
      } else if (st.item.mountType === 'wall') {
        const deltaY = ev.shiftKey ? (st.startClientY - ev.clientY) * 0.008 : 0;
        const targetY = st.startLocalY + deltaY;
        const res = snapWallPosition(house, rawX, targetY, rawZ, st.item);
        patch = {
          x: Number(res.x.toFixed(3)),
          y: Number(res.y.toFixed(3)),
          z: Number(res.z.toFixed(3)),
          rotationY: res.rotationY,
          roomId: res.room?.id ?? st.item.roomId,
          roomName: res.room?.name ?? st.item.roomName,
        };
        setActiveClearances([]);
        setDragHint(
          `${res.wallLabel} wall · ${res.heightAboveFloorCm} cm above floor · ${res.distToCornerCm} cm from corner`
        );
      } else {
        const res = snapCeilingPosition(house, rawX, rawZ);
        patch = {
          x: Number(res.x.toFixed(3)),
          y: Number(res.y.toFixed(3)),
          z: Number(res.z.toFixed(3)),
          roomId: res.room?.id ?? st.item.roomId,
          roomName: res.room?.name ?? st.item.roomName,
        };
        setActiveClearances([]);
        const ceilingCm = Math.round(res.ceiling.ceilingY * 100);
        const clearanceCm = Math.round(
          (res.ceiling.ceilingY - st.item.dropCm / 100 - st.item.heightCm / 100 - FLOOR_TOP_Y) * 100
        );
        setDragHint(
          `${res.ceiling.isSloped ? 'Sloped ceiling' : 'Ceiling'} ${ceilingCm} cm${
            st.item.ceilingMount === 'pendant' ? ` · bottom ${clearanceCm} cm above floor` : ''
          }`
        );
      }

      st.latestPatch = patch;
      st.moved = true;
      onPreviewTransform(st.item.id, patch);
    };

    const onPointerUp = () => {
      const st = dragRef.current;
      dragRef.current = null;
      setDraggingId(null);
      setDragHint(null);
      setActiveClearances([]);
      onDragActiveChange(false);

      // Commit to server ONLY on pointerup (never 60x/sec during drag!)
      if (st && st.moved && st.latestPatch) {
        onCommitTransform(st.item, st.latestPatch);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [draggingId, gl, camera, house, baseY, items, magneticSnap, onPreviewTransform, onCommitTransform, onDragActiveChange]);

  // Furniture grouped by room for baking. A dragged item keeps the room it had when the drag
  // started (its live roomId changes as it crosses a doorway); it moves to the new room on drop.
  const roomOf = roomOfRef.current;
  const byRoom = new Map<string, PlacedItem[]>();
  for (const it of items) {
    const key = it.id === draggingId ? (roomOf.get(it.id) ?? it.roomId) : it.roomId;
    roomOf.set(it.id, key);
    const list = byRoom.get(key);
    if (list) list.push(it);
    else byRoom.set(key, [it]);
  }
  const rooms = [...byRoom];
  // Any change React makes to a room's furniture: re-bake that room before the next frame.
  const bakeVersion = (roomItems: PlacedItem[]) =>
    `${bevels ? 1 : 0}|${selectedItemId}|${draggingId}|${defaultKitchenFinishId}|` +
    roomItems.map((i) => `${JSON.stringify(i)}${kitchenFinishByRoom?.get(i.roomId) ?? ''}`).join('|');

  return (
    <group>
      {rooms.map(([roomKey, roomItems]) => (
        // One bake per room: furniture costs a few draw calls per room instead of 2–6 per item,
        // and rooms out of view are still culled. The selected or dragged item stays live.
        <MergeStatic key={roomKey} version={bakeVersion(roomItems)} skipTransparent>
          {roomItems.map((item) => {
            const kitchenFinishId =
              kitchenFinishByRoom?.get(item.roomId) ?? defaultKitchenFinishId ?? null;
            // An extended table is drawn longer but is not draggable: a drag would save the extended position.
            const isExtended = extendedTables.has(item.id);
            return (
              <FurnitureItem3D
                key={item.id}
                item={item}
                house={house}
                isSelected={selectedItemId === item.id}
                canEdit={canEdit && !isExtended}
                isDragging={draggingId === item.id}
                dragHint={draggingId === item.id ? dragHint : null}
                measureMode={measureMode}
                kitchenFinishId={kitchenFinishId}
                onSelect={onSelectItem}
                onStartDrag={startDrag}
                onMeasurePick={onMeasurePick}
                onMeasureHover={onMeasureHover}
              />
            );
          })}
        </MergeStatic>
      ))}

      {/* Live on-canvas clearance distance badges (cm) to nearest walls & furniture while dragging */}
      {draggingId !== null &&
        activeClearances
          .filter((c) => c.distanceCm >= 1 && c.distanceCm <= 600)
          .map((c) => {
            const lineColor =
              c.distanceCm < 50 ? '#f59e0b' : c.distanceCm < 90 ? '#0284c7' : '#10b981';
            const badgeClass =
              c.distanceCm < 50
                ? 'bg-amber-600/95 border-amber-300/80 text-white'
                : c.distanceCm < 90
                  ? 'bg-sky-700/95 border-sky-300/80 text-white'
                  : 'bg-emerald-700/95 border-emerald-300/80 text-white';
            return (
              <group key={c.direction}>
                <Line
                  points={[c.from, c.to]}
                  color={lineColor}
                  lineWidth={2}
                  dashed
                  dashSize={0.08}
                  gapSize={0.05}
                />
                <Html position={[c.mid[0], c.mid[1] + 0.08, c.mid[2]]} center zIndexRange={[20, 0]}>
                  <div
                    className={`pointer-events-none px-1.5 py-0.5 rounded-md border shadow-md text-[10px] font-semibold font-mono whitespace-nowrap ${badgeClass}`}
                  >
                    {c.distanceCm} cm
                  </div>
                </Html>
              </group>
            );
          })}

    </group>
  );
}
