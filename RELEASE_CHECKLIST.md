# Release Checklist (v1.6.0-rc1)

- [x] Guest Sample Workspace works without authentication; no public `90s Demo` or replay button
- [x] Automatic cinematic intro plays on initial load and every refresh
- [x] Email/password registration & login (PBKDF2-SHA256, 100k iterations, unique 16-byte salts)
- [x] Password visibility toggles, strength validation, password-manager & paste support
- [x] Single-use hashed email verification & password reset tokens with session invalidation
- [x] Generic non-enumerating forgot-password responses & honest email-delivery status
- [x] Rate limiting on auth endpoints (`429`)
- [x] Safe Google account linking requiring verified password ownership (never auto-merges)
- [x] First-time onboarding (walkthrough / create portfolio / skip) persisted server-side
- [x] Returning-user workspace persistence, weight editor, optimization history, export & reauthenticated account deletion
- [x] Isolated guided walkthrough accessible from profile menu / Help without modifying user data
- [x] `pytest -v backend/tests/`: **11/11 passed**
- [x] `node --check frontend/worker/index.js`: **passed**
- [x] `tsc -b && vite build`: **passed** (571ms)
- [ ] **External setup required:** Apply D1 migration `0002_auth_onboarding.sql` on remote `chronos-db`
- [ ] **External setup required:** Configure `RESEND_API_KEY` and `EMAIL_FROM` for live verification/reset emails
- [ ] **Manual live verification:** End-to-end Google & email auth on deployed HTTPS domain + mobile/desktop checks
