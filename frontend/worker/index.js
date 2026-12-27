// CHRONOS Cloudflare Worker (Q16): Google OAuth 2.0/OIDC (PKCE S256), Email/Password (PBKDF2-SHA256),
// Verified Account Linking, Password Recovery, Rate Limiting & D1 Multi-User Workspaces.

const SESSION_COOKIE = 'chronos_session'
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com'])
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const PBKDF2_ITERATIONS = 100000
const MAX_PORTFOLIOS = 25
const MAX_SCENARIOS = 50
const MAX_SIMULATIONS = 100
const MAX_OPTIMIZATIONS = 50
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

let jwksCache = { keys: null, fetchedAt: 0 }

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extraHeaders },
  })
}

function toBase64Url(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4)
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function randomToken(bytes = 32) {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return toBase64Url(arr)
}

async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function parseCookies(req) {
  const raw = req.headers.get('Cookie') || ''
  const out = {}
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim())
  }
  return out
}

function isGoogleConfigured(env) {
  return Boolean(env.DB && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI)
}

function isEmailConfigured(env) {
  return Boolean(env.RESEND_API_KEY && env.EMAIL_FROM)
}

function sessionCookieHeader(sessionId, maxAge = 7 * 86400, isSecure = true) {
  return `${SESSION_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecure ? '; Secure' : ''}`
}

function validatePasswordStrength(password) {
  if (!password || password.length < 10) return 'Password must be at least 10 characters long.'
  if (password.length > 128) return 'Password must be at most 128 characters long.'
  if (!/[A-Z]/.test(password)) return 'Password must include at least one uppercase letter.'
  if (!/[a-z]/.test(password)) return 'Password must include at least one lowercase letter.'
  if (!/[0-9]/.test(password)) return 'Password must include at least one number.'
  return null
}

