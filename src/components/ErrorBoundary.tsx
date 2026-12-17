import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { formatUserFriendlyFirebaseError } from '../lib/firebase';
import { isDynamicImportFailureError } from '../lib/lazyWithRetry';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isModuleLoadError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isModuleLoadError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const isModuleLoadError = isDynamicImportFailureError(error);
    return {
      hasError: true,
      isModuleLoadError,
      errorMessage: isModuleLoadError
        ? 'A newer version of the app was loaded or your connection dropped while opening this screen. Tap Reload Application to refresh cleanly.'
        : formatUserFriendlyFirebaseError(
            error,
            'An unexpected error occurred. Please reload the page and try again.'
          ),
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAFAF9] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-zinc-200 rounded-xl p-8">
            <div className="flex items-center gap-3 text-red-700 mb-4">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="text-lg font-semibold text-zinc-900">
                {this.state.isModuleLoadError
                  ? 'Connection or App Refresh Required'
                  : 'Application Error Encountered'}
              </h2>
            </div>
            <p className="text-sm text-zinc-600 mb-4 leading-relaxed">
              {this.state.isModuleLoadError
                ? 'This view could not be loaded because the app updated or the network connection interrupted.'
                : 'A database or permission error prevented this action from completing. Details are shown below for verification.'}
            </p>
            <pre className="text-xs font-mono bg-zinc-50 border border-zinc-200 rounded-lg p-3 overflow-x-auto text-zinc-700 mb-6 whitespace-pre-wrap break-words">
              {this.state.errorMessage}
            </pre>
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-zinc-900 text-white rounded-lg hover:bg-zinc-800 transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                Reload Application
              </button>
              <button
                onClick={() =>
                  this.setState({ hasError: false, errorMessage: '', isModuleLoadError: false })
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-zinc-100 text-zinc-800 rounded-lg hover:bg-zinc-200 transition-colors"
              >
                Try Again
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
