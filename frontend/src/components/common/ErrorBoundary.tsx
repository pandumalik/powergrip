import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button, Card } from '@/components/ui';

interface ErrorBoundaryProps {
  /** Changing this key clears a caught error (e.g. when switching tabs or sessions). */
  resetKey?: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Unhandled render error:', error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return (
        <Card className="p-6 max-w-lg mx-auto my-8" role="alert">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-danger/10 border border-danger/25 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4 text-danger" aria-hidden />
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <h2 className="text-base font-semibold text-fg">Something went wrong</h2>
                <p className="text-sm text-fg-muted mt-1 break-words">
                  {this.state.error.message || 'An unexpected rendering error occurred.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" size="sm" icon={RotateCcw} onClick={this.handleReset}>
                  Try again
                </Button>
                <Button variant="secondary" size="sm" onClick={() => window.location.reload()}>
                  Reload page
                </Button>
              </div>
            </div>
          </div>
        </Card>
      );
    }

    return this.props.children;
  }
}