async function hashPassword(password) {
  const salt = new Uint8Array(16)
  crypto.getRandomValues(salt)
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256)
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(bits)}`
}

async function verifyPassword(password, storedHash) {
  if (!storedHash) return false
  const parts = String(storedHash).split('$')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false
  const iterations = Number(parts[1])
  if (!Number.isFinite(iterations) || iterations < 10000) return false
  try {
    const salt = fromBase64Url(parts[2])
    const expected = parts[3]
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password || ''), 'PBKDF2', false, ['deriveBits'])
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256)
    return timingSafeEqual(toBase64Url(bits), expected)
  } catch {
    return false
  }
}

async function sendEmail(env, to, subject, html) {
  if (!isEmailConfigured(env)) return false
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html }),
    })
    return res.ok
  } catch {
    return false
  }
}

async function checkRateLimit(db, bucket, limit, windowSeconds = 300) {
  if (!db) return true
  const now = new Date()
  const nowIso = now.toISOString()
  const row = await db.prepare('SELECT count, reset_at FROM rate_limits WHERE bucket = ?').bind(bucket).first()
  if (!row || row.reset_at <= nowIso) {
    const resetAt = new Date(now.getTime() + windowSeconds * 1000).toISOString()
    await db.prepare(
      'INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count=1, reset_at=excluded.reset_at'
    ).bind(bucket, resetAt).run()
    return true
  }
  if (row.count >= limit) return false
  await db.prepare('UPDATE rate_limits SET count = count + 1 WHERE bucket = ?').bind(bucket).run()
  return true
}

async function getJwks(force = false) {
  const now = Date.now()
  if (!force && jwksCache.keys && now - jwksCache.fetchedAt < 3600_000) return jwksCache.keys
  const res = await fetch(GOOGLE_JWKS_URL)
  if (!res.ok) throw new Error('Failed to fetch Google JWKS')
  const data = await res.json()
  jwksCache = { keys: data, fetchedAt: now }
  return data
}

async function verifyIdToken(idToken, expectedNonce, expectedAud) {
  const parts = (idToken || '').split('.')
  if (parts.length !== 3) throw new Error('Malformed ID token')
  const [h64, p64, s64] = parts
  const header = JSON.parse(new TextDecoder().decode(fromBase64Url(h64)))
  const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(p64)))
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported token header')

  let jwks = await getJwks(false)
  let jwk = (jwks.keys || []).find(k => k.kid === header.kid && k.kty === 'RSA')
  if (!jwk) {
    jwks = await getJwks(true)
    jwk = (jwks.keys || []).find(k => k.kid === header.kid && k.kty === 'RSA')
  }
  if (!jwk) throw new Error('Signing key not found')

  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  )
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromBase64Url(s64), new TextEncoder().encode(`${h64}.${p64}`))
  if (!valid) throw new Error('Invalid ID token signature')
  if (!GOOGLE_ISSUERS.has(payload.iss)) throw new Error('Invalid issuer')
  if (payload.aud !== expectedAud) throw new Error('Invalid audience')
  if (typeof payload.exp !== 'number' || payload.exp <= Date.now() / 1000) throw new Error('Token expired')
  if (!timingSafeEqual(String(payload.nonce || ''), String(expectedNonce))) throw new Error('Nonce mismatch')
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Missing sub')
  return payload
}

async function formatUser(db, row) {
  let methods = []
  try {
    const idents = await db.prepare('SELECT provider FROM auth_identities WHERE user_id = ? ORDER BY provider').bind(row.id).all()
    methods = (idents.results || []).map(r => r.provider)
  } catch {
    if (row.google_sub && !String(row.google_sub).startsWith('local:')) methods = ['google']
  }
  const hasPw = Boolean(row.password_hash)
  if (hasPw && !methods.includes('password')) methods.push('password')
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    picture: row.picture || '',
    email_verified: Boolean(row.email_verified),
    onboarding_completed: Boolean(row.onboarding_completed),
    onboarding_skipped: Boolean(row.onboarding_skipped),
    has_password: hasPw,
    auth_methods: methods,
    created_at: row.created_at,
  }
}

async function getSession(req, env) {
  if (!env.DB) return null
  const sid = parseCookies(req)[SESSION_COOKIE]
  if (!sid) return null
  const sRow = await env.DB.prepare('SELECT id, user_id, csrf_token, expires_at FROM sessions WHERE id = ?').bind(sid).first()
  if (!sRow) return null
  if (sRow.expires_at <= new Date().toISOString()) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sid).run()
    return null
  }
  const uRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(sRow.user_id).first()
  if (!uRow) return null
  return {
    session: { id: sRow.id, csrf_token: sRow.csrf_token, expires_at: sRow.expires_at },
    user: await formatUser(env.DB, uRow),
    rawUser: uRow,
  }
}

async function createSession(db, userId) {
  const sid = randomToken(32)
  const csrf = randomToken(24)
  const now = new Date()
  const exp = new Date(now.getTime() + SESSION_TTL_MS).toISOString()
  await db.prepare('INSERT INTO sessions (id, user_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(sid, userId, csrf, exp, now.toISOString()).run()
  return { id: sid, csrf_token: csrf, expires_at: exp }
}

async function createAuthToken(db, userId, purpose, ttlMinutes) {
  const raw = randomToken(32)
  const hash = await sha256Hex(raw)
  const now = new Date()
  const exp = new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString()
  await db.prepare('INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)')
    .bind(hash, userId, purpose, exp, now.toISOString()).run()
  return raw
}

async function consumeAuthToken(db, rawToken, purpose) {
  if (!rawToken) return null
  const hash = await sha256Hex(rawToken)
  const now = new Date().toISOString()
  const row = await db.prepare('SELECT user_id, expires_at, used_at FROM auth_tokens WHERE token_hash = ? AND purpose = ?').bind(hash, purpose).first()
  if (!row || row.used_at || row.expires_at <= now) return null
  await db.prepare('UPDATE auth_tokens SET used_at = ? WHERE token_hash = ?').bind(now, hash).run()
  return row.user_id
}

function checkCsrf(req, auth) {
  const tok = req.headers.get('X-CSRF-Token') || ''
  return Boolean(tok) && timingSafeEqual(tok, auth.session.csrf_token)
}

async function getWorkspace(db, userId) {
  const [pRes, sRes, hRes, oRes, pref] = await Promise.all([
    db.prepare('SELECT * FROM portfolios WHERE user_id = ? ORDER BY is_active DESC, updated_at DESC').bind(userId).all(),
    db.prepare('SELECT * FROM saved_scenarios WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').bind(userId, MAX_SCENARIOS).all(),
    db.prepare('SELECT * FROM simulation_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').bind(userId, MAX_SIMULATIONS).all(),
    db.prepare('SELECT * FROM optimization_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').bind(userId, MAX_OPTIMIZATIONS).all().catch(() => ({ results: [] })),
    db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').bind(userId).first(),
  ])
  return {
    portfolios: (pRes.results || []).map(r => ({
      id: r.id, name: r.name, description: r.description, weights: JSON.parse(r.weights_json),
      is_active: Boolean(r.is_active), created_at: r.created_at, updated_at: r.updated_at,
    })),
    saved_scenarios: (sRes.results || []).map(r => ({
      id: r.id, name: r.name, scenario_id: r.scenario_id, shocks: JSON.parse(r.shocks_json),
      last_result: r.last_result_json ? JSON.parse(r.last_result_json) : null, created_at: r.created_at,
    })),
    simulation_history: (hRes.results || []).map(r => ({
      id: r.id, model: r.model, n_paths: r.n_paths, horizon_days: r.horizon_days, seed: r.seed,
      portfolio_name: r.portfolio_name, summary: JSON.parse(r.summary_json), created_at: r.created_at,
    })),
    optimization_history: (oRes.results || []).map(r => ({
      id: r.id, portfolio_name: r.portfolio_name, constraints: JSON.parse(r.constraints_json),
      summary: JSON.parse(r.summary_json), created_at: r.created_at,
    })),
    preferences: pref
      ? { default_model: pref.default_model, default_horizon: pref.default_horizon, last_module: pref.last_module, updated_at: pref.updated_at }
      : { default_model: 'student_t', default_horizon: 252, last_module: 'overview', updated_at: new Date().toISOString() },
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const path = url.pathname
    const isSecure = url.protocol === 'https:'
    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown'
    const frontendUrl = (env.FRONTEND_URL || url.origin).replace(/\/$/, '')

    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request)

    if (path === '/api/auth/status' && request.method === 'GET') {
      const configured = isGoogleConfigured(env)
      const email_delivery_configured = isEmailConfigured(env)
      const auth = await getSession(request, env)
      if (!auth) return json({ configured, email_delivery_configured, provider: 'google', authenticated: false, user: null, csrf_token: null })
      return json({ configured, email_delivery_configured, provider: 'google', authenticated: true, user: auth.user, csrf_token: auth.session.csrf_token })
    }

    // Email registration
    if (path === '/api/auth/register' && request.method === 'POST') {
      if (!env.DB) return json({ detail: 'Database binding unavailable.' }, 503)
      if (!(await checkRateLimit(env.DB, `register:${clientIp}`, 10))) return json({ detail: 'Too many requests.' }, 429)
      const body = await request.json().catch(() => ({}))
      if (!body.accept_terms) return json({ detail: 'Please accept the Terms of Use and Privacy Policy.' }, 400)
      const email = String(body.email || '').trim()
      const name = String(body.name || '').trim().slice(0, 120)
      if (!name || !EMAIL_RE.test(email)) return json({ detail: 'Please provide a valid name and email address.' }, 400)
      if (body.password !== body.confirm_password) return json({ detail: 'Passwords do not match.' }, 400)
      const err = validatePasswordStrength(String(body.password || ''))
      if (err) return json({ detail: err }, 400)
      const norm = email.toLowerCase()
      const existing = await env.DB.prepare('SELECT id FROM users WHERE email_normalized = ?').bind(norm).first()
      if (existing) return json({ detail: 'An account with this email already exists. Please sign in.' }, 409)
      const pwHash = await hashPassword(body.password)
      const userId = `usr_${randomToken(12)}`
      const now = new Date().toISOString()
      await env.DB.prepare(
        'INSERT INTO users (id, google_sub, email, email_normalized, name, picture, password_hash, email_verified, onboarding_completed, onboarding_skipped, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)'
      ).bind(userId, `local:${userId}`, email, norm, name, '', pwHash, now, now).run()
      await env.DB.prepare('INSERT OR IGNORE INTO user_preferences (user_id, default_model, default_horizon, last_module, updated_at) VALUES (?, ?, ?, ?, ?)')
        .bind(userId, 'student_t', 252, 'overview', now).run()
      const vTok = await createAuthToken(env.DB, userId, 'email_verify', 1440)
      const vUrl = `${frontendUrl}/?verify_token=${encodeURIComponent(vTok)}`
      const emailSent = await sendEmail(env, email, 'Verify your CHRONOS account', `<p>Welcome to CHRONOS.</p><p>Verify your email: <a href="${vUrl}">${vUrl}</a></p>`)
      const session = await createSession(env.DB, userId)
      const uRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first()
      return json(
        { user: await formatUser(env.DB, uRow), csrf_token: session.csrf_token, email_sent: emailSent, email_delivery_configured: isEmailConfigured(env), verification_required: true },
        201,
        { 'Set-Cookie': sessionCookieHeader(session.id, 7 * 86400, isSecure) }
      )
    }

    // Email login
    if (path === '/api/auth/login' && request.method === 'POST') {
      if (!env.DB) return json({ detail: 'Database binding unavailable.' }, 503)
      if (!(await checkRateLimit(env.DB, `login:${clientIp}`, 12))) return json({ detail: 'Too many requests.' }, 429)
      const body = await request.json().catch(() => ({}))
      const norm = String(body.email || '').trim().toLowerCase()
      const uRow = await env.DB.prepare('SELECT * FROM users WHERE email_normalized = ?').bind(norm).first()
      const ok = uRow && uRow.password_hash ? await verifyPassword(String(body.password || ''), uRow.password_hash) : false
      if (!ok) return json({ detail: 'Invalid email or password.' }, 401)
      const session = await createSession(env.DB, uRow.id)
      return json({ user: await formatUser(env.DB, uRow), csrf_token: session.csrf_token }, 200, { 'Set-Cookie': sessionCookieHeader(session.id, 7 * 86400, isSecure) })
    }

    // Email verify
    if (path === '/api/auth/verify-email' && request.method === 'POST') {
      if (!env.DB) return json({ detail: 'Database binding unavailable.' }, 503)
      const body = await request.json().catch(() => ({}))
      const uid = await consumeAuthToken(env.DB, body.token, 'email_verify')
      if (!uid) return json({ detail: 'Verification link is invalid or expired.' }, 400)
      await env.DB.prepare('UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?').bind(new Date().toISOString(), uid).run()
      return json({ ok: true, verified: true })
    }

    // Forgot password
    if (path === '/api/auth/forgot-password' && request.method === 'POST') {
      if (!env.DB) return json({ detail: 'Database binding unavailable.' }, 503)
      if (!(await checkRateLimit(env.DB, `forgot:${clientIp}`, 8))) return json({ detail: 'Too many requests.' }, 429)
      const body = await request.json().catch(() => ({}))
      const norm = String(body.email || '').trim().toLowerCase()
      const uRow = await env.DB.prepare('SELECT id, email FROM users WHERE email_normalized = ?').bind(norm).first()
      let emailSent = false
      if (uRow) {
        const tok = await createAuthToken(env.DB, uRow.id, 'password_reset', 30)
        const rUrl = `${frontendUrl}/?reset_token=${encodeURIComponent(tok)}`
        emailSent = await sendEmail(env, uRow.email, 'Reset your CHRONOS password', `<p>Reset your password (valid 30 minutes): <a href="${rUrl}">${rUrl}</a></p>`)
      }
      return json({ ok: true, message: 'If an account exists for that email, recovery instructions have been prepared.', email_delivery_configured: isEmailConfigured(env), email_sent: emailSent })
    }

    // Reset password
    if (path === '/api/auth/reset-password' && request.method === 'POST') {
      if (!env.DB) return json({ detail: 'Database binding unavailable.' }, 503)
      const body = await request.json().catch(() => ({}))
      if (body.password !== body.confirm_password) return json({ detail: 'Passwords do not match.' }, 400)
      const err = validatePasswordStrength(String(body.password || ''))
      if (err) return json({ detail: err }, 400)
      const uid = await consumeAuthToken(env.DB, body.token, 'password_reset')
      if (!uid) return json({ detail: 'Password reset link is invalid or expired.' }, 400)
      const pwHash = await hashPassword(body.password)
      await env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(pwHash, new Date().toISOString(), uid).run()
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(uid).run()
      return json({ ok: true, message: 'Password updated. Please sign in with your new password.' }, 200, { 'Set-Cookie': sessionCookieHeader('', 0, isSecure) })
    }

    // Google OAuth Start
    if (path === '/api/auth/google/start' && request.method === 'GET') {
      if (!isGoogleConfigured(env)) return json({ detail: 'Google OAuth is not configured on this Worker.' }, 503)
      const verifier = randomToken(48)
      const challenge = toBase64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
      const nonce = randomToken(24)
      const state = randomToken(32)
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
      await env.DB.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(new Date().toISOString()).run()
      await env.DB.prepare('INSERT INTO oauth_states (state, code_verifier, nonce, redirect_to, expires_at) VALUES (?, ?, ?, ?, ?)')
        .bind(state, verifier, nonce, '/', expiresAt).run()
      const params = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID, redirect_uri: env.GOOGLE_REDIRECT_URI, response_type: 'code',
        scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
      })
      return Response.redirect(`${GOOGLE_AUTH_URL}?${params.toString()}`, 302)
    }

    // Google OAuth Callback (with verified account linking)
    if (path === '/api/auth/google/callback' && request.method === 'GET') {
      const errParam = url.searchParams.get('error')
      if (errParam) return Response.redirect(`${frontendUrl}/?auth_error=${errParam === 'access_denied' ? 'cancelled' : 'oauth_error'}`, 302)
      const code = url.searchParams.get('code') || ''
      const state = url.searchParams.get('state') || ''
      if (!code || !state || !isGoogleConfigured(env)) return Response.redirect(`${frontendUrl}/?auth_error=invalid_request`, 302)
      const st = await env.DB.prepare('SELECT * FROM oauth_states WHERE state = ?').bind(state).first()
      await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run()
      if (!st || st.expires_at < new Date().toISOString()) return Response.redirect(`${frontendUrl}/?auth_error=invalid_state`, 302)
      try {
        const tokRes = await fetch(GOOGLE_TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: env.GOOGLE_REDIRECT_URI, grant_type: 'authorization_code', code_verifier: st.code_verifier }),
        })
        if (!tokRes.ok) throw new Error('Token exchange failed')
        const tokData = await tokRes.json()
        const claims = await verifyIdToken(tokData.id_token, st.nonce, env.GOOGLE_CLIENT_ID)
        const now = new Date().toISOString()
        const email = String(claims.email || '').slice(0, 254)
        const norm = email.toLowerCase()
        const name = String(claims.name || email.split('@')[0] || 'User').slice(0, 120)
        const picture = String(claims.picture || '').slice(0, 512)

        const ident = await env.DB.prepare('SELECT user_id FROM auth_identities WHERE provider = ? AND subject = ?').bind('google', claims.sub).first().catch(() => null)
        let userRow = ident
          ? await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(ident.user_id).first()
          : await env.DB.prepare('SELECT * FROM users WHERE google_sub = ?').bind(claims.sub).first()

        if (userRow) {
          await env.DB.prepare('UPDATE users SET email=?, email_normalized=?, name=?, picture=?, email_verified=1, updated_at=? WHERE id=?').bind(email, norm, name, picture, now, userRow.id).run()
          await env.DB.prepare('INSERT OR IGNORE INTO auth_identities (provider, subject, user_id, created_at) VALUES (?, ?, ?, ?)').bind('google', claims.sub, userRow.id, now).run().catch(() => null)
          const session = await createSession(env.DB, userRow.id)
          return new Response(null, { status: 302, headers: { Location: `${frontendUrl}/?auth=success`, 'Set-Cookie': sessionCookieHeader(session.id, 7 * 86400, isSecure) } })
        }

        // Check email collision -> require verified password link instead of auto-merging
        const existingEmail = await env.DB.prepare('SELECT id FROM users WHERE email_normalized = ?').bind(norm).first()
        if (existingEmail) {
          const linkTok = randomToken(32)
          const th = await sha256Hex(linkTok)
          const exp = new Date(Date.now() + 15 * 60 * 1000).toISOString()
          await env.DB.prepare('INSERT INTO pending_google_links (token_hash, google_sub, email, name, picture, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(th, claims.sub, email, name, picture, exp).run()
          return Response.redirect(`${frontendUrl}/?link_token=${encodeURIComponent(linkTok)}&link_email=${encodeURIComponent(email)}`, 302)
        }

        const userId = `usr_${randomToken(12)}`
        await env.DB.prepare('INSERT INTO users (id, google_sub, email, email_normalized, name, picture, email_verified, onboarding_completed, onboarding_skipped, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?)')
          .bind(userId, claims.sub, email, norm, name, picture, now, now).run()
        await env.DB.prepare('INSERT OR IGNORE INTO auth_identities (provider, subject, user_id, created_at) VALUES (?, ?, ?, ?)').bind('google', claims.sub, userId, now).run().catch(() => null)
        await env.DB.prepare('INSERT OR IGNORE INTO user_preferences (user_id, default_model, default_horizon, last_module, updated_at) VALUES (?, ?, ?, ?, ?)')
          .bind(userId, 'student_t', 252, 'overview', now).run()
        const session = await createSession(env.DB, userId)
        return new Response(null, { status: 302, headers: { Location: `${frontendUrl}/?auth=success`, 'Set-Cookie': sessionCookieHeader(session.id, 7 * 86400, isSecure) } })
      } catch {
        return Response.redirect(`${frontendUrl}/?auth_error=verification_failed`, 302)
      }
    }

    // Complete verified Google link
    if (path === '/api/auth/link-google' && request.method === 'POST') {
      if (!env.DB) return json({ detail: 'Database binding unavailable.' }, 503)
      const body = await request.json().catch(() => ({}))
      const th = await sha256Hex(String(body.link_token || ''))
      const pending = await env.DB.prepare('SELECT * FROM pending_google_links WHERE token_hash = ?').bind(th).first()
      if (!pending || pending.expires_at <= new Date().toISOString()) return json({ detail: 'Account linking session expired.' }, 400)
      const uRow = await env.DB.prepare('SELECT * FROM users WHERE email_normalized = ?').bind(String(pending.email).toLowerCase()).first()
      if (!uRow || !(await verifyPassword(String(body.password || ''), uRow.password_hash))) return json({ detail: 'Invalid password for existing account.' }, 401)
      await env.DB.prepare('DELETE FROM pending_google_links WHERE token_hash = ?').bind(th).run()
      const now = new Date().toISOString()
      await env.DB.prepare('INSERT OR IGNORE INTO auth_identities (provider, subject, user_id, created_at) VALUES (?, ?, ?, ?)').bind('google', pending.google_sub, uRow.id, now).run()
      await env.DB.prepare('UPDATE users SET email_verified=1, picture=CASE WHEN picture="" THEN ? ELSE picture END, updated_at=? WHERE id=?').bind(pending.picture || '', now, uRow.id).run()
      const session = await createSession(env.DB, uRow.id)
      const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(uRow.id).first()
      return json({ user: await formatUser(env.DB, updated), csrf_token: session.csrf_token, linked: true }, 200, { 'Set-Cookie': sessionCookieHeader(session.id, 7 * 86400, isSecure) })
    }

    // Authenticated routes
    if (path === '/api/auth/logout' || path === '/api/auth/resend-verification' || path.startsWith('/api/account') || path.startsWith('/api/workspace')) {
      if (!env.DB) return json({ detail: 'Database binding unavailable.' }, 503)
      const auth = await getSession(request, env)
      if (!auth) return json({ detail: 'Authentication required.' }, 401)
      const userId = auth.user.id
      const isMutation = request.method === 'POST' || request.method === 'PATCH' || request.method === 'DELETE'
      if (isMutation && !checkCsrf(request, auth)) return json({ detail: 'Invalid or missing CSRF token.' }, 403)

      if (path === '/api/auth/logout' && request.method === 'POST') {
        await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(auth.session.id).run()
        return json({ ok: true }, 200, { 'Set-Cookie': sessionCookieHeader('', 0, isSecure) })
      }
      if (path === '/api/auth/resend-verification' && request.method === 'POST') {
        if (auth.user.email_verified) return json({ ok: true, already_verified: true, email_sent: false, email_delivery_configured: isEmailConfigured(env) })
        const vTok = await createAuthToken(env.DB, userId, 'email_verify', 1440)
        const vUrl = `${frontendUrl}/?verify_token=${encodeURIComponent(vTok)}`
        const sent = await sendEmail(env, auth.user.email, 'Verify your CHRONOS account', `<p>Verify your email: <a href="${vUrl}">${vUrl}</a></p>`)
        return json({ ok: true, email_sent: sent, email_delivery_configured: isEmailConfigured(env) })
      }
      if (path === '/api/account/profile' && request.method === 'PATCH') {
        const body = await request.json().catch(() => ({}))
        const name = String(body.name || '').trim().slice(0, 120)
        if (!name) return json({ detail: 'Name cannot be empty.' }, 400)
        await env.DB.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?').bind(name, new Date().toISOString(), userId).run()
        const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first()
        return json({ user: await formatUser(env.DB, updated) })
      }
      if (path === '/api/account/password' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}))
        if (body.new_password !== body.confirm_password) return json({ detail: 'New passwords do not match.' }, 400)
        const err = validatePasswordStrength(String(body.new_password || ''))
        if (err) return json({ detail: err }, 400)
        if (auth.rawUser.password_hash) {
          if (!body.current_password || !(await verifyPassword(String(body.current_password), auth.rawUser.password_hash))) {
            return json({ detail: 'Current password is incorrect.' }, 401)
          }
        }
        const pwHash = await hashPassword(body.new_password)
        await env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(pwHash, new Date().toISOString(), userId).run()
        await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run()
        const nextSession = await createSession(env.DB, userId)
        const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first()
        return json({ ok: true, csrf_token: nextSession.csrf_token, user: await formatUser(env.DB, updated) }, 200, { 'Set-Cookie': sessionCookieHeader(nextSession.id, 7 * 86400, isSecure) })
      }
      if (path === '/api/account/export' && request.method === 'GET') {
        return json({ exported_at: new Date().toISOString(), user: auth.user, workspace: await getWorkspace(env.DB, userId) })
      }
      if (path === '/api/account' && request.method === 'DELETE') {
        const body = await request.json().catch(() => ({}))
        if (auth.rawUser.password_hash) {
          if (!body.current_password || !(await verifyPassword(String(body.current_password), auth.rawUser.password_hash))) {
            return json({ detail: 'Current password is required to delete your account.' }, 401)
          }
        } else if (body.confirm_text != null && body.confirm_text !== 'DELETE') {
          return json({ detail: 'Please type DELETE to confirm account deletion.' }, 400)
        }
        await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId).run()
        return json({ ok: true, deleted: true }, 200, { 'Set-Cookie': sessionCookieHeader('', 0, isSecure) })
      }
      if (path === '/api/workspace' && request.method === 'GET') {
        return json(await getWorkspace(env.DB, userId))
      }
      if (path === '/api/workspace/onboarding' && request.method === 'PATCH') {
        const body = await request.json().catch(() => ({}))
        const c = body.completed != null ? (body.completed ? 1 : 0) : (auth.user.onboarding_completed ? 1 : 0)
        const s = body.skipped != null ? (body.skipped ? 1 : 0) : (auth.user.onboarding_skipped ? 1 : 0)
        await env.DB.prepare('UPDATE users SET onboarding_completed = ?, onboarding_skipped = ?, updated_at = ? WHERE id = ?')
          .bind(c, s, new Date().toISOString(), userId).run()
        const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first()
        return json({ ok: true, user: await formatUser(env.DB, updated) })
      }
      if (path === '/api/workspace/portfolios' && request.method === 'POST') {
        const body = await request.json()
        const countRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM portfolios WHERE user_id = ?').bind(userId).first()
        if ((countRow?.c || 0) >= MAX_PORTFOLIOS) return json({ detail: 'Maximum portfolio limit reached.' }, 400)
        const now = new Date().toISOString()
        const id = `ptf_${randomToken(10)}`
        const setActive = body.set_active !== false
        if (setActive) await env.DB.prepare('UPDATE portfolios SET is_active = 0 WHERE user_id = ?').bind(userId).run()
        await env.DB.prepare('INSERT INTO portfolios (id, user_id, name, description, weights_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, userId, String(body.name || 'Portfolio').slice(0, 80), String(body.description || '').slice(0, 240), JSON.stringify(body.weights || {}), setActive ? 1 : 0, now, now).run()
        return json({ id, name: body.name, description: body.description || '', weights: body.weights || {}, is_active: setActive, created_at: now, updated_at: now }, 201)
      }
      const pMatch = path.match(/^\/api\/workspace\/portfolios\/([^/]+)(\/duplicate)?$/)
      if (pMatch) {
        const pid = decodeURIComponent(pMatch[1])
        if (pMatch[2] && request.method === 'POST') {
          const orig = await env.DB.prepare('SELECT * FROM portfolios WHERE id = ? AND user_id = ?').bind(pid, userId).first()
          if (!orig) return json({ detail: 'Portfolio not found.' }, 404)
          const now = new Date().toISOString()
          const id = `ptf_${randomToken(10)}`
          await env.DB.prepare('UPDATE portfolios SET is_active = 0 WHERE user_id = ?').bind(userId).run()
          const name = `${String(orig.name).slice(0, 72)} (Copy)`
          await env.DB.prepare('INSERT INTO portfolios (id, user_id, name, description, weights_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)')
            .bind(id, userId, name, orig.description, orig.weights_json, now, now).run()
          return json({ id, name, description: orig.description, weights: JSON.parse(orig.weights_json), is_active: true, created_at: now, updated_at: now }, 201)
        }
        if (request.method === 'PATCH') {
          const orig = await env.DB.prepare('SELECT * FROM portfolios WHERE id = ? AND user_id = ?').bind(pid, userId).first()
          if (!orig) return json({ detail: 'Portfolio not found.' }, 404)
          const body = await request.json()
          const now = new Date().toISOString()
          if (body.is_active === true) await env.DB.prepare('UPDATE portfolios SET is_active = 0 WHERE user_id = ?').bind(userId).run()
          const name = body.name != null ? String(body.name).slice(0, 80) : orig.name
          const desc = body.description != null ? String(body.description).slice(0, 240) : orig.description
          const wJson = body.weights != null ? JSON.stringify(body.weights) : orig.weights_json
          const active = body.is_active != null ? (body.is_active ? 1 : 0) : orig.is_active
          await env.DB.prepare('UPDATE portfolios SET name=?, description=?, weights_json=?, is_active=?, updated_at=? WHERE id=? AND user_id=?')
            .bind(name, desc, wJson, active, now, pid, userId).run()
          return json({ id: pid, name, description: desc, weights: JSON.parse(wJson), is_active: Boolean(active), created_at: orig.created_at, updated_at: now })
        }
        if (request.method === 'DELETE') {
          const res = await env.DB.prepare('DELETE FROM portfolios WHERE id = ? AND user_id = ?').bind(pid, userId).run()
          if (!res.meta?.changes) return json({ detail: 'Portfolio not found.' }, 404)
          return json({ ok: true })
        }
      }
      if (path === '/api/workspace/scenarios' && request.method === 'POST') {
        const body = await request.json()
        const now = new Date().toISOString()
        const id = `scn_${randomToken(10)}`
        await env.DB.prepare('INSERT INTO saved_scenarios (id, user_id, name, scenario_id, shocks_json, last_result_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(id, userId, String(body.name || 'Scenario').slice(0, 80), String(body.scenario_id || 'custom').slice(0, 48), JSON.stringify(body.shocks || {}), body.last_result ? JSON.stringify(body.last_result) : null, now).run()
        return json({ id, name: body.name, scenario_id: body.scenario_id || 'custom', shocks: body.shocks || {}, last_result: body.last_result || null, created_at: now }, 201)
      }
      const sMatch = path.match(/^\/api\/workspace\/scenarios\/([^/]+)$/)
      if (sMatch && request.method === 'DELETE') {
        const res = await env.DB.prepare('DELETE FROM saved_scenarios WHERE id = ? AND user_id = ?').bind(decodeURIComponent(sMatch[1]), userId).run()
        if (!res.meta?.changes) return json({ detail: 'Saved scenario not found.' }, 404)
        return json({ ok: true })
      }
      if (path === '/api/workspace/simulations' && request.method === 'POST') {
        const body = await request.json()
        const now = new Date().toISOString()
        const id = `sim_${randomToken(10)}`
        await env.DB.prepare('INSERT INTO simulation_history (id, user_id, model, n_paths, horizon_days, seed, portfolio_name, summary_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, userId, String(body.model || 'student_t'), Number(body.n_paths || 10000), Number(body.horizon_days || 252), Number(body.seed || 42), String(body.portfolio_name || '').slice(0, 80), JSON.stringify(body.summary || {}), now).run()
        return json({ id, model: body.model, n_paths: body.n_paths, horizon_days: body.horizon_days, seed: body.seed, portfolio_name: body.portfolio_name || '', summary: body.summary || {}, created_at: now }, 201)
      }
      if (path === '/api/workspace/optimizations' && request.method === 'POST') {
        const body = await request.json()
        const now = new Date().toISOString()
        const id = `opt_${randomToken(10)}`
        await env.DB.prepare('INSERT INTO optimization_history (id, user_id, portfolio_name, constraints_json, summary_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(id, userId, String(body.portfolio_name || '').slice(0, 80), JSON.stringify(body.constraints || {}), JSON.stringify(body.summary || {}), now).run()
        return json({ id, portfolio_name: body.portfolio_name || '', constraints: body.constraints || {}, summary: body.summary || {}, created_at: now }, 201)
      }
      if (path === '/api/workspace/preferences' && request.method === 'PATCH') {
        const body = await request.json()
        const now = new Date().toISOString()
        const cur = await env.DB.prepare('SELECT * FROM user_preferences WHERE user_id = ?').bind(userId).first()
        const dm = body.default_model || cur?.default_model || 'student_t'
        const dh = body.default_horizon != null ? Number(body.default_horizon) : (cur?.default_horizon || 252)
        const lm = body.last_module || cur?.last_module || 'overview'
        await env.DB.prepare('INSERT INTO user_preferences (user_id, default_model, default_horizon, last_module, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET default_model=excluded.default_model, default_horizon=excluded.default_horizon, last_module=excluded.last_module, updated_at=excluded.updated_at')
          .bind(userId, dm, dh, lm, now).run()
        return json({ default_model: dm, default_horizon: dh, last_module: lm, updated_at: now })
      }
      return json({ detail: 'Not found' }, 404)
    }

    if (env.BACKEND_URL) {
      return fetch(new Request(`${env.BACKEND_URL.replace(/\/$/, '')}${path}${url.search}`, request))
    }
    return new Response(null, { status: 404 })
  },
}
