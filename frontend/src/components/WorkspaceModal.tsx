import { useState } from 'react'
import { Copy, Download, LogOut, Plus, Trash2, X } from 'lucide-react'
import type { SavedPortfolio, SavedScenario, UserPreferences, UserProfile, WorkspaceResponse } from '../types'

interface WorkspaceModalProps {
  open: boolean
  initialTab: 'workspace' | 'settings'
  user: UserProfile
  workspace: WorkspaceResponse | null
  activePortfolioId: string | null
  onClose: () => void
  onSelectPortfolio: (p: SavedPortfolio) => void
  onCreatePortfolio: (name: string, cloneSample: boolean) => Promise<void>
  onRenamePortfolio: (id: string, name: string) => Promise<void>
  onDuplicatePortfolio: (id: string) => Promise<void>
  onDeletePortfolio: (id: string) => Promise<void>
  onLoadScenario: (sc: SavedScenario) => void
  onDeleteScenario: (id: string) => Promise<void>
  onUpdatePreferences: (prefs: Partial<Pick<UserPreferences, 'default_model' | 'default_horizon'>>) => Promise<void>
  onExport: () => Promise<void>
  onLogout: () => Promise<void>
  onDeleteAccount: () => Promise<void>
}

export function WorkspaceModal(props: WorkspaceModalProps) {
  const { open, user, workspace, activePortfolioId, onClose } = props
  const [tab, setTab] = useState<'workspace' | 'settings'>(props.initialTab)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')

  if (!open) return null

  const firstName = user.name.split(' ')[0] || 'Investor'

  const runAction = async (fn: () => Promise<void>, successText?: string) => {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      if (successText) setMsg(successText)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-label="Personal Workspace">
      <button type="button" aria-label="Close workspace" onClick={onClose} className="backdrop-enter absolute inset-0 bg-black/75 backdrop-blur-sm" />
      <div className="sheet-enter relative w-full sm:max-w-2xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-3xl border border-white/12 bg-[#0B0B0F] overflow-hidden shadow-2xl">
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

        {/* Tabs */}
        <div className="shrink-0 flex gap-2 px-6 py-3 border-b border-white/8 text-xs">
          <button
            type="button"
            onClick={() => setTab('workspace')}
            className={`px-3.5 py-1.5 rounded-full font-medium transition ${tab === 'workspace' ? 'bg-[#D8B77A]/18 text-[#D8B77A] border border-[#D8B77A]/40' : 'text-[#8E919B] border border-transparent hover:text-[#F5F1E8]'}`}
          >
            Personal Workspace
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            className={`px-3.5 py-1.5 rounded-full font-medium transition ${tab === 'settings' ? 'bg-[#D8B77A]/18 text-[#D8B77A] border border-[#D8B77A]/40' : 'text-[#8E919B] border border-transparent hover:text-[#F5F1E8]'}`}
          >
            Account &amp; Preferences
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-5 space-y-6 text-xs">
          {msg && (
            <div className="rounded-xl border border-[#D8B77A]/35 bg-[#D8B77A]/10 px-3.5 py-2 text-[#E8DCC4]">
              {msg}
            </div>
          )}

          {tab === 'workspace' ? (
            <>
              {/* Portfolios */}
              <section>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">Saved Portfolios</h3>
                  <form
                    onSubmit={e => {
                      e.preventDefault()
                      if (!newName.trim()) return
                      void runAction(async () => {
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
                      aria-label="New portfolio name"
                      className="min-h-[34px] rounded-full border border-white/12 bg-[#101014] px-3 text-xs text-[#F5F1E8] w-40"
                    />
                    <button
                      type="submit"
                      disabled={busy || !newName.trim()}
                      className="min-h-[34px] px-3 rounded-full bg-[#D8B77A] text-[#050507] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" /> Create
                    </button>
                  </form>
                </div>

                {!workspace || workspace.portfolios.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-[#101014] p-5 text-center space-y-3">
                    <p className="text-[#8E919B]">Your personal workspace is clean. Start with an optional calibrated sample portfolio or create your own.</p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction(() => props.onCreatePortfolio('My Sample Portfolio', true), 'Sample portfolio added.')}
                      className="px-4 py-2 rounded-full border border-[#D8B77A]/50 text-[#D8B77A] font-semibold"
                    >
                      Start from Sample Portfolio
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {workspace.portfolios.map(p => (
                      <div
                        key={p.id}
                        className={`rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-2 ${
                          activePortfolioId === p.id ? 'border-[#D8B77A]/55 bg-[#D8B77A]/8' : 'border-white/10 bg-[#101014]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          {editingId === p.id ? (
                            <form
                              onSubmit={e => {
                                e.preventDefault()
                                if (!editName.trim()) return
                                void runAction(async () => {
                                  await props.onRenamePortfolio(p.id, editName.trim())
                                  setEditingId(null)
                                })
                              }}
                              className="flex gap-1.5"
                            >
                              <input
                                value={editName}
                                onChange={e => setEditName(e.target.value)}
                                className="rounded-lg border border-white/15 bg-[#050507] px-2 py-1 text-xs text-[#F5F1E8]"
                                autoFocus
                              />
                              <button type="submit" className="text-[#D8B77A] font-semibold">Save</button>
                            </form>
                          ) : (
                            <button type="button" onClick={() => props.onSelectPortfolio(p)} className="text-left">
                              <div className="font-semibold text-[#F5F1E8]">{p.name}</div>
                              <div className="text-[10.5px] text-[#8E919B]">{activePortfolioId === p.id ? 'Active in Universe' : 'Click to load'}</div>
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button type="button" onClick={() => { setEditingId(p.id); setEditName(p.name) }} className="px-2 py-1 rounded-lg border border-white/10 text-[#8E919B] hover:text-[#F5F1E8]">Rename</button>
                          <button type="button" disabled={busy} onClick={() => void runAction(() => props.onDuplicatePortfolio(p.id))} aria-label={`Duplicate ${p.name}`} className="p-1.5 rounded-lg border border-white/10 text-[#8E919B] hover:text-[#F5F1E8]">
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button type="button" disabled={busy} onClick={() => void runAction(() => props.onDeletePortfolio(p.id))} aria-label={`Delete ${p.name}`} className="p-1.5 rounded-lg border border-white/10 text-[#FF657C]/80 hover:text-[#FF657C]">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Saved Scenarios */}
              <section className="border-t border-white/8 pt-5">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-3">Saved Scenarios</h3>
                {!workspace || workspace.saved_scenarios.length === 0 ? (
                  <p className="text-[#8E919B]">No saved scenarios yet. Save any stress test from Scenario Lab to revisit it here.</p>
                ) : (
                  <div className="space-y-2">
                    {workspace.saved_scenarios.map(sc => (
                      <div key={sc.id} className="rounded-xl border border-white/10 bg-[#101014] px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <button type="button" onClick={() => { props.onLoadScenario(sc); onClose() }} className="text-left min-w-0">
                          <div className="font-medium text-[#F5F1E8] truncate">{sc.name}</div>
                          <div className="text-[10.5px] text-[#8E919B]">Oil {sc.shocks.oil_pct}% · INR {sc.shocks.inrusd_pct}% · Rates {sc.shocks.rate_bps} bps</div>
                        </button>
                        <button type="button" onClick={() => void runAction(() => props.onDeleteScenario(sc.id))} aria-label={`Delete ${sc.name}`} className="p-1.5 text-[#FF657C]/80 hover:text-[#FF657C]">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Simulation History */}
              <section className="border-t border-white/8 pt-5">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A] mb-3">Recent Simulation Runs</h3>
                {!workspace || workspace.simulation_history.length === 0 ? (
                  <p className="text-[#8E919B]">No simulation runs saved yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {workspace.simulation_history.slice(0, 6).map(h => (
                      <div key={h.id} className="rounded-xl border border-white/8 bg-[#101014] px-3.5 py-2 flex justify-between gap-2 tabular">
                        <span className="text-[#F5F1E8]">{h.model.toUpperCase()} · {h.n_paths.toLocaleString()}p · {h.horizon_days}d</span>
                        <span className="text-[#8E919B]">{h.portfolio_name || 'Active'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          ) : (
            <>
              <section className="space-y-3">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#D8B77A]">Simulation Defaults</h3>
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[#8E919B]">Default Model</span>
                    <select
                      value={workspace?.preferences.default_model || 'student_t'}
                      onChange={e => void runAction(() => props.onUpdatePreferences({ default_model: e.target.value as 'gbm' | 'student_t' | 'garch' }), 'Preferences saved.')}
                      className="min-h-[38px] rounded-xl border border-white/12 bg-[#101014] px-3 text-[#F5F1E8]"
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
                      onChange={e => void runAction(() => props.onUpdatePreferences({ default_horizon: Number(e.target.value) }), 'Preferences saved.')}
                      className="min-h-[38px] rounded-xl border border-white/12 bg-[#101014] px-3 text-[#F5F1E8]"
                    >
                      <option value={63}>63 days</option>
                      <option value={126}>126 days</option>
                      <option value={252}>252 days</option>
                    </select>
                  </label>
                </div>
              </section>

              <section className="border-t border-white/8 pt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(props.onExport, 'Workspace exported.')}
                  className="min-h-[40px] px-4 rounded-full border border-white/15 bg-white/5 text-[#F5F1E8] inline-flex items-center gap-2 font-medium"
                >
                  <Download className="w-3.5 h-3.5" /> Export Data (JSON)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(props.onLogout)}
                  className="min-h-[40px] px-4 rounded-full border border-white/15 bg-white/5 text-[#F5F1E8] inline-flex items-center gap-2 font-medium"
                >
                  <LogOut className="w-3.5 h-3.5" /> Sign out
                </button>
              </section>

              <section className="border-t border-[#FF657C]/25 pt-5 space-y-2.5">
                <h3 className="text-[11px] tracking-[0.18em] uppercase text-[#FF657C]">Danger Zone</h3>
                <p className="text-[#8E919B]">Permanently delete your CHRONOS profile, saved portfolios, scenarios, simulations, and preferences.</p>
                {!confirmDeleteAccount ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteAccount(true)}
                    className="min-h-[40px] px-4 rounded-full border border-[#FF657C]/45 text-[#FF657C] font-medium"
                  >
                    Delete Account &amp; Data
                  </button>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction(props.onDeleteAccount)}
                      className="min-h-[40px] px-4 rounded-full bg-[#FF657C] text-[#050507] font-semibold"
                    >
                      Confirm Permanent Deletion
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAccount(false)}
                      className="min-h-[40px] px-4 rounded-full border border-white/15 text-[#F5F1E8]"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
