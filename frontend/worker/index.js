// CHRONOS Cloudflare Worker: Google OAuth 2.0 / OIDC (PKCE S256) + D1 Multi-User Workspace
// Gracefully reports configured=false when GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / D1 DB are unbound,
// allowing guest mode and static quantitative fallback to work with zero errors.

const SESSION_COOKIE = 'chronos_session'
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com'])
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_PORTFOLIOS = 25
const MAX_SCENARIOS = 50
const MAX_SIMULATIONS = 100

let jwksCache = { keys: null, fetchedAt: 0 }

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  })
}

function randomToken(bytes = 32) {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return toBase64Url(arr)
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

function isConfigured(env) {
  return Boolean(env.DB && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI)
}

function sessionCookieHeader(sessionId, maxAge = 7 * 86400, isSecure = true) {
  const secureFlag = isSecure ? '; Secure' : ''
  return `${SESSION_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureFlag}`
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
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    fromBase64Url(s64),
    new TextEncoder().encode(`${h64}.${p64}`)
  )
  if (!valid) throw new Error('Invalid ID token signature')
  if (!GOOGLE_ISSUERS.has(payload.iss)) throw new Error('Invalid issuer')
  if (payload.aud !== expectedAud) throw new Error('Invalid audience')
  if (typeof payload.exp !== 'number' || payload.exp <= Date.now() / 1000) throw new Error('Token expired')
  if (!timingSafeEqual(String(payload.nonce || ''), String(expectedNonce))) throw new Error('Nonce mismatch')
  if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Missing sub')
  return payload
}

async function getSession(req, env) {
  if (!env.DB) return null
  const sid = parseCookies(req)[SESSION_COOKIE]
  if (!sid) return null
  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.csrf_token, s.expires_at,
            u.id AS user_id, u.email, u.name, u.picture, u.created_at
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
  ).bind(sid).first()
  if (!row) return null
  if (row.expires_at <= new Date().toISOString()) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sid).run()
    return null
  }
  return {
    session: { id: row.session_id, csrf_token: row.csrf_token, expires_at: row.expires_at },
    user: { id: row.user_id, email: row.email, name: row.name, picture: row.picture, created_at: row.created_at },
  }
}

function checkCsrf(req, auth) {
  const tok = req.headers.get('X-CSRF-Token') || ''
  return Boolean(tok) && timingSafeEqual(tok, auth.session.csrf_token)
}

