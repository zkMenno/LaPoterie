import { useEffect, useState, type FormEvent } from 'react';
import { Trash2, UserPlus, Users, X } from 'lucide-react';
import { api } from '../api';
import { confirmAction } from './ConfirmDialog';
import type { UserProfile } from '../types';

interface Props {
  homeId: number;
  onClose: () => void;
}

export function EditorsModal({ homeId, onClose }: Props) {
  const [editors, setEditors] = useState<UserProfile[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const res = await api.houseEditors();
    setEditors(res.editors);
  }

  useEffect(() => {
    refresh().catch((e) => setMessage({ kind: 'err', text: e.message }));
  }, []);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setBusy(true);
    try {
      await api.addHouseEditor({ displayName, email, password });
      setDisplayName('');
      setEmail('');
      setPassword('');
      await refresh();
      setMessage({ kind: 'ok', text: `Added editor for House ${homeId}.` });
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to add editor' });
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(ed: UserProfile) {
    if (!(await confirmAction({ title: `Remove ${ed.displayName} as editor?`, body: 'They can still view the house, but no longer change it.', confirmLabel: 'Remove' }))) return;
    setMessage(null);
    try {
      await api.removeHouseEditor(ed.id);
      await refresh();
      setMessage({ kind: 'ok', text: `Removed ${ed.displayName}.` });
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to remove editor' });
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-stone-200 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200">
          <div className="flex items-center gap-2 font-semibold text-stone-900">
            <Users className="w-4 h-4 text-emerald-700" />
            House {homeId} Editors
          </div>
          <button onClick={onClose} aria-label="Close editors" className="p-1 rounded-lg hover:bg-stone-100 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-stone-500">
            People listed here can sign in and edit interior design for <strong>House {homeId} only</strong>.
          </p>

          <div className="space-y-2 max-h-48 overflow-y-auto">
            {editors.map((ed) => (
              <div
                key={ed.id}
                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-stone-50 border border-stone-200/80"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-stone-900 flex items-center gap-2">
                    {ed.displayName}
                    {ed.isCore && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium">
                        Core
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-stone-500 truncate">{ed.email}</div>
                </div>
                {!ed.isCore && (
                  <button
                    onClick={() => handleRemove(ed)}
                    className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 cursor-pointer"
                    title="Remove editor"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <form onSubmit={handleAdd} className="pt-3 border-t border-stone-200 space-y-2.5">
            <div className="text-xs font-semibold text-stone-700 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5 text-emerald-700" />
              Add editor to House {homeId}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                placeholder="Name (e.g. Sophie)"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-stone-300"
              />
              <input
                type="email"
                required
                placeholder="Email address"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-stone-300"
              />
            </div>
            <div className="flex gap-2">
              <input
                type="password"
                required
                minLength={8}
                placeholder="Initial password (min 8 chars)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-stone-300"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white cursor-pointer"
              >
                Add
              </button>
            </div>
          </form>

          {message && (
            <div
              className={`text-xs rounded-lg px-3 py-2 border ${
                message.kind === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              {message.text}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
