import type {
  AdminSettings,
  AdminSettingsPatch,
  Ai3dJob,
  BulkParsedItem,
  CameraBookmark,
  CameraMode,
  CatalogItem,
  DroneAlign,
  DroneCapture,
  FamilyMember,
  ImportDraft,
  ImportStatus,
  OpenRouterModelsResponse,
  PlacedItem,
  PlacedItemPatch,
  SitePayload,
  SplatAlign,
  SplatCapture,
  UserProfile,
} from './types';

export class ApiError extends Error {
  status: number;
  payload: Record<string, unknown>;
  constructor(message: string, status: number, payload: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData;
  const hasBody = init?.body !== undefined && init?.body !== null;
  const headers: Record<string, string> =
    isFormData || !hasBody
      ? { ...((init?.headers as Record<string, string>) ?? {}) }
      : { 'Content-Type': 'application/json', ...((init?.headers as Record<string, string>) ?? {}) };
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : `Request failed (${res.status})`,
      res.status,
      data
    );
  }
  return data as T;
}

export interface AuthProviders {
  google: { enabled: boolean };
  email: { enabled: boolean };
}

export interface AccountDetails {
  user: UserProfile;
  googleLinked: boolean;
  hasPassword: boolean;
  activeSessionCount: number;
}

export interface AdminUserRow extends UserProfile {
  isCore: boolean;
  googleLinked: boolean;
  activeSessionCount: number;
  lastSeenAt: string | null;
}

export interface AdminIntegrations {
  googleOAuth: {
    configured: boolean;
    clientIdMasked: string;
    clientSecretMasked: string;
    callbackPath: string;
  };
  scalewayTem: {
    configured: boolean;
    region: string;
    projectIdMasked: string;
    fromEmail: string;
    secretKeyMasked: string;
  };
}

export interface SystemHealth {
  dbSizeBytes: number;
  dbMainBytes: number;
  dbWalBytes: number;
  diskUsage: {
    smallBytes: number;
    smallFileCount: number;
    splatsBytes: number;
    splatsFileCount: number;
  };
  ai3dQuota: {
    usedToday: number;
    dailyCap: number;
    remainingToday: number;
  };
  recentJobs: Array<{
    id: string;
    homeId: number;
    provider: string;
    status: string;
    modelUrl: string;
    error: string;
    countedTowardQuota: boolean;
    userName: string;
    createdAt: string;
    updatedAt: string;
  }>;
  counts: {
    activeSessions: number;
    expiredSessions: number;
    importCacheEntries: number;
    emailTokens: number;
  };
}

export interface MaintenanceCleanupResult {
  ok: boolean;
  clearedExpiredSessions: number;
  clearedEmailTokens: number;
  clearedImportCache: number;
}

export type { SplatCapture };

