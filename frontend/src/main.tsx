import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (import.meta.env.DEV) console.error('CHRONOS runtime error:', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#050507] text-[#F5F1E8] px-6">
          <div className="max-w-md w-full text-center border border-white/10 bg-[#101014] rounded-2xl p-8">
            <div className="font-display text-2xl tracking-[0.24em] text-[#D8B77A]">CHRONOS</div>
            <p className="text-sm text-[#8E919B] mt-3">An unexpected interface error occurred.</p>
            <p className="text-xs text-[#FF657C] mt-2 break-words">{this.state.error.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 px-5 py-2 rounded-full bg-[#D8B77A] text-[#050507] text-xs font-semibold"
            >
              Reload CHRONOS
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
)
