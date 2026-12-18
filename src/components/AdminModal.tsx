import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api';
import { confirmAction } from './ConfirmDialog';
import type { AdminSettings, AdminSettingsPatch, SecretSettingStatus, UserProfile } from '../types';
import { OpenRouterModelPicker } from './OpenRouterModelPicker';

interface Props {
  onClose: () => void;
}

type Tab = 'ai' | 'accounts';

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

export function AdminModal({ onClose }: Props) {
  const [tab, setTab] = useState<Tab>('ai');

  // AI & API Keys state
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [openRouterModel, setOpenRouterModel] = useState('');
  const [tripoKey, setTripoKey] = useState('');
  const [meshyKey, setMeshyKey] = useState('');
  const [brightDataKey, setBrightDataKey] = useState('');
  const [brightDataZone, setBrightDataZone] = useState('');
  const [dailyCap, setDailyCap] = useState('15');
  const [showSecrets, setShowSecrets] = useState(false);
  const [savingAi, setSavingAi] = useState(false);
  const [aiStatus, setAiStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Family accounts state
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [passwords, setPasswords] = useState<Record<number, string>>({});
  const [accountStatus, setAccountStatus] = useState<string | null>(null);

  useEffect(() => {
    api.adminSettings()
      .then((r) => {
        setSettings(r.settings);
        setOpenRouterModel(r.settings.openRouterModel.value);
        setDailyCap(String(r.settings.ai3dDailyCap.value));
        setBrightDataZone(r.settings.brightDataZone?.value ?? '');
      })
      .catch((e) => setAiStatus({ kind: 'err', text: e.message }));

    api.adminUsers()
      .then((r) => setUsers(r.users))
      .catch((e) => setAccountStatus(e.message));
  }, []);

  async function saveAiSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingAi(true);
    setAiStatus(null);

    const patch: AdminSettingsPatch = {};
    if (openRouterKey.trim()) patch.openRouterApiKey = openRouterKey.trim();
    if (tripoKey.trim()) patch.tripoApiKey = tripoKey.trim();
    if (meshyKey.trim()) patch.meshyApiKey = meshyKey.trim();
    if (brightDataKey.trim()) patch.brightDataApiKey = brightDataKey.trim();
    if (settings && brightDataZone.trim() !== (settings.brightDataZone?.value ?? '')) {
      patch.brightDataZone = brightDataZone.trim() || null;
    }

    if (settings && openRouterModel.trim() !== settings.openRouterModel.value) {
      patch.openRouterModel = openRouterModel.trim() || null;
    }

    const parsedCap = Number(dailyCap);
    if (!Number.isInteger(parsedCap) || parsedCap < 1 || parsedCap > 500) {
      setSavingAi(false);
      setAiStatus({ kind: 'err', text: 'Daily AI 3D limit must be a whole number between 1 and 500.' });
      return;
    }
    if (!settings || parsedCap !== settings.ai3dDailyCap.value) {
      patch.ai3dDailyCap = parsedCap;
    }

    if (Object.keys(patch).length === 0) {
      setSavingAi(false);
      setAiStatus({ kind: 'ok', text: 'No changes to save.' });
      return;
    }

    try {
      const res = await api.updateAdminSettings(patch);
      setSettings(res.settings);
      setOpenRouterKey('');
      setTripoKey('');
      setMeshyKey('');
      setBrightDataKey('');
      setBrightDataZone(res.settings.brightDataZone?.value ?? '');
      setOpenRouterModel(res.settings.openRouterModel.value);
      setDailyCap(String(res.settings.ai3dDailyCap.value));
      setAiStatus({ kind: 'ok', text: 'AI settings saved. Live immediately — no server restart needed.' });
    } catch (err) {
      setAiStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save settings',
      });
    } finally {
      setSavingAi(false);
    }
  }

  async function clearSecret(
    field: 'openRouterApiKey' | 'tripoApiKey' | 'meshyApiKey' | 'brightDataApiKey',
    label: string
  ) {
    if (!(await confirmAction({ title: `Remove the ${label}?`, body: 'Features that use this key stop working until you add it again.', confirmLabel: 'Remove' }))) return;
    setSavingAi(true);
    setAiStatus(null);
    try {
      const res = await api.updateAdminSettings({ [field]: null });
      setSettings(res.settings);
      setAiStatus({ kind: 'ok', text: `${label} cleared.` });
    } catch (err) {
      setAiStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : `Failed to clear ${label}`,
      });
    } finally {
      setSavingAi(false);
    }
  }

  async function reset(user: UserProfile) {
    const pw = passwords[user.id] ?? '';
    if (pw.length < 8) {
      setAccountStatus('Password must be at least 8 characters.');
      return;
    }
    try {
      await api.adminResetPassword(user.id, pw);
      setPasswords((prev) => ({ ...prev, [user.id]: '' }));
      setAccountStatus(`Password updated for ${user.displayName} (existing sessions cleared).`);
    } catch (err) {
      setAccountStatus(err instanceof Error ? err.message : 'Reset failed');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full max-h-[90vh] flex flex-col border border-stone-200 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200">
          <div className="flex items-center gap-2 font-semibold text-stone-900">
            <ShieldCheck className="w-4 h-4 text-emerald-700" />
            Super Admin Settings
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-stone-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 px-5 pt-3 pb-2 border-b border-stone-100 bg-stone-50/70">
          <button
            type="button"
            onClick={() => setTab('ai')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer transition ${
              tab === 'ai'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-stone-600 hover:bg-stone-200/60'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI & API Keys
          </button>
          <button
            type="button"
            onClick={() => setTab('accounts')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer transition ${
              tab === 'accounts'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-stone-600 hover:bg-stone-200/60'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Family Accounts
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1">
          {tab === 'ai' ? (
            <form onSubmit={saveAiSettings} className="space-y-4">
              {/* Live status summary */}
              {settings && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-stone-50 border border-stone-200/80 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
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
                  <button
                    type="button"
                    onClick={() => setShowSecrets((v) => !v)}
                    className="inline-flex items-center gap-1 text-stone-500 hover:text-stone-800 cursor-pointer"
                  >
                    {showSecrets ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {showSecrets ? 'Hide inputs' : 'Show inputs'}
                  </button>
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
                      onClick={() => clearSecret('openRouterApiKey', 'OpenRouter API key')}
                      className="px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      title="Remove saved key"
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
                      onClick={() => clearSecret('tripoApiKey', 'Tripo3D API key')}
                      className="px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      title="Remove saved key"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Bright Data (backup fetch for shops that block the server) */}
              <div className="p-3.5 rounded-xl border border-stone-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="text-sm font-medium text-stone-900">
                      Bright Data Web Unlocker <span className="text-xs font-normal text-stone-400">(backup for blocked shops)</span>
                    </div>
                    <div className="text-[11px] text-stone-500">
                      Only used when a shop blocks our server (IKEA, Leroy Merlin, La Redoute). Needs the API key and the
                      zone name from your Web Unlocker zone's Overview tab.{' '}
                      <a
                        href="https://brightdata.com/cp/zones"
                        target="_blank"
                        rel="noreferrer"
                        className="text-emerald-700 hover:underline inline-flex items-center gap-0.5"
                      >
                        Zones <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  </div>
                  {settings?.brightDataApiKey && <SourceBadge status={settings.brightDataApiKey} />}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type={showSecrets ? 'text' : 'password'}
                    autoComplete="off"
                    aria-label="Bright Data API key"
                    placeholder={
                      settings?.brightDataApiKey?.configured
                        ? 'Paste new key to replace (leave blank to keep current)'
                        : 'API key'
                    }
                    value={brightDataKey}
                    onChange={(e) => setBrightDataKey(e.target.value)}
                    className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-stone-300 bg-white font-mono"
                  />
                  {settings?.brightDataApiKey?.source === 'admin' && (
                    <button
                      type="button"
                      disabled={savingAi}
                      onClick={() => clearSecret('brightDataApiKey', 'Bright Data API key')}
                      className="px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      title="Remove saved key"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear
                    </button>
                  )}
                </div>
                <label className="flex items-center gap-2 text-xs text-stone-700">
                  <span className="w-20 shrink-0">Zone name</span>
                  <input
                    type="text"
                    autoComplete="off"
                    placeholder="web_unlocker1"
                    value={brightDataZone}
                    onChange={(e) => setBrightDataZone(e.target.value)}
                    className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-stone-300 bg-white font-mono"
                  />
                </label>
                {settings && !(settings.brightDataApiKey?.configured && settings.brightDataZone?.value) && (
                  <div className="text-[11px] text-stone-500">Off: needs both a key and a zone name.</div>
                )}
              </div>

              {/* Meshy (alternative) */}
              <div className="p-3.5 rounded-xl border border-stone-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="text-sm font-medium text-stone-900">
                      Meshy API Key <span className="text-xs font-normal text-stone-400">(optional alternative)</span>
                    </div>
                    <div className="text-[11px] text-stone-500">
                      Used for Image-to-3D if Tripo3D is not set.{' '}
                      <a
                        href="https://app.meshy.ai/api-keys"
                        target="_blank"
                        rel="noreferrer"
                        className="text-emerald-700 hover:underline inline-flex items-center gap-0.5"
                      >
                        Get key <ExternalLink className="w-2.5 h-2.5" />
                      </a>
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
                      onClick={() => clearSecret('meshyApiKey', 'Meshy API key')}
                      className="px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      title="Remove saved key"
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

              {aiStatus && (
                <div
                  className={`text-xs rounded-lg px-3 py-2 border ${
                    aiStatus.kind === 'ok'
                      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                      : 'text-rose-800 bg-rose-50 border-rose-200'
                  }`}
                >
                  {aiStatus.text}
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-1">
                <p className="text-[11px] text-stone-500">
                  Only visible to your Super Admin account. Keys are masked after saving and stored in the private server database.
                </p>
                <button
                  type="submit"
                  disabled={savingAi}
                  className="shrink-0 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white cursor-pointer"
                >
                  {savingAi ? 'Saving…' : 'Save AI Settings'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 text-xs text-stone-500 pb-1">
                <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
                Reset any family member&apos;s password (signs out their existing sessions).
              </div>
              {users.map((u) => (
                <div key={u.id} className="flex items-center gap-2 p-3 rounded-xl bg-stone-50 border border-stone-200/80">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-stone-900">
                      {u.displayName}{' '}
                      <span className="text-xs font-normal text-stone-500">· House {u.homeId}</span>
                      {u.isSuperAdmin && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-100 text-emerald-800">
                          Super Admin
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-stone-500 truncate">{u.email}</div>
                  </div>
                  <input
                    type="password"
                    placeholder="New password (8+)"
                    value={passwords[u.id] ?? ''}
                    onChange={(e) => setPasswords((p) => ({ ...p, [u.id]: e.target.value }))}
                    className="w-40 px-2.5 py-1.5 text-xs rounded-lg border border-stone-300 bg-white"
                  />
                  <button
                    onClick={() => reset(u)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
              ))}

              {accountStatus && (
                <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  {accountStatus}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