async function getWorkspace(db, userId) {
  const [pRes, sRes, hRes, pref] = await Promise.all([
    db.prepare('SELECT * FROM portfolios WHERE user_id = ? ORDER BY is_active DESC, updated_at DESC').bind(userId).all(),
    db.prepare('SELECT * FROM saved_scenarios WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').bind(userId, MAX_SCENARIOS).all(),
    db.prepare('SELECT * FROM simulation_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?').bind(userId, MAX_SIMULATIONS).all(),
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

    if (!path.startsWith('/api/')) {
      return env.ASSETS.fetch(request)
    }

    // Auth status
    if (path === '/api/auth/status' && request.method === 'GET') {
      const configured = isConfigured(env)
      const auth = await getSession(request, env)
      if (!auth) return json({ configured, provider: 'google', authenticated: false, user: null, csrf_token: null })
      return json({ configured, provider: 'google', authenticated: true, user: auth.user, csrf_token: auth.session.csrf_token })
    }

    // Google OAuth Start (PKCE S256)
    if (path === '/api/auth/google/start' && request.method === 'GET') {
      if (!isConfigured(env)) return json({ detail: 'Google OAuth is not configured on this Worker.' }, 503)
      const verifier = randomToken(48)
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
      const challenge = toBase64Url(digest)
      const nonce = randomToken(24)
      const state = randomToken(32)
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
      await env.DB.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(new Date().toISOString()).run()
      await env.DB.prepare(
        'INSERT INTO oauth_states (state, code_verifier, nonce, redirect_to, expires_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(state, verifier, nonce, '/', expiresAt).run()
      const params = new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        redirect_uri: env.GOOGLE_REDIRECT_URI,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      })
      return Response.redirect(`${GOOGLE_AUTH_URL}?${params.toString()}`, 302)
    }

    // Google OAuth Callback
    if (path === '/api/auth/google/callback' && request.method === 'GET') {
      const frontendUrl = (env.FRONTEND_URL || url.origin).replace(/\/$/, '')
      const errParam = url.searchParams.get('error')
      if (errParam) {
        return Response.redirect(`${frontendUrl}/?auth_error=${errParam === 'access_denied' ? 'cancelled' : 'oauth_error'}`, 302)
      }
      const code = url.searchParams.get('code') || ''
      const state = url.searchParams.get('state') || ''
      if (!code || !state || !isConfigured(env)) {
        return Response.redirect(`${frontendUrl}/?auth_error=invalid_request`, 302)
      }
      const st = await env.DB.prepare('SELECT * FROM oauth_states WHERE state = ?').bind(state).first()
      await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run()
      if (!st || st.expires_at < new Date().toISOString()) {
        return Response.redirect(`${frontendUrl}/?auth_error=invalid_state`, 302)
      }
      try {
        const tokRes = await fetch(GOOGLE_TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: env.GOOGLE_REDIRECT_URI,
            grant_type: 'authorization_code',
            code_verifier: st.code_verifier,
          }),
        })
        if (!tokRes.ok) throw new Error('Token exchange failed')
        const tokData = await tokRes.json()
        const claims = await verifyIdToken(tokData.id_token, st.nonce, env.GOOGLE_CLIENT_ID)
        const now = new Date().toISOString()
        const email = String(claims.email || '').slice(0, 254)
        const name = String(claims.name || email.split('@')[0] || 'User').slice(0, 120)
        const picture = String(claims.picture || '').slice(0, 512)
        const existing = await env.DB.prepare('SELECT id FROM users WHERE google_sub = ?').bind(claims.sub).first()
        let userId
        if (existing) {
          userId = existing.id
          await env.DB.prepare('UPDATE users SET email = ?, name = ?, picture = ?, updated_at = ? WHERE id = ?')
            .bind(email, name, picture, now, userId).run()
        } else {
          userId = `usr_${randomToken(12)}`
          await env.DB.prepare('INSERT INTO users (id, google_sub, email, name, picture, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(userId, claims.sub, email, name, picture, now, now).run()
          await env.DB.prepare('INSERT OR IGNORE INTO user_preferences (user_id, default_model, default_horizon, last_module, updated_at) VALUES (?, ?, ?, ?, ?)')
            .bind(userId, 'student_t', 252, 'overview', now).run()
        }
        const sid = randomToken(32)
        const csrf = randomToken(24)
        const exp = new Date(Date.now() + SESSION_TTL_MS).toISOString()
        await env.DB.prepare('INSERT INTO sessions (id, user_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
          .bind(sid, userId, csrf, exp, now).run()
        return new Response(null, {
          status: 302,
          headers: {
            Location: `${frontendUrl}/?auth=success`,
            'Set-Cookie': sessionCookieHeader(sid, 7 * 86400, isSecure),
          },
        })
      } catch {
        return Response.redirect(`${frontendUrl}/?auth_error=verification_failed`, 302)
      }
    }

    // Authenticated routes (auth + workspace + account)
    if (path === '/api/auth/logout' || path.startsWith('/api/account') || path.startsWith('/api/workspace')) {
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
      if (path === '/api/account/export' && request.method === 'GET') {
        return json({ exported_at: new Date().toISOString(), user: auth.user, workspace: await getWorkspace(env.DB, userId) })
      }
      if (path === '/api/account' && request.method === 'DELETE') {
        await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(userId).run()
        return json({ ok: true, deleted: true }, 200, { 'Set-Cookie': sessionCookieHeader('', 0, isSecure) })
      }
      if (path === '/api/workspace' && request.method === 'GET') {
        return json(await getWorkspace(env.DB, userId))
      }
      if (path === '/api/workspace/portfolios' && request.method === 'POST') {
        const body = await request.json()
        const countRow = await env.DB.prepare('SELECT COUNT(*) AS c FROM portfolios WHERE user_id = ?').bind(userId).first()
        if ((countRow?.c || 0) >= MAX_PORTFOLIOS) return json({ detail: 'Maximum portfolio limit reached.' }, 400)
        const now = new Date().toISOString()
        const id = `ptf_${randomToken(10)}`
        const setActive = body.set_active !== false
        if (setActive) await env.DB.prepare('UPDATE portfolios SET is_active = 0 WHERE user_id = ?').bind(userId).run()
        await env.DB.prepare(
          'INSERT INTO portfolios (id, user_id, name, description, weights_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, userId, String(body.name || 'Portfolio').slice(0, 80), String(body.description || '').slice(0, 240), JSON.stringify(body.weights || {}), setActive ? 1 : 0, now, now).run()
        return json({ id, name: body.name, description: body.description || '', weights: body.weights || {}, is_active: setActive, created_at: now, updated_at: now }, 201)
      }
      const pMatch = path.match(/^\/api\/workspace\/portfolios\/([^/]+)(\/duplicate)?$/)
      if (pMatch) {
        const pid = decodeURIComponent(pMatch[1])
        const isDup = Boolean(pMatch[2])
        if (isDup && request.method === 'POST') {
          const orig = await env.DB.prepare('SELECT * FROM portfolios WHERE id = ? AND user_id = ?').bind(pid, userId).first()
          if (!orig) return json({ detail: 'Portfolio not found.' }, 404)
          const now = new Date().toISOString()
          const id = `ptf_${randomToken(10)}`
          await env.DB.prepare('UPDATE portfolios SET is_active = 0 WHERE user_id = ?').bind(userId).run()
          const name = `${String(orig.name).slice(0, 72)} (Copy)`
          await env.DB.prepare(
            'INSERT INTO portfolios (id, user_id, name, description, weights_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)'
          ).bind(id, userId, name, orig.description, orig.weights_json, now, now).run()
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
          await env.DB.prepare('UPDATE portfolios SET name = ?, description = ?, weights_json = ?, is_active = ?, updated_at = ? WHERE id = ? AND user_id = ?')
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
        await env.DB.prepare(
          'INSERT INTO saved_scenarios (id, user_id, name, scenario_id, shocks_json, last_result_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, userId, String(body.name || 'Scenario').slice(0, 80), String(body.scenario_id || 'custom').slice(0, 48), JSON.stringify(body.shocks || {}), body.last_result ? JSON.stringify(body.last_result) : null, now).run()
        return json({ id, name: body.name, scenario_id: body.scenario_id || 'custom', shocks: body.shocks || {}, last_result: body.last_result || null, created_at: now }, 201)
      }
      const sMatch = path.match(/^\/api\/workspace\/scenarios\/([^/]+)$/)
      if (sMatch && request.method === 'DELETE') {
        const sid = decodeURIComponent(sMatch[1])
        const res = await env.DB.prepare('DELETE FROM saved_scenarios WHERE id = ? AND user_id = ?').bind(sid, userId).run()
        if (!res.meta?.changes) return json({ detail: 'Saved scenario not found.' }, 404)
        return json({ ok: true })
      }
      if (path === '/api/workspace/simulations' && request.method === 'POST') {
        const body = await request.json()
        const now = new Date().toISOString()
        const id = `sim_${randomToken(10)}`
        await env.DB.prepare(
          'INSERT INTO simulation_history (id, user_id, model, n_paths, horizon_days, seed, portfolio_name, summary_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, userId, String(body.model || 'student_t'), Number(body.n_paths || 10000), Number(body.horizon_days || 252), Number(body.seed || 42), String(body.portfolio_name || '').slice(0, 80), JSON.stringify(body.summary || {}), now).run()
        return json({ id, model: body.model, n_paths: body.n_paths, horizon_days: body.horizon_days, seed: body.seed, portfolio_name: body.portfolio_name || '', summary: body.summary || {}, created_at: now }, 201)
      }
      if (path === '/api/workspace/preferences' && request.method === 'PATCH') {
        const body = await request.json()
        const now = new Date().toISOString()
        const cur = await env.DB.prepare('SELECT * FROM user_preferences WHERE user_id = ?').bind(userId).first()
        const dm = body.default_model || cur?.default_model || 'student_t'
        const dh = body.default_horizon != null ? Number(body.default_horizon) : (cur?.default_horizon || 252)
        const lm = body.last_module || cur?.last_module || 'overview'
        await env.DB.prepare(
          'INSERT INTO user_preferences (user_id, default_model, default_horizon, last_module, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET default_model=excluded.default_model, default_horizon=excluded.default_horizon, last_module=excluded.last_module, updated_at=excluded.updated_at'
        ).bind(userId, dm, dh, lm, now).run()
        return json({ default_model: dm, default_horizon: dh, last_module: lm, updated_at: now })
      }
      return json({ detail: 'Not found' }, 404)
    }

    // Optional proxy to live FastAPI backend when BACKEND_URL is set
    if (env.BACKEND_URL) {
      const target = `${env.BACKEND_URL.replace(/\/$/, '')}${path}${url.search}`
      return fetch(new Request(target, request))
    }

    // Otherwise let frontend fall back seamlessly to verified static snapshot
    return new Response(null, { status: 404 })
  },
}
