import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type FormEvent } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  ClipboardPaste,
  FileSpreadsheet,
  FileUp,
  Globe,
  Image as ImageIcon,
  Loader2,
  RotateCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, ApiError, type IkeaKitchenLayoutResponse, type PlannedKitchenUnitDto } from '../../api';
import { confirmAction } from '../ConfirmDialog';
import { shopButtonHref } from '../../lib/shopButton';
import type {
  BulkParsedItem,
  CatalogItem,
  CeilingMount,
  ImportDimField,
  ImportDraft,
  ImportStatus,
  MountType,
  PlacedItem,
} from '../../types';

interface ImportModalProps {
  homeId: number;
  replacingItem?: PlacedItem | null;
  onReplaceItem?: (target: PlacedItem, payload: Omit<CatalogItem, 'id' | 'isStarter'>) => Promise<void>;
  onSaveAndPlace: (payload: Omit<CatalogItem, 'id' | 'isStarter'>, placeImmediately: boolean) => Promise<void>;
  /** Name of the room an imported item will be placed in (the user's current room), if known. */
  getPlacementRoomName?: () => string | null;
  onBulkCommitted: (countCatalog: number, countPlaced: number) => void;
  /** Draft sent by the "➕ La Poterie" shop button: shown (or placed) straight away. */
  initialDraft?: ImportDraft | null;
  onClose: () => void;
}

type ImporterTab = 'url' | 'quick-paste' | 'glb' | 'ikea-bulk';

function GlbMiniPreview({ modelUrl, modelRotationY }: { modelUrl: string; modelRotationY: number }) {
  const [scene, setScene] = useState<THREE.Group | null>(null);

  useEffect(() => {
    let active = true;
    const loader = new GLTFLoader();
    loader.load(
      modelUrl,
      (gltf) => {
        if (!active) return;
        const clone = gltf.scene.clone(true);
        const box = new THREE.Box3().setFromObject(clone);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const scale = 1.45 / maxDim;
        clone.scale.setScalar(scale);
        clone.position.set(-center.x * scale, -box.min.y * scale - (size.y * scale) / 2, -center.z * scale);
        setScene(clone);
      },
      undefined,
      () => {
        if (active) setScene(null);
      }
    );
    return () => {
      active = false;
    };
  }, [modelUrl]);

  return (
    <div className="w-full h-40 rounded-xl border border-stone-200 bg-gradient-to-b from-stone-100 to-stone-200/70 overflow-hidden relative">
      <Canvas camera={{ position: [1.8, 1.25, 2.0], fov: 38 }}>
        <ambientLight intensity={0.9} />
        <directionalLight position={[4, 6, 4]} intensity={1.1} />
        <directionalLight position={[-3, 2, -4]} intensity={0.4} />
        {scene && (
          <group rotation={[0, modelRotationY, 0]}>
            <primitive object={scene} />
          </group>
        )}
        {/* Subtle front (+Z) arrow indicator */}
        <mesh position={[0, -0.78, 0.92]} rotation={[Math.PI / 2, 0, 0]}>
          <coneGeometry args={[0.07, 0.18, 12]} />
          <meshStandardMaterial color="#059669" />
        </mesh>
        <gridHelper args={[3, 6, '#a8a29e', '#d6d3d1']} position={[0, -0.8, 0]} />
        <OrbitControls enablePan={false} enableZoom={false} />
      </Canvas>
      <div className="pointer-events-none absolute bottom-1.5 left-2 px-1.5 py-0.5 rounded bg-stone-900/75 text-white text-[10px]">
        Green arrow = Front (+Z) · Drag to inspect
      </div>
    </div>
  );
}

/**
 * One-time setup: drag the "➕ La Poterie" button to the bookmarks bar.
 * React 19 blocks javascript: URLs in JSX, so the href is set on the DOM node directly.
 */
function ShopButtonInstall() {
  const linkRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => {
    linkRef.current?.setAttribute('href', shopButtonHref());
  }, []);
  return (
    <div className="p-3 rounded-xl border border-stone-200 bg-stone-50 text-sm text-stone-700 space-y-2">
      <div className="font-semibold text-stone-900">Shop button (set up once per computer)</div>
      <p>
        Drag this button to your bookmarks bar. Then, on any product page (IKEA, Leroy Merlin…), click it. The
        item appears here, where you are standing.
      </p>
      <a
        ref={linkRef}
        draggable
        onClick={(e) => e.preventDefault()}
        title="Drag me to your bookmarks bar"
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-700 text-white font-semibold cursor-grab select-none"
      >
        ➕ La Poterie
      </a>
      <p className="text-[11px] text-stone-500">No bookmarks bar? Press Ctrl+Shift+B (Mac: ⌘+Shift+B) to show it.</p>
    </div>
  );
}

/** Catalog payload for an import draft (planar items never carry a 3D model). */
function draftToPayload(draft: ImportDraft): Omit<CatalogItem, 'id' | 'isStarter'> {
  return {
    name: draft.name.trim(),
    category: draft.category || 'Custom',
    store: draft.store.trim(),
    mountType: draft.mountType,
    ceilingMount: draft.mountType === 'ceiling' ? draft.ceilingMount : 'flush',
    defaultDropCm: draft.mountType === 'ceiling' && draft.ceilingMount === 'pendant' ? draft.defaultDropCm : 0,
    widthCm: draft.widthCm,
    depthCm: draft.depthCm,
    heightCm: draft.heightCm,
    priceEur: draft.priceEur,
    color: draft.color,
    shape: draft.shape,
    isPlanar: draft.isPlanar,
    imageUrl: draft.imageUrl,
    productUrl: draft.productUrl,
    modelUrl: draft.isPlanar ? '' : draft.modelUrl,
    modelRotationY: draft.modelRotationY,
  };
}

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

