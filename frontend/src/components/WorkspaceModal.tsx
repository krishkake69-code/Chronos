import { useState } from 'react'
import { CheckCircle2, Compass, Copy, Download, LogOut, Plus, Shield, Trash2, X } from 'lucide-react'
import type {
  AssetMeta,
  SavedPortfolio,
  SavedScenario,
  UserPreferences,
  UserProfile,
  WorkspaceResponse,
} from '../types'

export type WorkspaceTab = 'workspace' | 'settings' | 'security' | 'preferences' | 'help'

interface WorkspaceModalProps {
  open: boolean
  initialTab: WorkspaceTab
  user: UserProfile
  assets: AssetMeta[]
  workspace: WorkspaceResponse | null
  activePortfolioId: string | null
  emailDeliveryConfigured: boolean
  onClose: () => void
  onSelectPortfolio: (p: SavedPortfolio) => void
  onCreatePortfolio: (name: string, cloneSample: boolean, customWeights?: Record<string, number>) => Promise<void>
  onUpdatePortfolioWeights: (id: string, weights: Record<string, number>) => Promise<void>
  onRenamePortfolio: (id: string, name: string) => Promise<void>
  onDuplicatePortfolio: (id: string) => Promise<void>
  onDeletePortfolio: (id: string) => Promise<void>
  onLoadScenario: (sc: SavedScenario) => void
  onDeleteScenario: (id: string) => Promise<void>
  onUpdateProfile: (name: string) => Promise<void>
  onResendVerification: () => Promise<{ email_sent: boolean; email_delivery_configured: boolean; already_verified?: boolean }>
  onChangePassword: (currentPassword: string | undefined, newPassword: string, confirmPassword: string) => Promise<void>
  onUpdatePreferences: (prefs: Partial<Pick<UserPreferences, 'default_model' | 'default_horizon'>>) => Promise<void>
  onStartWalkthrough: () => void
  onExport: () => Promise<void>
  onLogout: () => Promise<void>
  onDeleteAccount: (currentPassword?: string, confirmText?: string) => Promise<void>
}

