import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('App ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      let displayMsg = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string };
        if (parsed?.error) displayMsg = parsed.error;
      } catch {
        // leave plain text
      }

      return (
        <div className="min-h-screen bg-[#FFE5D4] flex items-center justify-center p-6">
          <div className="soft-card max-w-md w-full p-8 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#FEECEC] text-[#B91C1C] flex items-center justify-center mx-auto mb-4">
              <AlertCircle className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-bold text-[#1A1614] mb-2">Something went wrong</h1>
            <p className="text-sm text-[#63534B] mb-6 leading-relaxed">{displayMsg}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F4A27A] hover:bg-[#EB8E61] text-[#1A1614] text-sm font-semibold transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Reload M.Pharm Store
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