export function ImportModal({
  homeId,
  replacingItem,
  onReplaceItem,
  onSaveAndPlace,
  getPlacementRoomName,
  onBulkCommitted,
  initialDraft,
  onClose,
}: ImportModalProps) {
  const [tab, setTab] = useState<ImporterTab>('url');
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Path A: URL
  const [urlInput, setUrlInput] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);
  // Paste a link → model is downloaded and dropped straight into the room you're in.
  const [autoPlace, setAutoPlace] = useState(true);
  const [placementRoomName] = useState(() => getPlacementRoomName?.() ?? null);

  // Path B: Quick-Paste
  const [pasteText, setPasteText] = useState('');
  const [pasteUrl, setPasteUrl] = useState('');
  const [pasteStore, setPasteStore] = useState('');
  const [pasteImageData, setPasteImageData] = useState('');
  const [parsingPaste, setParsingPaste] = useState(false);

  // Path C: Manual .glb Upload
  const [uploadingGlb, setUploadingGlb] = useState(false);
  const [glbStats, setGlbStats] = useState<{ triangles: number; sizeBytes: number } | null>(null);

  // Path D / E: IKEA Kitchen Planner Bulk & 3D Auto-Layout
  const [bulkText, setBulkText] = useState('');
  const [parsingBulk, setParsingBulk] = useState(false);
  const [bulkItems, setBulkItems] = useState<BulkParsedItem[]>([]);
  const [bulkSelected, setBulkSelected] = useState<Record<string, boolean>>({});
  const [bulkAddToShopping, setBulkAddToShopping] = useState(true);
  const [bulkTryGlb, setBulkTryGlb] = useState(false);
  const [committingBulk, setCommittingBulk] = useState(false);
  const [kitchenLayout, setKitchenLayout] = useState<IkeaKitchenLayoutResponse | null>(null);
  const [replaceExistingKitchen, setReplaceExistingKitchen] = useState(true);

  // Shared preview draft (for Paths A, B, C)
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);

  // Size questions (fields the server could not verify). Keyed by field, value = text in the input.
  const [answers, setAnswers] = useState<Partial<Record<ImportDimField, string>>>({});
  // Shop blocked our server: point to the shop button (the user's own browser can read the page).
  const [blockedHelp, setBlockedHelp] = useState('');
  const [placing, setPlacing] = useState(false);

  // AI 3D Job state
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessage, setAiMessage] = useState('');
  const costLabel = `€${(status?.ai3dCostEur ?? 0.5).toFixed(2).replace('.', ',')}`;
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    api.importStatus().then(setStatus).catch(() => {});
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        window.clearTimeout(pollTimerRef.current);
      }
    };
  }, []);

  const pendingQuestions = draft?.checks?.questions ?? [];
  const parsedAnswer = (field: ImportDimField): number | null => {
    const n = Number(String(answers[field] ?? '').replace(',', '.'));
    return Number.isFinite(n) && n > 0 && n <= 1000 ? n : null;
  };
  const allAnswered = pendingQuestions.every((q) => parsedAnswer(q.field) !== null);

  /** Applies the user's answers to the draft (they become the confirmed sizes). */
  const draftWithAnswers = (d: ImportDraft): ImportDraft => {
    const out = { ...d };
    for (const q of d.checks?.questions ?? []) {
      const v = parsedAnswer(q.field);
      if (v !== null) out[q.field] = Math.round(v);
    }
    return out;
  };

  /**
   * Starts image-to-3D. Free if this product was made before; otherwise the server answers 402 and the
   * person must agree to the cost first (Menno 16/12). Resolves with the model URL, 'declined', or null (failed).
   */
  const runAi3d = async (d: ImportDraft): Promise<string | 'declined' | null> => {
    setAiLoading(true);
    setAiMessage('Checking for an existing 3D model…');
    try {
      const payload = {
        imageUrl: d.imageUrl,
        productUrl: d.productUrl,
        articleNumber: d.articleNumber,
        name: d.name,
        category: d.category,
        shape: d.shape,
        isPlanar: d.isPlanar,
      };
      let res;
      try {
        res = await api.startAi3d(payload);
      } catch (err) {
        if (!(err instanceof ApiError && err.payload.code === 'COST_CONFIRMATION_REQUIRED')) throw err;
        const cost = typeof err.payload.costEur === 'number' ? err.payload.costEur : (status?.ai3dCostEur ?? 0.5);
        const costText = `€${cost.toFixed(2).replace('.', ',')}`;
        setAiMessage('Waiting for your answer…');
        const ok = await confirmAction({
          title: `Make a 3D model for ${costText}?`,
          body: `No 3D model exists for "${d.name || 'this product'}". The 3D service can make one from the product photo for ${costText}. If you say no, the item appears as a simple box at the correct size.`,
          confirmLabel: `Yes, spend ${costText}`,
          cancelLabel: 'No, use a box',
          danger: false,
        });
        if (!ok) return 'declined';
        setAiMessage('Making a 3D model from the product photo (about 1 minute)…');
        res = await api.startAi3d({ ...payload, confirmCost: true });
      }
      setStatus(res.quota);
      if (res.job.status === 'succeeded' && res.job.modelUrl) return res.job.modelUrl;
      const deadline = Date.now() + 4 * 60_000;
      while (Date.now() < deadline) {
        await new Promise((r) => {
          pollTimerRef.current = window.setTimeout(r, 3000);
        });
        const poll = await api.pollAi3d(res.job.id);
        setStatus(poll.quota);
        if (poll.job.status === 'succeeded' && poll.job.modelUrl) return poll.job.modelUrl;
        if (poll.job.status === 'failed') return null;
      }
      return null;
    } catch {
      return null;
    } finally {
      setAiLoading(false);
    }
  };

  /** Final step of the link flow: get a 3D shape if possible, then place it where the camera is. */
  const finishAndPlace = async (d: ImportDraft) => {
    setPlacing(true);
    setError('');
    try {
      let final = draftWithAnswers(d);
      // The importer may open with a draft before its status has loaded (shop button).
      const st = status ?? (await api.importStatus().catch(() => null));
      const canAi3d = Boolean(st?.provider) && (st?.remainingToday ?? 0) > 0;
      if (!final.modelUrl && !final.isPlanar && final.imageUrl && canAi3d) {
        const modelUrl = await runAi3d(final);
        if (modelUrl === 'declined') setAiMessage('No 3D model. Placing a true-size box instead.');
        else if (modelUrl) final = { ...final, modelUrl };
        else setAiMessage('Could not make a 3D model. Placing a true-size box instead.');
      }
      if (replacingItem && onReplaceItem) await onReplaceItem(replacingItem, draftToPayload(final));
      else await onSaveAndPlace(draftToPayload(final), true);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not place the item');
    } finally {
      setPlacing(false);
    }
  };

  /** After a draft arrives: ask about unverified sizes, or place it right away. */
  const processDraft = async (fetched: ImportDraft) => {
    setDraft(fetched);
    const questions = fetched.checks?.questions ?? [];
    if (questions.length === 0 && autoPlace && fetched.name?.trim()) {
      await finishAndPlace(fetched);
    }
  };

  // Shop button: the draft is already here when the importer opens.
  const initialHandled = useRef(false);
  useEffect(() => {
    if (!initialDraft || initialHandled.current) return;
    initialHandled.current = true;
    setTab('url');
    setNotice(`Received from the shop: ${initialDraft.name}`);
    void processDraft(initialDraft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDraft]);

  const importLink = async (link: string) => {
    if (!link.trim()) return;
    setError('');
    setNotice('');
    setBlockedHelp('');
    setAnswers({});
    setFetchingUrl(true);
    try {
      const res = await api.importFromUrl(link.trim());
      if (res.blocked) {
        setBlockedHelp(res.message || 'This shop does not let our server read its pages.');
        setPasteUrl(res.draft.productUrl || link.trim());
        setPasteStore(res.draft.store || '');
        return;
      }
      await processDraft(res.draft as ImportDraft);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that link');
    } finally {
      setFetchingUrl(false);
    }
  };

  const handleFetchUrl = async (e: FormEvent) => {
    e.preventDefault();
    await importLink(urlInput);
  };

  /** Dropping or pasting a link starts the import straight away. */
  const linkFromText = (text: string): string | null => {
    const t = text.trim().split(/\s+/)[0] ?? '';
    return /^https?:\/\/\S+$/i.test(t) || /^s?\d{3}[.\s-]?\d{3}[.\s-]?\d{2}$/i.test(t) ? t : null;
  };
  const handleLinkDrop = (e: DragEvent<HTMLDivElement>) => {
    if (tab !== 'url' || fetchingUrl || placing) return;
    const link = linkFromText(e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain'));
    if (!link) return;
    e.preventDefault();
    setUrlInput(link);
    void importLink(link);
  };
  const handleUrlPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const link = linkFromText(e.clipboardData.getData('text'));
    if (!link || urlInput.trim()) return;
    e.preventDefault();
    setUrlInput(link);
    void importLink(link);
  };

  const handleQuickPasteParse = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setParsingPaste(true);
    try {
      const res = await api.importQuickPaste({
        text: pasteText,
        store: pasteStore,
        productUrl: pasteUrl,
        imageDataUrl: pasteImageData || undefined,
      });
      setDraft(res.draft);
      setNotice(
        res.draft.checks?.questions.length
          ? 'Please check the sizes below.'
          : 'Sizes found. Check them below, then add it to the room.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not parse product specs');
    } finally {
      setParsingPaste(false);
    }
  };

  const handleClipboardPaste = async (e: ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          try {
            const dataUrl = await fileToDataUrl(file);
            setPasteImageData(dataUrl);
            setNotice('Product screenshot pasted from clipboard!');
          } catch {
            // ignore
          }
        }
      }
    }
  };

  const handlePasteImageFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setPasteImageData(await fileToDataUrl(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read image');
    }
  };

  const handleGlbUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    setUploadingGlb(true);
    try {
      const res = await api.uploadGlb(file);
      setGlbStats({ triangles: res.triangleCount, sizeBytes: res.sizeBytes });
      setDraft({
        name: res.suggestedName,
        category: 'Custom',
        store: '',
        mountType: 'floor',
        ceilingMount: 'flush',
        defaultDropCm: 0,
        widthCm: res.suggestedDimensionsCm.widthCm,
        depthCm: res.suggestedDimensionsCm.depthCm,
        heightCm: res.suggestedDimensionsCm.heightCm,
        priceEur: 0,
        color: '#c9b8a3',
        shape: 'box',
        isPlanar: false,
        imageUrl: '',
        productUrl: '',
        modelUrl: res.modelUrl,
        modelRotationY: 0,
        source: 'glb-upload',
      });
      setNotice(
        `Sanitized .glb ready (${res.triangleCount.toLocaleString()} tris, ${(res.sizeBytes / 1024).toFixed(0)} KB).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload .glb');
    } finally {
      setUploadingGlb(false);
      e.target.value = '';
    }
  };

  const handleParseBulkText = async () => {
    if (!bulkText.trim()) return;
    setError('');
    setNotice('');
    setParsingBulk(true);
    try {
      const res = await api.parseIkeaBulkText(bulkText);
      setBulkItems(res.items);
      const sel: Record<string, boolean> = {};
      for (const it of res.items) sel[it.articleNumber] = true;
      setBulkSelected(sel);
      if (res.items.length === 0) {
        setNotice('No IKEA 8-digit article numbers (e.g. 102.638.50) found in text.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not parse IKEA article list');
    } finally {
      setParsingBulk(false);
    }
  };

  const handleParseBulkPdf = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    setParsingBulk(true);
    try {
      const res = await api.parseIkeaBulkPdf(file);
      setBulkItems(res.items);
      const sel: Record<string, boolean> = {};
      for (const it of res.items) sel[it.articleNumber] = true;
      setBulkSelected(sel);
      setNotice(`Extracted ${res.articleCount} IKEA articles (${res.totalUnits} units, €${res.totalEur.toFixed(0)}) from PDF.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not extract IKEA articles from PDF');
    } finally {
      setParsingBulk(false);
      e.target.value = '';
    }
  };

  const selectedBulkItems = useMemo(
    () => bulkItems.filter((it) => bulkSelected[it.articleNumber] !== false),
    [bulkItems, bulkSelected]
  );

  const selectedBulkTotal = useMemo(
    () => selectedBulkItems.reduce((sum, it) => sum + it.unitPriceEur * it.quantity, 0),
    [selectedBulkItems]
  );

  const handleCommitBulk = async () => {
    if (selectedBulkItems.length === 0) return;
    setError('');
    setCommittingBulk(true);
    try {
      const res = await api.commitIkeaBulk({
        homeId,
        items: selectedBulkItems,
        addToShoppingList: bulkAddToShopping,
        roomId: homeId === 9 ? 'piece-de-vie' : 'cuisine',
        roomName: homeId === 9 ? 'Pièce de vie' : 'Cuisine',
        tryFetchGlb: bulkTryGlb,
      });
      onBulkCommitted(res.catalogCreated, res.placedCreated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk import failed');
    } finally {
      setCommittingBulk(false);
    }
  };

  const handleAutoLayoutFromFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    setParsingBulk(true);
    try {
      const layout = await api.importIkeaKitchenLayout({ homeId, file });
      setKitchenLayout(layout);
      setBulkItems([]);
      setNotice(
        `3D Kitchen ready (${layout.source === 'planner-json' ? 'exact Planner JSON coords' : 'auto-snapped to House ' + homeId + ' kitchen walls'}): ${layout.placedCount} cabinets in 3D, ${layout.hardwareCount} hardware parts.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build 3D kitchen layout from file');
    } finally {
      setParsingBulk(false);
      e.target.value = '';
    }
  };

  const handleAutoLayoutFromText = async () => {
    if (!bulkText.trim() && selectedBulkItems.length === 0) return;
    setError('');
    setNotice('');
    setParsingBulk(true);
    try {
      const layout = await api.importIkeaKitchenLayout({
        homeId,
        text: bulkText.trim() || undefined,
        bulkItems: selectedBulkItems.length > 0 ? selectedBulkItems : undefined,
      });
      setKitchenLayout(layout);
      setNotice(
        `3D Kitchen ready: ${layout.placedCount} units positioned in House ${homeId} ${layout.roomName} (€${Math.round(layout.totalEur).toLocaleString('fr-FR')}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build 3D kitchen layout');
    } finally {
      setParsingBulk(false);
    }
  };

  const transformPreviewLayout = (opts: { rotate90?: boolean; flipX?: boolean; flipZ?: boolean }) => {
    setKitchenLayout((prev) => {
      if (!prev) return prev;
      const placed = prev.units.filter((u) => u.placeIn3d);
      if (placed.length === 0) return prev;
      const cx = placed.reduce((s, u) => s + u.x, 0) / placed.length;
      const cz = placed.reduce((s, u) => s + u.z, 0) / placed.length;
      const [rx0, rz0, rx1, rz1] = prev.roomBounds;
      const units: PlannedKitchenUnitDto[] = prev.units.map((u) => {
        if (!u.placeIn3d) return u;
        let lx = u.x - cx;
        let lz = u.z - cz;
        let rotY = u.rotationY;
        if (opts.flipX) {
          lx = -lx;
          rotY = -rotY;
        }
        if (opts.flipZ) {
          lz = -lz;
          rotY = Math.PI - rotY;
        }
        if (opts.rotate90) {
          const nx = -lz;
          const nz = lx;
          lx = nx;
          lz = nz;
          rotY -= Math.PI / 2;
        }
        const wM = u.widthCm / 100;
        const dM = u.depthCm / 100;
        const hx = (Math.abs(wM * Math.cos(rotY)) + Math.abs(dM * Math.sin(rotY))) / 2;
        const hz = (Math.abs(wM * Math.sin(rotY)) + Math.abs(dM * Math.cos(rotY))) / 2;
        const x = Math.max(rx0 + hx + 0.04, Math.min(rx1 - hx - 0.04, cx + lx));
        const z = Math.max(rz0 + hz + 0.04, Math.min(rz1 - hz - 0.04, cz + lz));
        return { ...u, x: Number(x.toFixed(3)), z: Number(z.toFixed(3)), rotationY: Number(rotY.toFixed(4)) };
      });
      return { ...prev, units };
    });
  };

  const handleCommitKitchenLayout = async () => {
    if (!kitchenLayout || kitchenLayout.units.length === 0) return;
    setError('');
    setCommittingBulk(true);
    try {
      const res = await api.commitIkeaKitchenLayout({
        homeId,
        units: kitchenLayout.units,
        replaceExistingKitchen,
        tryFetchGlb: bulkTryGlb,
      });
      onBulkCommitted(res.catalogCreated, res.placedCreated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not place IKEA 3D kitchen');
    } finally {
      setCommittingBulk(false);
    }
  };

  const handleGenerateAi3d = async () => {
    if (!draft || draft.isPlanar || !draft.imageUrl) return;
    setError('');
    const modelUrl = await runAi3d(draft);
    if (modelUrl === 'declined') {
      setAiMessage('');
      return;
    }
    if (modelUrl) {
      setDraft((prev) => (prev ? { ...prev, modelUrl } : prev));
      setAiMessage('3D model ready. Use "Rotate Front 90°" if it faces the wrong way.');
    } else {
      setAiMessage('');
      setError('Could not make a 3D model from this photo.');
    }
  };

  const handleSaveDraft = async (placeImmediately: boolean) => {
    if (!draft || !draft.name.trim() || !allAnswered) return;
    setSavingDraft(true);
    setError('');
    try {
      const payload = draftToPayload(draftWithAnswers(draft));
      if (replacingItem && onReplaceItem && placeImmediately) {
        await onReplaceItem(replacingItem, payload);
      } else {
        await onSaveAndPlace(payload, placeImmediately);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save imported item');
    } finally {
      setSavingDraft(false);
    }
  };

  const rotDeg = Math.round(((draft?.modelRotationY ?? 0) * 180) / Math.PI) % 360;

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-950/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      onPaste={tab === 'quick-paste' ? handleClipboardPaste : undefined}
      onDragOver={(e) => {
        if (tab === 'url') e.preventDefault();
      }}
      onDrop={handleLinkDrop}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-stone-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {replacingItem && (
          <div className="px-4 py-2 bg-emerald-50 border-b border-emerald-200 text-emerald-900 text-xs flex items-center gap-2">
            <Globe className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
            <span>
              Replacing <strong>{replacingItem.name}</strong> in House {homeId}
              {replacingItem.roomName ? ` (${replacingItem.roomName})` : ''} — paste any product URL below to swap it in the exact same spot.
            </span>
          </div>
        )}
        {/* Header */}
        <div className="px-4 py-3 border-b border-stone-200 flex items-center justify-between bg-stone-50">
          <div>
            <h2 className="text-sm font-semibold text-stone-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-700" />
              Smart Furniture Importer · House {homeId}
            </h2>
            <p className="text-[11px] text-stone-500">
              IKEA official .glb, Quick-Paste for French stores, .glb upload, Kitchen Planner bulk & AI 3D
            </p>
          </div>
          <div className="flex items-center gap-2">
            {status && (
              <span
                className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-stone-200/80 text-stone-700"
                title="Global daily AI Image-to-3D spend cap across all family accounts"
              >
                AI 3D: {status.remainingToday}/{status.dailyCap} left today
              </span>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-200/70 cursor-pointer"
              aria-label="Close importer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-4 pt-3 pb-2 border-b border-stone-100 grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-xs">
          {[
            { id: 'url' as const, label: 'Paste URL', icon: Globe },
            { id: 'quick-paste' as const, label: 'Quick-Paste', icon: ClipboardPaste },
            { id: 'glb' as const, label: 'Upload .glb', icon: Box },
            { id: 'ikea-bulk' as const, label: 'IKEA Kitchen', icon: FileSpreadsheet },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setError('');
              }}
              className={`py-2 px-2.5 rounded-xl font-medium flex items-center justify-center gap-1.5 cursor-pointer transition ${
                tab === id
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {error && (
            <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{notice}</span>
            </div>
          )}

          {/* TAB 1: URL */}
          {tab === 'url' && (
            <form onSubmit={handleFetchUrl} className="space-y-2.5">
              <label className="block space-y-1">
                <span className="font-medium text-stone-700 text-sm">Paste or drop a product link from any shop</span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="url"
                    autoFocus
                    required
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onPaste={handleUrlPaste}
                    disabled={fetchingUrl || placing}
                    placeholder="https://www.ikea.com/fr/fr/p/…"
                    className="flex-1 px-3 py-2.5 text-sm border border-stone-300 rounded-xl focus:outline-none focus:border-emerald-600"
                  />
                  <button
                    type="submit"
                    disabled={fetchingUrl || placing}
                    className="px-4 py-2.5 text-sm rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    {fetchingUrl ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                    Add
                  </button>
                </div>
              </label>
              {!replacingItem && (
                <label className="flex items-center gap-2 text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoPlace}
                    onChange={(e) => setAutoPlace(e.target.checked)}
                    className="accent-emerald-700"
                  />
                  <span>
                    {placementRoomName ? (
                      <>Auto-place the 3D model in <strong>{placementRoomName}</strong> (House {homeId})</>
                    ) : (
                      <>Auto-place the 3D model in House {homeId} (walk into one of its rooms to choose the spot)</>
                    )}
                  </span>
                </label>
              )}
              {(fetchingUrl || placing) && (
                <p className="text-sm text-stone-700 flex items-center gap-2" role="status" aria-live="polite">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
                  {placing ? aiMessage || 'Placing it in the room…' : 'Reading the product page and checking the sizes…'}
                </p>
              )}
              {!fetchingUrl && !placing && (
                <p className="text-[11px] text-stone-500">
                  We read the sizes from the page and check them twice. If a size is not clear, we ask you.
                </p>
              )}
              {blockedHelp && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-stone-800 text-sm space-y-1.5" role="alert">
                  <p>{blockedHelp}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setBlockedHelp('');
                      setTab('quick-paste');
                    }}
                    className="text-emerald-800 underline cursor-pointer"
                  >
                    Or copy the product text instead
                  </button>
                </div>
              )}
              <ShopButtonInstall />
            </form>
          )}

          {/* TAB 2: QUICK-PASTE */}
          {tab === 'quick-paste' && (
            <form onSubmit={handleQuickPasteParse} className="space-y-3">
              <label className="block space-y-1">
                <span className="font-medium text-stone-700">
                  Paste Product Title, Dimensions &amp; Price (works on 100% of bot-blocked sites)
                </span>
                <textarea
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={`Canapé 3 places lin beige - Maisons du Monde\nLargeur: 215 cm · Profondeur: 94 cm · Hauteur: 82 cm\n899,00 €`}
                  className="w-full px-3 py-2 border border-stone-200 rounded-xl focus:outline-none focus:border-emerald-600"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="font-medium text-stone-700">Product URL (optional)</span>
                  <input
                    type="url"
                    value={pasteUrl}
                    onChange={(e) => setPasteUrl(e.target.value)}
                    placeholder="https://www.maisonsdumonde.com/..."
                    className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-stone-700">Store / Brand</span>
                  <input
                    type="text"
                    value={pasteStore}
                    onChange={(e) => setPasteStore(e.target.value)}
                    placeholder="Maisons du Monde, Leroy Merlin…"
                    className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg"
                  />
                </label>
              </div>

              <div className="flex items-center gap-3">
                <label className="flex-1 flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-dashed border-stone-300 bg-stone-50 hover:bg-stone-100 text-stone-700 cursor-pointer">
                  <ImageIcon className="w-4 h-4 text-emerald-700" />
                  <span>{pasteImageData ? 'Replace Product Photo' : 'Upload or Ctrl+V Paste Product Photo'}</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePasteImageFile} className="hidden" />
                </label>
                {pasteImageData && (
                  <img
                    src={pasteImageData}
                    alt="Pasted preview"
                    className="w-14 h-14 rounded-lg object-cover border border-stone-200 shrink-0"
                  />
                )}
              </div>

              <button
                type="submit"
                disabled={parsingPaste || !pasteText.trim()}
                className="w-full py-2 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {parsingPaste ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ClipboardPaste className="w-3.5 h-3.5" />}
                Parse Specs &amp; Preview
              </button>
            </form>
          )}

          {/* TAB 3: MANUAL .GLB UPLOAD */}
          {tab === 'glb' && (
            <div className="space-y-3">
              <label className="flex flex-col items-center justify-center gap-2 p-6 rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 hover:bg-emerald-50/40 hover:border-emerald-400 transition cursor-pointer">
                {uploadingGlb ? (
                  <Loader2 className="w-7 h-7 text-emerald-700 animate-spin" />
                ) : (
                  <Upload className="w-7 h-7 text-emerald-700" />
                )}
                <span className="font-semibold text-stone-800">
                  {uploadingGlb ? 'Streaming & sanitizing .glb via gltf-transform…' : 'Drop or select a .glb 3D model (max 25 MB raw)'}
                </span>
                <span className="text-[11px] text-stone-500 text-center">
                  Streams directly to persistent storage, strips external URIs, caps ≤50k triangles, and downscales textures ≤1024px for iPhone/iPad WebGL.
                </span>
                <input
                  type="file"
                  accept=".glb,model/gltf-binary"
                  onChange={handleGlbUpload}
                  disabled={uploadingGlb}
                  className="hidden"
                />
              </label>
              {glbStats && (
                <div className="text-[11px] text-stone-600 flex items-center justify-between px-2">
                  <span>Sanitized geometry: <strong>{glbStats.triangles.toLocaleString()} tris</strong></span>
                  <span>Optimized size: <strong>{(glbStats.sizeBytes / 1024).toFixed(0)} KB</strong></span>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: IKEA KITCHEN PLANNER 3D AUTO-LAYOUT & BULK IMPORT */}
          {tab === 'ikea-bulk' && (
            <div className="space-y-3">
              <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-950">
                <strong>IKEA 3D Kitchen Auto-Layout:</strong> Upload your{' '}
                <strong>IKEA Kitchen Planner PDF</strong> or <strong>Planner JSON</strong> (or paste article lines below).
                Cabinets, appliances &amp; islands auto-snap along <strong>House {homeId}&apos;s</strong> real kitchen walls,
                while hinges/rails/legs stay cleanly in your Shopping List &amp; Budget.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <label className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-dashed border-emerald-500 bg-emerald-50/80 hover:bg-emerald-100/70 text-emerald-950 font-semibold text-xs cursor-pointer">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="truncate">{parsingBulk ? 'Building 3D…' : 'Auto-Layout PDF / JSON'}</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf,application/json,.json"
                    onChange={handleAutoLayoutFromFile}
                    disabled={parsingBulk}
                    className="hidden"
                  />
                </label>

                <button
                  type="button"
                  onClick={handleAutoLayoutFromText}
                  disabled={parsingBulk || (!bulkText.trim() && selectedBulkItems.length === 0)}
                  className="px-3 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {parsingBulk ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Box className="w-3.5 h-3.5" />}
                  Auto-Layout Pasted
                </button>

                <label className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 font-medium text-xs cursor-pointer">
                  <FileUp className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                  <span className="truncate">List-Only PDF</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={handleParseBulkPdf}
                    disabled={parsingBulk}
                    className="hidden"
                  />
                </label>
              </div>

              <textarea
                rows={4}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={`Paste IKEA Kitchen Planner JSON, or IKEA article lines:\n102.638.50 METOD Élément bas 60x60x80 cm 3 x 45,00 €\n502.055.34 METOD Élément mural 60x37x80 cm 2 x 38,00 €\n902.135.65 METOD Colonne four/micro-ondes 60x60x200 cm 1 x 115,00 €\n702.655.01 EKBACKEN Îlot / Plan de travail 180x90 cm 1 x 189,00 €`}
                className="w-full px-3 py-2 border border-stone-200 rounded-xl font-mono text-[11px] focus:outline-none focus:border-emerald-600"
              />

              {/* Live 2D Top-Down SVG Kitchen Auto-Layout Preview */}
              {kitchenLayout && (
                <div className="space-y-2.5 p-3 rounded-xl border border-emerald-200 bg-white shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div>
                      <span className="font-semibold text-stone-900">
                        House {kitchenLayout.homeId} — {kitchenLayout.roomName}
                      </span>{' '}
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-medium text-[10px]">
                        {kitchenLayout.source === 'planner-json' ? 'Exact Planner JSON' : 'Wall-Snapped 3D Layout'}
                      </span>
                      <div className="text-stone-500 mt-0.5">
                        <strong>{kitchenLayout.placedCount}</strong> units in 3D ·{' '}
                        <strong>{kitchenLayout.hardwareCount}</strong> hardware parts in list · €
                        {Math.round(kitchenLayout.totalEur).toLocaleString('fr-FR')}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => transformPreviewLayout({ rotate90: true })}
                        className="px-2 py-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 font-medium flex items-center gap-1 cursor-pointer"
                        title="Rotate kitchen layout 90°"
                      >
                        <RotateCw className="w-3 h-3" /> 90°
                      </button>
                      <button
                        type="button"
                        onClick={() => transformPreviewLayout({ flipX: true })}
                        className="px-2 py-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 font-medium cursor-pointer"
                        title="Mirror left/right"
                      >
                        Flip X
                      </button>
                      <button
                        type="button"
                        onClick={() => transformPreviewLayout({ flipZ: true })}
                        className="px-2 py-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 font-medium cursor-pointer"
                        title="Mirror front/back"
                      >
                        Flip Z
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (await confirmAction({ title: 'Clear this kitchen preview?', body: 'Nothing is placed yet. You can import the kitchen again.', confirmLabel: 'Clear' })) setKitchenLayout(null);
                        }}
                        className="p-1 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Clear preview"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {(() => {
                    const [rx0, rz0, rx1, rz1] = kitchenLayout.roomBounds;
                    const rw = Math.max(1, rx1 - rx0);
                    const rd = Math.max(1, rz1 - rz0);
                    const pad = 0.25;
                    const fillByKind: Record<string, string> = {
                      tall: '#475569',
                      base: '#d97706',
                      appliance: '#0284c7',
                      wall: '#38bdf8',
                      island: '#059669',
                      stool: '#a16207',
                    };
                    return (
                      <div className="rounded-lg border border-stone-200 bg-stone-50 p-2">
                        <svg
                          viewBox={`${rx0 - pad} ${rz0 - pad} ${rw + pad * 2} ${rd + pad * 2}`}
                          className="w-full h-44"
                        >
                          <rect
                            x={rx0}
                            y={rz0}
                            width={rw}
                            height={rd}
                            fill="#f8f6f1"
                            stroke="#78716c"
                            strokeWidth={0.08}
                          />
                          {kitchenLayout.units
                            .filter((u) => u.placeIn3d)
                            .map((u) => {
                              const w = u.widthCm / 100;
                              const d = u.depthCm / 100;
                              const deg = (-u.rotationY * 180) / Math.PI;
                              const isWall = u.kind === 'wall';
                              return (
                                <g key={u.tempId} transform={`translate(${u.x} ${u.z}) rotate(${deg})`}>
                                  <rect
                                    x={-w / 2}
                                    y={-d / 2}
                                    width={w}
                                    height={d}
                                    fill={fillByKind[u.kind] ?? '#78716c'}
                                    fillOpacity={isWall ? 0.35 : 0.85}
                                    stroke={isWall ? '#0284c7' : '#1c1917'}
                                    strokeDasharray={isWall ? '0.1 0.06' : undefined}
                                    strokeWidth={0.03}
                                    rx={0.03}
                                  >
                                    <title>{`${u.name} (${u.widthCm}×${u.depthCm}×${u.heightCm} cm)`}</title>
                                  </rect>
                                </g>
                              );
                            })}
                        </svg>
                        <div className="flex flex-wrap items-center gap-3 text-[10px] text-stone-600 mt-1 justify-center">
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-slate-600 inline-block" /> Tall</span>
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-amber-600 inline-block" /> Base</span>
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-sky-600 inline-block" /> Appliance</span>
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-sky-300 border border-sky-600 inline-block" /> Wall</span>
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" /> Island</span>
                        </div>
                      </div>
                    );
                  })()}

                  {kitchenLayout.warnings.length > 0 && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      {kitchenLayout.warnings.join(' ')}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-stone-700">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={replaceExistingKitchen}
                        onChange={(e) => setReplaceExistingKitchen(e.target.checked)}
                        className="accent-emerald-700"
                      />
                      Replace existing unlocked kitchen units in House {homeId}
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkTryGlb}
                        onChange={(e) => setBulkTryGlb(e.target.checked)}
                        className="accent-emerald-700"
                      />
                      Fetch official IKEA 3D .glb models (slower)
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={committingBulk || kitchenLayout.placedCount === 0}
                    onClick={handleCommitKitchenLayout}
                    className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {committingBulk ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    Place {kitchenLayout.placedCount} IKEA Kitchen Units in 3D (€{Math.round(kitchenLayout.totalEur).toLocaleString('fr-FR')})
                  </button>
                </div>
              )}

              {bulkItems.length > 0 && !kitchenLayout && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] text-stone-600">
                    <span>
                      Found <strong>{bulkItems.length}</strong> articles · Selected:{' '}
                      <strong>{selectedBulkItems.length}</strong> (€{Math.round(selectedBulkTotal).toLocaleString('fr-FR')})
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        if (await confirmAction({ title: `Clear ${bulkItems.length} found articles?`, body: 'Nothing is placed yet. You can import the list again.', confirmLabel: 'Clear' })) setBulkItems([]);
                      }}
                      className="text-red-600 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Clear
                    </button>
                  </div>

                  <div className="max-h-52 overflow-y-auto border border-stone-200 rounded-xl divide-y divide-stone-100">
                    {bulkItems.map((it, idx) => (
                      <div key={it.articleNumber} className="px-2.5 py-2 flex items-center gap-2 text-[11px]">
                        <input
                          type="checkbox"
                          checked={bulkSelected[it.articleNumber] !== false}
                          onChange={(e) =>
                            setBulkSelected((prev) => ({ ...prev, [it.articleNumber]: e.target.checked }))
                          }
                          className="accent-emerald-700"
                        />
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 shrink-0">
                          {it.articleNumber}
                        </span>
                        <span className="flex-1 truncate font-medium text-stone-800">{it.name}</span>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={it.quantity}
                          onChange={(e) => {
                            const val = Math.max(1, Number(e.target.value) || 1);
                            setBulkItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, quantity: val } : row))
                            );
                          }}
                          className="w-12 px-1.5 py-0.5 border border-stone-200 rounded text-center"
                          title="Quantity"
                        />
                        <span className="w-16 text-right font-semibold text-stone-700">
                          €{Math.round(it.unitPriceEur * it.quantity)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-stone-700">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkAddToShopping}
                        onChange={(e) => setBulkAddToShopping(e.target.checked)}
                        className="accent-emerald-700"
                      />
                      Add to House {homeId} Kitchen &amp; Shopping List
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bulkTryGlb}
                        onChange={(e) => setBulkTryGlb(e.target.checked)}
                        className="accent-emerald-700"
                      />
                      Try fetching official IKEA .glb models (slower)
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={parsingBulk || selectedBulkItems.length === 0}
                      onClick={handleAutoLayoutFromText}
                      className="py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      Preview 3D Wall-Snap Layout
                    </button>
                    <button
                      type="button"
                      disabled={committingBulk || selectedBulkItems.length === 0}
                      onClick={handleCommitBulk}
                      className="py-2.5 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {committingBulk ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                      Import List Only (€{Math.round(selectedBulkTotal).toLocaleString('fr-FR')})
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SIZE QUESTIONS: only for sizes the server could not verify */}
          {tab !== 'ikea-bulk' && draft && pendingQuestions.length > 0 && (
            <div className="p-4 rounded-2xl border-2 border-amber-300 bg-amber-50 space-y-3 text-sm" role="group" aria-label="Check the size">
              <div className="flex items-center gap-3">
                {draft.imageUrl && (
                  <img src={draft.imageUrl} alt="" className="w-14 h-14 rounded-lg object-cover border border-amber-200 shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="font-semibold text-stone-900 truncate">{draft.name}</div>
                  <div className="text-stone-700">
                    {pendingQuestions.length === 1
                      ? 'We are not sure about one size.'
                      : 'We are not sure about some sizes.'}{' '}
                    Tap the right one, or type it.{' '}
                    {draft.productUrl && (
                      <a href={draft.productUrl} target="_blank" rel="noreferrer noopener" className="underline text-emerald-800">
                        Open the product page
                      </a>
                    )}
                  </div>
                </div>
              </div>
              {pendingQuestions.map((q) => (
                <div key={q.field} className="space-y-1.5">
                  <label htmlFor={`ask-${q.field}`} className="block font-medium text-stone-900">
                    {q.prompt}
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {q.options.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setAnswers((a) => ({ ...a, [q.field]: String(opt) }))}
                        className={`px-3 py-1.5 rounded-xl border font-semibold cursor-pointer ${
                          parsedAnswer(q.field) === opt
                            ? 'bg-emerald-700 border-emerald-700 text-white'
                            : 'bg-white border-stone-300 text-stone-800 hover:border-emerald-600'
                        }`}
                      >
                        {opt} cm
                      </button>
                    ))}
                    <span className="flex items-center gap-1.5">
                      <input
                        id={`ask-${q.field}`}
                        type="number"
                        inputMode="decimal"
                        min={1}
                        max={1000}
                        placeholder={q.options.length ? 'Other' : 'Size'}
                        value={answers[q.field] ?? ''}
                        onChange={(e) => setAnswers((a) => ({ ...a, [q.field]: e.target.value }))}
                        className="w-24 px-2.5 py-1.5 border border-stone-300 rounded-xl bg-white"
                      />
                      <span className="text-stone-700">cm</span>
                    </span>
                  </div>
                </div>
              ))}
              <button
                type="button"
                disabled={!allAnswered || placing || !draft.name.trim()}
                onClick={() => finishAndPlace(draft)}
                className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                {placing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                {placing
                  ? aiMessage || 'Placing…'
                  : replacingItem
                    ? 'Replace in the room'
                    : 'Add to room'}
              </button>
            </div>
          )}

          {/* SHARED IMPORT DRAFT PREVIEW & CALIBRATION (Paths A, B, C) */}
          {tab !== 'ikea-bulk' && draft && (
            <div className="border-t border-stone-200 pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                  Import Preview &amp; 3D Calibration
                </h3>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 font-medium">
                  Source: {draft.source}
                </span>
              </div>

              {/* 3D Mini-Preview + 1-click Rotate Front 90° */}
              {draft.modelUrl && !draft.isPlanar && (
                <div className="space-y-2">
                  <GlbMiniPreview modelUrl={draft.modelUrl} modelRotationY={draft.modelRotationY} />
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-emerald-800 font-medium flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Sanitized 3D .glb attached (front offset: {rotDeg}°)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) =>
                          prev
                            ? { ...prev, modelRotationY: (prev.modelRotationY + Math.PI / 2) % (Math.PI * 2) }
                            : prev
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      Rotate Front 90°
                    </button>
                  </div>
                </div>
              )}

              {/* Planar Item Notice OR AI 3D Trigger */}
              {draft.isPlanar ? (
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-[11px]">
                  <strong>Planar item ({draft.shape}):</strong> Renders as a crisp procedural textured frame/plane (€0) — never sent to AI 3D.
                </div>
              ) : (
                !draft.modelUrl && (
                  <div className="p-3 rounded-xl bg-stone-50 border border-stone-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {draft.imageUrl && (
                        <img
                          src={draft.imageUrl}
                          alt={draft.name}
                          className="w-12 h-12 rounded-lg object-cover border border-stone-200 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-stone-800">True-to-size textured placeholder ready</div>
                        <div className="text-[11px] text-stone-500">
                          {aiMessage ||
                            (draft.imageUrl
                              ? `Optional: make a real 3D model from the product photo. Costs ${costLabel} (free if it was made before). You confirm first.`
                              : 'Add a product photo to enable optional AI Image-to-3D.')}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={
                        aiLoading ||
                        !draft.imageUrl ||
                        (status !== null && (status.remainingToday <= 0 || !status.provider))
                      }
                      onClick={handleGenerateAi3d}
                      title={
                        !draft.imageUrl
                          ? 'Upload or paste a product image first'
                          : status && !status.provider
                            ? 'AI 3D is not configured yet (Super Admin → Settings → AI & API Keys)'
                            : status && status.remainingToday <= 0
                              ? `Daily global AI 3D limit reached (${status.dailyCap}/day)`
                              : `Make a 3D model from the product photo (~30-60 s). Costs ${costLabel}; you confirm first.`
                      }
                      className="px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white font-semibold text-[11px] flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      Make 3D model · {costLabel}
                    </button>
                  </div>
                )
              )}

              {/* Editable Draft Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="font-medium text-stone-700">Name</span>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-stone-700">Store / Brand</span>
                  <input
                    type="text"
                    value={draft.store}
                    onChange={(e) => setDraft({ ...draft, store: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-stone-200 rounded-lg"
                  />
                </label>
              </div>

              <div className="grid grid-cols-4 gap-2">
                <label className="block space-y-1">
                  <span className="font-medium text-stone-700">W (cm)</span>
                  <input
                    type="number"
                    min={5}
                    max={1000}
                    value={draft.widthCm}
                    onChange={(e) => setDraft({ ...draft, widthCm: Number(e.target.value) })}
                    className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-stone-700">D (cm)</span>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={draft.depthCm}
                    onChange={(e) => setDraft({ ...draft, depthCm: Number(e.target.value) })}
                    className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-stone-700">H (cm)</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={draft.heightCm}
                    onChange={(e) => setDraft({ ...draft, heightCm: Number(e.target.value) })}
                    className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-stone-700">Price (€)</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={draft.priceEur}
                    onChange={(e) => setDraft({ ...draft, priceEur: Number(e.target.value) })}
                    className="w-full px-2 py-1.5 border border-stone-200 rounded-lg"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 items-center">
                <label className="block space-y-1">
                  <span className="font-medium text-stone-700">Mount</span>
                  <select
                    value={draft.mountType}
                    onChange={(e) => setDraft({ ...draft, mountType: e.target.value as MountType })}
                    className="w-full px-2 py-1.5 border border-stone-200 rounded-lg bg-white"
                  >
                    <option value="floor">Floor</option>
                    <option value="wall">Wall</option>
                    <option value="ceiling">Ceiling</option>
                  </select>
                </label>

                {draft.mountType === 'ceiling' ? (
                  <label className="block space-y-1">
                    <span className="font-medium text-stone-700">Ceiling Style</span>
                    <select
                      value={draft.ceilingMount}
                      onChange={(e) => setDraft({ ...draft, ceilingMount: e.target.value as CeilingMount })}
                      className="w-full px-2 py-1.5 border border-stone-200 rounded-lg bg-white"
                    >
                      <option value="pendant">Pendant</option>
                      <option value="flush">Flush</option>
                    </select>
                  </label>
                ) : (
                  <label className="flex items-center gap-2 pt-5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.isPlanar}
                      onChange={(e) => setDraft({ ...draft, isPlanar: e.target.checked })}
                      className="accent-emerald-700"
                    />
                    <span className="text-stone-700">Planar art/rug</span>
                  </label>
                )}

                <div className="flex items-center justify-end gap-2 pt-4 sm:col-span-1 col-span-2">
                  <button
                    type="button"
                    disabled={savingDraft || !allAnswered}
                    onClick={() => handleSaveDraft(false)}
                    className="px-3 py-1.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-800 font-medium cursor-pointer"
                  >
                    Save to Catalog
                  </button>
                  <button
                    type="button"
                    disabled={savingDraft || !allAnswered}
                    onClick={() => handleSaveDraft(true)}
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-semibold cursor-pointer"
                  >
                    {savingDraft
                      ? 'Saving…'
                      : replacingItem
                        ? `Replace in House ${homeId}`
                        : `Place in House ${homeId}`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
