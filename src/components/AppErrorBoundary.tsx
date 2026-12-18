import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/**
 * Last line of defence: any render error shows a calm "Reload" card instead of a white page.
 * Kept dependency-free so it still works when other chunks fail to load.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[LaPoterie] App crashed:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-stone-100 p-6">
        <div role="alert" className="max-w-sm w-full bg-white rounded-2xl shadow-xl border border-stone-200 p-6 text-center">
          <h1 className="text-lg font-semibold text-stone-900">Something went wrong</h1>
          <p className="mt-2 text-sm text-stone-600">
            Reload the page to continue. This often happens right after an app update.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 h-11 px-6 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
          >
            Reload
          </button>
          <p className="mt-4 text-[11px] text-stone-400 break-words">{this.state.error.message}</p>
        </div>
      </div>
    );
  }
}
