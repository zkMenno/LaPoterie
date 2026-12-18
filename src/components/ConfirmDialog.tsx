import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * One app-wide confirmation dialog. Call `confirmAction({...})` from any handler:
 *   if (!(await confirmAction({ title: 'Delete sofa?' }))) return;
 * <ConfirmHost /> is mounted once in main.tsx. Enter confirms, Esc or a click outside cancels.
 */
export interface ConfirmOptions {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button (default true: this dialog is mostly for deletes). */
  danger?: boolean;
}

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

let showDialog: ((p: Pending) => void) | null = null;

export function confirmAction(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!showDialog) {
      // Host not mounted (should not happen): fall back to the browser dialog rather than deleting unasked.
      resolve(window.confirm(opts.body ? `${opts.title}\n\n${opts.body}` : opts.title));
      return;
    }
    showDialog({ ...opts, resolve });
  });
}

export function ConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    showDialog = (p) =>
      setPending((curr) => {
        curr?.resolve(false); // a newer request replaces an open one
        return p;
      });
    return () => {
      showDialog = null;
    };
  }, []);

  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
    const back = returnFocusRef.current;
    returnFocusRef.current = null;
    // The opener may be gone (e.g. the deleted item's card): only refocus what is still on the page.
    if (back && back.isConnected) requestAnimationFrame(() => back.focus());
  };

  useEffect(() => {
    if (!pending) return;
    // Remember who opened the dialog, so focus goes back there afterwards.
    if (!returnFocusRef.current && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      returnFocusRef.current = document.activeElement;
    }
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        close(false);
        return;
      }
      if (e.key === 'Tab') {
        // Keep Tab inside the dialog (two buttons).
        const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
        if (buttons.length === 0) return;
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.shiftKey ? (i <= 0 ? buttons.length - 1 : i - 1) : i === buttons.length - 1 ? 0 : i + 1;
        e.preventDefault();
        buttons[next].focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  if (!pending) return null;
  const danger = pending.danger !== false;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close(false);
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="lp-confirm-title"
        aria-describedby={pending.body ? 'lp-confirm-body' : undefined}
        className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-stone-200 p-5"
      >
        <div className="flex items-start gap-3">
          <div
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
              danger ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-700'
            }`}
          >
            <AlertTriangle className="w-[18px] h-[18px]" />
          </div>
          <div className="min-w-0">
            <h2 id="lp-confirm-title" className="text-sm font-semibold text-stone-900 break-words">
              {pending.title}
            </h2>
            {pending.body && (
              <p id="lp-confirm-body" className="mt-1 text-xs text-stone-600 leading-relaxed">
                {pending.body}
              </p>
            )}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => close(false)}
            className="h-9 px-4 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-xs font-medium text-stone-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stone-400"
          >
            {pending.cancelLabel ?? 'Cancel'}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={() => close(true)}
            className={`h-9 px-4 rounded-lg text-xs font-semibold text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
              danger
                ? 'bg-red-600 hover:bg-red-700 focus-visible:ring-red-500'
                : 'bg-emerald-700 hover:bg-emerald-800 focus-visible:ring-emerald-600'
            }`}
          >
            {pending.confirmLabel ?? 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