export function WorkspaceModal(props: WorkspaceModalProps) {
  const { open, user, assets, workspace, activePortfolioId, onClose } = props
  const [tab, setTab] = useState<WorkspaceTab>(props.initialTab)
  const [newName, setNewName] = useState('')
  const [displayName, setDisplayName] = useState(user.name)
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [confirmPw, setConfirmPw] = useState('')
  const [deletePw, setDeletePw] = useState('')
  const [deleteText, setDeleteText] = useState('')
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false)
  const [editingWeightsId, setEditingWeightsId] = useState<string | null>(null)
  const [draftWeights, setDraftWeights] = useState<Record<string, number>>({})
  const [editingNameId, setEditingNameId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  if (!open) return null
  const firstName = user.name.split(' ')[0] || 'Investor'

  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true); setMsg(null); setErr(null)
    try {
      await fn()
      if (ok) setMsg(ok)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const tabs: { id: WorkspaceTab; label: string }[] = [
    { id: 'workspace', label: 'My Portfolios' },
    { id: 'settings', label: 'Account' },
    { id: 'security', label: 'Security' },
    { id: 'preferences', label: 'Preferences' },
    { id: 'help', label: 'Help' },
  ]

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label="My Workspace">
      <button type="button" aria-label="Close workspace" onClick={onClose} className="backdrop-enter absolute inset-0 bg-black/75 backdrop-blur-sm" />
      <div className="sheet-enter relative w-full sm:max-w-3xl max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-white/12 bg-[#0B0B0F] overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-6 pt-5 pb-4 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            {user.picture ? (
              <img src={user.picture} alt="" className="w-10 h-10 rounded-full border border-[#D8B77A]/40 object-cover" />
            ) : (
              <div className="w-10 h-10 rounded-full bg-[#D8B77A]/18 border border-[#D8B77A]/40 text-[#D8B77A] font-semibold flex items-center justify-center">
                {firstName.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="font-display text-xl text-[#F5F1E8] truncate">Welcome, {firstName}</div>
              <div className="text-[11px] text-[#8E919B] truncate">{user.email}</div>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full bg-white/5 text-[#F5F1E8]">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Tabs */}
        <div className="shrink-0 flex gap-1.5 px-5 py-3 border-b border-white/8 overflow-x-auto no-scrollbar text-xs">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => { setTab(t.id); setMsg(null); setErr(null) }}
              className={`shrink-0 px-3.5 py-1.5 rounded-full font-medium transition ${tab === t.id ? 'bg-[#D8B77A]/18 text-[#D8B77A] border border-[#D8B77A]/40' : 'text-[#8E919B] border border-transparent hover:text-[#F5F1E8]'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-6 text-xs">
          {msg && <div className="rounded-xl border border-[#42D6A4]/35 bg-[#42D6A4]/10 px-3.5 py-2 text-[#68E3B9]">{msg}</div>}
          {err && <div className="rounded-xl border border-[#FF657C]/35 bg-[#FF657C]/10 px-3.5 py-2 text-[#FF8799]">{err}</div>}

          {tab === 'workspace' && (
            <>
              <section>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">My Portfolios</h3>
                  <form
                    onSubmit={e => {
                      e.preventDefault()
                      if (!newName.trim()) return
                      void run(async () => {
                        await props.onCreatePortfolio(newName.trim(), true)
                        setNewName('')
                      }, 'Portfolio created.')
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      value={newName}
                      onChange={e => setNewName(e.target.value)}
                      placeholder="New portfolio name"
                      className="min-h-[36px] rounded-full border border-white/12 bg-[#101014] px-3 text-xs text-[#F5F1E8] w-44"
                    />
                    <button type="submit" disabled={busy || !newName.trim()} className="min-h-[36px] px-3 rounded-full bg-[#D8B77A] text-[#050507] font-semibold inline-flex items-center gap-1 disabled:opacity-40">
                      <Plus className="w-3.5 h-3.5" /> Create
                    </button>
                  </form>
                </div>

                {!workspace || workspace.portfolios.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-[#101014] p-5 text-center space-y-3">
                    <p className="text-[#8E919B]">No personal portfolios yet. Sample data is never forced into your account.</p>
                    <button type="button" disabled={busy} onClick={() => void run(() => props.onCreatePortfolio('My Sample Portfolio', true), 'Sample portfolio imported.')} className="px-4 py-2 rounded-full border border-[#D8B77A]/50 text-[#D8B77A] font-semibold">
                      Import Sample Portfolio
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {workspace.portfolios.map(p => (
                      <div key={p.id} className={`rounded-2xl border p-3.5 space-y-3 ${activePortfolioId === p.id ? 'border-[#D8B77A]/55 bg-[#D8B77A]/8' : 'border-white/10 bg-[#101014]'}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            {editingNameId === p.id ? (
                              <form onSubmit={e => { e.preventDefault(); if (!draftName.trim()) return; void run(async () => { await props.onRenamePortfolio(p.id, draftName.trim()); setEditingNameId(null) }) }} className="flex gap-1.5">
                                <input value={draftName} onChange={e => setDraftName(e.target.value)} className="rounded-lg border border-white/15 bg-[#050507] px-2 py-1 text-xs text-[#F5F1E8]" autoFocus />
                                <button type="submit" className="text-[#D8B77A] font-semibold">Save</button>
                              </form>
                            ) : (
                              <button type="button" onClick={() => props.onSelectPortfolio(p)} className="text-left">
                                <div className="font-semibold text-[#F5F1E8]">{p.name}</div>
                                <div className="text-[10.5px] text-[#8E919B]">{activePortfolioId === p.id ? 'Active in Universe' : 'Click to activate'}</div>
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button type="button" onClick={() => { if (editingWeightsId === p.id) setEditingWeightsId(null); else { setEditingWeightsId(p.id); setDraftWeights({ ...p.weights }) } }} className="px-2.5 py-1 rounded-lg border border-white/10 text-[#D8B77A] hover:border-[#D8B77A]/50">
                              {editingWeightsId === p.id ? 'Close Weights' : 'Edit Weights'}
                            </button>
                            <button type="button" onClick={() => { setEditingNameId(p.id); setDraftName(p.name) }} className="px-2 py-1 rounded-lg border border-white/10 text-[#8E919B] hover:text-[#F5F1E8]">Rename</button>
                            <button type="button" disabled={busy} onClick={() => void run(() => props.onDuplicatePortfolio(p.id))} aria-label={`Duplicate ${p.name}`} className="p-1.5 rounded-lg border border-white/10 text-[#8E919B] hover:text-[#F5F1E8]"><Copy className="w-3.5 h-3.5" /></button>
                            <button type="button" disabled={busy} onClick={() => void run(() => props.onDeletePortfolio(p.id))} aria-label={`Delete ${p.name}`} className="p-1.5 rounded-lg border border-white/10 text-[#FF657C]/80 hover:text-[#FF657C]"><Trash2 className="w-3.5 h-3.5" /></button>
                          </div>
                        </div>

                        {editingWeightsId === p.id && (
                          <div className="border-t border-white/10 pt-3 space-y-2">
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 tabular">
                              {assets.map(a => (
                                <label key={a.symbol} className="flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#07070A] px-2.5 py-1.5">
                                  <span className="text-[#E2E3E8] truncate">{a.symbol}</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step={0.5}
                                    value={Number(((draftWeights[a.symbol] ?? 0) * 100).toFixed(1))}
                                    onChange={e => setDraftWeights(prev => ({ ...prev, [a.symbol]: Math.max(0, Number(e.target.value) / 100) }))}
                                    className="w-14 text-right bg-transparent text-[#D8B77A] outline-none"
                                  />
                                </label>
                              ))}
                            </div>
                            <div className="flex justify-between items-center pt-1">
                              <span className="text-[10.5px] text-[#8E919B]">Values normalize automatically to 100% on save.</span>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void run(async () => { await props.onUpdatePortfolioWeights(p.id, draftWeights); setEditingWeightsId(null) }, 'Weights saved.')}
                                className="px-3.5 py-1.5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold"
                              >
                                Save Weights
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="border-t border-white/8 pt-4">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-2.5">Saved Scenarios</h3>
                {!workspace || workspace.saved_scenarios.length === 0 ? (
                  <p className="text-[#8E919B]">No saved scenarios yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {workspace.saved_scenarios.map(sc => (
                      <div key={sc.id} className="rounded-xl border border-white/10 bg-[#101014] px-3.5 py-2 flex items-center justify-between gap-2">
                        <button type="button" onClick={() => { props.onLoadScenario(sc); onClose() }} className="text-left min-w-0">
                          <div className="font-medium text-[#F5F1E8] truncate">{sc.name}</div>
                          <div className="text-[10.5px] text-[#8E919B]">Oil {sc.shocks.oil_pct}% · INR {sc.shocks.inrusd_pct}% · Rates {sc.shocks.rate_bps} bps</div>
                        </button>
                        <button type="button" onClick={() => void run(() => props.onDeleteScenario(sc.id))} aria-label={`Delete ${sc.name}`} className="p-1.5 text-[#FF657C]/80"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="border-t border-white/8 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-2">Recent Simulations</h3>
                  {!workspace || workspace.simulation_history.length === 0 ? (
                    <p className="text-[#8E919B]">None saved yet.</p>
                  ) : (
                    <div className="space-y-1.5 tabular">
                      {workspace.simulation_history.slice(0, 5).map(h => (
                        <div key={h.id} className="rounded-lg border border-white/8 bg-[#101014] px-3 py-1.5 flex justify-between">
                          <span>{h.model.toUpperCase()} · {h.n_paths.toLocaleString()}p</span>
                          <span className="text-[#8E919B]">{h.horizon_days}d</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-2">Optimization History</h3>
                  {!workspace || workspace.optimization_history.length === 0 ? (
                    <p className="text-[#8E919B]">None saved yet.</p>
                  ) : (
                    <div className="space-y-1.5 tabular">
                      {workspace.optimization_history.slice(0, 5).map(o => (
                        <div key={o.id} className="rounded-lg border border-white/8 bg-[#101014] px-3 py-1.5 flex justify-between">
                          <span>{o.portfolio_name || 'Portfolio'}</span>
                          <span className="text-[#8E919B]">{o.created_at.slice(0, 10)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

          {tab === 'settings' && (
            <div className="space-y-6">
              <form onSubmit={e => { e.preventDefault(); void run(() => props.onUpdateProfile(displayName), 'Display name updated.') }} className="space-y-2.5">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">Profile</h3>
                <div className="flex flex-wrap gap-2">
                  <input value={displayName} onChange={e => setDisplayName(e.target.value)} className="min-h-[40px] flex-1 min-w-[180px] rounded-xl border border-white/12 bg-[#101014] px-3 text-sm text-[#F5F1E8]" />
                  <button type="submit" disabled={busy || !displayName.trim()} className="min-h-[40px] px-4 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">Save Name</button>
                </div>
              </form>

              <div className="border-t border-white/8 pt-4 space-y-2">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">Email Verification</h3>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[#F5F1E8]">
                    <CheckCircle2 className={`w-4 h-4 ${user.email_verified ? 'text-[#42D6A4]' : 'text-[#FBBF24]'}`} />
                    {user.email} — {user.email_verified ? 'Verified' : 'Not yet verified'}
                  </span>
                  {!user.email_verified && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run(async () => {
                        const res = await props.onResendVerification()
                        if (!res.email_delivery_configured) throw new Error('Email delivery (RESEND_API_KEY) is not configured on this server.')
                      }, 'Verification email sent.')}
                      className="px-3 py-1.5 rounded-full border border-white/15 text-[#D8B77A]"
                    >
                      Resend Verification
                    </button>
                  )}
                </div>
              </div>

              <div className="border-t border-white/8 pt-4 flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void run(props.onExport, 'Data exported.')} className="min-h-[40px] px-4 rounded-full border border-white/15 bg-white/5 text-[#F5F1E8] inline-flex items-center gap-2 font-medium"><Download className="w-3.5 h-3.5" /> Export Data (JSON)</button>
                <button type="button" disabled={busy} onClick={() => void run(props.onLogout)} className="min-h-[40px] px-4 rounded-full border border-white/15 bg-white/5 text-[#F5F1E8] inline-flex items-center gap-2 font-medium"><LogOut className="w-3.5 h-3.5" /> Sign out</button>
              </div>

              <div className="border-t border-[#FF657C]/25 pt-4 space-y-2.5">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#FF657C]">Delete Account</h3>
                <p className="text-[#8E919B]">Permanently removes your profile, portfolios, scenarios, simulations, and preferences.</p>
                {!confirmDeleteAccount ? (
                  <button type="button" onClick={() => setConfirmDeleteAccount(true)} className="min-h-[40px] px-4 rounded-full border border-[#FF657C]/45 text-[#FF657C] font-medium">Delete Account &amp; Data</button>
                ) : (
                  <div className="space-y-2.5">
                    {user.has_password ? (
                      <input type="password" value={deletePw} onChange={e => setDeletePw(e.target.value)} placeholder="Enter current password to confirm" className="min-h-[40px] w-full rounded-xl border border-[#FF657C]/35 bg-[#101014] px-3 text-[#F5F1E8]" />
                    ) : (
                      <input type="text" value={deleteText} onChange={e => setDeleteText(e.target.value)} placeholder="Type DELETE to confirm" className="min-h-[40px] w-full rounded-xl border border-[#FF657C]/35 bg-[#101014] px-3 text-[#F5F1E8]" />
                    )}
                    <div className="flex gap-2">
                      <button type="button" disabled={busy} onClick={() => void run(() => props.onDeleteAccount(deletePw || undefined, deleteText || undefined))} className="min-h-[40px] px-4 rounded-full bg-[#FF657C] text-[#050507] font-semibold">Confirm Permanent Deletion</button>
                      <button type="button" onClick={() => setConfirmDeleteAccount(false)} className="min-h-[40px] px-4 rounded-full border border-white/15 text-[#F5F1E8]">Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-2">Linked Sign-In Methods</h3>
                <div className="flex flex-wrap gap-2">
                  {user.auth_methods.map(m => (
                    <span key={m} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#42D6A4]/35 bg-[#42D6A4]/10 text-[#68E3B9] capitalize">
                      <Shield className="w-3.5 h-3.5" /> {m === 'password' ? 'Email & Password' : m}
                    </span>
                  ))}
                </div>
              </div>

              <form onSubmit={e => {
                e.preventDefault()
                void run(async () => {
                  await props.onChangePassword(user.has_password ? curPw : undefined, newPw, confirmPw)
                  setCurPw(''); setNewPw(''); setConfirmPw('')
                }, user.has_password ? 'Password changed and other sessions revoked.' : 'Password added to your account.')
              }} className="border-t border-white/8 pt-4 space-y-3">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">
                  {user.has_password ? 'Change Password' : 'Set a Password for Your Account'}
                </h3>
                {user.has_password && (
                  <input type="password" required value={curPw} onChange={e => setCurPw(e.target.value)} placeholder="Current password" className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#101014] px-3 text-[#F5F1E8]" />
                )}
                <input type="password" required value={newPw} onChange={e => setNewPw(e.target.value)} placeholder="New password (10+ chars, upper, lower, number)" className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#101014] px-3 text-[#F5F1E8]" />
                <input type="password" required value={confirmPw} onChange={e => setConfirmPw(e.target.value)} placeholder="Confirm new password" className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#101014] px-3 text-[#F5F1E8]" />
                <button type="submit" disabled={busy} className="min-h-[42px] px-5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold">
                  {user.has_password ? 'Update Password' : 'Set Password'}
                </button>
              </form>
            </div>
          )}

          {tab === 'preferences' && (
            <div className="space-y-4">
              <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">Default Simulation Settings</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[#8E919B]">Default Model</span>
                  <select
                    value={workspace?.preferences.default_model || 'student_t'}
                    onChange={e => void run(() => props.onUpdatePreferences({ default_model: e.target.value as 'gbm' | 'student_t' | 'garch' }), 'Preferences saved.')}
                    className="min-h-[42px] rounded-xl border border-white/12 bg-[#101014] px-3 text-[#F5F1E8]"
                  >
                    <option value="student_t">Student-t (df=5)</option>
                    <option value="gbm">GBM</option>
                    <option value="garch">GARCH(1,1)</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[#8E919B]">Default Horizon</span>
                  <select
                    value={workspace?.preferences.default_horizon || 252}
                    onChange={e => void run(() => props.onUpdatePreferences({ default_horizon: Number(e.target.value) }), 'Preferences saved.')}
                    className="min-h-[42px] rounded-xl border border-white/12 bg-[#101014] px-3 text-[#F5F1E8]"
                  >
                    <option value={63}>63 days</option>
                    <option value={126}>126 days</option>
                    <option value={252}>252 days</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          {tab === 'help' && (
            <div className="space-y-4">
              <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">Guided Walkthrough</h3>
              <p className="text-[#C8CBD3] leading-relaxed">
                Replay the interactive product walkthrough using isolated sample data. Your personal portfolios and saved analyses are never modified or deleted.
              </p>
              <button type="button" onClick={() => { onClose(); props.onStartWalkthrough() }} className="min-h-[42px] px-5 rounded-full bg-[#D8B77A] text-[#050507] font-semibold inline-flex items-center gap-2">
                <Compass className="w-4 h-4" /> Start Guided Walkthrough
              </button>
              <p className="text-[11px] text-[#8E919B] pt-3 border-t border-white/8">
                CHRONOS uses offline calibrated synthetic sample data (seed 2026) for demonstration and educational research. It is not regulated financial advice.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
