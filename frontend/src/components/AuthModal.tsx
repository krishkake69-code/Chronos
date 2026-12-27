import { ShieldCheck, X } from 'lucide-react'
import { getGoogleLoginUrl } from '../api'
import type { AuthStatusResponse } from '../types'

interface AuthModalProps {
  open: boolean
  authStatus: AuthStatusResponse
  authError: string | null
  onClose: () => void
  onOpenLegal: (tab: 'privacy' | 'terms') => void
}

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
    </svg>
  )
}

export function AuthModal({ open, authStatus, authError, onClose, onOpenLegal }: AuthModalProps) {
  if (!open) return null

  const errorMessages: Record<string, string> = {
    cancelled: 'Google sign-in was cancelled. You can continue exploring as a guest.',
    invalid_state: 'Your sign-in session expired or was invalid. Please try again.',
    verification_failed: 'Google identity verification failed. Please retry.',
    not_configured: 'Google sign-in is awaiting OAuth credentials configuration on this server.',
    missing_parameters: 'Incomplete OAuth callback received. Please try again.',
  }
  const readableError = authError ? (errorMessages[authError] || 'Sign-in could not be completed. Please try again.') : null

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <button
        type="button"
        aria-label="Close sign-in dialog"
        onClick={onClose}
        className="backdrop-enter absolute inset-0 bg-black/75 backdrop-blur-sm"
      />
      <div className="spatial-enter relative w-full max-w-md rounded-3xl border border-white/12 bg-[#0B0B0F] p-7 sm:p-8 shadow-2xl overflow-hidden">
        {/* Subtle orbital ring motif */}
        <div className="pointer-events-none absolute -top-24 -right-24 w-56 h-56 rounded-full border border-[#D8B77A]/20" />
        <div className="pointer-events-none absolute -top-16 -right-16 w-40 h-40 rounded-full border border-[#F5F1E8]/8" />

        <div className="relative flex items-start justify-between gap-3">
          <div>
            <div className="text-[10px] tracking-[0.24em] uppercase text-[#D8B77A]">CHRONOS Account</div>
            <h2 id="auth-modal-title" className="font-display text-2xl sm:text-3xl text-[#F5F1E8] mt-1.5 leading-tight">
              Your financial universe awaits
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full border border-white/10 bg-white/5 text-[#F5F1E8] hover:border-[#D8B77A]/50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="relative text-xs text-[#8E919B] leading-relaxed mt-3">
          Sign in to save personal portfolios, custom macro scenarios, and reproducible simulation runs.
          No bank or brokerage credentials are ever requested.
        </p>

        {readableError && (
          <div className="relative mt-4 rounded-xl border border-[#FF657C]/35 bg-[#FF657C]/10 px-3.5 py-2.5 text-xs text-[#FF8799]" role="alert">
            {readableError}
          </div>
        )}

        {!authStatus.configured && (
          <div className="relative mt-4 rounded-xl border border-[#D8B77A]/35 bg-[#D8B77A]/8 px-3.5 py-2.5 text-xs text-[#E8DCC4]">
            <div className="font-semibold text-[#D8B77A] flex items-center gap-1.5 mb-0.5">
              <ShieldCheck className="w-3.5 h-3.5" /> Awaiting OAuth Configuration
            </div>
            Google OAuth credentials and database binding are not configured on this deployment yet. Guest exploration works with full sample calculations.
          </div>
        )}

        <div className="relative mt-6 flex flex-col gap-2.5">
          {authStatus.configured ? (
            <a
              href={getGoogleLoginUrl()}
              className="min-h-[46px] w-full rounded-full bg-white text-[#1f1f1f] font-medium text-sm inline-flex items-center justify-center gap-2.5 hover:bg-[#F5F1E8] transition"
            >
              <GoogleIcon />
              <span>Continue with Google</span>
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="min-h-[46px] w-full rounded-full bg-white/10 text-[#8E919B] border border-white/10 font-medium text-sm inline-flex items-center justify-center gap-2.5 cursor-not-allowed"
            >
              <GoogleIcon />
              <span>Continue with Google</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] w-full rounded-full border border-white/12 bg-white/[0.03] text-[#F5F1E8] text-xs font-medium hover:border-[#D8B77A]/50 transition"
          >
            Continue exploring as guest
          </button>
        </div>

        <p className="relative mt-5 text-[11px] text-[#8E919B] text-center leading-relaxed">
          Requests only basic identity scopes (<code>openid email profile</code>).{' '}
          <button type="button" onClick={() => onOpenLegal('privacy')} className="text-[#D8B77A] hover:underline">
            Privacy
          </button>
          {' · '}
          <button type="button" onClick={() => onOpenLegal('terms')} className="text-[#D8B77A] hover:underline">
            Terms
          </button>
        </p>
      </div>
    </div>
  )
}

interface LegalModalProps {
  tab: 'privacy' | 'terms' | null
  onClose: () => void
  onChangeTab: (tab: 'privacy' | 'terms') => void
}

export function LegalModal({ tab, onClose, onChangeTab }: LegalModalProps) {
  if (!tab) return null
  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Privacy and Terms">
      <button type="button" aria-label="Close legal dialog" onClick={onClose} className="backdrop-enter absolute inset-0 bg-black/75 backdrop-blur-sm" />
      <div className="spatial-enter relative w-full max-w-lg max-h-[85dvh] overflow-y-auto rounded-3xl border border-white/12 bg-[#0B0B0F] p-6 sm:p-7 text-xs text-[#C8CBD3] leading-relaxed">
        <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-4">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onChangeTab('privacy')}
              className={`px-3 py-1 rounded-full text-xs font-medium ${tab === 'privacy' ? 'bg-[#D8B77A]/18 text-[#D8B77A]' : 'text-[#8E919B]'}`}
            >
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => onChangeTab('terms')}
              className={`px-3 py-1 rounded-full text-xs font-medium ${tab === 'terms' ? 'bg-[#D8B77A]/18 text-[#D8B77A]' : 'text-[#8E919B]'}`}
            >
              Terms of Use
            </button>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-full bg-white/5 text-[#F5F1E8]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {tab === 'privacy' ? (
          <div className="space-y-3">
            <p><strong className="text-[#F5F1E8]">Information collected:</strong> When you sign in with Google, CHRONOS requests only identity scopes (<code>openid email profile</code>) to store your Google subject ID, name, email address, and profile avatar URL.</p>
            <p><strong className="text-[#F5F1E8]">Workspace data:</strong> Portfolios, saved scenarios, simulation parameter history, and display preferences are stored strictly scoped to your account ID.</p>
            <p><strong className="text-[#F5F1E8]">What we never access:</strong> CHRONOS does not access Gmail, Google Drive, contacts, bank accounts, or live brokerage holdings.</p>
            <p><strong className="text-[#F5F1E8]">Your controls:</strong> Signed-in users can export all stored workspace data as JSON or permanently delete their account and associated records at any time from Account Settings.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <p><strong className="text-[#F5F1E8]">Educational &amp; Research Use Only:</strong> CHRONOS is a quantitative finance research and educational platform. It is not a registered investment advisor, broker, or certified trading system.</p>
            <p><strong className="text-[#F5F1E8]">Data Transparency:</strong> Built-in market series are deterministic offline synthetic calibrated datasets (seed <code>2026</code>) illustrating stylized cross-asset behavior. Hypothetical stress tests and Monte Carlo paths are conditional risk explorations, never guaranteed forecasts.</p>
            <p><strong className="text-[#F5F1E8]">No Warranty:</strong> All calculations are provided as-is without warranty of accuracy, completeness, or fitness for trading decisions.</p>
          </div>
        )}
      </div>
    </div>
  )
}
