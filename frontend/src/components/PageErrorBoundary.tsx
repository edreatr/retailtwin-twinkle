import { Component, type ReactNode } from 'react';

/**
 * If a page crashes while drawing, show what went wrong and a way out instead of a blank screen. Saved work is not
 * touched: the project lives in the store, not in the page.
 */
export class PageErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prev: { resetKey: string }) {
    // Moving to another page clears the error.
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    return (
      <div className="mx-auto mt-16 max-w-lg rounded-[18px] bg-panel px-6 py-6 text-center shadow-panel">
        <div className="text-[16px] font-semibold text-ink">Something went wrong on this page</div>
        <p className="mt-1 text-[13px] text-mute">Your project is safe. Try again, or go to another page.</p>
        <pre className="mt-3 max-h-32 overflow-auto rounded-lg bg-sunken px-3 py-2 text-left text-[11px] text-ink-2">{e.message}</pre>
        <button type="button" className="mt-4 rounded-full bg-ink px-4 py-2 text-[13px] font-semibold text-white" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </div>
    );
  }
}
