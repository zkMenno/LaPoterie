import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  Bookmark,
  Compass,
  Eye,
  Flower2,
  Gamepad2,
  Gauge,
  Footprints,
  HelpCircle,
  Home,
  Menu,
  Layers,
  LogIn,
  LogOut,
  MapPin,
  Paintbrush,
  Printer,

  Palette,
  Plug,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Sun,
  Trees,
  X,
  Users,
  Zap,
} from 'lucide-react';
import { api, type GardenCatalogItem, type GardenItem } from './api';
import { confirmAction } from './components/ConfirmDialog';
import { isTableExtended } from './lib/tableExtension';
import { isExteriorRoom, type FinishSurface, type RoomFinishRecord } from './lib/finishCatalog';
import type { AccountTab } from './components/AccountSettingsModal';
import { BookmarksPanel, sunStateFromBookmark } from './components/BookmarksPanel';
import { SunControls, computeSunVector, type SunState } from './components/SunControls';
import { DroneTimeline } from './components/DroneTimeline';
import { CompassRose } from './components/CompassRose';
import { NavControlPad } from './components/NavControlPad';
import { NavigationHelpModal } from './components/NavigationHelpModal';
import { HouseWelcomeModal } from './components/HouseWelcomeModal';
import { BootProgress } from './components/BootProgress';
import { Scene3D, sampleTerrainY, type FocusTarget, type PlanLabelMode } from './components/Scene3D';
import { WalkMinimap, type WalkerPose } from './components/WalkMinimap';
import {
  DEFAULT_WALK_FOV_DEG,
  VirtualThumbstick,
  WALK_FOV_PRESETS,
  WALK_SPEED_PRESETS,
  WalkthroughHud,
  type JoystickInput,
  type NearbyDoorPrompt,
} from './components/WalkthroughHud';
import type { InteriorLightMode } from './components/InteriorLights';
import {
  attachNavKeyboardListeners,
  navCodeForEvent,
  requestDoorInteract,
  setSprintToggle,
} from './lib/navInput';
import { MOVE_KEY_DIR, screenNudgeToHouseLocal } from './lib/itemNudge';
import { getFixtureState, setFixtureEditMode, useFixtureState } from './lib/wallFixtures';
import { FixtureEditCard } from './components/DesignStudio/FixtureEditCard';
import {
  buildHouseCollisionMap,
  getHouseFrontDoorPoints,
  type HouseCollisionMap,
} from './lib/wallCollision';
import { useDesignStudio } from './components/DesignStudio/useDesignStudio';
import { getImportPlacementPoint } from './components/DesignStudio/snapping';
import { IMPORT_CHANNEL, describeImportSpot, type ImportSpot } from './lib/importBridge';

const LoginModal = lazy(() => import('./components/LoginModal').then((m) => ({ default: m.LoginModal })));
const ForcePasswordChangeModal = lazy(() =>
  import('./components/ForcePasswordChangeModal').then((m) => ({ default: m.ForcePasswordChangeModal }))
);
const GraphicsQualityModal = lazy(() =>
  import('./components/GraphicsQualityModal').then((m) => ({ default: m.GraphicsQualityModal }))
);
const AccountSettingsModal = lazy(() =>
  import('./components/AccountSettingsModal').then((m) => ({ default: m.AccountSettingsModal }))
);
const EditorsModal = lazy(() => import('./components/EditorsModal').then((m) => ({ default: m.EditorsModal })));
const SplatPanel = lazy(() => import('./components/SplatPanel').then((m) => ({ default: m.SplatPanel })));
const FinishStudioPanel = lazy(() =>
  import('./components/FinishStudioPanel').then((m) => ({ default: m.FinishStudioPanel }))
);
const GardenStudioPanel = lazy(() =>
  import('./components/GardenStudioPanel').then((m) => ({ default: m.GardenStudioPanel }))
);
const CatalogDrawer = lazy(() =>
  import('./components/DesignStudio/CatalogDrawer').then((m) => ({ default: m.CatalogDrawer }))
);
const DesignToolbar = lazy(() =>
  import('./components/DesignStudio/DesignToolbar').then((m) => ({ default: m.DesignToolbar }))
);
const ImportModal = lazy(() =>
  import('./components/DesignStudio/ImportModal').then((m) => ({ default: m.ImportModal }))
);
const ItemInfoCard = lazy(() =>
  import('./components/DesignStudio/ItemInfoCard').then((m) => ({ default: m.ItemInfoCard }))
);
const ShoppingListModal = lazy(() =>
  import('./components/DesignStudio/ShoppingListModal').then((m) => ({ default: m.ShoppingListModal }))
);
const ScenariosPanel = lazy(() =>
  import('./components/DesignStudio/ScenariosPanel').then((m) => ({ default: m.ScenariosPanel }))
);

const PrintExportModal = lazy(() =>
  import('./components/PrintExportModal').then((m) => ({ default: m.PrintExportModal }))
);
import type {
  AppMode,
  CameraBookmark,
  CameraFlightTarget,
  CameraMode,
  CameraSnapshot,
  DroneAlign,
  DroneCapture,
  FamilyMember,
  HouseMeta,
  ImportDraft,
  PlacedItem,
  SitePayload,
  SplatAlign,
  SplatCapture,
  SplatGizmoMode,
  UserProfile,
} from './types';

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  google_not_whitelisted:
    'That Google account is not on the La Poterie family or editor list. Ask a house owner to add your email first.',
  google_email_unverified: 'Your Google account email is not verified. Please verify it with Google and try again.',
  google_account_mismatch: 'This email is already linked to a different Google account. Contact Menno for help.',
  google_cancelled: 'Google sign-in was cancelled.',
  google_state_invalid: 'Google sign-in session expired. Please try again.',
  google_token_failed: 'Could not complete Google sign-in. Please try again.',
  google_userinfo_failed: 'Could not read your Google profile. Please try again.',
  google_disabled: 'Google sign-in is not enabled on this server.',
  magic_link_invalid: 'That sign-in link is invalid or has expired. Please request a new one.',
};

