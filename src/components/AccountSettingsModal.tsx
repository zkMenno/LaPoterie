import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { confirmAction } from './ConfirmDialog';
import {
  Activity,
  Box,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  ExternalLink,
  HardDrive,
  KeyRound,
  Link2,
  LogOut,
  Mail,
  RefreshCw,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlink,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  api,
  type AccountDetails,
  type AdminIntegrations,
  type AdminUserRow,
  type AuthProviders,
  type SplatCapture,
  type SystemHealth,
} from '../api';
import type {
  AdminSettings,
  AdminSettingsPatch,
  DroneCapture,
  SecretSettingStatus,
  UserProfile,
} from '../types';
import { OpenRouterModelPicker } from './OpenRouterModelPicker';

export type AccountTab =
  | 'profile'
  | 'security'
  | 'connected'
  | 'admin-users'
  | 'admin-media'
  | 'admin-integrations'
  | 'admin-health';

interface Props {
  user: UserProfile;
  initialTab?: AccountTab;
  onUserUpdated: (user: UserProfile) => void;
  onDroneCapturesChanged?: (next: DroneCapture[], focusCaptureId?: string) => void;
  /** Super admin: open the 3D scan (Gaussian splat) panel. It used to be a left-rail button. */
  onOpenSplats?: () => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTimestamp(ts: string | null | undefined): string {
  if (!ts) return 'Never';
  const normalized = ts.includes('T') ? ts : `${ts.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function SourceBadge({ status }: { status: SecretSettingStatus }) {
  if (status.source === 'admin') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
        <CheckCircle2 className="w-3 h-3" />
        Saved ({status.masked})
      </span>
    );
  }
  if (status.source === 'env') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-800 border border-sky-200">
        Server .env ({status.masked})
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-stone-100 text-stone-500 border border-stone-200">
      Not set
    </span>
  );
}

export function AccountSettingsModal({
  user,
  initialTab = 'profile',
  onUserUpdated,
  onDroneCapturesChanged,
  onOpenSplats,
  onClose,
}: Props) {
  const isSuperAdmin = Boolean(user.isSuperAdmin);
  const resolvedInitialTab: AccountTab =
    !isSuperAdmin && initialTab.startsWith('admin-') ? 'profile' : initialTab;
  const [tab, setTab] = useState<AccountTab>(resolvedInitialTab);

  // Account state
  const [account, setAccount] = useState<AccountDetails | null>(null);
  const [providers, setProviders] = useState<AuthProviders | null>(null);

  // Profile tab state
  const [displayName, setDisplayName] = useState(user.displayName);
  const [email, setEmail] = useState(user.email);
  const [eyeHeightM, setEyeHeightM] = useState(user.eyeHeightM);
  const [walkSpeedMps, setWalkSpeedMps] = useState(user.walkSpeedMps);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Security tab state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [securityNotice, setSecurityNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Connected login tab state
  const [unlinkingGoogle, setUnlinkingGoogle] = useState(false);
  const [connectedNotice, setConnectedNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Super Admin: Family Accounts
  const [adminUsers, setAdminUsers] = useState<AdminUserRow[]>([]);
  const [resetPasswords, setResetPasswords] = useState<Record<number, string>>({});
  const [altEmailsDrafts, setAltEmailsDrafts] = useState<Record<number, string>>({});
  const [adminUsersNotice, setAdminUsersNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Super Admin: Drone & Gaussian Splats
  const todayIso = new Date().toISOString().slice(0, 10);
  const [droneCaptures, setDroneCaptures] = useState<DroneCapture[]>([]);
  const [droneDate, setDroneDate] = useState(todayIso);
  const [droneLabel, setDroneLabel] = useState('');
  const [droneFile, setDroneFile] = useState<File | null>(null);
  const [uploadingDrone, setUploadingDrone] = useState(false);
  const [droneNotice, setDroneNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [splats, setSplats] = useState<SplatCapture[]>([]);
  const [splatDate, setSplatDate] = useState(todayIso);
  const [splatTitle, setSplatTitle] = useState('');
  const [splatFile, setSplatFile] = useState<File | null>(null);
  const [uploadingSplat, setUploadingSplat] = useState(false);
  const [splatNotice, setSplatNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Super Admin: API Keys & Integrations
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [integrations, setIntegrations] = useState<AdminIntegrations | null>(null);
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [openRouterModel, setOpenRouterModel] = useState('');
  const [tripoKey, setTripoKey] = useState('');
  const [meshyKey, setMeshyKey] = useState('');
  const [dailyCap, setDailyCap] = useState('15');
  const [showSecrets, setShowSecrets] = useState(false);
  const [savingAi, setSavingAi] = useState(false);
  const [aiNotice, setAiNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [testEmailTo, setTestEmailTo] = useState(user.email);
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [temNotice, setTemNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Super Admin: System & Quota Health
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [healthNotice, setHealthNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadAccount = useCallback(() => {
    api.account()
      .then((res) => {
        setAccount(res);
        setDisplayName(res.user.displayName);
        setEmail(res.user.email);
        setEyeHeightM(res.user.eyeHeightM);
        setWalkSpeedMps(res.user.walkSpeedMps);
      })
      .catch(() => {});
  }, []);

  const loadAdminUsers = useCallback(() => {
    if (!isSuperAdmin) return;
    api.adminUsers()
      .then((res) => {
        setAdminUsers(res.users);
        const drafts: Record<number, string> = {};
        for (const u of res.users) {
          drafts[u.id] = (u.altEmails ?? []).join(', ');
        }
        setAltEmailsDrafts(drafts);
      })
      .catch((err) => setAdminUsersNotice({ kind: 'err', text: err.message }));
  }, [isSuperAdmin]);

  const loadAdminMedia = useCallback(() => {
    if (!isSuperAdmin) return;
    api.droneCaptures()
      .then((res) => setDroneCaptures(res.captures))
      .catch((err) => setDroneNotice({ kind: 'err', text: err.message }));
    api.splats()
      .then((res) => setSplats(res.splats))
      .catch((err) => setSplatNotice({ kind: 'err', text: err.message }));
  }, [isSuperAdmin]);

  const loadAdminIntegrations = useCallback(() => {
    if (!isSuperAdmin) return;
    api.adminSettings()
      .then((res) => {
        setSettings(res.settings);
        setOpenRouterModel(res.settings.openRouterModel.value);
        setDailyCap(String(res.settings.ai3dDailyCap.value));
      })
      .catch((err) => setAiNotice({ kind: 'err', text: err.message }));
    api.adminIntegrations()
      .then((res) => setIntegrations(res))
      .catch(() => {});
  }, [isSuperAdmin]);

  const loadSystemHealth = useCallback(() => {
    if (!isSuperAdmin) return;
    setLoadingHealth(true);
    api.adminSystemHealth()
      .then((res) => setHealth(res))
      .catch((err) => setHealthNotice({ kind: 'err', text: err.message }))
      .finally(() => setLoadingHealth(false));
  }, [isSuperAdmin]);

  useEffect(() => {
    loadAccount();
    api.authProviders().then(setProviders).catch(() => {});
  }, [loadAccount]);

  useEffect(() => {
    if (tab === 'admin-users') loadAdminUsers();
    else if (tab === 'admin-media') loadAdminMedia();
    else if (tab === 'admin-integrations') loadAdminIntegrations();
    else if (tab === 'admin-health') loadSystemHealth();
  }, [tab, loadAdminUsers, loadAdminMedia, loadAdminIntegrations, loadSystemHealth]);

  // --- Standard Handlers ---
  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setProfileNotice(null);
    try {
      const res = await api.updateAccountProfile({
        displayName: displayName.trim(),
        email: email.trim().toLowerCase(),
        eyeHeightM,
        walkSpeedMps,
      });
      onUserUpdated(res.user);
      setAccount((prev) => (prev ? { ...prev, user: res.user } : prev));
      setProfileNotice({ kind: 'ok', text: 'Profile updated.' });
    } catch (err) {
      setProfileNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update profile',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setSecurityNotice(null);
    if (newPassword.length < 8) {
      setSecurityNotice({ kind: 'err', text: 'New password must be at least 8 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setSecurityNotice({ kind: 'err', text: 'New passwords do not match.' });
      return;
    }
    setSavingPassword(true);
    try {
      const res = await api.changePassword({
        currentPassword: currentPassword || undefined,
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      loadAccount();
      setSecurityNotice({
        kind: 'ok',
        text:
          res.revokedSessions > 0
            ? `Password updated. Signed out ${res.revokedSessions} other device(s).`
            : 'Password updated.',
      });
    } catch (err) {
      setSecurityNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update password',
      });
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleSignOutOthers() {
    setRevokingOthers(true);
    setSecurityNotice(null);
    try {
      const res = await api.signOutOtherDevices();
      setAccount((prev) =>
        prev ? { ...prev, activeSessionCount: res.activeSessionCount } : prev
      );
      setSecurityNotice({
        kind: 'ok',
        text:
          res.revokedSessions > 0
            ? `Signed out ${res.revokedSessions} other active session(s).`
            : 'No other devices were signed in.',
      });
    } catch (err) {
      setSecurityNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to sign out other devices',
      });
    } finally {
      setRevokingOthers(false);
    }
  }

  async function handleUnlinkGoogle() {
    setUnlinkingGoogle(true);
    setConnectedNotice(null);
    try {
      await api.unlinkGoogle();
      setAccount((prev) => (prev ? { ...prev, googleLinked: false } : prev));
      setConnectedNotice({ kind: 'ok', text: 'Google account unlinked.' });
    } catch (err) {
      setConnectedNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to unlink Google',
      });
    } finally {
      setUnlinkingGoogle(false);
    }
  }

  // --- Super Admin Handlers ---
  async function handleAdminResetPassword(target: AdminUserRow) {
    const pw = resetPasswords[target.id] ?? '';
    if (pw.length < 8) {
      setAdminUsersNotice({ kind: 'err', text: 'Password must be at least 8 characters.' });
      return;
    }
    setAdminUsersNotice(null);
    try {
      await api.adminResetPassword(target.id, pw);
      setResetPasswords((prev) => ({ ...prev, [target.id]: '' }));
      setAdminUsersNotice({
        kind: 'ok',
        text: `Password updated for ${target.displayName} (existing sessions cleared).`,
      });
      loadAdminUsers();
    } catch (err) {
      setAdminUsersNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Reset failed',
      });
    }
  }

  async function handleAdminRevokeSessions(target: AdminUserRow) {
    setAdminUsersNotice(null);
    try {
      const res = await api.adminRevokeSessions(target.id);
      setAdminUsersNotice({
        kind: 'ok',
        text: `Revoked ${res.revokedSessions} session(s) for ${target.displayName}.`,
      });
      loadAdminUsers();
    } catch (err) {
      setAdminUsersNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Revoke failed',
      });
    }
  }

  async function handleAdminSaveAltEmails(target: AdminUserRow) {
    setAdminUsersNotice(null);
    try {
      const raw = altEmailsDrafts[target.id] ?? '';
      const res = await api.adminUpdateUserEmails(target.id, { altEmails: raw });
      setAdminUsers((prev) => prev.map((u) => (u.id === target.id ? res.user : u)));
      setAltEmailsDrafts((prev) => ({ ...prev, [target.id]: (res.user.altEmails ?? []).join(', ') }));
      setAdminUsersNotice({
        kind: 'ok',
        text: `Updated whitelisted emails for ${target.displayName}.`,
      });
    } catch (err) {
      setAdminUsersNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save emails',
      });
    }
  }

  async function handleAdminDeleteUser(target: AdminUserRow) {
    if (!(await confirmAction({ title: `Remove ${target.displayName}?`, body: 'Their account is deleted and they can no longer sign in.', confirmLabel: 'Remove' }))) return;
    setAdminUsersNotice(null);
    try {
      await api.adminDeleteUser(target.id);
      setAdminUsersNotice({ kind: 'ok', text: `Removed ${target.displayName}.` });
      loadAdminUsers();
    } catch (err) {
      setAdminUsersNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove user',
      });
    }
  }

  async function handleUploadDrone(e: FormEvent) {
    e.preventDefault();
    if (!droneFile) {
      setDroneNotice({ kind: 'err', text: 'Select a JPEG or PNG drone photo first.' });
      return;
    }
    setUploadingDrone(true);
    setDroneNotice(null);
    try {
      const form = new FormData();
      form.append('date', droneDate);
      form.append('label', droneLabel.trim());
      form.append('file', droneFile);
      const res = await api.uploadDroneCapture(form);
      const list = await api.droneCaptures();
      setDroneCaptures(list.captures);
      onDroneCapturesChanged?.(list.captures, res.capture.id);
      setDroneLabel('');
      setDroneFile(null);
      setDroneNotice({
        kind: 'ok',
        text: `Uploaded "${res.capture.label}" (${res.capture.date}). Fine-tune alignment anytime in the Drone Timeline bar.`,
      });
    } catch (err) {
      setDroneNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Drone upload failed',
      });
    } finally {
      setUploadingDrone(false);
    }
  }

  async function handleDeleteDrone(cap: DroneCapture) {
    if (!(await confirmAction({ title: `Delete drone photo "${cap.label}"?`, body: 'The image is removed from the server.' }))) return;
    setDroneNotice(null);
    try {
      await api.deleteDroneCapture(cap.id);
      const list = await api.droneCaptures();
      setDroneCaptures(list.captures);
      onDroneCapturesChanged?.(list.captures);
      setDroneNotice({ kind: 'ok', text: `Deleted drone photo "${cap.label}".` });
    } catch (err) {
      setDroneNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not delete drone photo',
      });
    }
  }

  async function handleUploadSplat(e: FormEvent) {
    e.preventDefault();
    if (!splatFile) {
      setSplatNotice({ kind: 'err', text: 'Select a .spz, .splat, or .ply file first.' });
      return;
    }
    setUploadingSplat(true);
    setSplatNotice(null);
    try {
      const form = new FormData();
      form.append('date', splatDate);
      form.append('title', splatTitle.trim());
      form.append('file', splatFile);
      const res = await api.adminUploadSplat(form);
      const list = await api.splats();
      setSplats(list.splats);
      setSplatTitle('');
      setSplatFile(null);
      setSplatNotice({
        kind: 'ok',
        text: `Uploaded "${res.splat.title || res.splat.label}" (${formatBytes(res.splat.sizeBytes ?? res.splat.fileSizeBytes)}) to /uploads/splats/.`,
      });
    } catch (err) {
      setSplatNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Splat upload failed',
      });
    } finally {
      setUploadingSplat(false);
    }
  }

  async function handleDeleteSplat(splat: SplatCapture) {
    if (!(await confirmAction({ title: `Delete splat "${splat.title || splat.label}"?`, body: 'The file is removed from the server.' }))) return;
    setSplatNotice(null);
    try {
      await api.adminDeleteSplat(splat.id);
      const list = await api.splats();
      setSplats(list.splats);
      setSplatNotice({ kind: 'ok', text: `Deleted splat "${splat.title || splat.label}".` });
    } catch (err) {
      setSplatNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not delete splat',
      });
    }
  }

  async function handleSaveAiSettings(e: FormEvent) {
    e.preventDefault();
    setSavingAi(true);
    setAiNotice(null);

    const patch: AdminSettingsPatch = {};
    if (openRouterKey.trim()) patch.openRouterApiKey = openRouterKey.trim();
    if (tripoKey.trim()) patch.tripoApiKey = tripoKey.trim();
    if (meshyKey.trim()) patch.meshyApiKey = meshyKey.trim();

    if (settings && openRouterModel.trim() !== settings.openRouterModel.value) {
      patch.openRouterModel = openRouterModel.trim() || null;
    }

    const parsedCap = Number(dailyCap);
    if (!Number.isInteger(parsedCap) || parsedCap < 1 || parsedCap > 500) {
      setSavingAi(false);
      setAiNotice({ kind: 'err', text: 'Daily AI 3D limit must be a whole number between 1 and 500.' });
      return;
    }
    if (!settings || parsedCap !== settings.ai3dDailyCap.value) {
      patch.ai3dDailyCap = parsedCap;
    }

    if (Object.keys(patch).length === 0) {
      setSavingAi(false);
      setAiNotice({ kind: 'ok', text: 'No changes to save.' });
      return;
    }

    try {
      const res = await api.updateAdminSettings(patch);
      setSettings(res.settings);
      setOpenRouterKey('');
      setTripoKey('');
      setMeshyKey('');
      setOpenRouterModel(res.settings.openRouterModel.value);
      setDailyCap(String(res.settings.ai3dDailyCap.value));
      setAiNotice({ kind: 'ok', text: 'AI settings saved. Live immediately — no server restart needed.' });
    } catch (err) {
      setAiNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save settings',
      });
    } finally {
      setSavingAi(false);
    }
  }

  async function handleClearSecret(
    field: 'openRouterApiKey' | 'tripoApiKey' | 'meshyApiKey',
    label: string
  ) {
    if (!(await confirmAction({ title: `Remove the ${label}?`, body: 'Features that use this key stop working until you add it again.', confirmLabel: 'Remove' }))) return;
    setSavingAi(true);
    setAiNotice(null);
    try {
      const res = await api.updateAdminSettings({ [field]: null });
      setSettings(res.settings);
      setAiNotice({ kind: 'ok', text: `${label} cleared.` });
    } catch (err) {
      setAiNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : `Failed to clear ${label}`,
      });
    } finally {
      setSavingAi(false);
    }
  }

  async function handleSendTestEmail() {
    setSendingTestEmail(true);
    setTemNotice(null);
    try {
      const res = await api.adminSendTestEmail(testEmailTo.trim() || undefined);
      setTemNotice({
        kind: 'ok',
        text: `Test email sent to ${res.toEmail} (ID: ${res.messageId}).`,
      });
    } catch (err) {
      setTemNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to send test email',
      });
    } finally {
      setSendingTestEmail(false);
    }
  }

  async function handleCleanupMaintenance() {
    setCleaningUp(true);
    setHealthNotice(null);
    try {
      const res = await api.adminCleanupMaintenance(true);
      setHealthNotice({
        kind: 'ok',
        text: `Cleared ${res.clearedExpiredSessions} expired session(s), ${res.clearedEmailTokens} email token(s), and ${res.clearedImportCache} import cache entry/entries.`,
      });
      loadSystemHealth();
    } catch (err) {
      setHealthNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Cleanup failed',
      });
    } finally {
      setCleaningUp(false);
    }
  }

  const standardTabs: Array<{ id: AccountTab; label: string; icon: typeof User }> = [
    { id: 'profile', label: 'Profile', icon: User },
    { id: 'security', label: 'Security', icon: Shield },
    { id: 'connected', label: 'Connected Login', icon: Link2 },
  ];

  const adminTabs: Array<{ id: AccountTab; label: string; icon: typeof Users }> = [
    { id: 'admin-media', label: 'Drone & Splats', icon: Camera },
    { id: 'admin-integrations', label: 'API Keys & Integrations', icon: Sparkles },
    { id: 'admin-users', label: 'Family Accounts', icon: Users },
    { id: 'admin-health', label: 'System & Quota Health', icon: Activity },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Account Settings"
        className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col border border-stone-200 overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center font-semibold text-sm shrink-0">
              {user.displayName.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-stone-900 truncate">
                  {user.displayName}
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-stone-100 text-stone-700 border border-stone-200">
                  House #{user.homeId}
                </span>
                {isSuperAdmin && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                    <ShieldCheck className="w-3 h-3" />
                    Super Admin
                  </span>
                )}
              </div>
              <div className="text-xs text-stone-500 truncate">{user.email}</div>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close account settings"
            className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-100 hover:text-stone-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body with left sidebar + scrollable content */}
        <div className="flex flex-col md:flex-row flex-1 min-h-0">
          {/* Navigation Sidebar */}
          <nav className="md:w-56 shrink-0 border-b md:border-b-0 md:border-r border-stone-200 bg-stone-50/70 p-3 flex md:flex-col gap-1 overflow-x-auto">
            <div className="hidden md:block px-2.5 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
              Account
            </div>
            {standardTabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`shrink-0 px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2 cursor-pointer transition text-left ${
                  tab === id
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-stone-700 hover:bg-stone-200/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                {label}
              </button>
            ))}

            {isSuperAdmin && (
              <>
                <div className="hidden md:block px-2.5 pt-4 pb-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-700/80">
                  Super Admin
                </div>
                {adminTabs.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    className={`shrink-0 px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2 cursor-pointer transition text-left ${
                      tab === id
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'text-stone-700 hover:bg-stone-200/60'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    {label}
                  </button>
                ))}
              </>
            )}
          </nav>

          {/* Main Tab Content */}
          <div className="flex-1 overflow-y-auto p-5">
            {/* PROFILE TAB */}
            {tab === 'profile' && (
              <form onSubmit={handleSaveProfile} className="space-y-4 max-w-lg">
                <div>
                  <h3 className="text-sm font-semibold text-stone-900">Profile &amp; Walkthrough Defaults</h3>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Update your display name, sign-in email, and default first-person camera preferences.
                  </p>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1" htmlFor="acct-display-name">
                      Display Name
                    </label>
                    <input
                      id="acct-display-name"
                      type="text"
                      required
                      maxLength={40}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1" htmlFor="acct-email">
                      Email Address
                    </label>
                    <input
                      id="acct-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600"
                    />
                    <p className="text-[11px] text-stone-400 mt-1">
                      Used for password login, Google OAuth whitelist matching, and magic links.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="p-3 rounded-xl border border-stone-200 bg-stone-50/70 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-stone-700">Default Eye Height</span>
                        <span className="font-mono font-semibold text-stone-900">{eyeHeightM.toFixed(2)} m</span>
                      </div>
                      <input
                        type="range"
                        min={1.2}
                        max={2.1}
                        step={0.02}
                        value={eyeHeightM}
                        onChange={(e) => setEyeHeightM(Number(e.target.value))}
                        className="w-full accent-emerald-700"
                      />
                    </div>

                    <div className="p-3 rounded-xl border border-stone-200 bg-stone-50/70 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-stone-700">Default Walk Speed</span>
                        <span className="font-mono font-semibold text-stone-900">{walkSpeedMps.toFixed(1)} m/s</span>
                      </div>
                      <input
                        type="range"
                        min={0.4}
                        max={5.0}
                        step={0.2}
                        value={walkSpeedMps}
                        onChange={(e) => setWalkSpeedMps(Number(e.target.value))}
                        className="w-full accent-emerald-700"
                      />
                    </div>
                  </div>
                </div>

                {profileNotice && (
                  <div
                    className={`text-xs rounded-lg px-3 py-2 border ${
                      profileNotice.kind === 'ok'
                        ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                        : 'text-rose-800 bg-rose-50 border-rose-200'
                    }`}
                  >
                    {profileNotice.text}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white cursor-pointer"
                >
                  {savingProfile ? 'Saving…' : 'Save Profile'}
                </button>
              </form>
            )}

            {/* SECURITY TAB */}
            {tab === 'security' && (
              <div className="space-y-6 max-w-lg">
                <div>
                  <h3 className="text-sm font-semibold text-stone-900">Password &amp; Active Sessions</h3>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Changing your password automatically signs out all other devices.
                  </p>
                </div>

                <form onSubmit={handleChangePassword} className="space-y-3 p-4 rounded-xl border border-stone-200 bg-stone-50/40">
                  <div className="text-xs font-semibold text-stone-800 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
                    {account && !account.hasPassword ? 'Set Password (Optional)' : 'Change Password'}
                  </div>
                  {(account?.hasPassword ?? true) && (
                    <div>
                      <label className="block text-xs text-stone-600 mb-1" htmlFor="acct-curr-pw">
                        Current Password
                      </label>
                      <input
                        id="acct-curr-pw"
                        type="password"
                        autoComplete="current-password"
                        required
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white"
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-stone-600 mb-1" htmlFor="acct-new-pw">
                        New Password (8+ chars)
                      </label>
                      <input
                        id="acct-new-pw"
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={8}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-stone-600 mb-1" htmlFor="acct-confirm-pw">
                        Confirm New Password
                      </label>
                      <input
                        id="acct-confirm-pw"
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={8}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-stone-300 bg-white"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={savingPassword}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white cursor-pointer"
                  >
                    {savingPassword
                      ? 'Saving…'
                      : account && !account.hasPassword
                        ? 'Set Password'
                        : 'Update Password'}
                  </button>
                </form>

                {/* Active sessions */}
                <div className="p-4 rounded-xl border border-stone-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-stone-900">
                      Active Sessions:{' '}
                      <span className="font-mono text-emerald-700">
                        {account ? account.activeSessionCount : '…'}
                      </span>
                    </div>
                    <div className="text-xs text-stone-500">
                      Keep this browser signed in and sign out all other phones, tablets, or laptops.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={revokingOthers}
                    onClick={handleSignOutOthers}
                    className="px-3.5 py-2 text-xs font-medium rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <LogOut className="w-3.5 h-3.5 text-rose-600" />
                    {revokingOthers ? 'Signing out…' : 'Sign out all other devices'}
                  </button>
                </div>

                {securityNotice && (
                  <div
                    className={`text-xs rounded-lg px-3 py-2 border ${
                      securityNotice.kind === 'ok'
                        ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                        : 'text-rose-800 bg-rose-50 border-rose-200'
                    }`}
                  >
                    {securityNotice.text}
                  </div>
                )}
              </div>
            )}

            {/* CONNECTED LOGIN TAB */}
            {tab === 'connected' && (
              <div className="space-y-4 max-w-lg">
                <div>
                  <h3 className="text-sm font-semibold text-stone-900">Connected Login Providers</h3>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Sign in quickly with Google using your whitelisted family email address.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-stone-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-stone-900">Google OAuth</span>
                      {account?.googleLinked ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3" />
                          Linked
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-stone-100 text-stone-500 border border-stone-200">
                          Not linked
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-stone-500">
                      {account?.googleLinked
                        ? `Linked to your account (${user.email}).`
                        : providers?.google.enabled
                          ? 'Sign in with Google once using your account email to link automatically.'
                          : 'Google OAuth is not currently configured on this server.'}
                    </p>
                  </div>

                  {account?.googleLinked ? (
                    <button
                      type="button"
                      disabled={unlinkingGoogle || !account.hasPassword}
                      onClick={handleUnlinkGoogle}
                      title={
                        !account.hasPassword
                          ? 'Set a password in Security before unlinking Google'
                          : 'Unlink Google login'
                      }
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-45 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      {unlinkingGoogle ? 'Unlinking…' : 'Unlink Google'}
                    </button>
                  ) : providers?.google.enabled ? (
                    <a
                      href="/api/auth/google"
                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white"
                    >
                      Link with Google
                    </a>
                  ) : null}
                </div>

                {account?.googleLinked && !account.hasPassword && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    Set a password in the Security tab before unlinking Google so you don&apos;t lose access.
                  </p>
                )}

                {connectedNotice && (
                  <div
                    className={`text-xs rounded-lg px-3 py-2 border ${
                      connectedNotice.kind === 'ok'
                        ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                        : 'text-rose-800 bg-rose-50 border-rose-200'
                    }`}
                  >
                    {connectedNotice.text}
                  </div>
                )}
              </div>
            )}

            {/* SUPER ADMIN: FAMILY ACCOUNTS */}
            {tab === 'admin-users' && isSuperAdmin && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-semibold text-stone-900">Family Accounts (House #9 &amp; #11)</h3>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Reset passwords, revoke active sessions, or clean up extra house editors.
                  </p>
                </div>

                {adminUsersNotice && (
                  <div
                    className={`text-xs rounded-lg px-3 py-2 border ${
                      adminUsersNotice.kind === 'ok'
                        ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                        : 'text-rose-800 bg-rose-50 border-rose-200'
                    }`}
                  >
                    {adminUsersNotice.text}
                  </div>
                )}

                <div className="space-y-2.5">
                  {adminUsers.map((u) => (
                    <div
                      key={u.id}
                      className="p-3 rounded-xl bg-stone-50 border border-stone-200/90 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-stone-900">
                            <span>{u.displayName}</span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-stone-200/80 text-stone-700">
                              House #{u.homeId}
                            </span>
                            {u.isSuperAdmin && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                                Super Admin
                              </span>
                            )}
                            {u.googleLinked && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-white border border-stone-200 text-stone-600">
                                Google
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-stone-500 truncate">
                            {u.email} · {u.activeSessionCount} active session{u.activeSessionCount === 1 ? '' : 's'} · Last seen: {formatTimestamp(u.lastSeenAt)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleAdminRevokeSessions(u)}
                            className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 cursor-pointer"
                            title="Revoke all active sessions for this user"
                          >
                            Revoke sessions
                          </button>
                          {!u.isCore && (
                            <button
                              type="button"
                              onClick={() => handleAdminDeleteUser(u)}
                              className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                              title="Remove editor"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="password"
                          placeholder="New password (8+ chars)"
                          value={resetPasswords[u.id] ?? ''}
                          onChange={(e) =>
                            setResetPasswords((prev) => ({ ...prev, [u.id]: e.target.value }))
                          }
                          className="flex-1 max-w-xs px-2.5 py-1.5 text-xs rounded-lg border border-stone-300 bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => handleAdminResetPassword(u)}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                        >
                          Reset Password
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          placeholder="Extra whitelisted emails (comma-separated)"
                          value={altEmailsDrafts[u.id] ?? ''}
                          onChange={(e) =>
                            setAltEmailsDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))
                          }
                          className="flex-1 max-w-xs px-2.5 py-1.5 text-xs rounded-lg border border-stone-300 bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => handleAdminSaveAltEmails(u)}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 cursor-pointer"
                        >
                          Save Emails
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* SUPER ADMIN: DRONE PHOTOS & GAUSSIAN SPLATTING FILES */}
            {tab === 'admin-media' && isSuperAdmin && (
              <div className="space-y-6">
                {onOpenSplats && (
                  <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-violet-200 bg-violet-50/60">
                    <div>
                      <h3 className="text-sm font-semibold text-stone-900">3D scans (Gaussian splats)</h3>
                      <p className="text-xs text-stone-500 mt-0.5">Upload, align and show photogrammetry scans in the scene.</p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenSplats}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Open 3D scans
                    </button>
                  </div>
                )}
                {/* Drone Photo Uploads */}
                <div className="space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-stone-900 flex items-center gap-1.5">
                      <Camera className="w-4 h-4 text-emerald-700" />
                      Drone Build-Progress Photos
                    </h3>
                    <p className="text-xs text-stone-500 mt-0.5">
                      Upload new nadir waypoint drone photos (JPEG/PNG, max 40 MB). Auto-resized to ≤2048px JPEG in{' '}
                      <code className="font-mono text-[11px]">/uploads/small/drone/</code> and included in daily backups.
                    </p>
                  </div>

                  <form
                    onSubmit={handleUploadDrone}
                    className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/60 space-y-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="date"
                        required
                        value={droneDate}
                        onChange={(e) => setDroneDate(e.target.value)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-stone-300 bg-white"
                      />
                      <input
                        type="text"
                        required
                        maxLength={120}
                        placeholder="Label (e.g. Oct 2026 Roof Framing)"
                        value={droneLabel}
                        onChange={(e) => setDroneLabel(e.target.value)}
                        className="sm:col-span-2 px-2.5 py-1.5 text-xs rounded-lg border border-stone-300 bg-white"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <input
                        type="file"
                        accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                        onChange={(e) => setDroneFile(e.target.files?.[0] ?? null)}
                        className="text-xs text-stone-600 file:mr-2.5 file:py-1 file:px-2.5 file:rounded-md file:border file:border-stone-300 file:text-xs file:bg-white file:text-stone-700 hover:file:bg-stone-100"
                      />
                      <button
                        type="submit"
                        disabled={uploadingDrone}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {uploadingDrone ? 'Uploading…' : 'Upload Drone Photo'}
                      </button>
                    </div>
                  </form>

                  {droneNotice && (
                    <div
                      className={`text-xs rounded-lg px-3 py-2 border ${
                        droneNotice.kind === 'ok'
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                          : 'text-rose-800 bg-rose-50 border-rose-200'
                      }`}
                    >
                      {droneNotice.text}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    {droneCaptures.map((cap) => (
                      <div
                        key={cap.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-stone-200 bg-white text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-stone-900 flex items-center gap-1.5">
                            <span>{cap.date}</span>
                            <span className="text-stone-400">·</span>
                            <span className="truncate">{cap.label}</span>
                            {cap.isSeeded && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] bg-stone-100 text-stone-500">
                                Built-in
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-stone-400 font-mono">
                            x:{cap.align.x.toFixed(1)} z:{cap.align.z.toFixed(1)} · {cap.align.widthM.toFixed(0)}×{cap.align.heightM.toFixed(0)}m · {cap.align.rotationDeg.toFixed(1)}°
                          </div>
                        </div>
                        {!cap.isSeeded && (
                          <button
                            type="button"
                            onClick={() => handleDeleteDrone(cap)}
                            className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer shrink-0"
                            title="Delete drone capture"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Gaussian Splatting Uploads */}
                <div className="pt-5 border-t border-stone-200 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-stone-900 flex items-center gap-1.5">
                      <Box className="w-4 h-4 text-emerald-700" />
                      Gaussian Splatting Captures (.spz / .splat / .ply)
                    </h3>
                    <p className="text-xs text-stone-500 mt-0.5">
                      Upload PostShot / Polycam / Luma captures (max 200 MB). Streamed directly to{' '}
                      <code className="font-mono text-[11px]">/uploads/splats/</code> and excluded from daily Scaleway backups.
                    </p>
                  </div>

                  <form
                    onSubmit={handleUploadSplat}
                    className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/60 space-y-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input
                        type="date"
                        required
                        value={splatDate}
                        onChange={(e) => setSplatDate(e.target.value)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-stone-300 bg-white"
                      />
                      <input
                        type="text"
                        required
                        maxLength={120}
                        placeholder="Title (e.g. House 9 Living Room Walkaround)"
                        value={splatTitle}
                        onChange={(e) => setSplatTitle(e.target.value)}
                        className="sm:col-span-2 px-2.5 py-1.5 text-xs rounded-lg border border-stone-300 bg-white"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <input
                        type="file"
                        accept=".spz,.splat,.ply"
                        onChange={(e) => setSplatFile(e.target.files?.[0] ?? null)}
                        className="text-xs text-stone-600 file:mr-2.5 file:py-1 file:px-2.5 file:rounded-md file:border file:border-stone-300 file:text-xs file:bg-white file:text-stone-700 hover:file:bg-stone-100"
                      />
                      <button
                        type="submit"
                        disabled={uploadingSplat}
                        className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {uploadingSplat ? 'Uploading…' : 'Upload Splat File'}
                      </button>
                    </div>
                  </form>

                  {splatNotice && (
                    <div
                      className={`text-xs rounded-lg px-3 py-2 border ${
                        splatNotice.kind === 'ok'
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                          : 'text-rose-800 bg-rose-50 border-rose-200'
                      }`}
                    >
                      {splatNotice.text}
                    </div>
                  )}

                  {splats.length === 0 ? (
                    <div className="text-xs text-stone-400 p-3 rounded-xl border border-dashed border-stone-200 text-center">
                      No Gaussian Splatting files uploaded yet.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {splats.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-stone-200 bg-white text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-stone-900 flex items-center gap-1.5">
                              <span>{s.date}</span>
                              <span className="text-stone-400">·</span>
                              <span className="truncate">{s.title || s.label}</span>
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-stone-100 text-stone-600">
                                {formatBytes(s.sizeBytes ?? s.fileSizeBytes)}
                              </span>
                            </div>
                            <div className="text-[11px] text-stone-400 font-mono truncate">
                              {s.url}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteSplat(s)}
                            className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer shrink-0"
                            title="Delete splat file"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SUPER ADMIN: API KEYS & INTEGRATIONS */}
            {tab === 'admin-integrations' && isSuperAdmin && (
              <div className="space-y-5">
                <form onSubmit={handleSaveAiSettings} className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-stone-900">AI &amp; 3D API Keys</h3>
                      <p className="text-xs text-stone-500">
                        Saved in the private server database; raw secrets are never sent back to the browser.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowSecrets((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs text-stone-500 hover:text-stone-800 cursor-pointer"
                    >
                      {showSecrets ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      {showSecrets ? 'Hide inputs' : 'Show inputs'}
                    </button>
                  </div>

                  {settings && (
                    <div className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-stone-50 border border-stone-200/80 text-xs">
                      <span className="text-stone-700">
                        Text extraction:{' '}
                        <strong className={settings.openRouterApiKey.configured ? 'text-emerald-700' : 'text-stone-400'}>
                          {settings.openRouterApiKey.configured ? 'Active (OpenRouter)' : 'Off'}
                        </strong>
                      </span>
                      <span className="text-stone-300">|</span>
                      <span className="text-stone-700">
                        Image-to-3D:{' '}
                        <strong className={settings.activeAi3dProvider ? 'text-emerald-700' : 'text-stone-400'}>
                          {settings.activeAi3dProvider === 'tripo'
                            ? 'Active (Tripo3D)'
                            : settings.activeAi3dProvider === 'meshy'
                              ? 'Active (Meshy)'
                              : 'Off'}
                        </strong>
                      </span>
                    </div>
                  )}

                  {/* OpenRouter */}
                  <div className="p-3.5 rounded-xl border border-stone-200 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <div className="text-sm font-medium text-stone-900">OpenRouter API Key</div>
                        <div className="text-[11px] text-stone-500">
                          Fills in missing dimensions, price &amp; title when importing products.{' '}
                          <a
                            href="https://openrouter.ai/keys"
                            target="_blank"
                            rel="noreferrer"
                            className="text-emerald-700 hover:underline inline-flex items-center gap-0.5"
                          >
                            Get key <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        </div>
                      </div>
                      {settings && <SourceBadge status={settings.openRouterApiKey} />}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type={showSecrets ? 'text' : 'password'}
                        autoComplete="off"
                        placeholder={
                          settings?.openRouterApiKey.configured
                            ? 'Paste new key to replace (leave blank to keep current)'
                            : 'sk-or-v1-...'
                        }
                        value={openRouterKey}
                        onChange={(e) => setOpenRouterKey(e.target.value)}
                        className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-stone-300 bg-white font-mono"
                      />
                      {settings?.openRouterApiKey.source === 'admin' && (
                        <button
                          type="button"
                          disabled={savingAi}
                          onClick={() => handleClearSecret('openRouterApiKey', 'OpenRouter API key')}
                          className="px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear
                        </button>
                      )}
                    </div>
                    <OpenRouterModelPicker
                      value={openRouterModel}
                      onChange={setOpenRouterModel}
                      disabled={savingAi}
                    />
                  </div>

                  {/* Tripo3D */}
                  <div className="p-3.5 rounded-xl border border-stone-200 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <div className="text-sm font-medium text-stone-900">Tripo3D API Key</div>
                        <div className="text-[11px] text-stone-500">
                          Recommended provider for AI Image-to-3D furniture models.{' '}
                          <a
                            href="https://platform.tripo3d.ai/api-keys"
                            target="_blank"
                            rel="noreferrer"
                            className="text-emerald-700 hover:underline inline-flex items-center gap-0.5"
                          >
                            Get key <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        </div>
                      </div>
                      {settings && <SourceBadge status={settings.tripoApiKey} />}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type={showSecrets ? 'text' : 'password'}
                        autoComplete="off"
                        placeholder={
                          settings?.tripoApiKey.configured
                            ? 'Paste new key to replace (leave blank to keep current)'
                            : 'tsk_...'
                        }
                        value={tripoKey}
                        onChange={(e) => setTripoKey(e.target.value)}
                        className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-stone-300 bg-white font-mono"
                      />
                      {settings?.tripoApiKey.source === 'admin' && (
                        <button
                          type="button"
                          disabled={savingAi}
                          onClick={() => handleClearSecret('tripoApiKey', 'Tripo3D API key')}
                          className="px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Meshy */}
                  <div className="p-3.5 rounded-xl border border-stone-200 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <div className="text-sm font-medium text-stone-900">
                          Meshy API Key <span className="text-xs font-normal text-stone-400">(optional alternative)</span>
                        </div>
                        <div className="text-[11px] text-stone-500">
                          Used for Image-to-3D if Tripo3D is not set.
                        </div>
                      </div>
                      {settings && <SourceBadge status={settings.meshyApiKey} />}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type={showSecrets ? 'text' : 'password'}
                        autoComplete="off"
                        placeholder={
                          settings?.meshyApiKey.configured
                            ? 'Paste new key to replace (leave blank to keep current)'
                            : 'msy_...'
                        }
                        value={meshyKey}
                        onChange={(e) => setMeshyKey(e.target.value)}
                        className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-stone-300 bg-white font-mono"
                      />
                      {settings?.meshyApiKey.source === 'admin' && (
                        <button
                          type="button"
                          disabled={savingAi}
                          onClick={() => handleClearSecret('meshyApiKey', 'Meshy API key')}
                          className="px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Daily AI 3D Cap */}
                  <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-stone-200">
                    <div>
                      <div className="text-sm font-medium text-stone-900">Daily AI 3D Limit</div>
                      <div className="text-[11px] text-stone-500">
                        Global cap across all family members per day (1–500, default 15).
                      </div>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={dailyCap}
                      onChange={(e) => setDailyCap(e.target.value)}
                      className="w-20 px-2.5 py-1.5 text-xs text-right rounded-lg border border-stone-300 bg-white font-mono"
                    />
                  </div>

                  {aiNotice && (
                    <div
                      className={`text-xs rounded-lg px-3 py-2 border ${
                        aiNotice.kind === 'ok'
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                          : 'text-rose-800 bg-rose-50 border-rose-200'
                      }`}
                    >
                      {aiNotice.text}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingAi}
                      className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white cursor-pointer"
                    >
                      {savingAi ? 'Saving…' : 'Save AI Settings'}
                    </button>
                  </div>
                </form>

                {/* Google OAuth & Scaleway TEM status */}
                <div className="pt-4 border-t border-stone-200 space-y-3">
                  <h3 className="text-sm font-semibold text-stone-900">Sign-In &amp; Email Integrations (.env)</h3>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* Google OAuth card */}
                    <div className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-stone-900">Google OAuth 2.0</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                            integrations?.googleOAuth.configured
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-stone-100 text-stone-500 border-stone-200'
                          }`}
                        >
                          {integrations?.googleOAuth.configured ? 'Configured' : 'Not set'}
                        </span>
                      </div>
                      <div className="text-[11px] text-stone-600 space-y-0.5 font-mono">
                        <div>Client ID: {integrations?.googleOAuth.clientIdMasked || '—'}</div>
                        <div>Secret: {integrations?.googleOAuth.clientSecretMasked || '—'}</div>
                        <div>Callback: {integrations?.googleOAuth.callbackPath || '/api/auth/callback/google'}</div>
                      </div>
                      <p className="text-[11px] text-stone-500">
                        Strict whitelist: only existing family &amp; editor emails can sign in.
                      </p>
                    </div>

                    {/* Scaleway TEM card */}
                    <div className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-stone-900 flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5 text-emerald-700" />
                          Scaleway TEM
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                            integrations?.scalewayTem.configured
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-stone-100 text-stone-500 border-stone-200'
                          }`}
                        >
                          {integrations?.scalewayTem.configured ? 'Configured' : 'Not set'}
                        </span>
                      </div>
                      <div className="text-[11px] text-stone-600 space-y-0.5 font-mono">
                        <div>Region: {integrations?.scalewayTem.region || 'fr-par'}</div>
                        <div>From: {integrations?.scalewayTem.fromEmail || '—'}</div>
                        <div>Project: {integrations?.scalewayTem.projectIdMasked || '—'}</div>
                        <div>Secret: {integrations?.scalewayTem.secretKeyMasked || '—'}</div>
                      </div>
                      <div className="flex items-center gap-1.5 pt-1">
                        <input
                          type="email"
                          value={testEmailTo}
                          onChange={(e) => setTestEmailTo(e.target.value)}
                          placeholder="Recipient email"
                          className="flex-1 min-w-0 px-2 py-1 text-[11px] rounded-md border border-stone-300 bg-white"
                        />
                        <button
                          type="button"
                          disabled={sendingTestEmail || !integrations?.scalewayTem.configured}
                          onClick={handleSendTestEmail}
                          className="shrink-0 px-2.5 py-1 text-[11px] font-medium rounded-md bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          {sendingTestEmail ? 'Sending…' : 'Send Test Email'}
                        </button>
                      </div>
                    </div>
                  </div>

                  {temNotice && (
                    <div
                      className={`text-xs rounded-lg px-3 py-2 border ${
                        temNotice.kind === 'ok'
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                          : 'text-rose-800 bg-rose-50 border-rose-200'
                      }`}
                    >
                      {temNotice.text}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* SUPER ADMIN: SYSTEM & QUOTA HEALTH */}
            {tab === 'admin-health' && isSuperAdmin && (
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-stone-900">System &amp; Quota Health</h3>
                    <p className="text-xs text-stone-500">
                      Live SQLite storage, backup-split disk usage, daily AI 3D quota, and maintenance.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadSystemHealth}
                    disabled={loadingHealth}
                    className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-stone-200 hover:bg-stone-100 text-stone-700 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingHealth ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                {health && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/60">
                        <div className="text-[11px] font-medium text-stone-500 flex items-center gap-1">
                          <HardDrive className="w-3.5 h-3.5 text-emerald-700" />
                          SQLite Database
                        </div>
                        <div className="text-lg font-semibold text-stone-900 mt-1">
                          {formatBytes(health.dbSizeBytes)}
                        </div>
                        <div className="text-[11px] text-stone-500">
                          Main: {formatBytes(health.dbMainBytes)} · WAL: {formatBytes(health.dbWalBytes)}
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/60">
                        <div className="text-[11px] font-medium text-stone-500">
                          Uploads Split (Backed up vs Splats)
                        </div>
                        <div className="text-xs text-stone-800 mt-1.5 space-y-0.5">
                          <div className="flex justify-between">
                            <span className="font-mono text-[11px]">/uploads/small/</span>
                            <span className="font-semibold">
                              {formatBytes(health.diskUsage.smallBytes)} ({health.diskUsage.smallFileCount})
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="font-mono text-[11px]">/uploads/splats/</span>
                            <span className="font-semibold">
                              {formatBytes(health.diskUsage.splatsBytes)} ({health.diskUsage.splatsFileCount})
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl border border-stone-200 bg-stone-50/60">
                        <div className="text-[11px] font-medium text-stone-500">Today&apos;s Global AI 3D Quota</div>
                        <div className="text-lg font-semibold text-stone-900 mt-1">
                          {health.ai3dQuota.usedToday} / {health.ai3dQuota.dailyCap}
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-stone-200 mt-1.5 overflow-hidden">
                          <div
                            className="h-full bg-emerald-700 rounded-full"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round(
                                  (health.ai3dQuota.usedToday / Math.max(1, health.ai3dQuota.dailyCap)) * 100
                                )
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Maintenance */}
                    <div className="p-3.5 rounded-xl border border-stone-200 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-stone-600 space-y-0.5">
                        <div>
                          Active sessions: <strong>{health.counts.activeSessions}</strong> · Expired sessions:{' '}
                          <strong>{health.counts.expiredSessions}</strong>
                        </div>
                        <div>
                          Import cache entries: <strong>{health.counts.importCacheEntries}</strong> · Email tokens:{' '}
                          <strong>{health.counts.emailTokens}</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={cleaningUp}
                        onClick={handleCleanupMaintenance}
                        className="px-3.5 py-2 text-xs font-medium rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 cursor-pointer disabled:opacity-50"
                      >
                        {cleaningUp ? 'Cleaning…' : 'Clear Expired Sessions & Import Cache'}
                      </button>
                    </div>

                    {healthNotice && (
                      <div
                        className={`text-xs rounded-lg px-3 py-2 border ${
                          healthNotice.kind === 'ok'
                            ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                            : 'text-rose-800 bg-rose-50 border-rose-200'
                        }`}
                      >
                        {healthNotice.text}
                      </div>
                    )}

                    {/* Recent AI 3D Jobs */}
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-stone-800">Recent AI 3D / Import Jobs</div>
                      {health.recentJobs.length === 0 ? (
                        <div className="text-xs text-stone-400 p-3 rounded-xl border border-dashed border-stone-200 text-center">
                          No AI 3D jobs recorded yet.
                        </div>
                      ) : (
                        <div className="border border-stone-200 rounded-xl overflow-hidden">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-stone-50 text-stone-500 border-b border-stone-200">
                              <tr>
                                <th className="px-3 py-2 font-medium">When</th>
                                <th className="px-3 py-2 font-medium">User</th>
                                <th className="px-3 py-2 font-medium">House</th>
                                <th className="px-3 py-2 font-medium">Provider</th>
                                <th className="px-3 py-2 font-medium">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-stone-100">
                              {health.recentJobs.map((job) => (
                                <tr key={job.id}>
                                  <td className="px-3 py-2 text-stone-500">{formatTimestamp(job.createdAt)}</td>
                                  <td className="px-3 py-2 text-stone-800">{job.userName}</td>
                                  <td className="px-3 py-2 text-stone-600">#{job.homeId}</td>
                                  <td className="px-3 py-2 font-mono text-stone-600">{job.provider}</td>
                                  <td className="px-3 py-2">
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                        job.status === 'succeeded'
                                          ? 'bg-emerald-50 text-emerald-800'
                                          : job.status === 'failed'
                                            ? 'bg-rose-50 text-rose-800'
                                            : 'bg-amber-50 text-amber-800'
                                      }`}
                                    >
                                      {job.status}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
