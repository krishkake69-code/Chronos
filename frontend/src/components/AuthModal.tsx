import { useState } from 'react'
import { Eye, EyeOff, ShieldCheck, X } from 'lucide-react'
import { api, getGoogleLoginUrl } from '../api'
import type { AuthStatusResponse, UserProfile } from '../types'

export type AuthMode = 'login' | 'register' | 'forgot' | 'reset' | 'link'

interface AuthModalProps {
  open: boolean
  mode: AuthMode
  authStatus: AuthStatusResponse
  authError: string | null
  resetToken?: string | null
  linkToken?: string | null
  linkEmail?: string | null
  onChangeMode: (mode: AuthMode) => void
  onAuthenticated: (user: UserProfile, csrfToken: string) => Promise<void>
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

export function AuthModal(props: AuthModalProps) {
  const { open, mode, authStatus, authError, onClose, onChangeMode, onOpenLegal } = props
  const [name, setName] = useState('')
  const [email, setEmail] = useState(props.linkEmail || '')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [acceptTerms, setAcceptTerms] = useState(false)
  const [showPw, setShowPw] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formErr, setFormErr] = useState<string | null>(null)
  const [infoMsg, setInfoMsg] = useState<string | null>(null)

  if (!open) return null

  const errorMap: Record<string, string> = {
    cancelled: 'Google sign-in was cancelled. You can continue exploring as a guest.',
    invalid_state: 'Your sign-in session expired or was invalid. Please try again.',
    verification_failed: 'Google identity verification failed. Please retry.',
    not_configured: 'Google sign-in is awaiting OAuth credentials configuration on this server.',
    missing_parameters: 'Incomplete OAuth callback received. Please try again.',
  }
  const visibleError = formErr || (authError ? (errorMap[authError] || 'Sign-in could not be completed.') : null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormErr(null)
    setInfoMsg(null)
    setSubmitting(true)
    try {
      if (mode === 'login') {
        const res = await api.login({ email, password })
        await props.onAuthenticated(res.user, res.csrf_token)
        setPassword('')
      } else if (mode === 'register') {
        if (password !== confirmPassword) {
          setFormErr('Passwords do not match.')
          return
        }
        const res = await api.register({ name, email, password, confirm_password: confirmPassword, accept_terms: acceptTerms })
        await props.onAuthenticated(res.user, res.csrf_token)
        setPassword('')
        setConfirmPassword('')
        if (!res.email_delivery_configured) {
          setInfoMsg('Account created. Email verification is awaiting transactional email configuration.')
        }
      } else if (mode === 'forgot') {
        const res = await api.forgotPassword(email)
        setInfoMsg(
          res.email_delivery_configured
            ? res.message
            : `${res.message} Note: transactional email delivery (RESEND_API_KEY) is not configured on this server, so no email was dispatched.`
        )
      } else if (mode === 'reset' && props.resetToken) {
        const res = await api.resetPassword({ token: props.resetToken, password, confirm_password: confirmPassword })
        setInfoMsg(res.message)
        setPassword('')
        setConfirmPassword('')
        onChangeMode('login')
      } else if (mode === 'link' && props.linkToken) {
        const res = await api.linkGoogle({ link_token: props.linkToken, password })
        await props.onAuthenticated(res.user, res.csrf_token)
        setPassword('')
      }
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const pwChecks = [
    [password.length >= 10, '10+ characters'],
    [/[A-Z]/.test(password), 'Uppercase'],
    [/[a-z]/.test(password), 'Lowercase'],
    [/[0-9]/.test(password), 'Number'],
  ] as const

  const headings: Record<AuthMode, string> = {
    login: 'Sign in to CHRONOS',
    register: 'Create your workspace',
    forgot: 'Reset your password',
    reset: 'Choose a new password',
    link: 'Confirm account link',
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
      <button type="button" aria-label="Close sign-in dialog" onClick={onClose} className="backdrop-enter fixed inset-0 bg-black/78 backdrop-blur-sm" />
      <div className="spatial-enter relative w-full max-w-3xl max-h-[92dvh] overflow-y-auto rounded-3xl border border-white/12 bg-[#0B0B0F] shadow-2xl grid grid-cols-1 md:grid-cols-[1.15fr_0.85fr]">
        {/* Left: Primary Email / Password Form */}
        <div className="p-6 sm:p-8 flex flex-col">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[10px] tracking-[0.24em] uppercase text-[#D8B77A]">CHRONOS Account</div>
              <h2 id="auth-modal-title" className="font-display text-2xl sm:text-3xl text-[#F5F1E8] mt-1 leading-tight">
                {headings[mode]}
              </h2>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="md:hidden min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-full border border-white/10 bg-white/5 text-[#F5F1E8]">
              <X className="w-4 h-4" />
            </button>
          </div>

          {visibleError && (
            <div className="mt-4 rounded-xl border border-[#FF657C]/35 bg-[#FF657C]/10 px-3.5 py-2.5 text-xs text-[#FF8799]" role="alert">
              {visibleError}
            </div>
          )}
          {infoMsg && (
            <div className="mt-4 rounded-xl border border-[#42D6A4]/35 bg-[#42D6A4]/10 px-3.5 py-2.5 text-xs text-[#68E3B9]" role="status">
              {infoMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-3.5 text-xs">
            {mode === 'link' && (
              <p className="text-[#C8CBD3] leading-relaxed">
                An account already exists for <strong className="text-[#F5F1E8]">{props.linkEmail || email}</strong>. Enter your existing password to securely link Google sign-in without losing your workspace.
              </p>
            )}

            {mode === 'register' && (
              <label className="flex flex-col gap-1">
                <span className="text-[#A2A5AF]">Full name</span>
                <input
                  type="text"
                  required
                  autoComplete="name"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Priyanshu Attri"
                  className="min-h-[44px] rounded-xl border border-white/12 bg-[#101014] px-3.5 text-sm text-[#F5F1E8] focus:border-[#D8B77A]"
                />
              </label>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
              <label className="flex flex-col gap-1">
                <span className="text-[#A2A5AF]">Email address</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="min-h-[44px] rounded-xl border border-white/12 bg-[#101014] px-3.5 text-sm text-[#F5F1E8] focus:border-[#D8B77A]"
                />
              </label>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'reset' || mode === 'link') && (
              <label className="flex flex-col gap-1">
                <div className="flex justify-between">
                  <span className="text-[#A2A5AF]">{mode === 'reset' ? 'New password' : 'Password'}</span>
                  {mode === 'login' && (
                    <button type="button" onClick={() => { setFormErr(null); setInfoMsg(null); onChangeMode('forgot') }} className="text-[#D8B77A] hover:underline">
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    autoComplete={mode === 'login' || mode === 'link' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder="••••••••••"
                    className="min-h-[44px] w-full rounded-xl border border-white/12 bg-[#101014] pl-3.5 pr-11 text-sm text-[#F5F1E8] focus:border-[#D8B77A]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(v => !v)}
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] inline-flex items-center justify-center text-[#8E919B] hover:text-[#F5F1E8]"
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
            )}

            {(mode === 'register' || mode === 'reset') && (
              <>
                <div className="flex flex-wrap gap-2 text-[10.5px]">
                  {pwChecks.map(([ok, lbl]) => (
                    <span key={lbl} className={`px-2 py-0.5 rounded-full border ${ok ? 'border-[#42D6A4]/40 text-[#42D6A4]' : 'border-white/10 text-[#8E919B]'}`}>
                      {ok ? '✓' : '·'} {lbl}
                    </span>
                  ))}
                </div>
                <label className="flex flex-col gap-1">
                  <span className="text-[#A2A5AF]">Confirm password</span>
                  <div className="relative">
                    <input
                      type={showConfirm ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      placeholder="••••••••••"
                      className="min-h-[44px] w-full rounded-xl border border-white/12 bg-[#101014] pl-3.5 pr-11 text-sm text-[#F5F1E8] focus:border-[#D8B77A]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm(v => !v)}
                      aria-label={showConfirm ? 'Hide confirmation' : 'Show confirmation'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] inline-flex items-center justify-center text-[#8E919B] hover:text-[#F5F1E8]"
                    >
                      {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </label>
              </>
            )}

            {mode === 'register' && (
              <label className="flex items-start gap-2.5 text-[11px] text-[#A2A5AF] cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptTerms}
                  onChange={e => setAcceptTerms(e.target.checked)}
                  className="mt-0.5 accent-[#D8B77A]"
                  required
                />
                <span>
                  I accept the{' '}
                  <button type="button" onClick={() => onOpenLegal('terms')} className="text-[#D8B77A] hover:underline">Terms of Use</button>
                  {' '}and{' '}
                  <button type="button" onClick={() => onOpenLegal('privacy')} className="text-[#D8B77A] hover:underline">Privacy Policy</button>.
                </span>
              </label>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[46px] mt-1 w-full rounded-full bg-[#D8B77A] text-[#050507] text-sm font-semibold hover:brightness-110 transition disabled:opacity-50"
            >
              {submitting ? 'Please wait…' : mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : mode === 'forgot' ? 'Request reset link' : mode === 'reset' ? 'Update password' : 'Verify & link Google'}
            </button>
          </form>

          <div className="mt-4 flex flex-wrap justify-between gap-2 text-xs text-[#8E919B]">
            {mode === 'login' ? (
              <button type="button" onClick={() => { setFormErr(null); setInfoMsg(null); onChangeMode('register') }} className="hover:text-[#F5F1E8]">
                New here? <span className="text-[#D8B77A]">Create an account</span>
              </button>
            ) : (
              <button type="button" onClick={() => { setFormErr(null); setInfoMsg(null); onChangeMode('login') }} className="hover:text-[#F5F1E8]">
                Back to <span className="text-[#D8B77A]">Sign in</span>
              </button>
            )}
          </div>
        </div>

        {/* Right: Google OAuth & Product Context */}
        <div className="relative border-t md:border-t-0 md:border-l border-white/10 bg-[#0F0F14] p-6 sm:p-8 flex flex-col justify-between gap-6 overflow-hidden">
          <div className="pointer-events-none hidden md:block absolute -bottom-24 -right-24 w-64 h-64 rounded-full border border-[#D8B77A]/16" />
          <div className="hidden md:flex justify-end">
            <button type="button" onClick={onClose} aria-label="Close" className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-full border border-white/10 bg-white/5 text-[#F5F1E8] hover:border-[#D8B77A]/50">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-3">
            <h3 className="font-display text-xl text-[#F5F1E8]">Your financial universe awaits</h3>
            <p className="text-xs text-[#8E919B] leading-relaxed">
              Every account gets an isolated private workspace for portfolios, stress scenarios, optimization runs, and reproducible simulations.
            </p>
          </div>

          <div className="space-y-2.5">
            {authStatus.configured ? (
              <a
                href={getGoogleLoginUrl()}
                className="min-h-[46px] w-full rounded-full bg-white text-[#1f1f1f] font-medium text-sm inline-flex items-center justify-center gap-2.5 hover:bg-[#F5F1E8] transition"
              >
                <GoogleIcon />
                <span>Continue with Google</span>
              </a>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled
                  className="min-h-[46px] w-full rounded-full bg-white/8 text-[#8E919B] border border-white/10 font-medium text-sm inline-flex items-center justify-center gap-2.5 cursor-not-allowed"
                >
                  <GoogleIcon />
                  <span>Continue with Google</span>
                </button>
                <p className="text-[10.5px] text-[#D8B77A]/85 flex items-start gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  Awaiting Google OAuth server configuration.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] w-full rounded-full border border-white/12 bg-white/[0.03] text-[#F5F1E8] text-xs font-medium hover:border-[#D8B77A]/50 transition"
            >
              Continue as guest
            </button>
          </div>

          <p className="text-[10.5px] text-[#8E919B] leading-relaxed">
            Google sign-in requests only identity scopes (<code>openid email profile</code>).{' '}
            <button type="button" onClick={() => onOpenLegal('privacy')} className="text-[#D8B77A] hover:underline">Privacy</button>
            {' · '}
            <button type="button" onClick={() => onOpenLegal('terms')} className="text-[#D8B77A] hover:underline">Terms</button>
          </p>
        </div>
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
            <button type="button" onClick={() => onChangeTab('privacy')} className={`px-3 py-1 rounded-full text-xs font-medium ${tab === 'privacy' ? 'bg-[#D8B77A]/18 text-[#D8B77A]' : 'text-[#8E919B]'}`}>Privacy Policy</button>
            <button type="button" onClick={() => onChangeTab('terms')} className={`px-3 py-1 rounded-full text-xs font-medium ${tab === 'terms' ? 'bg-[#D8B77A]/18 text-[#D8B77A]' : 'text-[#8E919B]'}`}>Terms of Use</button>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-full bg-white/5 text-[#F5F1E8]">
            <X className="w-4 h-4" />
          </button>
        </div>
        {tab === 'privacy' ? (
          <div className="space-y-3">
            <p><strong className="text-[#F5F1E8]">Identity &amp; credentials:</strong> Google sign-in requests only <code>openid email profile</code>. Email/password accounts store salted PBKDF2-SHA256 password hashes, never plaintext passwords.</p>
            <p><strong className="text-[#F5F1E8]">Private workspaces:</strong> Portfolios, saved scenarios, simulation runs, optimization history, and onboarding preferences are strictly isolated per internal user ID.</p>
            <p><strong className="text-[#F5F1E8]">Zero financial account access:</strong> CHRONOS never connects to Gmail, Drive, bank accounts, or brokerage holdings.</p>
            <p><strong className="text-[#F5F1E8]">Controls:</strong> Export your data as JSON or permanently delete your account and all associated records at any time in Account Settings.</p>
          </div>
        ) : (
          <div className="space-y-3">
            <p><strong className="text-[#F5F1E8]">Educational &amp; Research Use Only:</strong> CHRONOS is not a registered investment advisor, broker, or certified trading system.</p>
            <p><strong className="text-[#F5F1E8]">Data Transparency:</strong> Built-in market series are deterministic offline synthetic calibrated datasets (seed <code>2026</code>). Hypothetical stress tests and Monte Carlo paths are conditional explorations, never forecasts.</p>
            <p><strong className="text-[#F5F1E8]">No Warranty:</strong> Provided as-is without warranty for live trading decisions.</p>
          </div>
        )}
      </div>
    </div>
  )
}