export function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [family, setFamily] = useState<FamilyMember[]>([]);
  const [site, setSite] = useState<SitePayload | null>(null);

  const [appMode, setAppMode] = useState<AppMode>('view');
  const [cameraMode, setCameraMode] = useState<CameraMode>('orbit');
  const [focus, setFocus] = useState<FocusTarget>('site');
  const [focusSeq, setFocusSeq] = useState(0);
  const [teleportTarget, setTeleportTarget] = useState<[number, number] | null>(null);

  const [droneCaptures, setDroneCaptures] = useState<DroneCapture[]>([]);
  const [droneTimelinePos, setDroneTimelinePos] = useState(0);
  const [alignPreview, setAlignPreview] = useState<{ captureId: string; align: DroneAlign } | null>(null);
  const [showParcels, setShowParcels] = useState(true);
  const [showRoofs, setShowRoofs] = useState(true);
  const [showContext, setShowContext] = useState(true);
  const [showDronePhoto, setShowDronePhoto] = useState(true);
  const [showTechOverlay, setShowTechOverlay] = useState(false);
  // Plan-mode room labels: 'hover' (default) keeps the plan clear; remembered per browser.
  const [planLabels, setPlanLabels] = useState<PlanLabelMode>(() => {
    try {
      const v = localStorage.getItem('lp.planLabels');
      return v === 'all' || v === 'off' || v === 'hover' ? v : 'hover';
    } catch {
      return 'hover';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('lp.planLabels', planLabels);
    } catch {
      /* storage blocked: keep the in-memory choice */
    }
  }, [planLabels]);
  const [houseOpacity, setHouseOpacity] = useState(1);

  const [eyeHeightM, setEyeHeightM] = useState(1.74);
  const [walkSpeedMps, setWalkSpeedMps] = useState(4.5);
  const [walkFovDeg, setWalkFovDegState] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('lapoterie.walkFovDeg'));
      if (Number.isFinite(saved) && saved >= 48 && saved <= 105) return saved;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_WALK_FOV_DEG;
  });
  const setWalkFovDeg = useCallback((next: number) => {
    const clamped = Math.max(48, Math.min(105, Math.round(next)));
    setWalkFovDegState(clamped);
    try {
      window.localStorage.setItem('lapoterie.walkFovDeg', String(clamped));
    } catch {
      // ignore storage errors
    }
  }, []);
  const [isRunning, setIsRunning] = useState(false);
  const [nearbyDoor, setNearbyDoor] = useState<NearbyDoorPrompt | null>(null);
  const toggleRunning = useCallback(() => {
    setIsRunning((prev) => {
      const next = !prev;
      setSprintToggle(next);
      return next;
    });
  }, []);
  const [ghostMode, setGhostMode] = useState(false);
  const [lightMode, setLightMode] = useState<InteriorLightMode>('auto');
  const [walkLocationLabel, setWalkLocationLabel] = useState('#9 · Pièce de vie');
  const [showJoystick, setShowJoystick] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches
  );
  const [sun, setSun] = useState<SunState>({ dayOfYear: 172, minutesOfDay: 840 }); // Jun 21 14:00

  const walkerPoseRef = useRef<WalkerPose>({ x: -4, z: -2, yaw: -0.6, houseId: 9, roomName: 'Pièce de vie' });
  const joystickRef = useRef<JoystickInput>({ x: 0, y: 0 });

  const [showLogin, setShowLogin] = useState(false);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [accountModalTab, setAccountModalTab] = useState<AccountTab | null>(null);
  const [showEditors, setShowEditors] = useState(false);
  const [showCatalog, setShowCatalog] = useState(false);
  const [showScenarios, setShowScenarios] = useState(false);

  const [showFinishes, setShowFinishes] = useState(false);
  const [roomFinishes, setRoomFinishes] = useState<RoomFinishRecord[]>([]);
  const [selectedFinishRoomId, setSelectedFinishRoomId] = useState<string>('');
  const [finishSaving, setFinishSaving] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [showShoppingList, setShowShoppingList] = useState(false);
  const [showImporter, setShowImporter] = useState(false);
  // A shop-button import that arrived for this user; the importer opens with it.
  const [shopDraft, setShopDraft] = useState<ImportDraft | null>(null);
  const [replacingItem, setReplacingItem] = useState<PlacedItem | null>(null);
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [showPrintPack, setShowPrintPack] = useState(false);
  const [showHousePicker, setShowHousePicker] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (
        params.has('view') ||
        params.has('reset') ||
        params.has('reset_token') ||
        params.has('magic') ||
        params.has('auth_error')
      ) {
        return false;
      }
    } catch {
      // Ignore URL parse errors
    }
    return true;
  });
  const [pendingInitialHouseId, setPendingInitialHouseId] = useState<9 | 11 | null>(null);
  const [showNavHelp, setShowNavHelp] = useState<boolean>(false);
  const [showQuality, setShowQuality] = useState<boolean>(false);
  const dismissNavHelp = useCallback(() => {
    setShowNavHelp(false);
    try {
      window.localStorage.setItem('lapoterie.navHelpSeen', '1');
    } catch {
      // Ignore storage errors (e.g. strict private browsing)
    }
  }, []);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [desktopPopover, setDesktopPopover] = useState<null | 'sun' | 'layers'>(null);
  const [showNavPad, setShowNavPad] = useState(false);
  const [bookmarks, setBookmarks] = useState<CameraBookmark[]>([]);
  const [tourActive, setTourActive] = useState(false);
  const tourActiveRef = useRef(false);
  tourActiveRef.current = tourActive;
  const [tourCancelSeq, setTourCancelSeq] = useState(0);
  const handleUserCameraInterrupt = useCallback(() => {
    if (tourActiveRef.current) {
      setTourCancelSeq((n) => n + 1);
    }
  }, []);
  const [cameraFlightTarget, setCameraFlightTarget] = useState<CameraFlightTarget | null>(null);
  const flightSeqRef = useRef(0);
  const cameraSnapshotRef = useRef<CameraSnapshot>({
    pos: [38, 52, 42],
    target: [-6, -2, -30],
    mode: 'orbit',
  });
  const pendingViewIdRef = useRef<string | null>(null);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  // Desktop top-right cluster (Design pill, Help, avatar). The top-left HUD stack reserves
  // its measured width so the walk/design toolbars wrap instead of sliding under the pill.
  const topRightClusterRef = useRef<HTMLDivElement | null>(null);
  const [topRightClusterW, setTopRightClusterW] = useState(0);
  // Top-left toolbar stack: its bottom edge sets --lp-panel-top for the side panels (see index.css).
  const topLeftStackRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = topLeftStackRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const r = el.getBoundingClientRect();
      const top = r.height > 1 ? Math.round(r.bottom + 12) : 12;
      document.documentElement.style.setProperty('--lp-panel-top', `${top}px`);
    };
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    update();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, []);
  useEffect(() => {
    const el = topRightClusterRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setTopRightClusterW(Math.ceil(el.getBoundingClientRect().width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Phase 2: Super-admin-only Gaussian Splatting state (hidden from other family accounts & guests)
  const isSuperAdmin = Boolean(user?.isSuperAdmin);
  // Super admin (support): may design any house. Everyone else designs their own house.
  const [supportHomeId, setSupportHomeId] = useState<number | null>(null);
  const designHomeId = user ? (isSuperAdmin && supportHomeId ? supportHomeId : user.homeId) : null;
  /** Super admin designing another family's house: amber, like the #11 chip in the account menu. */
  const isSupportDesign = Boolean(user && designHomeId !== null && designHomeId !== user.homeId);
  const [showSplatPanel, setShowSplatPanel] = useState(false);
  const [splats, setSplats] = useState<SplatCapture[]>([]);
  const [activeSplatId, setActiveSplatId] = useState<string | null>(null);
  const [splatVisible, setSplatVisible] = useState(false);
  const [splatOpacity, setSplatOpacity] = useState(1);
  const [splatDraftAlign, setSplatDraftAlign] = useState<SplatAlign | null>(null);
  const [splatGizmoEnabled, setSplatGizmoEnabled] = useState(false);
  const [splatGizmoMode, setSplatGizmoMode] = useState<SplatGizmoMode>('translate');
  const [splatStatus, setSplatStatus] = useState<{ loading: boolean; error: string | null }>({
    loading: false,
    error: null,
  });

  // Wave 5: Outdoor Garden & Landscaping Studio state
  const [showGardenStudio, setShowGardenStudio] = useState(false);
  const [gardenCatalog, setGardenCatalog] = useState<GardenCatalogItem[]>([]);
  const [gardenItems, setGardenItems] = useState<GardenItem[]>([]);
  const [gardenSimYears, setGardenSimYears] = useState(0);
  const [placingGardenItem, setPlacingGardenItem] = useState<GardenCatalogItem | null>(null);
  const [selectedGardenItemId, setSelectedGardenItemId] = useState<number | null>(null);

  const gardenEditableHouseId = designHomeId;
  const selectedGardenItem = useMemo(
    () => gardenItems.find((g) => g.id === selectedGardenItemId) ?? null,
    [gardenItems, selectedGardenItemId]
  );

  useEffect(() => {
    api.garden()
      .then((res) => {
        setGardenItems(res.items);
        setGardenCatalog(res.catalog);
      })
      .catch(() => {});
  }, []);

  const handlePlaceGardenAtPoint = useCallback(
    async (x: number, z: number) => {
      if (!placingGardenItem || !user) return;
      try {
        const res = await api.createGardenItem({
          homeId: designHomeId ?? user.homeId,
          catalogId: placingGardenItem.id,
          label: placingGardenItem.name,
          x: Math.round(x * 20) / 20,
          z: Math.round(z * 20) / 20,
        });
        setGardenItems((prev) => [...prev, res.item]);
        setSelectedGardenItemId(res.item.id);
      } catch {
        // Keep placement active or ignore transient error
      }
    },
    [placingGardenItem, user]
  );

  const handlePreviewGardenMove = useCallback((id: number, x: number, z: number) => {
    setGardenItems((prev) => prev.map((it) => (it.id === id ? { ...it, x, z } : it)));
  }, []);

  const handleCommitGardenMove = useCallback(async (item: GardenItem, x: number, z: number) => {
    try {
      const res = await api.updateGardenItem(item.id, { x, z });
      setGardenItems((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)));
    } catch {
      api.garden().then((r) => setGardenItems(r.items)).catch(() => {});
    }
  }, []);

  const handleUpdateGardenItem = useCallback(
    async (
      item: GardenItem,
      patch: Partial<{
        label: string;
        rotationY: number;
        scale: number;
        plantedYearOffset: number;
        notes: string;
      }>
    ) => {
      setGardenItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, ...patch } : it)));
      try {
        const res = await api.updateGardenItem(item.id, patch);
        setGardenItems((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)));
      } catch {
        api.garden().then((r) => setGardenItems(r.items)).catch(() => {});
      }
    },
    []
  );

  const handleDeleteGardenItem = useCallback(async (item: GardenItem) => {
    if (!(await confirmAction({ title: `Delete ${item.label || 'this plant'}?`, body: 'It is removed from the garden plan.' }))) return;
    setGardenItems((prev) => prev.filter((it) => it.id !== item.id));
    setSelectedGardenItemId((curr) => (curr === item.id ? null : curr));
    try {
      await api.deleteGardenItem(item.id);
    } catch {
      api.garden().then((r) => setGardenItems(r.items)).catch(() => {});
    }
  }, []);

  const editableHouseId = user && appMode === 'design' ? designHomeId : null;
  const studio = useDesignStudio(editableHouseId);

  /** Delete one placed item: always asks first; undo stays available (Ctrl+Z). */
  const requestDeleteItem = useCallback(
    async (it: PlacedItem) => {
      if (it.isLocked) {
        studio.showToast(`Unlock ${it.name} before deleting it`, 'info');
        return;
      }
      const ok = await confirmAction({ title: `Delete ${it.name}?`, body: 'You can undo this with Ctrl+Z.' });
      if (!ok) return;
      if (await studio.deleteItem(it)) studio.showToast(`Deleted ${it.name} · Ctrl+Z to undo`, 'success');
    },
    [studio]
  );

  // Set by ItemInfoCard: its Done (waits for in-flight saves, keeps the card open on failure).
  const itemCardDoneRef = useRef<(() => Promise<void>) | null>(null);
  const registerItemCardDone = useCallback((fn: (() => Promise<void>) | null) => {
    itemCardDoneRef.current = fn;
  }, []);

  /** Close the item card; in Design mode every change is already saved, so confirm that. */
  // Edit sockets & taps (Menno 16/12): on for the house being designed; off when Design mode ends.
  const fixtureEditHomeId = useFixtureState((st) => st.editHomeId);
  const fixtureSelected = useFixtureState((st) => st.selectedGroupId !== null);
  useEffect(() => {
    if (fixtureEditHomeId !== null && fixtureEditHomeId !== editableHouseId) setFixtureEditMode(null);
  }, [editableHouseId, fixtureEditHomeId]);

  const closeItemCard = useCallback(() => {
    const sel = studio.selectedItem;
    studio.setSelectedItemId(null);
    if (sel && editableHouseId && sel.homeId === editableHouseId) studio.showToast(`${sel.name} saved`, 'success');
  }, [studio, editableHouseId]);

  // Shop button: claim a waiting import when the server signals one (and once on sign-in).
  // Opens Design mode if needed, so the item lands where the user is standing.
  const signedInHomeId = user?.homeId ?? null;

  // Shop button bridge popup asks open tabs where the user stands; it only sends when a tab
  // answers "in a room of my own house" (see src/lib/importBridge.ts). Read at call time via a ref.
  const importSpotRef = useRef<() => ImportSpot>(() => ({ signedIn: false, homeId: null, cameraMode: 'orbit', roomName: null }));
  importSpotRef.current = () =>
    describeImportSpot({ signedInHomeId: designHomeId, houses: site?.houses, cameraMode, walker: walkerPoseRef.current });
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(IMPORT_CHANNEL);
    ch.onmessage = (e: MessageEvent) => {
      const m = e.data as { type?: unknown; id?: unknown } | null;
      if (m?.type === 'where' && typeof m.id === 'string') {
        ch.postMessage({ type: 'here', id: m.id, ...importSpotRef.current() });
      }
    };
    return () => ch.close();
  }, []);

  // The server hands a pending import out once (deleted on read), so a claimed draft must never be
  // dropped when this effect re-runs: only an unmount discards it.
  const appMountedRef = useRef(true);
  useEffect(() => {
    appMountedRef.current = true;
    return () => {
      appMountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (!signedInHomeId) return;
    // Live signal (import_ready): only a tab where the user stands in a room claims it, so an idle tab
    // (orbit view, another device) cannot take an item meant for the room the popup named.
    // A fresh load or sign-in (signal 0) claims as before, so a waiting item is never stuck.
    if (studio.importReadySignal > 0 && !importSpotRef.current().roomName) return;
    api
      .pendingImport()
      .then((draft) => {
        if (!appMountedRef.current || !draft) return;
        setAppMode('design');
        setReplacingItem(null);
        setShopDraft(draft);
        setShowImporter(true);
      })
      .catch(() => {});
  }, [signedInHomeId, studio.importReadySignal]);

  const collisionMaps = useMemo(() => {
    const m = new Map<number, HouseCollisionMap>();
    if (!site) return m;
    for (const h of site.houses) {
      m.set(h.id, buildHouseCollisionMap(h));
    }
    return m;
  }, [site]);

  const cycleLightMode = useCallback(() => {
    setLightMode((m) => (m === 'auto' ? 'on' : m === 'on' ? 'off' : 'auto'));
  }, []);

  // Keyboard shortcut: G toggles Ghost mode while in Walkthrough
  useEffect(() => {
    if (cameraMode !== 'walk') return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'g' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        setGhostMode((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cameraMode]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('auth_error');
    const urlResetToken = params.get('reset_token');
    const viewParam = params.get('view');
    if (viewParam) {
      pendingViewIdRef.current = viewParam;
    }
    if (authError) {
      setLoginNotice(
        AUTH_ERROR_MESSAGES[authError] || 'Sign-in could not be completed. Please try again.'
      );
      setShowLogin(true);
      params.delete('auth_error');
      const next = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
    } else if (urlResetToken) {
      setResetToken(urlResetToken);
      setShowLogin(true);
      params.delete('reset_token');
      const next = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
    }

    api.me().then((r) => {
      setFamily(r.family);
      if (r.user) {
        setUser(r.user);
        setEyeHeightM(r.user.eyeHeightM);
        setWalkSpeedMps(r.user.walkSpeedMps);
      }
    }).catch(() => {});

    api.site().then((payload) => {
      setSite(payload);
      const caps = payload.siteConfig.droneCaptures ?? [];
      setDroneCaptures(caps);
      setDroneTimelinePos(Math.max(0, caps.length - 1));
    }).catch(() => {});

    api.bookmarks().then((res) => {
      setBookmarks(res.bookmarks);
    }).catch(() => {});

    api.finishes().then((res) => {
      setRoomFinishes(res.finishes);
    }).catch(() => {});
  }, []);

  const handleFlyToBookmark = useCallback((bm: CameraBookmark, durationMs = 1400) => {
    flightSeqRef.current += 1;
    setCameraMode(bm.mode);
    setCameraFlightTarget({
      seq: flightSeqRef.current,
      pos: [bm.posX, bm.posY, bm.posZ],
      target: [bm.targetX, bm.targetY, bm.targetZ],
      mode: bm.mode,
      durationMs,
    });
  }, []);

  // Fly straight to ?view=<id> deep-linked bookmark once site is ready
  useEffect(() => {
    if (!site || !pendingViewIdRef.current) return;
    const viewId = pendingViewIdRef.current;
    pendingViewIdRef.current = null;
    api.bookmark(viewId)
      .then((res) => {
        const bm = res.bookmark;
        setSun(sunStateFromBookmark(bm));
        handleFlyToBookmark(bm, 1400);
      })
      .catch(() => {});
  }, [site, handleFlyToBookmark]);

  // Global Escape key: step cleanly out of measure/placement tools or open drawers
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) {
        return;
      }
      if (studio.measureMode) {
        studio.toggleMeasureMode();
        return;
      }
      if (studio.placingCatalogItem) {
        studio.setPlacingCatalogItem(null);
        return;
      }
      if (placingGardenItem) {
        setPlacingGardenItem(null);
        return;
      }
      if (showBookmarks) {
        setShowBookmarks(false);
        return;
      }
      if (showSplatPanel) {
        setShowSplatPanel(false);
        return;
      }
      if (showGardenStudio) {
        setShowGardenStudio(false);
        return;
      }
      if (showScenarios) {
        setShowScenarios(false);
        return;
      }
      if (showFinishes) {
        setShowFinishes(false);
        return;
      }
      if (showHousePicker) {
        setShowHousePicker(false);
        return;
      }
      if (showNavHelp) {
        dismissNavHelp();
        return;
      }
      if (showMobileMenu) {
        setShowMobileMenu(false);
        return;
      }
      if (desktopPopover) {
        setDesktopPopover(null);
        return;
      }
      if (studio.selectedItem) {
        studio.setSelectedItemId(null);
        return;
      }
      if (showPrintPack) {
        setShowPrintPack(false);
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    studio,
    placingGardenItem,
    showBookmarks,
    showSplatPanel,
    showGardenStudio,
    showScenarios,
    showFinishes,
    showPrintPack,
    showHousePicker,
    showNavHelp,
    showMobileMenu,
    desktopPopover,
  ]);

  useEffect(() => {
    if (!showUserMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowUserMenu(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showUserMenu]);

  const effectiveDroneCaptures = useMemo(() => {
    if (!alignPreview) return droneCaptures;
    return droneCaptures.map((c) =>
      c.id === alignPreview.captureId ? { ...c, align: alignPreview.align } : c
    );
  }, [droneCaptures, alignPreview]);

  const handlePreviewAlign = useCallback((captureId: string | null, align: DroneAlign | null) => {
    if (!captureId || !align) setAlignPreview(null);
    else setAlignPreview({ captureId, align });
  }, []);

  const handleCapturesChanged = useCallback((next: DroneCapture[], focusCaptureId?: string) => {
    setDroneCaptures(next);
    if (focusCaptureId) {
      const idx = next.findIndex((c) => c.id === focusCaptureId);
      if (idx >= 0) {
        setDroneTimelinePos(idx);
        return;
      }
    }
    setDroneTimelinePos((prev) => Math.max(0, Math.min(next.length - 1, prev)));
  }, []);

  // Load Gaussian Splats ONLY for super admin (Menno)
  useEffect(() => {
    if (!isSuperAdmin) {
      setSplats([]);
      setActiveSplatId(null);
      setSplatVisible(false);
      setShowSplatPanel(false);
      setSplatGizmoEnabled(false);
      setSplatDraftAlign(null);
      return;
    }
    api.splats()
      .then((res) => {
        setSplats(res.splats);
        if (res.splats.length > 0) {
          setActiveSplatId((prev) => prev ?? res.splats[0].id);
        }
      })
      .catch(() => {});
  }, [isSuperAdmin]);

  const activeSplat = useMemo(
    () => (isSuperAdmin && activeSplatId ? splats.find((s) => s.id === activeSplatId) ?? null : null),
    [isSuperAdmin, splats, activeSplatId]
  );

  // Sync draft align whenever the active splat switches or saves
  useEffect(() => {
    if (activeSplat) {
      setSplatDraftAlign({
        position: [...activeSplat.align.position] as [number, number, number],
        rotationDeg: [...activeSplat.align.rotationDeg] as [number, number, number],
        scale: [...activeSplat.align.scale] as [number, number, number],
      });
    } else {
      setSplatDraftAlign(null);
      setSplatGizmoEnabled(false);
    }
  }, [activeSplat]);

  const handleLoginSuccess = (u: UserProfile) => {
    setUser(u);
    setEyeHeightM(u.eyeHeightM);
    setWalkSpeedMps(u.walkSpeedMps);
    setShowLogin(false);
    setLoginNotice(null);
    setResetToken(null);
    studio.setSelectedItemId(null);
    studio.setPlacingCatalogItem(null);
    setShowCatalog(false);
  };

  const handleUserUpdated = (u: UserProfile) => {
    setUser(u);
    setEyeHeightM(u.eyeHeightM);
    setWalkSpeedMps(u.walkSpeedMps);
  };

  async function handleLogout() {
    await api.logout();
    setShowUserMenu(false);
    setAccountModalTab(null);
    setShowEditors(false);
    setShowImporter(false);
    studio.setSelectedItemId(null);
    studio.setPlacingCatalogItem(null);
    setUser(null);
    setAppMode('view');
  }

  const saveWalkPrefs = useCallback(
    (nextEye: number, nextSpeed: number) => {
      if (!user) return;
      api.updateProfile({ eyeHeightM: nextEye, walkSpeedMps: nextSpeed }).catch(() => {});
    },
    [user]
  );

  const houseLocalToWorld = useCallback(
    (houseId: number, lx: number, lz: number): [number, number] | null => {
      const h = site?.houses.find((x) => x.id === houseId);
      if (!h) return null;
      const rad = (h.placement.rotationDeg * Math.PI) / 180;
      const wx = h.placement.x + lx * Math.cos(rad) + lz * Math.sin(rad);
      const wz = h.placement.z - lx * Math.sin(rad) + lz * Math.cos(rad);
      return [wx, wz];
    },
    [site]
  );

  const getLivingRoomWorldSpot = useCallback(
    (houseId: number): [number, number] | null => {
      // Local open living-room spot (away from interior partition walls!)
      const [lx, lz] = houseId === 9 ? [1.2, -3.5] : [1.0, 2.0];
      return houseLocalToWorld(houseId, lx, lz);
    },
    [houseLocalToWorld]
  );

  const teleportToRoom = useCallback(
    (houseId: number, lx: number, lz: number) => {
      const pt = houseLocalToWorld(houseId, lx, lz);
      if (pt) {
        setCameraFlightTarget(null);
        setFocus(houseId === 9 ? 'house9' : 'house11');
        setTeleportTarget(pt);
        setCameraMode('walk');
      }
    },
    [houseLocalToWorld]
  );

  const [dismissedHouse11Note, setDismissedHouse11Note] = useState(false);

  const handleCameraModeChange = useCallback((nextMode: CameraMode) => {
    setTeleportTarget(null);
    setCameraFlightTarget(null);
    setCameraMode(nextMode);
  }, []);

  const enterWalkAtHouse = (houseId: number) => {
    setCameraFlightTarget(null);
    const pt = getLivingRoomWorldSpot(houseId);
    if (pt) setTeleportTarget(pt);
    setCameraMode('walk');
  };

  const positionAtHouseFrontDoor = useCallback(
    (houseId: 9 | 11, siteData: SitePayload) => {
      const house = siteData.houses.find((h) => h.id === houseId);
      if (!house) return;
      const { doorWorld, camWorld } = getHouseFrontDoorPoints(house);
      const groundY = sampleTerrainY(siteData.terrain, camWorld[0], camWorld[1]);
      const houseBaseY =
        sampleTerrainY(siteData.terrain, house.placement.x, house.placement.z) +
        house.placement.yOffsetAboveTerrain;

      flightSeqRef.current += 1;
      setTeleportTarget(null);
      setFocus(houseId === 9 ? 'house9' : 'house11');
      setFocusSeq((n) => n + 1);
      setCameraMode('walk');
      setCameraFlightTarget({
        seq: flightSeqRef.current,
        pos: [camWorld[0], groundY + eyeHeightM, camWorld[1]],
        target: [doorWorld[0], houseBaseY + 1.35, doorWorld[1]],
        mode: 'walk',
        durationMs: 0,
      });
    },
    [eyeHeightM]
  );

  const handleSelectInitialHouse = useCallback(
    (houseId: 9 | 11) => {
      setShowHousePicker(false);
      if (site) {
        positionAtHouseFrontDoor(houseId, site);
      } else {
        setPendingInitialHouseId(houseId);
      }
    },
    [site, positionAtHouseFrontDoor]
  );

  useEffect(() => {
    if (!site || pendingInitialHouseId === null) return;
    const houseId = pendingInitialHouseId;
    setPendingInitialHouseId(null);
    positionAtHouseFrontDoor(houseId, site);
  }, [site, pendingInitialHouseId, positionAtHouseFrontDoor]);

  const handleFocusClick = (target: FocusTarget) => {
    // #9 / #11 (sidebar or clicking a house in the scene): always walk in at the front door, standing
    // 10 m out on the drive and facing the entrance (Menno 16/12: the orbit view of #11 ended up inside
    // the carport roof). "Site" keeps the orbit overview.
    if ((target === 'house9' || target === 'house11') && site) {
      positionAtHouseFrontDoor(target === 'house9' ? 9 : 11, site);
      return;
    }
    setCameraFlightTarget(null);
    setFocus(target);
    setFocusSeq((n) => n + 1);
    if (cameraMode === 'walk') {
      if (target === 'house9') enterWalkAtHouse(9);
      else if (target === 'house11') enterWalkAtHouse(11);
      else setTeleportTarget([-6, -30]);
    }
  };

  const handleTeleportFromPlan = (x: number, z: number) => {
    setCameraFlightTarget(null);
    setTeleportTarget([x, z]);
    setCameraMode('walk');
  };

  const editableHouse = useMemo(
    () => (editableHouseId && site ? site.houses.find((h) => h.id === editableHouseId) : undefined),
    [editableHouseId, site]
  );

  // Where an imported model should land: in front of the walker, else the room the orbit camera
  // is looking at, else the selected item's room. Read from refs at call time (no re-renders).
  const resolveImportPlacement = useCallback(() => {
    if (!editableHouse) return null;
    const walker = walkerPoseRef.current;
    const snap = cameraSnapshotRef.current;
    const sel = studio.selectedItem;
    return getImportPlacementPoint(editableHouse, {
      walker: cameraMode === 'walk' && (walker.houseId === editableHouse.id || walker.houseId === null) ? walker : null,
      orbitTarget: cameraMode !== 'walk' ? snap.target : null,
      fallbackRoomId: sel && sel.homeId === editableHouse.id ? sel.roomId : null,
    });
  }, [editableHouse, cameraMode, studio.selectedItem]);

  // Keep selectedFinishRoomId valid for the active editable house
  useEffect(() => {
    if (!editableHouse) return;
    const valid = editableHouse.rooms.some((r) => r.id === selectedFinishRoomId);
    if (!valid) {
      const firstInterior =
        editableHouse.rooms.find((r) => !isExteriorRoom(r.id)) ?? editableHouse.rooms[0];
      if (firstInterior) setSelectedFinishRoomId(firstInterior.id);
    }
  }, [editableHouse, selectedFinishRoomId]);

  const mergeHouseFinishes = useCallback((homeId: number, nextForHouse: RoomFinishRecord[]) => {
    setRoomFinishes((prev) => [...prev.filter((f) => f.homeId !== homeId), ...nextForHouse]);
  }, []);

  const handleApplyFinish = useCallback(
    async (roomId: string, surface: FinishSurface, finishId: string) => {
      if (!editableHouseId) return;
      setFinishError(null);
      setFinishSaving(true);
      // Instant optimistic 3D update
      setRoomFinishes((prev) => {
        const filtered = prev.filter(
          (f) => !(f.homeId === editableHouseId && f.roomId === roomId && f.surface === surface)
        );
        return [
          ...filtered,
          {
            homeId: editableHouseId,
            roomId,
            surface,
            finishId,
            updatedBy: user?.id ?? null,
            updatedAt: new Date().toISOString(),
          },
        ];
      });
      try {
        const res = await api.setFinish({ homeId: editableHouseId, roomId, surface, finishId });
        mergeHouseFinishes(editableHouseId, res.finishes);
      } catch (err) {
        setFinishError(err instanceof Error ? err.message : 'Could not save finish');
        api.finishes(editableHouseId).then((r) => mergeHouseFinishes(editableHouseId, r.finishes)).catch(() => {});
      } finally {
        setFinishSaving(false);
      }
    },
    [editableHouseId, user?.id, mergeHouseFinishes]
  );

  const handleApplyFloorToWholeHouse = useCallback(
    async (finishId: string) => {
      if (!editableHouseId || !editableHouse) return;
      const targetRooms = editableHouse.rooms.filter((r) => !isExteriorRoom(r.id));
      if (targetRooms.length === 0) return;
      setFinishError(null);
      setFinishSaving(true);
      const entries = targetRooms.map((r) => ({
        roomId: r.id,
        surface: 'floor' as FinishSurface,
        finishId,
      }));
      // Instant optimistic 3D update across all interior rooms
      setRoomFinishes((prev) => {
        const roomSet = new Set(targetRooms.map((r) => r.id));
        const kept = prev.filter(
          (f) => !(f.homeId === editableHouseId && f.surface === 'floor' && roomSet.has(f.roomId))
        );
        const now = new Date().toISOString();
        return [
          ...kept,
          ...entries.map((e) => ({
            homeId: editableHouseId,
            roomId: e.roomId,
            surface: e.surface,
            finishId: e.finishId,
            updatedBy: user?.id ?? null,
            updatedAt: now,
          })),
        ];
      });
      try {
        const res = await api.setFinishesBatch({ homeId: editableHouseId, entries });
        mergeHouseFinishes(editableHouseId, res.finishes);
      } catch (err) {
        setFinishError(err instanceof Error ? err.message : 'Could not apply floor finish');
        api.finishes(editableHouseId).then((r) => mergeHouseFinishes(editableHouseId, r.finishes)).catch(() => {});
      } finally {
        setFinishSaving(false);
      }
    },
    [editableHouseId, editableHouse, user?.id, mergeHouseFinishes]
  );

  const handleResetRoomFinishes = useCallback(
    async (roomId: string) => {
      if (!editableHouseId) return;
      setFinishError(null);
      setFinishSaving(true);
      try {
        const res = await api.resetFinishes({ homeId: editableHouseId, roomId });
        mergeHouseFinishes(editableHouseId, res.finishes);
      } catch (err) {
        setFinishError(err instanceof Error ? err.message : 'Could not reset room finishes');
      } finally {
        setFinishSaving(false);
      }
    },
    [editableHouseId, mergeHouseFinishes]
  );

  const handleResetHouseFinishes = useCallback(async () => {
    if (!editableHouseId) return;
    setFinishError(null);
    setFinishSaving(true);
    try {
      const res = await api.resetFinishes({ homeId: editableHouseId });
      mergeHouseFinishes(editableHouseId, res.finishes);
    } catch (err) {
      setFinishError(err instanceof Error ? err.message : 'Could not reset house finishes');
    } finally {
      setFinishSaving(false);
    }
  }, [editableHouseId, mergeHouseFinishes]);

  const selectedHouse = useMemo(
    () => (studio.selectedItem && site ? site.houses.find((h) => h.id === studio.selectedItem?.homeId) : undefined),
    [studio.selectedItem, site]
  );

  const ownHouseSummary = useMemo(() => {
    if (!editableHouseId) return { count: 0, total: 0 };
    const list = studio.placedItems.filter((it) => it.homeId === editableHouseId);
    return {
      count: list.length,
      total: list.reduce((acc, x) => acc + (x.priceEur || 0), 0),
    };
  }, [editableHouseId, studio.placedItems]);

  // Keyboard shortcuts for Design Mode (Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z & Ctrl+Y redo, Ctrl/Cmd+D duplicate, M measure,
  // Del/Backspace delete (with confirm), F flip, L lock, Enter done, Esc close, R/Shift+R/Alt+R rotate, arrow nudge)
  useEffect(() => {
    if (!editableHouseId || !editableHouse) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      // The sockets & taps panel owns the keyboard while it is open (FixtureEditCard).
      if (getFixtureState().editHomeId !== null) return;

      const key = e.key.toLowerCase();

      if ((e.metaKey || e.ctrlKey) && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) studio.redo();
        else studio.undo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && key === 'y') {
        e.preventDefault();
        studio.redo();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && key === 'd') {
        const sel = studio.selectedItem;
        if (sel && sel.homeId === editableHouseId) {
          e.preventDefault();
          studio.duplicateItem(editableHouse, sel);
        }
        return;
      }

      if (!e.metaKey && !e.ctrlKey && !e.altKey && key === 'm') {
        e.preventDefault();
        studio.toggleMeasureMode();
        return;
      }

      if (e.key === 'Escape') {
        if (studio.pendingMeasureStart) studio.setPendingMeasureStart(null);
        else if (studio.measureMode) studio.setMeasureMode(false);
        else if (studio.placingCatalogItem) studio.setPlacingCatalogItem(null);
        else if (itemCardDoneRef.current) void itemCardDoneRef.current();
        else closeItemCard();
        return;
      }

      // Item shortcuts (all camera modes): Del/Backspace delete, F flip, L lock, Enter done.
      // Skip while a dialog is open or a button/link has focus (Enter/Space belong to that control).
      const focusedControl = (e.target as HTMLElement | null)?.closest?.('button, a, [role="button"], [contenteditable="true"]');
      // Any dialog (modal or not) owns the keyboard: no item shortcuts behind it.
      const dialogOpen = Boolean(document.querySelector('[role="alertdialog"], [role="dialog"]'));
      const own = studio.selectedItem && studio.selectedItem.homeId === editableHouseId ? studio.selectedItem : null;
      if (own && !dialogOpen && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if ((e.key === 'Delete' || e.key === 'Backspace') && !focusedControl) {
          e.preventDefault();
          void requestDeleteItem(own);
          return;
        }
        if (e.key === 'Enter' && !focusedControl) {
          e.preventDefault();
          if (itemCardDoneRef.current) void itemCardDoneRef.current();
          else closeItemCard();
          return;
        }
        if (key === 'f' && !e.shiftKey) {
          e.preventDefault();
          if (own.isLocked) studio.showToast(`Unlock ${own.name} before flipping it`, 'info');
          else if (isTableExtended(own.id)) studio.showToast(`Fold ${own.name} before flipping it`, 'info');
          else
            void studio
              .commitItemUpdate(own, { mirrored: !own.mirrored })
              .then((ok) => ok && studio.showToast(own.mirrored ? `Flipped ${own.name} back` : `Mirrored ${own.name}`, 'success'));
          return;
        }
        if (key === 'l' && !e.shiftKey) {
          e.preventDefault();
          void studio
            .commitItemUpdate(own, { isLocked: !own.isLocked })
            .then((ok) => ok && studio.showToast(own.isLocked ? `Unlocked ${own.name}` : `Locked ${own.name}`, 'success'));
          return;
        }
      }

      const sel = studio.selectedItem;
      if (!sel || sel.homeId !== editableHouseId || sel.isLocked) return;

      // Move the selected item with Arrows / WASD / ZQSD, relative to the view: up = away from you (all camera modes).
      const moveDir = !e.metaKey && !e.ctrlKey && !e.altKey && !dialogOpen ? MOVE_KEY_DIR[navCodeForEvent(e)] : undefined;
      if (moveDir) {
        e.preventDefault();
        const [dx, dz] = screenNudgeToHouseLocal(editableHouse, moveDir, studio.nudgeStepCm / 100);
        studio.nudgeItem(editableHouse, sel, dx, dz);
      } else if (key === 'r' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        if (e.altKey) {
          studio.rotateItemByStep(sel, 90, e.shiftKey ? -1 : 1, editableHouse);
        } else {
          studio.rotateItemByStep(sel, studio.rotationStepDeg, e.shiftKey ? -1 : 1, editableHouse);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editableHouseId, editableHouse, cameraMode, studio, closeItemCard, requestDeleteItem]);

  const house11 = site?.houses.find((h) => h.id === 11);
  const activeBioHouse = useMemo(() => {
    if (!site) return undefined;
    if (focus === 'house11') return site.houses.find((h) => h.id === 11);
    if (focus === 'house9') return site.houses.find((h) => h.id === 9);
    const id = user?.homeId ?? 9;
    return site.houses.find((h) => h.id === id) ?? site.houses[0];
  }, [site, focus, user]);

  const sunInfo = useMemo(
    () =>
      site
        ? computeSunVector(sun, site.siteConfig.origin.lat, site.siteConfig.origin.lon)
        : { azimuthDeg: 180, isDay: true },
    [sun, site]
  );

  // Global smooth WASD / Arrow / Q-E / Shift navigation listeners (never hijack modals, inputs, or Design Mode arrow nudge)
  const isModalOpenRef = useRef(false);
  isModalOpenRef.current = Boolean(
    showLogin ||
      user?.mustChangePassword ||
      accountModalTab ||
      showEditors ||
      showImporter ||
      showShoppingList ||
      showPrintPack ||
      showHousePicker ||
      showNavHelp
  );
  const isArrowReservedRef = useRef(false);
  isArrowReservedRef.current = Boolean(
    (fixtureEditHomeId !== null && fixtureSelected) ||
    editableHouseId &&
      editableHouse &&
      studio.selectedItem &&
      studio.selectedItem.homeId === editableHouseId &&
      !studio.selectedItem.isLocked
  );

  useEffect(() => {
    return attachNavKeyboardListeners({
      isBlocked: () => isModalOpenRef.current,
      isArrowReserved: () => isArrowReservedRef.current,
    });
  }, []);

  return (
    <div className="relative w-screen h-[100dvh] overflow-hidden bg-sky-100 select-none">
      {/* DESKTOP (lg+): Friendly Labeled Vertical Left Tool Rail */}
      <aside
        aria-label="Workspace tools"
        className="hidden lg:flex fixed top-3 bottom-3 left-3 z-30 w-[68px] flex-col items-center justify-between py-2.5 px-1.5 bg-white/94 sm:backdrop-blur-md border border-stone-200/85 shadow-lg rounded-2xl pointer-events-auto overflow-y-auto"
      >
        <div className="flex flex-col items-center gap-1 w-full">
          <div
            className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center shadow-xs mb-1 shrink-0"
            title="La Poterie 3D — Houses 9 & 11"
          >
            <Home className="w-4 h-4" />
          </div>

          <span className="w-full pt-1.5 pb-0.5 text-center text-[8.5px] font-bold uppercase tracking-[0.08em] text-stone-400 select-none">Move</span>
          {([
            ['orbit', 'Orbit', 'Orbit View (fly around)', Compass],
            ['walk', 'Walk', 'Walkthrough (eye level)', Footprints],
            ['plan2d', 'Plan', '2D Floor Plan', MapPin],
          ] as [CameraMode, string, string, typeof Compass][]).map(([id, shortLabel, title, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => handleCameraModeChange(id)}
              title={title}
              aria-label={title}
              className={`w-full py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
                cameraMode === id
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[10px] font-semibold leading-none">{shortLabel}</span>
            </button>
          ))}

          <div className="w-8 h-px bg-stone-200 mt-1" />
          <span className="w-full pt-1.5 pb-0.5 text-center text-[8.5px] font-bold uppercase tracking-[0.08em] text-stone-400 select-none">Go to</span>
          {([
            ['site', 'Site', 'Fly to full site overview'],
            ['house9', '#9', 'Fly to House 9 front door'],
            ['house11', '#11', 'Fly to House 11 front door'],
          ] as [FocusTarget, string, string][]).map(([id, label, title]) => (
            <button
              key={id}
              type="button"
              onClick={() => handleFocusClick(id)}
              title={title}
              className={`w-full h-7 rounded-xl text-[11px] font-semibold transition cursor-pointer ${
                focus === id
                  ? 'bg-stone-900 text-white shadow-xs'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
              }`}
            >
              {label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => {
              setDesktopPopover(null);
              setShowBookmarks((v) => {
                const next = !v;
                if (next) {
                  setShowSplatPanel(false);
                  studio.setSelectedItemId(null);
                }
                return next;
              });
            }}
            title="Saved Views & Guided Tour"
            aria-label="Saved Views & Guided Tour"
            className={`w-full py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              showBookmarks || tourActive
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            <Bookmark className="w-4 h-4" />
            <span className="text-[10px] font-semibold leading-none">Views</span>
          </button>

          <div className="w-8 h-px bg-stone-200 mt-1" />
          <span className="w-full pt-1.5 pb-0.5 text-center text-[8.5px] font-bold uppercase tracking-[0.08em] text-stone-400 select-none">See</span>
          <button
            type="button"
            onClick={() => {
              setDesktopPopover((v) => (v === 'sun' ? null : 'sun'));
              setShowGardenStudio(false);
              setShowBookmarks(false);
              studio.setSelectedItemId(null);
            }}
            title="Sun & Daylight Simulator"
            aria-label="Sun & Daylight Simulator"
            className={`w-full py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              desktopPopover === 'sun'
                ? 'bg-amber-500 text-white shadow-xs'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            <Sun className="w-4 h-4" />
            <span className="text-[10px] font-semibold leading-none">Sun</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setDesktopPopover((v) => (v === 'layers' ? null : 'layers'));
              setShowGardenStudio(false);
              setShowBookmarks(false);
              studio.setSelectedItemId(null);
            }}
            title="Map Layers & Drone Photos"
            aria-label="Map Layers & Drone Photos"
            className={`w-full py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
              desktopPopover === 'layers'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span className="text-[10px] font-semibold leading-none">Layers</span>
          </button>
          <button
            type="button"
            onClick={() => setShowQuality(true)}
            title="Graphics quality"
            aria-label="Graphics quality"
            className="w-full py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer text-stone-600 hover:bg-stone-100 hover:text-stone-900"
          >
            <Gauge className="w-4 h-4" />
            <span className="text-[10px] font-semibold leading-none">Quality</span>
          </button>


          {user && (
            <>
              <div className="w-8 h-px bg-stone-200 mt-1" />
              <span
                title={designHomeId !== user.homeId ? `Super admin: you are designing House ${designHomeId} (support)` : undefined}
                className={`w-full pt-1.5 pb-0.5 text-center text-[8.5px] font-bold uppercase tracking-[0.08em] select-none ${
                  designHomeId !== user.homeId ? 'text-amber-600' : 'text-stone-400'
                }`}
              >
                House {designHomeId}
              </span>
              <button
                type="button"
                onClick={() => {
                  setDesktopPopover(null);
                  setShowGardenStudio((v) => {
                    const next = !v;
                    if (next) {
                      setShowCatalog(false);
                      setShowScenarios(false);
                      setShowFinishes(false);
                      studio.setPlacingCatalogItem(null);
                      studio.setSelectedItemId(null);
                    } else {
                      setPlacingGardenItem(null);
                    }
                    return next;
                  });
                }}
                title={`Garden & Landscaping Studio (House #${designHomeId})`}
                aria-label="Garden & Landscaping Studio"
                className={`w-full py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
                  showGardenStudio
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
                }`}
              >
                <Flower2 className="w-4 h-4" />
                <span className="text-[10px] font-semibold leading-none">Garden</span>
              </button>

              <button
                type="button"
                onClick={() => setShowPrintPack(true)}
                disabled={!site}
                title="Printable 2D Floor Plan & Sun Study PDF"
                aria-label="Printable 2D Floor Plan & Sun Study PDF"
                className="w-full py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 text-stone-600 hover:bg-stone-100 hover:text-stone-900 disabled:opacity-40 transition cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span className="text-[10px] font-semibold leading-none">Print</span>
              </button>

              <button
                type="button"
                onClick={() => setShowShoppingList(true)}
                title={`House #${user.homeId} Shopping List (${ownHouseSummary.count} items)`}
                aria-label="Shopping List"
                className="relative w-full py-1.5 rounded-xl flex flex-col items-center justify-center gap-0.5 text-stone-600 hover:bg-stone-100 hover:text-stone-900 transition cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4" />
                <span className="text-[10px] font-semibold leading-none">Shop</span>
                {ownHouseSummary.count > 0 && (
                  <span className="absolute top-0.5 right-1 min-w-4 h-4 px-1 rounded-full bg-stone-800 text-white text-[9px] font-bold flex items-center justify-center">
                    {ownHouseSummary.count}
                  </span>
                )}
              </button>
            </>
          )}

        </div>

      </aside>

      {/* DESKTOP Left-Rail Tool Popovers (Sun / Layers + Drone Timeline) */}
      {site && desktopPopover === 'sun' && (
        <div className="hidden lg:flex fixed top-3 left-[88px] z-30 w-80 max-w-[calc(100vw-104px)] max-h-[calc(100dvh-24px)] overflow-y-auto overflow-x-hidden flex-col gap-2.5 bg-white/95 backdrop-blur-md border border-stone-200/90 shadow-xl rounded-2xl p-3.5 pointer-events-auto">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-stone-600 flex items-center gap-1.5">
              <Sun className="w-3.5 h-3.5 text-amber-600" />
              Sun &amp; Daylight
            </span>
            <button
              type="button"
              onClick={() => setDesktopPopover(null)}
              aria-label="Close Sun panel"
              className="p-1 rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <SunControls
            sun={sun}
            onChange={setSun}
            lat={site.siteConfig.origin.lat}
            lon={site.siteConfig.origin.lon}
            activeHouse={activeBioHouse}
            lightMode={lightMode}
            onLightModeChange={setLightMode}
            inline
            defaultOpen
          />
        </div>
      )}

      {site && desktopPopover === 'layers' && (
        <div className="hidden lg:flex fixed top-3 left-[88px] z-30 w-80 max-w-[calc(100vw-104px)] max-h-[calc(100dvh-24px)] overflow-y-auto overflow-x-hidden flex-col gap-2.5 bg-white/95 sm:backdrop-blur-md border border-stone-200/90 shadow-xl rounded-2xl p-3.5 pointer-events-auto">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-stone-600 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-emerald-700" />
              {user ? 'Layers & Drone Photos' : 'View Options'}
            </span>
            <button
              type="button"
              onClick={() => setDesktopPopover(null)}
              aria-label="Close Layers panel"
              className="p-1 rounded-lg text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className={user ? 'grid grid-cols-2 gap-1.5' : 'flex flex-col gap-1.5'}>
            {cameraMode !== 'plan2d' && (
              <button
                type="button"
                onClick={() => setShowRoofs((v) => !v)}
                className={`px-2.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                  showRoofs ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                }`}
              >
                <Eye className="w-3.5 h-3.5" /> {showRoofs ? 'Roofs: Shown' : 'Roofs: Hidden'}
              </button>
            )}
            {user && (
              <>
                <button
                  type="button"
                  onClick={() => setShowDronePhoto((v) => !v)}
                  className={`px-2.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                    showDronePhoto ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" /> Drone Photo
                </button>
                <button
                  type="button"
                  onClick={() => setShowParcels((v) => !v)}
                  className={`px-2.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                    showParcels ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" /> Plot Lines
                </button>
                <button
                  type="button"
                  onClick={() => setShowContext((v) => !v)}
                  className={`px-2.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                    showContext ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                  }`}
                >
                  <Trees className="w-3.5 h-3.5" /> Surroundings
                </button>
                <button
                  type="button"
                  onClick={() => setShowNavPad((v) => !v)}
                  className={`col-span-2 px-2.5 py-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                    showNavPad ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                  }`}
                >
                  <Gamepad2 className="w-3.5 h-3.5" /> On-Screen Arrows
                </button>
              </>
            )}
          </div>

          {user && (
            <DroneTimeline
              captures={droneCaptures}
              timelinePos={droneTimelinePos}
              houseOpacity={houseOpacity}
              showDronePhoto={showDronePhoto}
              isAdmin={Boolean(user?.isAdmin)}
              onTimelineChange={setDroneTimelinePos}
              onHouseOpacityChange={setHouseOpacity}
              onToggleDronePhoto={() => setShowDronePhoto((v) => !v)}
              onPreviewAlign={handlePreviewAlign}
              onCapturesChanged={handleCapturesChanged}
              embedded
            />
          )}
        </div>
      )}

      {/* DESKTOP Top-Right: Prominent Design Mode pill (when signed in) + '?' Help + Sign in / User Menu row, with Compass below */}
      <div className="hidden lg:flex fixed top-3 right-3 z-30 flex-col items-end gap-2 pointer-events-none">
        <div ref={topRightClusterRef} className="flex items-center gap-2 pointer-events-auto">
          {user && (
            <button
              type="button"
              onClick={() => {
                if (appMode === 'design') {
                  setAppMode('view');
                } else {
                  setAppMode('design');
                  setFocus(designHomeId === 11 ? 'house11' : 'house9');
                  setShowCatalog(false);
                  setDesktopPopover(null);
                  setShowGardenStudio(false);
                }
              }}
              aria-pressed={appMode === 'design'}
              title={
                appMode === 'design'
                  ? 'Exit Design Mode'
                  : `Add, move, import IKEA/store URLs & edit furniture (House #${designHomeId})`
              }
              className={`h-11 pl-4 pr-5 rounded-full text-sm font-semibold flex items-center gap-2 shadow-lg ring-4 transition cursor-pointer ${
                appMode === 'design'
                  ? `bg-stone-900 hover:bg-stone-800 text-white ${isSupportDesign ? 'ring-amber-500/50' : 'ring-emerald-500/40'}`
                  : isSupportDesign
                    ? 'bg-amber-500 hover:bg-amber-600 text-white ring-amber-500/25 hover:ring-amber-500/35'
                    : 'bg-emerald-700 hover:bg-emerald-800 text-white ring-emerald-700/20 hover:ring-emerald-700/30'
              }`}
            >
              <Paintbrush className="w-[18px] h-[18px]" />
              <span>{appMode === 'design' ? 'Done designing' : `Design House ${designHomeId}`}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowNavHelp(true)}
            title="How to Navigate in 3D"
            aria-label="How to Navigate in 3D"
            className="w-10 h-10 rounded-full bg-white/92 backdrop-blur-md border border-stone-200/85 shadow-md text-stone-700 hover:bg-white hover:text-stone-900 flex items-center justify-center transition cursor-pointer"
          >
            <HelpCircle className="w-5 h-5 text-emerald-700" />
          </button>

          {user ? (
            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => setShowUserMenu((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={showUserMenu}
                title={`${user.displayName} (House #${user.homeId})`}
                className="w-10 h-10 rounded-full bg-white/92 backdrop-blur-md border border-stone-200/85 shadow-md flex items-center justify-center hover:bg-white transition cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center shadow-xs">
                  {user.displayName.slice(0, 1).toUpperCase()}
                </span>
              </button>

              {showUserMenu && (
                <div
                  role="menu"
                  className="absolute right-0 top-12 w-64 bg-white rounded-2xl shadow-2xl border border-stone-200 py-1.5 z-50"
                >
                  <div className="px-3.5 py-2.5 border-b border-stone-100">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-stone-900 truncate">{user.displayName}</span>
                      <span className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        House #{user.homeId}
                      </span>
                    </div>
                    <div className="text-xs text-stone-500 truncate mt-0.5">{user.email}</div>
                  </div>
                  <div className="py-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowUserMenu(false);
                        setAccountModalTab('profile');
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5 text-stone-500" />
                      Account Settings
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowUserMenu(false);
                        setShowQuality(true);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                    >
                      <Gauge className="w-3.5 h-3.5 text-stone-500" />
                      Graphics quality
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowUserMenu(false);
                        setShowEditors(true);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-stone-700 hover:bg-stone-50 flex items-center gap-2 cursor-pointer"
                    >
                      <Users className="w-3.5 h-3.5 text-emerald-700" />
                      House #{user.homeId} Editors
                    </button>
                    {user.isSuperAdmin && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowUserMenu(false);
                          setAccountModalTab('admin-media');
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-emerald-800 hover:bg-emerald-50/70 flex items-center gap-2 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                        Super Admin
                      </button>
                    )}
                    {user.isSuperAdmin && (
                      <div className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs text-stone-700">
                        <span title="Super admin: choose which house Design edits (support)">Design house</span>
                        <div role="group" aria-label="House to design (super admin)" className="flex items-center gap-1 font-semibold">
                          {[9, 11].map((h) => (
                            <button
                              key={h}
                              type="button"
                              aria-pressed={designHomeId === h}
                              onClick={() => {
                                setSupportHomeId(h === user.homeId ? null : h);
                                if (appMode === 'design') setFocus(h === 11 ? 'house11' : 'house9');
                              }}
                              className={`h-6 px-2.5 rounded-full transition cursor-pointer ${
                                designHomeId === h
                                  ? h === user.homeId
                                    ? 'bg-emerald-700 text-white'
                                    : 'bg-amber-500 text-white'
                                  : 'bg-stone-100 text-stone-600 hover:bg-stone-200'
                              }`}
                            >
                              #{h}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="border-t border-stone-100 pt-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleLogout}
                      className="w-full px-3.5 py-2 text-left text-xs font-medium text-rose-700 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setLoginNotice(null);
                setResetToken(null);
                setShowLogin(true);
              }}
              title="Sign in to Design"
              aria-label="Sign in to Design"
              className="h-10 px-3.5 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 shadow-md transition cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign in</span>
            </button>
          )}
        </div>

        {site && <CompassRose sunAzimuthDeg={sunInfo.azimuthDeg} sunIsDay={sunInfo.isDay} />}
      </div>

      {/* MOBILE (< lg): Top-Left Minimap in Walk mode (or '?' Help in Orbit/2D), Top-Right Compass + Hamburger Menu, Bottom Horizontal Row */}
      <div className="lg:hidden safe-top fixed top-3 left-3 z-30 pointer-events-none">
        {cameraMode === 'walk' && site ? (
          <WalkMinimap
            houses={site.houses}
            parcels={site.siteConfig.parcels}
            walkerPoseRef={walkerPoseRef}
            collisionMaps={collisionMaps}
            locationLabel={walkLocationLabel}
            onTeleport={(wx, wz) => setTeleportTarget([wx, wz])}
          />
        ) : (
          <button
            type="button"
            onClick={() => setShowNavHelp(true)}
            aria-label="How to Navigate in 3D"
            title="How to Navigate in 3D"
            className="pointer-events-auto w-10 h-10 rounded-full bg-white/92 sm:backdrop-blur-md border border-stone-200/85 shadow-md text-stone-700 hover:bg-white flex items-center justify-center cursor-pointer"
          >
            <HelpCircle className="w-5 h-5 text-emerald-700" />
          </button>
        )}
      </div>

      <div className="lg:hidden safe-top fixed top-3 right-3 z-30 flex items-center gap-2 pointer-events-auto">
        {site && (
          <div className="scale-90 origin-right">
            <CompassRose sunAzimuthDeg={sunInfo.azimuthDeg} sunIsDay={sunInfo.isDay} />
          </div>
        )}
        <button
          type="button"
          onClick={() => setShowMobileMenu(true)}
          aria-label="Open menu"
          className="relative w-10 h-10 rounded-full bg-white/92 sm:backdrop-blur-md border border-stone-200/85 shadow-md text-stone-800 hover:bg-white flex items-center justify-center cursor-pointer"
        >
          <Menu className="w-5 h-5" />
          {user && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-600" />}
        </button>
      </div>

      <div className="lg:hidden safe-bottom fixed bottom-3 left-2.5 right-2.5 z-20 flex justify-center pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-1 bg-white/94 sm:backdrop-blur-md border border-stone-200/90 shadow-lg rounded-2xl p-1 max-w-full overflow-x-auto">
          {([
            ['orbit', 'Orbit', Compass],
            ['walk', 'Walk', Footprints],
            ['plan2d', 'Plan', MapPin],
          ] as [CameraMode, string, typeof Compass][]).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => handleCameraModeChange(id)}
              className={`px-2.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1 shrink-0 transition cursor-pointer ${
                cameraMode === id ? 'bg-emerald-700 text-white shadow-xs' : 'text-stone-700 hover:bg-stone-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
          <div className="w-px h-5 bg-stone-200 mx-0.5 shrink-0" />
          {([
            ['site', 'Site'],
            ['house9', '#9'],
            ['house11', '#11'],
          ] as [FocusTarget, string][]).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => handleFocusClick(id)}
              className={`px-2.5 py-2 rounded-xl text-xs font-semibold shrink-0 transition cursor-pointer ${
                focus === id ? 'bg-stone-900 text-white' : 'text-stone-700 hover:bg-stone-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {showMobileMenu && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/40 sm:backdrop-blur-xs flex justify-end"
          onClick={() => setShowMobileMenu(false)}
        >
          <div
            className="w-80 max-w-[90vw] h-[100dvh] bg-white shadow-2xl border-l border-stone-200 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="safe-top px-4 py-3.5 border-b border-stone-200 flex items-center justify-between bg-stone-50/80 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <Home className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-stone-900 leading-tight truncate">La Poterie 3D</div>
                  <div className="text-[11px] text-stone-500 truncate">
                    {user ? `${user.displayName} · House #${user.homeId}` : 'Guest Viewer'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileMenu(false)}
                aria-label="Close menu"
                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-200/70 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 pb-10 space-y-4">
              {user ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setAppMode('view');
                      setShowMobileMenu(false);
                    }}
                    className={`py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                      appMode === 'view' ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-700'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" /> View Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAppMode('design');
                      setFocus(designHomeId === 11 ? 'house11' : 'house9');
                      setShowCatalog(false);
                      setShowMobileMenu(false);
                    }}
                    className={`py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                      appMode === 'design'
                        ? isSupportDesign
                          ? 'bg-amber-500 text-white'
                          : 'bg-emerald-700 text-white'
                        : isSupportDesign
                          ? 'bg-amber-50 text-amber-800 border border-amber-200'
                          : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    }`}
                  >
                    <Paintbrush className="w-3.5 h-3.5" /> Design #{designHomeId}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileMenu(false);
                    setLoginNotice(null);
                    setResetToken(null);
                    setShowLogin(true);
                  }}
                  className="w-full py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" /> Sign in to Design
                </button>
              )}

              {cameraMode === 'walk' && (
                <div className="space-y-2.5 p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200/80">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-900">
                      Walkthrough
                    </span>
                    <span className="text-[11px] font-medium text-emerald-700 truncate max-w-[140px]">
                      {walkLocationLabel}
                    </span>
                  </div>

                  <div className={`grid ${user ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5`}>
                    {user && (
                      <button
                        type="button"
                        onClick={() => setGhostMode((v) => !v)}
                        className={`px-2 py-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                          ghostMode
                            ? 'bg-violet-600 text-white'
                            : 'bg-white text-stone-800 border border-stone-200'
                        }`}
                      >
                        <span>{ghostMode ? 'Pass walls' : 'Solid walls'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={cycleLightMode}
                      className={`px-2 py-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer capitalize ${
                        lightMode === 'on'
                          ? 'bg-amber-600 text-white'
                          : lightMode === 'auto'
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-white text-stone-700 border border-stone-200'
                      }`}
                    >
                      <span>Lights: {lightMode}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowJoystick((v) => !v)}
                      className={`px-2 py-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                        showJoystick
                          ? 'bg-emerald-700 text-white'
                          : 'bg-white text-stone-700 border border-stone-200'
                      }`}
                    >
                      <span>Stick {showJoystick ? 'On' : 'Off'}</span>
                    </button>
                  </div>

                  {user && (
                    <>
                      <div className="flex flex-wrap gap-1">
                        {family.map((f) => {
                          const isSel = Math.abs(eyeHeightM - f.eyeHeightM) < 0.015;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => {
                                setEyeHeightM(f.eyeHeightM);
                                saveWalkPrefs(f.eyeHeightM, walkSpeedMps);
                              }}
                              className={`px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer ${
                                isSel
                                  ? 'bg-emerald-700 text-white'
                                  : 'bg-white text-stone-700 border border-stone-200'
                              }`}
                            >
                              {f.displayName} ({f.eyeHeightM.toFixed(2)}m)
                            </button>
                          );
                        })}
                      </div>

                      <label className="block space-y-0.5">
                        <div className="flex justify-between text-[11px] text-stone-700">
                          <span>Eye height</span>
                          <span className="font-semibold tabular-nums">{eyeHeightM.toFixed(2)} m</span>
                        </div>
                        <input
                          type="range"
                          min={1.2}
                          max={2.1}
                          step={0.02}
                          value={eyeHeightM}
                          onChange={(e) => setEyeHeightM(Number(e.target.value))}
                          onTouchEnd={() => saveWalkPrefs(eyeHeightM, walkSpeedMps)}
                          className="w-full h-6 accent-emerald-700"
                        />
                      </label>
                    </>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[11px] text-stone-700">
                      <span>Walk speed</span>
                      {user && (
                        <span className="font-semibold tabular-nums">
                          {walkSpeedMps.toFixed(1)} m/s{isRunning ? ' (2× Run)' : ''}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {WALK_SPEED_PRESETS.map((preset) => {
                        const selected = Math.abs(walkSpeedMps - preset.speed) < 0.6;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setWalkSpeedMps(preset.speed);
                              saveWalkPrefs(eyeHeightM, preset.speed);
                            }}
                            className={`py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                              selected
                                ? 'bg-emerald-700 text-white'
                                : 'bg-white border border-stone-200 text-stone-700'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={toggleRunning}
                        className={`py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                          isRunning
                            ? 'bg-amber-400 text-stone-950'
                            : 'bg-white border border-stone-200 text-stone-700'
                        }`}
                      >
                        Run
                      </button>
                    </div>
                    {user && (
                      <input
                        type="range"
                        min={1.0}
                        max={10.0}
                        step={0.5}
                        value={walkSpeedMps}
                        onChange={(e) => setWalkSpeedMps(Number(e.target.value))}
                        onTouchEnd={() => saveWalkPrefs(eyeHeightM, walkSpeedMps)}
                        className="w-full h-6 accent-emerald-700"
                      />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[11px] text-stone-700">
                      <span>Field of View (FOV)</span>
                      <span className="font-semibold tabular-nums">{Math.round(walkFovDeg)}°</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {WALK_FOV_PRESETS.map((preset) => {
                        const selected = Math.abs(walkFovDeg - preset.fov) <= 4;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => setWalkFovDeg(preset.fov)}
                            className={`py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                              selected
                                ? 'bg-emerald-700 text-white'
                                : 'bg-white border border-stone-200 text-stone-700'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                    {user && (
                      <input
                        type="range"
                        min={48}
                        max={105}
                        step={1}
                        value={walkFovDeg}
                        onChange={(e) => setWalkFovDeg(Number(e.target.value))}
                        className="w-full h-6 accent-emerald-700"
                      />
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMenu(false);
                      setShowNavHelp(true);
                    }}
                    className="w-full py-1.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-[11px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-emerald-700" /> Controls &amp; Navigation Help
                  </button>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">
                  {user ? 'Map Layers' : 'View Options'}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {cameraMode !== 'plan2d' && (
                    <button
                      type="button"
                      onClick={() => setShowRoofs((v) => !v)}
                      className={`px-2.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                        showRoofs ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" /> Roofs
                    </button>
                  )}
                  {user && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowDronePhoto((v) => !v)}
                        className={`px-2.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                          showDronePhoto ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                        }`}
                      >
                        <MapPin className="w-3.5 h-3.5" /> Drone
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowParcels((v) => !v)}
                        className={`px-2.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                          showParcels ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                        }`}
                      >
                        <Layers className="w-3.5 h-3.5" /> Plot Lines
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowContext((v) => !v)}
                        className={`px-2.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                          showContext ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                        }`}
                      >
                        <Trees className="w-3.5 h-3.5" /> Surroundings
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowJoystick((v) => !v)}
                    className={`${user ? 'col-span-2' : ''} px-2.5 py-2 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                      showJoystick ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-stone-100 text-stone-600'
                    }`}
                  >
                    <Gamepad2 className="w-3.5 h-3.5" /> Stick: {showJoystick ? 'On' : 'Off'}
                  </button>
                </div>
              </div>

              {site && (
                <div className="space-y-1.5 min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">Sun &amp; Daylight</div>
                  <SunControls
                    sun={sun}
                    onChange={setSun}
                    lat={site.siteConfig.origin.lat}
                    lon={site.siteConfig.origin.lon}
                    activeHouse={activeBioHouse}
                    lightMode={lightMode}
                    onLightModeChange={setLightMode}
                    inline
                  />
                </div>
              )}

              {site && user && (
                <div className="space-y-1.5 min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">Drone Timeline</div>
                  <DroneTimeline
                    captures={droneCaptures}
                    timelinePos={droneTimelinePos}
                    houseOpacity={houseOpacity}
                    showDronePhoto={showDronePhoto}
                    isAdmin={Boolean(user?.isAdmin)}
                    onTimelineChange={setDroneTimelinePos}
                    onHouseOpacityChange={setHouseOpacity}
                    onToggleDronePhoto={() => setShowDronePhoto((v) => !v)}
                    onPreviewAlign={handlePreviewAlign}
                    onCapturesChanged={handleCapturesChanged}
                    embedded
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">
                  {user ? `House #${user.homeId} Tools` : 'Explore'}
                </div>
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMenu(false);
                      setShowBookmarks(true);
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-medium flex items-center gap-2.5 cursor-pointer"
                  >
                    <Bookmark className="w-4 h-4 text-emerald-700" /> Saved Views &amp; Guided Tour
                  </button>

                  {user ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMobileMenu(false);
                          setShowGardenStudio(true);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-medium flex items-center gap-2.5 cursor-pointer"
                      >
                        <Flower2 className="w-4 h-4 text-emerald-700" /> Garden &amp; 10-Yr Growth Studio
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMobileMenu(false);
                          setShowPrintPack(true);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-medium flex items-center gap-2.5 cursor-pointer"
                      >
                        <Printer className="w-4 h-4 text-emerald-700" /> Printable 2D Plan &amp; Sun Study
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowMobileMenu(false);
                          setShowShoppingList(true);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-medium flex items-center justify-between cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5">
                          <ShoppingBag className="w-4 h-4 text-emerald-700" /> House #{user.homeId} Shopping List
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-stone-200 text-[10px] font-semibold">
                          {ownHouseSummary.count}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowNavPad((v) => !v);
                          setShowMobileMenu(false);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-medium flex items-center justify-between cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5">
                          <Gamepad2 className="w-4 h-4 text-emerald-700" /> On-Screen Arrows
                        </span>
                        <span className="text-[10px] font-semibold text-stone-500">{showNavPad ? 'ON' : 'OFF'}</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMenu(false);
                        setShowNavHelp(true);
                      }}
                      className="w-full px-3 py-2.5 rounded-xl bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-medium flex items-center gap-2.5 cursor-pointer"
                    >
                      <HelpCircle className="w-4 h-4 text-emerald-700" /> How to Navigate in 3D
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMenu(false);
                      setShowQuality(true);
                    }}
                    className="w-full px-3 py-2.5 rounded-xl bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-medium flex items-center gap-2.5 cursor-pointer"
                  >
                    <Gauge className="w-4 h-4 text-emerald-700" /> Graphics quality
                  </button>
                </div>
              </div>

              {user && (
                <div className="pt-2 border-t border-stone-200 space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMenu(false);
                      setAccountModalTab('profile');
                    }}
                    className="w-full px-3 py-2 rounded-xl hover:bg-stone-100 text-stone-700 text-xs font-medium flex items-center gap-2.5 cursor-pointer"
                  >
                    <Settings className="w-4 h-4 text-stone-500" /> Account Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMenu(false);
                      setShowEditors(true);
                    }}
                    className="w-full px-3 py-2 rounded-xl hover:bg-stone-100 text-stone-700 text-xs font-medium flex items-center gap-2.5 cursor-pointer"
                  >
                    <Users className="w-4 h-4 text-emerald-700" /> House #{user.homeId} Editors
                  </button>
                  {user.isSuperAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMenu(false);
                        setAccountModalTab('admin-media');
                      }}
                      className="w-full px-3 py-2 rounded-xl hover:bg-emerald-50 text-emerald-800 text-xs font-medium flex items-center gap-2.5 cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4 text-emerald-700" /> Super Admin
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMenu(false);
                      handleLogout();
                    }}
                    className="w-full px-3 py-2 rounded-xl hover:bg-rose-50 text-rose-700 text-xs font-medium flex items-center gap-2.5 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Contextual Top-Left Stack (ONLY shown in Walk mode or Design mode — cleared of left rail and top-right HUD on desktop!) */}
      <div
        ref={topLeftStackRef}
        className="safe-top absolute top-14 lg:top-3 left-2.5 right-2.5 lg:left-[88px] lg:right-(--hud-right) z-25 flex flex-col gap-1.5 pointer-events-none"
        style={
          {
            // 12 px screen margin + cluster width (incl. 4 px pill ring) + 16 px breathing room.
            // Fallback before first measurement / without ResizeObserver: the old reserved widths.
            '--hud-right': topRightClusterW > 0 ? `${12 + topRightClusterW + 4 + 16}px` : user ? '360px' : '11rem',
          } as CSSProperties
        }
      >
        {/* Polished Walkthrough HUD (flows directly beneath header — never overlaps!) */}
        {cameraMode === 'walk' && !studio.selectedItem && (
          <WalkthroughHud
            isLoggedIn={Boolean(user)}
            family={family}
            eyeHeightM={eyeHeightM}
            walkSpeedMps={walkSpeedMps}
            walkFovDeg={walkFovDeg}
            isRunning={isRunning}
            ghostMode={ghostMode}
            lightMode={lightMode}
            locationLabel={walkLocationLabel}
            showJoystick={showJoystick}
            joystickRef={joystickRef}
            nearbyDoor={nearbyDoor}
            onEyeHeightChange={setEyeHeightM}
            onWalkSpeedChange={setWalkSpeedMps}
            onWalkFovChange={setWalkFovDeg}
            onCommitWalkPrefs={saveWalkPrefs}
            onToggleRunning={toggleRunning}
            onToggleGhost={() => setGhostMode((v) => !v)}
            onCycleLightMode={cycleLightMode}
            onToggleJoystick={() => setShowJoystick((v) => !v)}
            onInteractDoor={requestDoorInteract}
          />
        )}

        {/* Mobile Orbit Analog Stick (effortless forward/back/left/right movement on phones!) */}
        {cameraMode === 'orbit' && showJoystick && !studio.selectedItem && (
          <div className="lg:hidden">
            <VirtualThumbstick joystickRef={joystickRef} />
          </div>
        )}

        {/* Design Mode Toolbar + Finishes Studio Toggle (flows directly beneath header — never overlaps mobile header!) */}
        <Suspense fallback={null}>
          {editableHouseId && (
            <div className="self-start flex flex-wrap items-center gap-1.5 max-w-full">
              <DesignToolbar
                homeId={editableHouseId}
                showCatalog={showCatalog}
                showScenarios={showScenarios}
                scenarioCount={studio.scenarios.length}
                magneticSnap={studio.magneticSnap}
                measureMode={studio.measureMode}
                measurementCount={studio.measurements.length}
                canUndo={studio.canUndo}
                canRedo={studio.canRedo}
                undoLabel={studio.undoLabel}
                redoLabel={studio.redoLabel}
                liveConnected={studio.liveConnected}
                houseItemCount={ownHouseSummary.count}
                houseTotalEur={ownHouseSummary.total}
                onToggleCatalog={() => {
                  setShowCatalog((v) => {
                    const next = !v;
                    if (next) {
                      setShowScenarios(false);
                      setShowFinishes(false);
                      setShowGardenStudio(false);
                      setPlacingGardenItem(null);
                    }
                    return next;
                  });
                }}
                onToggleScenarios={() => {
                  setShowScenarios((v) => {
                    const next = !v;
                    if (next) {
                      setShowCatalog(false);
                      setShowFinishes(false);
                      setShowGardenStudio(false);
                      setPlacingGardenItem(null);
                    }
                    return next;
                  });
                }}
                onOpenImporter={() => setShowImporter(true)}
                onToggleSnap={() => studio.setMagneticSnap((v) => !v)}
                onToggleMeasure={studio.toggleMeasureMode}
                onClearMeasurements={async () => {
                  if (await confirmAction({ title: 'Clear all measurements?', confirmLabel: 'Clear' })) studio.clearMeasurements();
                }}
                onUndo={studio.undo}
                onRedo={studio.redo}
                onOpenShoppingList={() => setShowShoppingList(true)}
              />
              <button
                type="button"
                onClick={() => {
                  setShowFinishes((v) => {
                    const next = !v;
                    if (next) {
                      setShowCatalog(false);
                      setShowScenarios(false);
                      setShowGardenStudio(false);
                      setPlacingGardenItem(null);
                      studio.setPlacingCatalogItem(null);
                    }
                    return next;
                  });
                }}
                className={`pointer-events-auto px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-md border transition cursor-pointer ${
                  showFinishes
                    ? 'bg-emerald-600 text-white border-emerald-400'
                    : 'bg-emerald-950/92 text-emerald-50 border-emerald-500/40 hover:bg-emerald-900'
                }`}
                title="Customize room floors, walls, accent walls, ceilings, and kitchen cabinet finishes"
              >
                <Palette className="w-3.5 h-3.5" />
                Finishes
              </button>
              <button
                type="button"
                aria-pressed={fixtureEditHomeId !== null}
                onClick={() => {
                  if (fixtureEditHomeId !== null) {
                    setFixtureEditMode(null);
                    return;
                  }
                  setShowFinishes(false);
                  setShowCatalog(false);
                  setShowScenarios(false);
                  setShowGardenStudio(false);
                  setPlacingGardenItem(null);
                  studio.setPlacingCatalogItem(null);
                  studio.setSelectedItemId(null);
                  setFixtureEditMode(editableHouseId);
                }}
                className={`pointer-events-auto px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-md border transition cursor-pointer ${
                  fixtureEditHomeId !== null
                    ? 'bg-emerald-600 text-white border-emerald-400'
                    : 'bg-emerald-950/92 text-emerald-50 border-emerald-500/40 hover:bg-emerald-900'
                }`}
                title="Move, add or remove sockets, outdoor sockets and taps"
              >
                <Plug className="w-3.5 h-3.5" />
                Sockets & taps
              </button>
            </div>
          )}
        </Suspense>

        {/* House 11 Estimated Elevations Banner (dismissible so it never blocks the view) */}
        {house11?.estimatedElevations && focus === 'house11' && !dismissedHouse11Note && (
          <div className="pointer-events-auto self-center flex items-center gap-2 bg-amber-50/95 border border-amber-300 text-amber-900 px-3 py-1.5 rounded-xl shadow-sm text-xs max-w-md">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>{house11.estimatedNote}</span>
            <button
              type="button"
              onClick={() => setDismissedHouse11Note(true)}
              aria-label="Dismiss note"
              className="p-0.5 rounded hover:bg-amber-200/70 text-amber-700 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* 2D Plan Hint & Electrical/Plumbing Overlay Toggle (flows beneath header) */}
        {cameraMode === 'plan2d' && !studio.selectedItem && (
          <div className="pointer-events-auto self-end bg-white/92 sm:backdrop-blur-md border border-stone-200/80 shadow-md rounded-xl p-3 space-y-2 max-w-xs">
            <div className="text-xs text-stone-600">
              {editableHouseId
                ? 'Drag items in 2D to arrange, or switch to View mode to tap-to-teleport.'
                : 'Drag to pan · Scroll to zoom · Tap a room or garden to teleport into Walkthrough.'}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-stone-600 shrink-0">Room labels</span>
              <div role="radiogroup" aria-label="Room labels" className="flex flex-1 rounded-lg bg-stone-100 p-0.5">
                {(
                  [
                    ['hover', 'On hover'],
                    ['all', 'All'],
                    ['off', 'Off'],
                  ] as const
                ).map(([mode, text]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={planLabels === mode}
                    onClick={() => setPlanLabels(mode)}
                    className={`flex-1 px-2 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      planLabels === mode ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
            {user && (
              <button
                onClick={() => setShowTechOverlay((v) => !v)}
                className={`w-full px-3 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                  showTechOverlay
                    ? 'bg-sky-700 text-white'
                    : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                {showTechOverlay ? 'Hide' : 'Show'} Electrical (#9) &amp; Plumbing (#11) PDFs
              </button>
            )}
          </div>
        )}
      </div>

      {/* Catalog Drawer, Scenarios Panel, Finish Studio Panel & Item Info Card (lazy-loaded on demand) */}
      <Suspense fallback={null}>
        {editableHouseId && editableHouse && showCatalog && (
          <CatalogDrawer
            catalog={studio.catalog}
            homeId={editableHouseId}
            placingItem={studio.placingCatalogItem}
            onSelectForClickPlace={studio.setPlacingCatalogItem}
            onQuickPlace={(cat) => {
              studio.placeCatalogItem(editableHouse, cat);
              if (typeof window !== 'undefined' && window.innerWidth < 768) {
                setShowCatalog(false);
              }
            }}
            onCreateCustom={(payload, placeNow) => {
              const p = studio.createCustomCatalogItem(editableHouse, payload, placeNow);
              if (placeNow && typeof window !== 'undefined' && window.innerWidth < 768) {
                setShowCatalog(false);
              }
              return p;
            }}
            onClose={() => setShowCatalog(false)}
          />
        )}

        {editableHouseId && showScenarios && (
          <ScenariosPanel
            homeId={editableHouseId}
            scenarios={studio.scenarios}
            loading={studio.scenariosLoading}
            currentItemCount={ownHouseSummary.count}
            currentTotalEur={ownHouseSummary.total}
            onSaveScenario={studio.saveScenario}
            onApplyScenario={studio.applyScenario}
            onDeleteScenario={studio.deleteScenario}
            onCompareScenarios={studio.compareScenarios}
            onClose={() => setShowScenarios(false)}
          />
        )}

        {editableHouseId && editableHouse && showFinishes && (
          <FinishStudioPanel
            house={editableHouse}
            finishes={roomFinishes}
            selectedRoomId={selectedFinishRoomId}
            saving={finishSaving}
            error={finishError}
            onSelectRoom={setSelectedFinishRoomId}
            onApplyFinish={handleApplyFinish}
            onApplyFloorToWholeHouse={handleApplyFloorToWholeHouse}
            onResetRoom={handleResetRoomFinishes}
            onResetHouse={handleResetHouseFinishes}
            onClose={() => setShowFinishes(false)}
          />
        )}

        {fixtureEditHomeId !== null && editableHouse && editableHouse.id === fixtureEditHomeId && (
          <FixtureEditCard house={editableHouse} onClose={() => setFixtureEditMode(null)} />
        )}

        {studio.selectedItem && selectedHouse && fixtureEditHomeId === null && (
          <ItemInfoCard
            item={studio.selectedItem}
            house={selectedHouse}
            canEdit={Boolean(editableHouseId && studio.selectedItem.homeId === editableHouseId)}
            canStartEdit={Boolean(user && studio.selectedItem.homeId === designHomeId && appMode !== 'design')}
            inDesignMode={Boolean(editableHouseId)}
            rotationStepDeg={studio.rotationStepDeg}
            onChangeRotationStep={studio.setRotationStepDeg}
            onStartEdit={() => {
              setAppMode('design');
              setShowCatalog(false);
              setShowScenarios(false);
              setShowFinishes(false);
              setShowGardenStudio(false);
              setDesktopPopover(null);
            }}
            onClose={() => studio.setSelectedItemId(null)}
            onDone={closeItemCard}
            onUpdate={(it, patch) => studio.commitItemUpdate(it, patch)}
            onDuplicate={(it) => studio.duplicateItem(selectedHouse, it)}
            onDelete={requestDeleteItem}
            onToast={studio.showToast}
            registerDone={registerItemCardDone}
            onReplaceWithUrl={(it) => {
              if (appMode !== 'design') {
                setAppMode('design');
                setShowCatalog(false);
                setShowScenarios(false);
                setShowFinishes(false);
                setShowGardenStudio(false);
                setDesktopPopover(null);
              }
              setReplacingItem(it);
              setShowImporter(true);
            }}
            onNudge={(it, dx, dz) => studio.nudgeItem(selectedHouse, it, dx, dz)}
            nudgeStepCm={studio.nudgeStepCm}
            onChangeNudgeStep={studio.setNudgeStepCm}
            onRotate={(it, deltaRad) => studio.rotateItem(it, deltaRad, selectedHouse)}
            onRotateByStep={(it, stepDeg, dir) => studio.rotateItemByStep(it, stepDeg, dir, selectedHouse)}
          />
        )}
      </Suspense>

      {/* Toast notification (placement, partner conflict refresh, errors) */}
      {/* Always-mounted live region: screen readers announce content that changes inside it. */}
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-24 lg:bottom-6 left-1/2 -translate-x-1/2 z-[70] max-w-[calc(100vw-2rem)] pointer-events-none"
      >
      {studio.toast && (
        <div
          key={studio.toast.key}
          className="animate-toast-in pl-3 pr-4 py-2.5 rounded-xl bg-stone-900/95 text-white text-xs font-medium shadow-xl border border-stone-700 flex items-center gap-2"
        >
          {studio.toast.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : studio.toast.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-stone-300 shrink-0" />
          )}
          <span className="truncate">{studio.toast.message}</span>
        </div>
      )}
      </div>


      {/* Optional Bottom-Right Widgets: Desktop WalkMinimap (mobile has it top-left so right corner stays 100% free for camera look!) + NavControlPad if toggled */}
      {site && (cameraMode === 'walk' || showNavPad) && (
        <div className="safe-bottom fixed bottom-18 lg:bottom-4 right-3 lg:right-4 z-20 flex items-end gap-2 pointer-events-none">
          {showNavPad && <NavControlPad cameraMode={cameraMode} />}
          {cameraMode === 'walk' && (
            <div className="hidden lg:block">
              <WalkMinimap
                houses={site.houses}
                parcels={site.siteConfig.parcels}
                walkerPoseRef={walkerPoseRef}
                collisionMaps={collisionMaps}
                locationLabel={walkLocationLabel}
                onTeleport={(wx, wz) => setTeleportTarget([wx, wz])}
              />
            </div>
          )}
        </div>
      )}

      {/* Outdoor Garden & Landscaping Studio Panel (owners only) */}
      <Suspense fallback={null}>
        {showGardenStudio && user && (
          <GardenStudioPanel
            catalog={gardenCatalog}
            items={gardenItems}
            simYears={gardenSimYears}
            onSimYearsChange={setGardenSimYears}
            editableHouseId={gardenEditableHouseId}
            placingCatalogItem={placingGardenItem}
            onSelectForPlace={(cat) => {
              setPlacingGardenItem(cat);
              if (cat) studio.setPlacingCatalogItem(null);
            }}
            selectedItem={selectedGardenItem}
            onSelectItem={(it) => setSelectedGardenItemId(it ? it.id : null)}
            onUpdateItem={handleUpdateGardenItem}
            onDeleteItem={handleDeleteGardenItem}
            onClose={() => {
              setShowGardenStudio(false);
              setPlacingGardenItem(null);
            }}
          />
        )}
      </Suspense>

      {/* Super-Admin Gaussian Splatting Panel */}
      <Suspense fallback={null}>
        {isSuperAdmin && showSplatPanel && (
          <SplatPanel
            splats={splats}
            activeSplatId={activeSplatId}
            splatVisible={splatVisible}
            splatOpacity={splatOpacity}
            draftAlign={splatDraftAlign}
            gizmoEnabled={splatGizmoEnabled}
            gizmoMode={splatGizmoMode}
            cameraMode={cameraMode}
            status={splatStatus}
            onSelectSplat={(id) => setActiveSplatId(id)}
            onToggleVisible={() => setSplatVisible((v) => !v)}
            onOpacityChange={setSplatOpacity}
            onDraftAlignChange={setSplatDraftAlign}
            onToggleGizmo={() => {
              setSplatGizmoEnabled((v) => {
                const next = !v;
                if (next && cameraMode !== 'orbit') setCameraMode('orbit');
                return next;
              });
            }}
            onGizmoModeChange={setSplatGizmoMode}
            onSplatsChanged={(nextList, selectId) => {
              setSplats(nextList);
              if (selectId !== undefined) {
                setActiveSplatId(selectId);
                if (selectId) setSplatVisible(true);
                else setSplatVisible(false);
              }
            }}
            onClose={() => setShowSplatPanel(false)}
          />
        )}
      </Suspense>

      {/* 3D Canvas */}
      {site ? (
        <Scene3D
          site={site}
          droneCaptures={effectiveDroneCaptures}
          droneTimelinePos={droneTimelinePos}
          showDronePhoto={showDronePhoto}
          showParcels={showParcels}
          showRoofs={showRoofs}
          showContext={showContext}
          showTechOverlay={showTechOverlay}
          planLabels={planLabels}
          houseOpacity={houseOpacity}
          focus={focus}
          focusSeq={focusSeq}
          onFocusHouse={handleFocusClick}
          cameraMode={cameraMode}
          sun={sun}
          eyeHeightM={eyeHeightM}
          walkSpeedMps={walkSpeedMps}
          walkFovDeg={walkFovDeg}
          ghostMode={ghostMode}
          lightMode={lightMode}
          collisionMaps={collisionMaps}
          walkerPoseRef={walkerPoseRef}
          joystickRef={joystickRef}
          onLocationChange={setWalkLocationLabel}
          onNearbyDoorChange={setNearbyDoor}
          editableHouseId={editableHouseId}
          teleportTarget={teleportTarget}
          onTeleportFromPlan={handleTeleportFromPlan}
          placedItems={studio.placedItems}
          selectedItemId={studio.selectedItemId}
          magneticSnap={studio.magneticSnap}
          placingCatalogItem={studio.placingCatalogItem}
          onSelectItem={(it: PlacedItem | null) => {
            studio.setSelectedItemId(it ? it.id : null);
            if (it) {
              setDesktopPopover(null);
              setShowGardenStudio(false);
            }
          }}
          onPreviewTransform={studio.previewTransform}
          onCommitTransform={(it, patch) => {
            studio.commitItemUpdate(it, patch);
          }}
          onPlaceAtPoint={(house: HouseMeta, localPt: { x: number; y: number; z: number }) => {
            if (studio.placingCatalogItem) {
              studio.placeCatalogItem(house, studio.placingCatalogItem, localPt);
            }
          }}
          roomFinishes={roomFinishes}
          selectedFinishRoomId={selectedFinishRoomId || null}
          finishStudioOpen={Boolean(editableHouseId && showFinishes)}
          onSelectFinishRoom={setSelectedFinishRoomId}
          activeSplat={isSuperAdmin ? activeSplat : null}
          splatVisible={isSuperAdmin && splatVisible}
          splatOpacity={splatOpacity}
          splatAlign={splatDraftAlign}
          splatGizmoEnabled={isSuperAdmin && splatGizmoEnabled}
          splatGizmoMode={splatGizmoMode}
          onSplatAlignChange={setSplatDraftAlign}
          onSplatStatusChange={setSplatStatus}
          measureMode={studio.measureMode}
          measurements={studio.measurements}
          pendingMeasureStart={studio.pendingMeasureStart}
          onMeasurePickPoint={studio.pickMeasurePoint}
          onDeleteMeasurement={studio.deleteMeasurement}

          cameraSnapshotRef={cameraSnapshotRef}
          cameraFlightTarget={cameraFlightTarget}
          onUserCameraInterrupt={handleUserCameraInterrupt}

          gardenItems={gardenItems}
          gardenCatalog={gardenCatalog}
          gardenSimYears={gardenSimYears}
          gardenEditableHouseId={gardenEditableHouseId}
          selectedGardenItemId={selectedGardenItemId}
          placingGardenItem={placingGardenItem}
          onSelectGardenItem={(it) => setSelectedGardenItemId(it ? it.id : null)}
          onPlaceGardenAtPoint={handlePlaceGardenAtPoint}
          onPreviewGardenMove={handlePreviewGardenMove}
          onCommitGardenMove={handleCommitGardenMove}
        />
      ) : (
        <div className="h-full w-full flex items-center justify-center text-stone-500 text-sm">
          Loading La Poterie 3D…
        </div>
      )}

      <BootProgress siteLoaded={!!site} />

      {/* First-load house picker prompt */}
      {showHousePicker && (
        <HouseWelcomeModal
          onSelectHouse={handleSelectInitialHouse}
          onDismiss={() => setShowHousePicker(false)}
        />
      )}

      {/* Wave 5: Saved Camera Bookmarks & Cinematic Guided Tour */}
      {showNavHelp && <NavigationHelpModal onClose={dismissNavHelp} />}
      {showQuality && (
        <Suspense fallback={null}>
          <GraphicsQualityModal onClose={() => setShowQuality(false)} />
        </Suspense>
      )}

      <BookmarksPanel
        open={showBookmarks}
        onClose={() => setShowBookmarks(false)}
        bookmarks={bookmarks}
        onBookmarksChange={setBookmarks}
        user={user}
        sun={sun}
        onSunChange={setSun}
        cameraSnapshotRef={cameraSnapshotRef}
        onFlyToBookmark={handleFlyToBookmark}
        tourActive={tourActive}
        onTourActiveChange={setTourActive}
        tourCancelSeq={tourCancelSeq}
      />

      <Suspense fallback={null}>
        {showLogin && (
          <LoginModal
            onSuccess={handleLoginSuccess}
            onClose={() => {
              setShowLogin(false);
              setLoginNotice(null);
              setResetToken(null);
            }}
            initialNotice={loginNotice}
            resetToken={resetToken}
          />
        )}
        {user?.mustChangePassword && (
          <ForcePasswordChangeModal user={user} onChanged={handleUserUpdated} onSignOut={handleLogout} />
        )}
        {accountModalTab && user && (
          <AccountSettingsModal
            user={user}
            initialTab={accountModalTab}
            onUserUpdated={handleUserUpdated}
            onDroneCapturesChanged={handleCapturesChanged}
            onOpenSplats={() => {
              setAccountModalTab(null);
              setDesktopPopover(null);
              setShowBookmarks(false);
              studio.setSelectedItemId(null);
              setShowSplatPanel(true);
            }}
            onClose={() => setAccountModalTab(null)}
          />
        )}
        {showEditors && user && <EditorsModal homeId={user.homeId} onClose={() => setShowEditors(false)} />}
        {showImporter && editableHouseId && editableHouse && (
          <ImportModal
            homeId={editableHouseId}
            replacingItem={replacingItem}
            onReplaceItem={async (target, payload) => {
              await studio.commitItemUpdate(target, {
                name: payload.name,
                category: payload.category,
                store: payload.store,
                priceEur: payload.priceEur,
                productUrl: payload.productUrl,
                imageUrl: payload.imageUrl,
                modelUrl: payload.modelUrl,
                modelRotationY: payload.modelRotationY,
                widthCm: payload.widthCm,
                depthCm: payload.depthCm,
                heightCm: payload.heightCm,
                color: payload.color,
                shape: payload.shape,
                isPlanar: payload.isPlanar,
              });
            }}
            onSaveAndPlace={(payload, placeNow) =>
              studio.createCustomCatalogItem(editableHouse, payload, placeNow, resolveImportPlacement()?.point)
            }
            getPlacementRoomName={() => resolveImportPlacement()?.room.name ?? null}
            onBulkCommitted={() => {
              setShowShoppingList(true);
            }}
            initialDraft={shopDraft}
            onClose={() => {
              setShowImporter(false);
              setReplacingItem(null);
              setShopDraft(null);
            }}
          />
        )}

        {showShoppingList && user && (
          <ShoppingListModal
            items={studio.placedItems.filter((it) => it.homeId === designHomeId)}
            defaultHomeId={designHomeId ?? user.homeId}
            onSelectItem={(it) => {
              studio.setSelectedItemId(it.id);
              setFocus(it.homeId === 9 ? 'house9' : 'house11');
            }}
            onClose={() => setShowShoppingList(false)}
          />
        )}

        {showPrintPack && user && site && (
          <PrintExportModal
            site={site}
            items={studio.placedItems}
            defaultHomeId={designHomeId ?? user.homeId}
            onClose={() => setShowPrintPack(false)}
          />
        )}
      </Suspense>
    </div>
  );
}
