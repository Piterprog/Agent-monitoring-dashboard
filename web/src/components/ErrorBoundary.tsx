import { Component, type ReactNode } from 'react';

/** One broken piece (an odd agent answer, a bad event) must never take the whole dashboard down. */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('[Agent Monitor]', this.props.label ?? 'panel', error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="errbox" role="alert">
        <b>This {this.props.label ?? 'panel'} could not be shown.</b>
        <small>{this.state.error.message}</small>
        <button className="btn" onClick={() => this.setState({ error: null })}>Reload {this.props.label ?? 'panel'}</button>
      </div>
    );
  }
}
