import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Handled cleanly in UI without leaking internal stack traces
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="page-wrap flex min-h-[70vh] flex-col items-center justify-center gap-4 pt-24 text-center">
          <h1 className="fs-heading text-white">Something interrupted playback</h1>
          <p className="max-w-md text-sm text-text-muted">
            We safely isolated this view. Reload or return home to continue streaming.
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                this.setState({ hasError: false });
                window.location.hash = '#/';
              }}
            >
              Back to Home
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