export const api = {
  me: () => apiFetch<{ user: UserProfile | null; family: FamilyMember[] }>('/api/auth/me'),
  authProviders: () => apiFetch<AuthProviders>('/api/auth/providers'),
  login: (identifier: string, password: string) =>
    apiFetch<{ user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),
  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST', body: '{}' }),
  requestMagicLink: (email: string) =>
    apiFetch<{ ok: boolean }>('/api/auth/magic-link', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  requestPasswordReset: (email: string) =>
    apiFetch<{ ok: boolean }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPasswordWithToken: (token: string, newPassword: string) =>
    apiFetch<{ ok: boolean; user: UserProfile }>('/api/auth/reset-password-token', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    }),
  updateProfile: (payload: { eyeHeightM?: number; walkSpeedMps?: number }) =>
    apiFetch<{ user: UserProfile }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  account: () => apiFetch<AccountDetails>('/api/account'),
  updateAccountProfile: (payload: {
    displayName?: string;
    email?: string;
    eyeHeightM?: number;
    walkSpeedMps?: number;
  }) =>
    apiFetch<{ user: UserProfile }>('/api/account/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  changePassword: (payload: { currentPassword?: string; newPassword: string }) =>
    apiFetch<{ ok: boolean; revokedSessions: number }>('/api/account/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  signOutOtherDevices: () =>
    apiFetch<{ ok: boolean; revokedSessions: number; activeSessionCount: number }>(
      '/api/account/sign-out-other-devices',
      { method: 'POST', body: '{}' }
    ),
  unlinkGoogle: () =>
    apiFetch<{ ok: boolean; googleLinked: boolean }>('/api/account/unlink-google', {
      method: 'POST',
      body: '{}',
    }),
  site: () => apiFetch<SitePayload>('/api/site'),
  houseEditors: () => apiFetch<{ homeId: number; editors: UserProfile[] }>('/api/house/editors'),
  addHouseEditor: (payload: { displayName: string; email: string; password: string }) =>
    apiFetch<{ editor: UserProfile }>('/api/house/editors', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removeHouseEditor: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/house/editors/${id}`, { method: 'DELETE' }),
  adminUsers: () => apiFetch<{ users: AdminUserRow[] }>('/api/admin/users'),
  adminAddUser: (payload: { displayName: string; email: string; password: string; homeId: 9 | 11 }) =>
    apiFetch<{ user: AdminUserRow }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  adminUpdateUserEmails: (userId: number, payload: { email?: string; altEmails?: string[] | string }) =>
    apiFetch<{ user: AdminUserRow }>(`/api/admin/users/${userId}/emails`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminDeleteUser: (userId: number) =>
    apiFetch<{ ok: boolean }>(`/api/admin/users/${userId}`, { method: 'DELETE' }),
  adminRevokeSessions: (userId: number) =>
    apiFetch<{ ok: boolean; revokedSessions: number }>(`/api/admin/users/${userId}/revoke-sessions`, {
      method: 'POST',
      body: '{}',
    }),
  adminResetPassword: (userId: number, newPassword: string) =>
    apiFetch<{ ok: boolean }>('/api/admin/reset-password', {
      method: 'POST',
      body: JSON.stringify({ userId, newPassword }),
    }),
  adminSettings: () => apiFetch<{ settings: AdminSettings }>('/api/admin/settings'),
  adminOpenRouterModels: (refresh = false) =>
    apiFetch<OpenRouterModelsResponse>(
      refresh ? '/api/admin/openrouter-models?refresh=1' : '/api/admin/openrouter-models'
    ),
  updateAdminSettings: (payload: AdminSettingsPatch) =>
    apiFetch<{ ok: boolean; settings: AdminSettings }>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  adminIntegrations: () => apiFetch<AdminIntegrations>('/api/admin/integrations'),
  adminSendTestEmail: (toEmail?: string) =>
    apiFetch<{ ok: boolean; toEmail: string; messageId: string }>('/api/admin/test-email', {
      method: 'POST',
      body: JSON.stringify(toEmail ? { toEmail } : {}),
    }),
  adminSystemHealth: () => apiFetch<SystemHealth>('/api/admin/system-health'),
  adminCleanupMaintenance: (clearImportCache = true) =>
    apiFetch<MaintenanceCleanupResult>('/api/admin/maintenance/cleanup', {
      method: 'POST',
      body: JSON.stringify({ clearImportCache }),
    }),
  adminUploadSplat: (formData: FormData) =>
    apiFetch<{ splat: SplatCapture }>('/api/admin/splats', {
      method: 'POST',
      body: formData,
    }),
  adminDeleteSplat: (id: string) =>
    apiFetch<{ ok: boolean; id: string }>(`/api/admin/splats/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Phase 1B: Catalog & Placed Items
  catalog: () => apiFetch<{ items: CatalogItem[] }>('/api/catalog'),
  createCatalogItem: (payload: Omit<CatalogItem, 'id' | 'isStarter'>) =>
    apiFetch<{ item: CatalogItem }>('/api/catalog', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  items: (homeId?: number) =>
    apiFetch<{ items: PlacedItem[] }>(homeId ? `/api/items?homeId=${homeId}` : '/api/items'),
  createItem: (payload: Omit<PlacedItem, 'id' | 'isLocked' | 'placedById' | 'placedByName' | 'version' | 'createdAt' | 'updatedAt'>) =>
    apiFetch<{ item: PlacedItem }>('/api/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateItem: (id: number, payload: PlacedItemPatch) =>
    apiFetch<{ item: PlacedItem }>(`/api/items/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteItem: (id: number) =>
    apiFetch<{ ok: boolean; id: number; homeId: number }>(`/api/items/${id}`, {
      method: 'DELETE',
    }),

  // Phase 2: Super-admin Gaussian Splatting
  splats: () => apiFetch<{ splats: SplatCapture[] }>('/api/splats'),
  uploadSplat: (
    file: File,
    meta: { label: string; date: string },
    onProgress?: (pct: number) => void
  ): Promise<{ splat: SplatCapture }> =>
    new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('label', meta.label);
      form.append('date', meta.date);
      form.append('file', file, file.name);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/splats/upload');
      xhr.withCredentials = true;
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
      xhr.onload = () => {
        let data: Record<string, unknown> = {};
        try {
          data = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
        } catch {
          // non-JSON response
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data as { splat: SplatCapture });
        } else {
          reject(
            new ApiError(
              typeof data.error === 'string' ? data.error : `Upload failed (${xhr.status})`,
              xhr.status,
              data
            )
          );
        }
      };
      xhr.onerror = () => reject(new ApiError('Network error during upload', 0, {}));
      xhr.send(form);
    }),
  updateSplat: (id: string, payload: { label?: string; date?: string; align?: SplatAlign }) =>
    apiFetch<{ splat: SplatCapture }>(`/api/splats/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteSplat: (id: string) =>
    apiFetch<{ ok: boolean; id: string }>(`/api/splats/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  // Phase 1C: Drone Build-Progress Timeline
  droneCaptures: () => apiFetch<{ captures: DroneCapture[] }>('/api/drone'),
  uploadDroneCapture: (formData: FormData) =>
    apiFetch<{ capture: DroneCapture }>('/api/drone', {
      method: 'POST',
      body: formData,
    }),
  updateDroneCapture: (
    id: string,
    payload: { date?: string; label?: string; align?: Partial<DroneAlign> }
  ) =>
    apiFetch<{ capture: DroneCapture }>(`/api/drone/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteDroneCapture: (id: string) =>
    apiFetch<{ ok: boolean; id: string }>(`/api/drone/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Phase 1C: Smart IKEA / Web / Quick-Paste / Bulk / AI 3D Importer
  importStatus: () => apiFetch<ImportStatus>('/api/import/status'),
  /** Claims a shop-button import waiting for this user (null when there is none). */
  pendingImport: async (): Promise<ImportDraft | null> => {
    const res = await fetch('/api/import/pending', { credentials: 'same-origin' });
    if (res.status !== 200) return null;
    const body = (await res.json()) as { draft?: ImportDraft };
    return body.draft ?? null;
  },
  importFromUrl: (url: string) =>
    apiFetch<{
      blocked: boolean;
      cached?: boolean;
      fallback?: 'quick-paste';
      message?: string;
      draft: Partial<ImportDraft>;
    }>('/api/import/url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  importQuickPaste: (payload: {
    text: string;
    name?: string;
    store?: string;
    productUrl?: string;
    imageDataUrl?: string;
  }) =>
    apiFetch<{ draft: ImportDraft }>('/api/import/quick-paste', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadGlb: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiFetch<{
      modelUrl: string;
      sizeBytes: number;
      triangleCount: number;
      originalTriangleCount: number;
      texturesResized: number;
      boundsM: { width: number; height: number; depth: number };
      suggestedName: string;
      suggestedDimensionsCm: { widthCm: number; depthCm: number; heightCm: number };
    }>('/api/import/glb', {
      method: 'POST',
      body: form,
    });
  },
  parseIkeaBulkText: (text: string) =>
    apiFetch<{
      items: BulkParsedItem[];
      articleCount: number;
      totalUnits: number;
      totalEur: number;
    }>('/api/import/ikea-bulk', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  parseIkeaBulkPdf: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return apiFetch<{
      items: BulkParsedItem[];
      articleCount: number;
      totalUnits: number;
      totalEur: number;
    }>('/api/import/ikea-bulk', {
      method: 'POST',
      body: form,
    });
  },
  commitIkeaBulk: (payload: {
    homeId: number;
    items: BulkParsedItem[];
    addToShoppingList: boolean;
    roomId?: string;
    roomName?: string;
    tryFetchGlb?: boolean;
  }) =>
    apiFetch<{
      catalogCreated: number;
      placedCreated: number;
      catalogItems: CatalogItem[];
      placedItems: PlacedItem[];
    }>('/api/import/ikea-bulk/commit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importIkeaKitchenLayout: async (payload: {
    homeId: number;
    file?: File;
    text?: string;
    plannerJson?: string;
    bulkItems?: BulkParsedItem[];
  }): Promise<IkeaKitchenLayoutResponse> => {
    if (payload.file) {
      const fd = new FormData();
      fd.append('homeId', String(payload.homeId));
      fd.append('file', payload.file);
      const res = await fetch('/api/import/ikea-kitchen-layout', {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new ApiError((data as { error?: string }).error || `HTTP ${res.status}`, res.status, data);
      return data as IkeaKitchenLayoutResponse;
    }
    return apiFetch<IkeaKitchenLayoutResponse>('/api/import/ikea-kitchen-layout', {
      method: 'POST',
      body: JSON.stringify({
        homeId: payload.homeId,
        text: payload.text,
        plannerJson: payload.plannerJson,
        bulkItems: payload.bulkItems,
      }),
    });
  },
  commitIkeaKitchenLayout: (payload: {
    homeId: number;
    units: PlannedKitchenUnitDto[];
    replaceExistingKitchen?: boolean;
    tryFetchGlb?: boolean;
  }) =>
    apiFetch<{
      homeId: number;
      roomId: string;
      roomName: string;
      replacedCount: number;
      catalogCreated: number;
      placedCreated: number;
      catalogItems: CatalogItem[];
      placedItems: PlacedItem[];
    }>('/api/import/ikea-kitchen-layout/commit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  startAi3d: (payload: {
    imageUrl: string;
    productUrl?: string;
    articleNumber?: string;
    name?: string;
    category?: string;
    shape?: string;
    isPlanar?: boolean;
    /** Set only after the person agreed to the cost. Without it the server answers 402 for paid jobs. */
    confirmCost?: boolean;
  }) =>
    apiFetch<{ cached: boolean; job: Ai3dJob; quota: ImportStatus }>('/api/import/ai-3d', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  pollAi3d: (jobId: string) =>
    apiFetch<{ job: Ai3dJob; quota: ImportStatus }>(`/api/import/ai-3d/${encodeURIComponent(jobId)}`),

  // Wave 5: Saved Design Scenarios ("Option A vs Option B")
  scenarios: (homeId?: number) =>
    apiFetch<{ scenarios: DesignScenario[] }>(
      homeId ? `/api/scenarios?homeId=${homeId}` : '/api/scenarios'
    ),
  createScenario: (payload: { homeId: number; name: string; description?: string }) =>
    apiFetch<{ scenario: DesignScenario }>('/api/scenarios', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  applyScenario: (id: number) =>
    apiFetch<{
      ok: boolean;
      scenarioId: number;
      scenarioName: string;
      homeId: number;
      count: number;
      items: PlacedItem[];
      previousItems: PlacedItem[];
    }>(`/api/scenarios/${id}/apply`, {
      method: 'POST',
      body: '{}',
    }),
  restoreScenarioLayout: (homeId: number, items: PlacedItem[]) =>
    apiFetch<{ ok: boolean; homeId: number; count: number; items: PlacedItem[] }>(
      '/api/scenarios/restore',
      {
        method: 'POST',
        body: JSON.stringify({ homeId, items }),
      }
    ),
  deleteScenario: (id: number) =>
    apiFetch<{ ok: boolean; id: number; homeId: number }>(`/api/scenarios/${id}`, {
      method: 'DELETE',
    }),
  compareScenarios: (a: number, b: number) =>
    apiFetch<ScenarioComparison>(`/api/scenarios/compare?a=${a}&b=${b}`),

  // Wave 5: Saved Camera Bookmarks & Guided Tour
  bookmarks: (homeId?: number) =>
    apiFetch<{ bookmarks: CameraBookmark[] }>(
      homeId ? `/api/bookmarks?homeId=${homeId}` : '/api/bookmarks'
    ),
  bookmark: (id: string) =>
    apiFetch<{ bookmark: CameraBookmark }>(`/api/bookmarks/${encodeURIComponent(id)}`),
  createBookmark: (payload: {
    homeId?: number | null;
    title: string;
    description?: string;
    posX: number;
    posY: number;
    posZ: number;
    targetX: number;
    targetY: number;
    targetZ: number;
    sunMonth: number;
    sunHour: number;
    mode: CameraMode;
  }) =>
    apiFetch<{ bookmark: CameraBookmark }>('/api/bookmarks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateBookmark: (
    id: string,
    payload: {
      title?: string;
      description?: string;
      homeId?: number | null;
      sunMonth?: number;
      sunHour?: number;
      mode?: CameraMode;
      sortOrder?: number;
    }
  ) =>
    apiFetch<{ bookmark: CameraBookmark }>(`/api/bookmarks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  reorderBookmarks: (orderedIds: string[]) =>
    apiFetch<{ bookmarks: CameraBookmark[] }>('/api/bookmarks/reorder', {
      method: 'POST',
      body: JSON.stringify({ orderedIds }),
    }),
  deleteBookmark: (id: string) =>
    apiFetch<{ ok: boolean; id: string }>(`/api/bookmarks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Wave 5: Interior Material & Finish Studio
  finishes: (homeId?: number) =>
    apiFetch<{ finishes: import('./lib/finishCatalog').RoomFinishRecord[] }>(
      homeId ? `/api/finishes?homeId=${homeId}` : '/api/finishes'
    ),
  setFinish: (payload: {
    homeId: number;
    roomId: string;
    surface: import('./lib/finishCatalog').FinishSurface;
    finishId: string;
  }) =>
    apiFetch<{ ok: boolean; homeId: number; finishes: import('./lib/finishCatalog').RoomFinishRecord[] }>(
      '/api/finishes',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),
  setFinishesBatch: (payload: {
    homeId: number;
    entries: Array<{
      roomId: string;
      surface: import('./lib/finishCatalog').FinishSurface;
      finishId: string;
    }>;
  }) =>
    apiFetch<{ ok: boolean; homeId: number; finishes: import('./lib/finishCatalog').RoomFinishRecord[] }>(
      '/api/finishes',
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      }
    ),
  resetFinishes: (payload: {
    homeId: number;
    roomId?: string;
    surface?: import('./lib/finishCatalog').FinishSurface;
  }) =>
    apiFetch<{ ok: boolean; homeId: number; finishes: import('./lib/finishCatalog').RoomFinishRecord[] }>(
      '/api/finishes/reset',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  // Wave 5: Outdoor Garden & Landscaping Studio
  garden: (homeId?: number) =>
    apiFetch<{ items: GardenItem[]; catalog: GardenCatalogItem[] }>(
      homeId ? `/api/garden?homeId=${homeId}` : '/api/garden'
    ),
  createGardenItem: (payload: {
    homeId: number;
    catalogId: string;
    label?: string;
    x: number;
    z: number;
    rotationY?: number;
    scale?: number;
    plantedYearOffset?: number;
    notes?: string;
  }) =>
    apiFetch<{ item: GardenItem }>('/api/garden', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateGardenItem: (
    id: number,
    payload: Partial<{
      label: string;
      x: number;
      z: number;
      rotationY: number;
      scale: number;
      plantedYearOffset: number;
      notes: string;
    }>
  ) =>
    apiFetch<{ item: GardenItem }>(`/api/garden/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteGardenItem: (id: number) =>
    apiFetch<{ ok: boolean; id: number; homeId: number }>(`/api/garden/${id}`, {
      method: 'DELETE',
    }),
};

export type GardenCategory = 'trees' | 'hedges_beds' | 'structures_lighting';
export type GardenGrowthRate = 'none' | 'slow' | 'medium' | 'fast';
export type GardenFoliageBehavior = 'evergreen' | 'deciduous' | 'seasonal_crop' | 'static';

export interface GardenSizeSpec {
  heightM: number;
  radiusM: number;
  widthM: number;
  depthM: number;
}

export interface GardenCatalogItem {
  id: string;
  name: string;
  frenchName: string;
  category: GardenCategory;
  renderKind: string;
  description: string;
  plantingSize: GardenSizeSpec;
  mature10YrSize: GardenSizeSpec;
  growthRate: GardenGrowthRate;
  foliageBehavior: GardenFoliageBehavior;
  emissiveAtNight: boolean;
  estimatedCostEur: number;
  foliageColor: string;
  winterColor: string;
  accentColor: string;
  trunkRatio: number;
}

export interface GardenItem {
  id: number;
  homeId: number;
  catalogId: string;
  label: string;
  x: number;
  z: number;
  rotationY: number;
  scale: number;
  plantedYearOffset: number;
  notes: string;
  updatedBy: number | null;
  updatedAt: string;
}


export interface DesignScenario {
  id: number;
  homeId: number;
  name: string;
  description: string;
  itemCount: number;
  totalEur: number;
  items: Array<
    Omit<PlacedItem, 'id' | 'homeId' | 'placedById' | 'placedByName' | 'version' | 'createdAt' | 'updatedAt'>
  >;
  createdBy: number | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScenarioDiffItem {
  name: string;
  category: string;
  store: string;
  roomName: string;
  priceEur: number;
  quantity: number;
  totalEur: number;
}

export interface ScenarioComparison {
  scenarioA: {
    id: number;
    homeId: number;
    name: string;
    description: string;
    itemCount: number;
    totalEur: number;
  };
  scenarioB: {
    id: number;
    homeId: number;
    name: string;
    description: string;
    itemCount: number;
    totalEur: number;
  };
  itemCountDelta: number;
  budgetDeltaEur: number;
  keptCount: number;
  added: ScenarioDiffItem[];
  removed: ScenarioDiffItem[];
}

export interface PlannedKitchenUnitDto {
  tempId: string;
  articleNumber: string;
  name: string;
  kind: 'tall' | 'base' | 'wall' | 'island' | 'appliance' | 'stool' | 'hardware';
  placeIn3d: boolean;
  mountType: 'floor' | 'wall';
  widthCm: number;
  depthCm: number;
  heightCm: number;
  unitPriceEur: number;
  color: string;
  shape: string;
  x: number;
  y: number;
  z: number;
  rotationY: number;
  source: 'planner-json' | 'vision-ai' | 'auto-layout';
}

export interface IkeaKitchenLayoutResponse {
  homeId: 9 | 11;
  roomId: string;
  roomName: string;
  source: 'planner-json' | 'vision-ai' | 'auto-layout';
  kitchenBounds: [number, number, number, number];
  roomBounds: [number, number, number, number];
  units: PlannedKitchenUnitDto[];
  placedCount: number;
  hardwareCount: number;
  totalEur: number;
  warnings: string[];
}




