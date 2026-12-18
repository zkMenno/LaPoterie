import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, type DesignScenario, type ScenarioComparison } from '../../api';
import type { CatalogItem, HouseMeta, PlacedItem } from '../../types';
import {
  classifyPatchAction,
  createStudioHistory,
  formatHistoryActionLabel,
  getHouseHistory,
  getRedoLabel,
  getUndoLabel,
  popRedoEntry,
  popUndoEntry,
  pushHistoryEntry,
  pushRedoEntry,
  pushUndoKeepingRedo,
  remapItemIdInHistory,
  type StudioHistoryEntry,
  type StudioHistoryState,
} from '../../lib/studioHistory';
import {
  rotateByStep,
  type MeasurementLine,
  type MeasurementPoint,
  type RotationStepDeg,
  pushOutOfWalls,
} from '../../lib/snapAndMeasure';
import {
  getDefaultSpawnPoint,
  snapCeilingPosition,
  snapFloorPosition,
  snapRotation15,
  snapWallPosition,
} from './snapping';

export interface StudioToast {
  message: string;
  tone: 'info' | 'success' | 'error';
  /** Changes on every toast so the same message twice restarts the timer. */
  key: number;
}

const MAX_HISTORY = 50;

export function useDesignStudio(editableHouseId: number | null) {
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [placedItems, setPlacedItems] = useState<PlacedItem[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);
  const [placingCatalogItem, setPlacingCatalogItem] = useState<CatalogItem | null>(null);
  const [magneticSnap, setMagneticSnap] = useState(true);
  const [rotationStepDeg, setRotationStepDeg] = useState<RotationStepDeg>(15);
  /** Move step for the item card buttons and the move keys (Arrows / WASD / ZQSD). */
  const [nudgeStepCm, setNudgeStepCm] = useState<1 | 5 | 10>(5);
  const [liveConnected, setLiveConnected] = useState(false);
  // Bumped when the server says a shop-button import is waiting for someone (see /api/import/pending).
  const [importReadySignal, setImportReadySignal] = useState(0);
  const [toast, setToast] = useState<StudioToast | null>(null);

  // Per-house Undo / Redo history stack
  const [history, setHistory] = useState<StudioHistoryState>(() => createStudioHistory(MAX_HISTORY));
  const historyRef = useRef<StudioHistoryState>(history);
  historyRef.current = history;
  const historyBusyRef = useRef(false);

  // Interactive 3D Tape Measure state
  const [measureMode, setMeasureMode] = useState(false);
  const [measurements, setMeasurements] = useState<MeasurementLine[]>([]);
  const [pendingMeasureStart, setPendingMeasureStart] = useState<MeasurementPoint | null>(null);

  // Saved Design Scenarios ("Option A vs Option B")
  const [scenarios, setScenarios] = useState<DesignScenario[]>([]);
  const [scenariosLoading, setScenariosLoading] = useState(false);

  const itemsRef = useRef<PlacedItem[]>(placedItems);
  itemsRef.current = placedItems;
  const commitQueueRef = useRef<Map<number, Promise<void>>>(new Map());

  const showToast = useCallback((message: string, tone: StudioToast['tone'] = 'info') => {
    setToast({ message, tone, key: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.tone === 'error' ? 5000 : 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Clear placing mode & measure mode when leaving Design Mode
  useEffect(() => {
    if (!editableHouseId) {
      setPlacingCatalogItem(null);
      setMeasureMode(false);
      setPendingMeasureStart(null);
    }
  }, [editableHouseId]);

  // Initial load of catalog & placed items (works for both Guests & logged-in users)
  useEffect(() => {
    api.catalog().then((r) => setCatalog(r.items)).catch(() => {});
    api.items().then((r) => setPlacedItems(r.items)).catch(() => {});
  }, []);

  // Load scenarios for active editable house
  const refreshScenarios = useCallback(async (homeId?: number) => {
    const targetHome = homeId ?? editableHouseId;
    if (!targetHome) {
      setScenarios([]);
      return;
    }
    setScenariosLoading(true);
    try {
      const res = await api.scenarios(targetHome);
      setScenarios(res.scenarios);
    } catch {
      // ignore transient errors
    } finally {
      setScenariosLoading(false);
    }
  }, [editableHouseId]);

  useEffect(() => {
    if (editableHouseId) {
      refreshScenarios(editableHouseId).catch(() => {});
    } else {
      setScenarios([]);
    }
  }, [editableHouseId, refreshScenarios]);

  // Live SSE partner sync (re-fetches full item list on reconnect so missed edits are never lost)
  useEffect(() => {
    const es = new EventSource('/api/items/stream');
    let hasConnectedOnce = false;

    es.onopen = () => {
      setLiveConnected(true);
      if (hasConnectedOnce) {
        api.items().then((r) => setPlacedItems(r.items)).catch(() => {});
      }
      hasConnectedOnce = true;
    };
    es.onerror = () => setLiveConnected(false);

    es.addEventListener('item_created', (ev) => {
      try {
        const { item } = JSON.parse((ev as MessageEvent).data) as { item: PlacedItem };
        setPlacedItems((prev) => (prev.some((x) => x.id === item.id) ? prev : [...prev, item]));
      } catch {
        // ignore malformed event
      }
    });

    es.addEventListener('item_updated', (ev) => {
      try {
        const { item } = JSON.parse((ev as MessageEvent).data) as { item: PlacedItem };
        setPlacedItems((prev) =>
          prev.map((x) => (x.id === item.id && item.version >= x.version ? item : x))
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener('item_deleted', (ev) => {
      try {
        const { id } = JSON.parse((ev as MessageEvent).data) as { id: number };
        setPlacedItems((prev) => prev.filter((x) => x.id !== id));
        setSelectedItemId((curr) => (curr === id ? null : curr));
      } catch {
        // ignore
      }
    });

    es.addEventListener('catalog_created', (ev) => {
      try {
        const { item } = JSON.parse((ev as MessageEvent).data) as { item: CatalogItem };
        setCatalog((prev) => (prev.some((x) => x.id === item.id) ? prev : [...prev, item]));
      } catch {
        // ignore
      }
    });

    es.addEventListener('import_ready', () => setImportReadySignal((n) => n + 1));

    return () => {
      es.close();
      setLiveConnected(false);
    };
  }, []);

  const recordHistory = useCallback((homeId: number, entry: StudioHistoryEntry) => {
    setHistory((prev) => pushHistoryEntry(prev, homeId, entry));
  }, []);

  const previewTransform = useCallback((id: number, patch: Partial<PlacedItem>) => {
    setPlacedItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }, []);

  const commitItemUpdate = useCallback(
    async (item: PlacedItem, patch: Partial<PlacedItem>, record = true): Promise<boolean> => {
      if (!editableHouseId || editableHouseId !== item.homeId) return false;
      const prevTask = commitQueueRef.current.get(item.id) ?? Promise.resolve();
      let succeeded = false;
      const task = prevTask.then(async () => {
        const latestItem = itemsRef.current.find((x) => x.id === item.id) ?? item;
        const before: Partial<PlacedItem> = {};
        for (const k of Object.keys(patch) as (keyof PlacedItem)[]) {
          (before as Record<string, unknown>)[k] = item[k];
        }

        try {
          const { item: updated } = await api.updateItem(item.id, {
            ...patch,
            version: latestItem.version,
          });
          setPlacedItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
          if (record) {
            recordHistory(item.homeId, {
              kind: 'update',
              action: classifyPatchAction(patch),
              itemId: updated.id,
              itemName: updated.name,
              before,
              after: patch,
              timestamp: Date.now(),
            });
          }
          succeeded = true;
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) {
            const latest = err.payload.item as PlacedItem | undefined;
            if (latest) {
              setPlacedItems((prev) => prev.map((x) => (x.id === latest.id ? latest : x)));
            }
            showToast('Updated by another partner — refreshed to latest version.');
          } else {
            setPlacedItems((prev) => prev.map((x) => (x.id === item.id ? latestItem : x)));
            showToast(err instanceof Error ? err.message : 'Could not save change', 'error');
          }
        }
      });

      commitQueueRef.current.set(item.id, task);
      try {
        await task;
        return succeeded;
      } finally {
        if (commitQueueRef.current.get(item.id) === task) {
          commitQueueRef.current.delete(item.id);
        }
      }
    },
    [editableHouseId, recordHistory, showToast]
  );

  const placeCatalogItem = useCallback(
    async (
      house: HouseMeta,
      cat: CatalogItem,
      localPt?: { x: number; y: number; z: number; rotationY?: number }
    ) => {
      if (!editableHouseId || editableHouseId !== house.id) return;
      const houseItems = itemsRef.current.filter((it) => it.homeId === house.id);
      const fallback = getDefaultSpawnPoint(house);
      const rawX = localPt ? localPt.x : fallback.x;
      const rawZ = localPt ? localPt.z : fallback.z;
      const rawY = localPt ? localPt.y : 1.45;

      let x = rawX;
      let y = 0.04;
      let z = rawZ;
      let rotationY = 0;
      let roomId = fallback.room?.id ?? '';
      let roomName = fallback.room?.name ?? '';

      if (cat.mountType === 'floor') {
        rotationY = localPt?.rotationY ?? 0;
        const snap = snapFloorPosition(
          house,
          rawX,
          rawZ,
          { widthCm: cat.widthCm, depthCm: cat.depthCm, rotationY },
          houseItems,
          magneticSnap
        );
        x = snap.x;
        y = snap.y;
        z = snap.z;
        roomId = snap.room?.id ?? roomId;
        roomName = snap.room?.name ?? roomName;
      } else if (cat.mountType === 'wall') {
        const snap = snapWallPosition(house, rawX, rawY, rawZ, cat);
        x = snap.x;
        y = snap.y;
        z = snap.z;
        rotationY = snap.rotationY;
        roomId = snap.room?.id ?? roomId;
        roomName = snap.room?.name ?? roomName;
      } else {
        const snap = snapCeilingPosition(house, rawX, rawZ);
        x = snap.x;
        y = snap.y;
        z = snap.z;
        roomId = snap.room?.id ?? roomId;
        roomName = snap.room?.name ?? roomName;
      }

      try {
        const { item: created } = await api.createItem({
          homeId: house.id,
          catalogItemId: cat.id,
          name: cat.name,
          category: cat.category,
          store: cat.store,
          mountType: cat.mountType,
          ceilingMount: cat.ceilingMount,
          dropCm: cat.defaultDropCm,
          roomId,
          roomName,
          x: Number(x.toFixed(3)),
          y: Number(y.toFixed(3)),
          z: Number(z.toFixed(3)),
          rotationY,
          widthCm: cat.widthCm,
          depthCm: cat.depthCm,
          heightCm: cat.heightCm,
          color: cat.color,
          shape: cat.shape,
          isPlanar: cat.isPlanar,
          imageUrl: cat.imageUrl,
          productUrl: cat.productUrl,
          modelUrl: cat.modelUrl ?? '',
          modelRotationY: cat.modelRotationY ?? 0,
          priceEur: cat.priceEur,
          status: 'Idea',
          notes: '',
        });
        setPlacedItems((prev) => (prev.some((p) => p.id === created.id) ? prev : [...prev, created]));
        setSelectedItemId(created.id);
        setPlacingCatalogItem(null);
        recordHistory(house.id, {
          kind: 'create',
          action: 'add',
          itemId: created.id,
          itemName: created.name,
          snapshot: created,
          timestamp: Date.now(),
        });
        showToast(`Placed ${created.name} in ${created.roomName || `House ${house.id}`}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to place item');
      }
    },
    [editableHouseId, magneticSnap, recordHistory, showToast]
  );

  const createCustomCatalogItem = useCallback(
    async (
      house: HouseMeta | undefined,
      payload: Omit<CatalogItem, 'id' | 'isStarter'>,
      placeImmediately: boolean,
      localPt?: { x: number; y: number; z: number; rotationY?: number }
    ) => {
      const { item: createdCat } = await api.createCatalogItem(payload);
      setCatalog((prev) => (prev.some((c) => c.id === createdCat.id) ? prev : [...prev, createdCat]));
      if (placeImmediately && house) {
        await placeCatalogItem(house, createdCat, localPt);
      }
    },
    [placeCatalogItem]
  );

  const duplicateItem = useCallback(
    async (house: HouseMeta, item: PlacedItem) => {
      if (!editableHouseId || editableHouseId !== item.homeId) return;
      const offsetX = item.x + 0.35;
      const offsetZ = item.z + 0.35;
      const houseItems = itemsRef.current.filter((it) => it.homeId === house.id);

      let x = offsetX;
      let y = item.y;
      let z = offsetZ;
      let rotationY = item.rotationY;
      let roomId = item.roomId;
      let roomName = item.roomName;

      if (item.mountType === 'floor') {
        const snap = snapFloorPosition(house, offsetX, offsetZ, item, houseItems, magneticSnap);
        x = snap.x;
        y = snap.y;
        z = snap.z;
        roomId = snap.room?.id ?? roomId;
        roomName = snap.room?.name ?? roomName;
      } else if (item.mountType === 'wall') {
        const snap = snapWallPosition(house, offsetX, item.y, offsetZ, item);
        x = snap.x;
        y = snap.y;
        z = snap.z;
        rotationY = snap.rotationY;
        roomId = snap.room?.id ?? roomId;
        roomName = snap.room?.name ?? roomName;
      } else {
        const snap = snapCeilingPosition(house, offsetX, offsetZ);
        x = snap.x;
        y = snap.y;
        z = snap.z;
        roomId = snap.room?.id ?? roomId;
        roomName = snap.room?.name ?? roomName;
      }

      try {
        const { item: created } = await api.createItem({
          homeId: item.homeId,
          catalogItemId: item.catalogItemId,
          name: item.name,
          category: item.category,
          store: item.store,
          mountType: item.mountType,
          ceilingMount: item.ceilingMount,
          dropCm: item.dropCm,
          roomId,
          roomName,
          x: Number(x.toFixed(3)),
          y: Number(y.toFixed(3)),
          z: Number(z.toFixed(3)),
          rotationY,
          widthCm: item.widthCm,
          depthCm: item.depthCm,
          heightCm: item.heightCm,
          color: item.color,
          shape: item.shape,
          isPlanar: item.isPlanar,
          imageUrl: item.imageUrl,
          productUrl: item.productUrl,
          modelUrl: item.modelUrl ?? '',
          modelRotationY: item.modelRotationY ?? 0,
          priceEur: item.priceEur,
          status: item.status,
          notes: item.notes,
          mirrored: Boolean(item.mirrored),
        });
        setPlacedItems((prev) => (prev.some((p) => p.id === created.id) ? prev : [...prev, created]));
        setSelectedItemId(created.id);
        recordHistory(item.homeId, {
          kind: 'create',
          action: 'duplicate',
          itemId: created.id,
          itemName: created.name,
          snapshot: created,
          timestamp: Date.now(),
        });
        showToast(`Duplicated ${created.name}`, 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not duplicate item', 'error');
      }
    },
    [editableHouseId, magneticSnap, recordHistory, showToast]
  );

  const deleteItem = useCallback(
    async (item: PlacedItem, record = true): Promise<boolean> => {
      if (!editableHouseId || editableHouseId !== item.homeId) return false;
      try {
        await api.deleteItem(item.id);
        setPlacedItems((prev) => prev.filter((x) => x.id !== item.id));
        setSelectedItemId((curr) => (curr === item.id ? null : curr));
        if (record) {
          recordHistory(item.homeId, {
            kind: 'delete',
            action: 'delete',
            itemId: item.id,
            itemName: item.name,
            snapshot: item,
            timestamp: Date.now(),
          });
        }
        return true;
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not delete item', 'error');
        return false;
      }
    },
    [editableHouseId, recordHistory, showToast]
  );

  const nudgeItem = useCallback(
    (house: HouseMeta, item: PlacedItem, dxM: number, dzM: number) => {
      if (!editableHouseId || editableHouseId !== item.homeId || item.isLocked) return;
      const nextX = item.x + dxM;
      const nextZ = item.z + dzM;

      let patch: Partial<PlacedItem>;
      if (item.mountType === 'floor') {
        const res = snapFloorPosition(house, nextX, nextZ, item, [], false);
        patch = {
          x: Number(res.x.toFixed(3)),
          y: res.y,
          z: Number(res.z.toFixed(3)),
          roomId: res.room?.id ?? item.roomId,
          roomName: res.room?.name ?? item.roomName,
        };
      } else if (item.mountType === 'wall') {
        const res = snapWallPosition(house, nextX, item.y, nextZ, item);
        patch = {
          x: Number(res.x.toFixed(3)),
          y: Number(res.y.toFixed(3)),
          z: Number(res.z.toFixed(3)),
          rotationY: res.rotationY,
          roomId: res.room?.id ?? item.roomId,
          roomName: res.room?.name ?? item.roomName,
        };
      } else {
        const res = snapCeilingPosition(house, nextX, nextZ);
        patch = {
          x: Number(res.x.toFixed(3)),
          y: Number(res.y.toFixed(3)),
          z: Number(res.z.toFixed(3)),
          roomId: res.room?.id ?? item.roomId,
          roomName: res.room?.name ?? item.roomName,
        };
      }

      previewTransform(item.id, patch);
      commitItemUpdate(item, patch);
    },
    [editableHouseId, previewTransform, commitItemUpdate]
  );

  /** After a rotation, keep a floor item out of the walls (a long item turned near a wall would cut into it). */
  const rotationPatch = (item: PlacedItem, rotationY: number, house?: HouseMeta): Partial<PlacedItem> => {
    if (!house || item.mountType !== 'floor') return { rotationY };
    const out = pushOutOfWalls(house, item.x, item.z, { ...item, rotationY });
    return out.pushed ? { rotationY, x: Number(out.x.toFixed(3)), z: Number(out.z.toFixed(3)) } : { rotationY };
  };

  const rotateItem = useCallback(
    (item: PlacedItem, deltaRad: number, house?: HouseMeta) => {
      if (!editableHouseId || editableHouseId !== item.homeId || item.isLocked) return;
      const nextRot = snapRotation15(item.rotationY + deltaRad);
      const patch = rotationPatch(item, Number(nextRot.toFixed(4)), house);
      previewTransform(item.id, patch);
      commitItemUpdate(item, patch);
    },
    [editableHouseId, previewTransform, commitItemUpdate]
  );

  const rotateItemByStep = useCallback(
    (item: PlacedItem, stepDeg: RotationStepDeg, direction: 1 | -1 = 1, house?: HouseMeta) => {
      if (!editableHouseId || editableHouseId !== item.homeId || item.isLocked) return;
      const nextRot = rotateByStep(item.rotationY, stepDeg, direction);
      const patch = rotationPatch(item, nextRot, house);
      previewTransform(item.id, patch);
      commitItemUpdate(item, patch);
    },
    [editableHouseId, previewTransform, commitItemUpdate]
  );

  const recreateFromSnapshot = useCallback(async (s: PlacedItem): Promise<PlacedItem> => {
    const { item: recreated } = await api.createItem({
      homeId: s.homeId,
      catalogItemId: s.catalogItemId,
      name: s.name,
      category: s.category,
      store: s.store,
      mountType: s.mountType,
      ceilingMount: s.ceilingMount,
      dropCm: s.dropCm,
      roomId: s.roomId,
      roomName: s.roomName,
      x: s.x,
      y: s.y,
      z: s.z,
      rotationY: s.rotationY,
      widthCm: s.widthCm,
      depthCm: s.depthCm,
      heightCm: s.heightCm,
      color: s.color,
      shape: s.shape,
      isPlanar: s.isPlanar,
      imageUrl: s.imageUrl,
      productUrl: s.productUrl,
      modelUrl: s.modelUrl ?? '',
      modelRotationY: s.modelRotationY ?? 0,
      priceEur: s.priceEur,
      status: s.status,
      notes: s.notes,
      mirrored: Boolean(s.mirrored),
    });
    return recreated;
  }, []);

  const undo = useCallback(async () => {
    if (!editableHouseId || historyBusyRef.current) return;
    const { entry, next } = popUndoEntry(historyRef.current, editableHouseId);
    if (!entry) return;

    historyBusyRef.current = true;
    setHistory(next);
    try {
      if (entry.kind === 'update') {
        const current = itemsRef.current.find((x) => x.id === entry.itemId);
        if (!current) {
          showToast('Item no longer exists');
          return;
        }
        if (current.isLocked && entry.before.isLocked !== false) {
          showToast(`Unlock ${current.name} before undoing`);
          setHistory((prev) => pushUndoKeepingRedo(prev, editableHouseId, entry));
          return;
        }
        const ok = await commitItemUpdate(current, entry.before, false);
        if (ok) {
          setHistory((prev) => pushRedoEntry(prev, editableHouseId, entry));
          showToast(`Undid ${formatHistoryActionLabel(entry)}`);
        }
      } else if (entry.kind === 'create') {
        const current = itemsRef.current.find((x) => x.id === entry.itemId);
        if (!current) {
          showToast('Item already removed');
          return;
        }
        if (current.isLocked) {
          showToast(`Unlock ${current.name} before undoing`);
          setHistory((prev) => pushUndoKeepingRedo(prev, editableHouseId, entry));
          return;
        }
        const ok = await deleteItem(current, false);
        if (ok) {
          setHistory((prev) => pushRedoEntry(prev, editableHouseId, entry));
          showToast(`Undid ${formatHistoryActionLabel(entry)}`);
        }
      } else if (entry.kind === 'delete') {
        const recreated = await recreateFromSnapshot(entry.snapshot);
        setPlacedItems((prev) => (prev.some((x) => x.id === recreated.id) ? prev : [...prev, recreated]));
        setSelectedItemId(recreated.id);
        setHistory((prev) => {
          const remapped = remapItemIdInHistory(prev, editableHouseId, entry.itemId, recreated.id);
          return pushRedoEntry(remapped, editableHouseId, {
            ...entry,
            itemId: recreated.id,
            snapshot: recreated,
          });
        });
        showToast(`Undid ${formatHistoryActionLabel(entry)}`);
      } else if (entry.kind === 'scenario') {
        const res = await api.restoreScenarioLayout(entry.homeId, entry.beforeItems);
        setPlacedItems((prev) => [
          ...prev.filter((x) => x.homeId !== entry.homeId),
          ...res.items,
        ]);
        setSelectedItemId(null);
        setHistory((prev) =>
          pushRedoEntry(prev, editableHouseId, {
            ...entry,
            beforeItems: res.items,
          })
        );
        showToast(`Undid ${formatHistoryActionLabel(entry)}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Undo failed');
    } finally {
      historyBusyRef.current = false;
    }
  }, [editableHouseId, commitItemUpdate, deleteItem, recreateFromSnapshot, showToast]);

  const redo = useCallback(async () => {
    if (!editableHouseId || historyBusyRef.current) return;
    const { entry, next } = popRedoEntry(historyRef.current, editableHouseId);
    if (!entry) return;

    historyBusyRef.current = true;
    setHistory(next);
    try {
      if (entry.kind === 'update') {
        const current = itemsRef.current.find((x) => x.id === entry.itemId);
        if (!current) {
          showToast('Item no longer exists');
          return;
        }
        if (current.isLocked && entry.after.isLocked !== false) {
          showToast(`Unlock ${current.name} before redoing`);
          setHistory((prev) => pushRedoEntry(prev, editableHouseId, entry));
          return;
        }
        const ok = await commitItemUpdate(current, entry.after, false);
        if (ok) {
          setHistory((prev) => pushUndoKeepingRedo(prev, editableHouseId, entry));
          showToast(`Redid ${formatHistoryActionLabel(entry)}`);
        }
      } else if (entry.kind === 'create') {
        const recreated = await recreateFromSnapshot(entry.snapshot);
        setPlacedItems((prev) => (prev.some((x) => x.id === recreated.id) ? prev : [...prev, recreated]));
        setSelectedItemId(recreated.id);
        setHistory((prev) => {
          const remapped = remapItemIdInHistory(prev, editableHouseId, entry.itemId, recreated.id);
          return pushUndoKeepingRedo(remapped, editableHouseId, {
            ...entry,
            itemId: recreated.id,
            snapshot: recreated,
          });
        });
        showToast(`Redid ${formatHistoryActionLabel(entry)}`);
      } else if (entry.kind === 'delete') {
        const current = itemsRef.current.find((x) => x.id === entry.itemId);
        if (!current) {
          showToast('Item already removed');
          return;
        }
        if (current.isLocked) {
          showToast(`Unlock ${current.name} before redoing`);
          setHistory((prev) => pushRedoEntry(prev, editableHouseId, entry));
          return;
        }
        const ok = await deleteItem(current, false);
        if (ok) {
          setHistory((prev) => pushUndoKeepingRedo(prev, editableHouseId, entry));
          showToast(`Redid ${formatHistoryActionLabel(entry)}`);
        }
      } else if (entry.kind === 'scenario') {
        const res = await api.restoreScenarioLayout(entry.homeId, entry.afterItems);
        setPlacedItems((prev) => [
          ...prev.filter((x) => x.homeId !== entry.homeId),
          ...res.items,
        ]);
        setSelectedItemId(null);
        setHistory((prev) =>
          pushUndoKeepingRedo(prev, editableHouseId, {
            ...entry,
            afterItems: res.items,
          })
        );
        showToast(`Redid ${formatHistoryActionLabel(entry)}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Redo failed');
    } finally {
      historyBusyRef.current = false;
    }
  }, [editableHouseId, commitItemUpdate, deleteItem, recreateFromSnapshot, showToast]);

  // 3D Tape Measure actions
  const toggleMeasureMode = useCallback(() => {
    setMeasureMode((prev) => {
      const next = !prev;
      if (next) {
        setPlacingCatalogItem(null);
      } else {
        setPendingMeasureStart(null);
      }
      return next;
    });
  }, []);

  const pickMeasurePoint = useCallback((pt: MeasurementPoint) => {
    setPendingMeasureStart((prev) => {
      if (!prev) {
        return pt;
      }
      const id = `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setMeasurements((list) => [...list, { id, start: prev, end: pt }]);
      return null;
    });
  }, []);

  const deleteMeasurement = useCallback((id: string) => {
    setMeasurements((list) => list.filter((m) => m.id !== id));
  }, []);

  const clearMeasurements = useCallback(() => {
    setMeasurements([]);
    setPendingMeasureStart(null);
  }, []);

  // Saved Design Scenarios actions
  const saveScenario = useCallback(
    async (name: string, description: string): Promise<DesignScenario | null> => {
      if (!editableHouseId) return null;
      const { scenario } = await api.createScenario({
        homeId: editableHouseId,
        name,
        description,
      });
      setScenarios((prev) => [scenario, ...prev.filter((s) => s.id !== scenario.id)]);
      showToast(`Saved scenario "${scenario.name}" (${scenario.itemCount} items)`);
      return scenario;
    },
    [editableHouseId, showToast]
  );

  const applyScenario = useCallback(
    async (scenario: DesignScenario): Promise<boolean> => {
      if (!editableHouseId || editableHouseId !== scenario.homeId) return false;
      const res = await api.applyScenario(scenario.id);
      setPlacedItems((prev) => [
        ...prev.filter((x) => x.homeId !== scenario.homeId),
        ...res.items,
      ]);
      setSelectedItemId(null);
      recordHistory(scenario.homeId, {
        kind: 'scenario',
        action: 'scenario',
        homeId: scenario.homeId,
        scenarioName: scenario.name,
        beforeItems: res.previousItems,
        afterItems: res.items,
        timestamp: Date.now(),
      });
      showToast(`Applied "${scenario.name}" (${res.count} items) — Ctrl+Z to undo`);
      return true;
    },
    [editableHouseId, recordHistory, showToast]
  );

  const deleteScenario = useCallback(
    async (scenario: DesignScenario): Promise<boolean> => {
      if (!editableHouseId || editableHouseId !== scenario.homeId) return false;
      await api.deleteScenario(scenario.id);
      setScenarios((prev) => prev.filter((s) => s.id !== scenario.id));
      showToast(`Deleted scenario "${scenario.name}"`);
      return true;
    },
    [editableHouseId, showToast]
  );

  const compareScenarios = useCallback(
    async (idA: number, idB: number): Promise<ScenarioComparison> => {
      return api.compareScenarios(idA, idB);
    },
    []
  );

  const selectedItem = placedItems.find((it) => it.id === selectedItemId) ?? null;
  const activeHouseStack = getHouseHistory(history, editableHouseId);
  const undoLabel = getUndoLabel(history, editableHouseId);
  const redoLabel = getRedoLabel(history, editableHouseId);

  return {
    catalog,
    placedItems,
    selectedItem,
    selectedItemId,
    setSelectedItemId,
    placingCatalogItem,
    setPlacingCatalogItem,
    magneticSnap,
    setMagneticSnap,
    rotationStepDeg,
    setRotationStepDeg,
    nudgeStepCm,
    setNudgeStepCm,
    liveConnected,
    importReadySignal,
    toast,
    canUndo: activeHouseStack.undo.length > 0,
    canRedo: activeHouseStack.redo.length > 0,
    undoLabel,
    redoLabel,
    measureMode,
    setMeasureMode,
    toggleMeasureMode,
    measurements,
    pendingMeasureStart,
    setPendingMeasureStart,
    pickMeasurePoint,
    deleteMeasurement,
    clearMeasurements,
    scenarios,
    scenariosLoading,
    refreshScenarios,
    saveScenario,
    applyScenario,
    deleteScenario,
    compareScenarios,
    previewTransform,
    commitItemUpdate,
    placeCatalogItem,
    createCustomCatalogItem,
    duplicateItem,
    deleteItem,
    showToast,
    nudgeItem,
    rotateItem,
    rotateItemByStep,
    undo,
    redo,
  };
}
