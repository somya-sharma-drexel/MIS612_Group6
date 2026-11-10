// Authentication foundation (Section 14A.2): seeded persona accounts, salted-hash passwords (scrypt),
// server-side sessions in an HttpOnly + SameSite cookie. Authorization derives from the session, never from
// client-supplied role/user fields. Password/session material is never logged or stored in browser storage.
import crypto from 'node:crypto';
import { PERSONA_ROLES } from '../../contracts/index.mjs';

export const COOKIE_NAME = 'hpg_session';
const MIN_PASSWORD = 8;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

export const PERSONAS = Object.freeze([
  { username: 'hiring_manager', display_name: 'Hiring Manager', role: 'hiring_manager' },
  { username: 'run_owner', display_name: 'Run Owner', role: 'run_owner' },
  { username: 'compensation_reviewer', display_name: 'Compensation Reviewer', role: 'compensation_reviewer' },
  { username: 'compliance_reviewer', display_name: 'Compliance Reviewer', role: 'compliance_reviewer' },
  { username: 'viewer', display_name: 'Viewer', role: 'viewer' },
]);

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  if (typeof stored !== 'string') return false;
  const [alg, s, h] = stored.split('$');
  if (alg !== 'scrypt' || !s || !h) return false;
  const expected = Buffer.from(h, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(s, 'base64'), expected.length, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');

export function createAuth({ store, config, clock = () => new Date() }) {
  for (const p of PERSONAS) {
    if (!PERSONA_ROLES.includes(p.role)) throw new Error(`persona role ${p.role} not in contract`);
    store.createUser(p);
  }
  const fails = new Map(); // username -> { n, lockedUntil }

  // One shared demo password; each persona still gets its own salt/hash.
  const setAll = (pw) => { for (const u of store.listUsers()) store.setPasswordHash(u.username, hashPassword(pw)); };

  const auth = {
    configured: () => store.passwordConfigured(),
    seedFromEnv() {
      if (config.demoPassword && !store.passwordConfigured()) setAll(config.demoPassword);
    },
    /** First-run flow. Route layer restricts this to loopback and to the not-yet-configured state. */
    setupPassword(pw) {
      if (store.passwordConfigured()) { const e = new Error('Password already configured'); e.code = 'ALREADY_CONFIGURED'; throw e; }
      if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) { const e = new Error(`Password must be at least ${MIN_PASSWORD} characters`); e.code = 'WEAK_PASSWORD'; throw e; }
      setAll(pw);
    },
    login(username, password) {
      const now = clock().getTime();
      const f = fails.get(username);
      if (f && f.lockedUntil > now) { const e = new Error('Too many failed attempts. Try again shortly.'); e.code = 'LOCKED'; throw e; }
      const user = typeof username === 'string' ? store.getUserByName(username) : null;
      const ok = user && typeof password === 'string' && verifyPassword(password, user.password_hash);
      if (!ok) {
        const n = (f?.n ?? 0) + 1;
        fails.set(String(username), { n, lockedUntil: n >= 5 ? now + 60_000 : 0 });
        const e = new Error('Invalid username or password'); e.code = 'BAD_CREDENTIALS'; throw e;
      }
      fails.delete(username);
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(now + config.sessionTtlMs);
      store.createSession(sha256(token), user.user_id, expires.toISOString());
      return { token, user: publicUser(user), maxAgeSec: Math.floor(config.sessionTtlMs / 1000) };
    },
    logout(token) { if (token) store.deleteSession(sha256(token)); },
    userFromToken(token) {
      if (!token) return null;
      const s = store.getSession(sha256(token));
      if (!s || s.expires_at < clock().toISOString()) return null;
      const u = store.getUserById(s.user_id);
      return u ? publicUser(u) : null;
    },
    cookieFor: (token, maxAgeSec) => `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`,
    clearCookie: () => `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
    tokenFromCookieHeader(h) {
      for (const part of String(h ?? '').split(';')) {
        const [k, ...v] = part.trim().split('=');
        if (k === COOKIE_NAME) return v.join('=');
      }
      return null;
    },
  };
  auth.seedFromEnv();
  return auth;
}

const publicUser = (u) => ({ username: u.username, display_name: u.display_name, role: u.role });
