import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Persistent user profile & watch-state store with HMAC-SHA256 session tokens
 * and scrypt-salted passcodes. Keeps user-specific data isolated per account.
 */
export class UserStore {
  constructor(dataDir, sessionSecret) {
    this.filePath = path.join(dataDir, 'users.json');
    this.secret = sessionSecret;
    this.users = new Map(); // normalized username -> user record
    this.dirty = false;
    this.load();
    this.saveTimer = setInterval(() => this.flush(), 10000);
    this.saveTimer.unref?.();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (Array.isArray(raw.users)) {
        for (const u of raw.users) {
          if (u?.username) this.users.set(u.username.toLowerCase(), u);
        }
      }
    } catch {
      // Start clean if file missing or unreadable
    }
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ users: Array.from(this.users.values()) }));
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Ignore transient disk errors
    }
  }

  hashPasscode(passcode, salt = crypto.randomBytes(16).toString('hex')) {
    const derived = crypto.scryptSync(String(passcode), salt, 32).toString('hex');
    return `${salt}:${derived}`;
  }

  verifyPasscode(passcode, storedHash) {
    const [salt, expectedHex] = String(storedHash || '').split(':');
    if (!salt || !expectedHex) return false;
    const actual = crypto.scryptSync(String(passcode), salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  }

  signToken(username) {
    const payload = Buffer.from(
      JSON.stringify({ u: username, exp: Date.now() + 30 * 24 * 3600 * 1000 }),
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  verifyToken(token) {
    if (!token || typeof token !== 'string') return null;
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const payload = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expectedSig = crypto.createHmac('sha256', this.secret).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (!parsed.u || !parsed.exp || Date.now() > parsed.exp) return null;
      return this.users.get(String(parsed.u).toLowerCase()) || null;
    } catch {
      return null;
    }
  }

  registerOrLogin({ username, passcode, displayName, preferredLang }) {
    const clean = String(username || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 32);
    const pass = String(passcode || '');
    if (clean.length < 2) return { error: 'Username must be at least 2 characters.' };
    if (pass.length < 4) return { error: 'Passcode must be at least 4 characters.' };

    const key = clean.toLowerCase();
    const existing = this.users.get(key);
    if (existing) {
      if (!this.verifyPasscode(pass, existing.passHash)) {
        return { error: 'Invalid credentials.' };
      }
      existing.lastLoginAt = Date.now();
      this.dirty = true;
      return {
        user: this.publicProfile(existing),
        token: this.signToken(existing.username),
      };
    }

    const created = {
      username: clean,
      displayName: String(displayName || clean).trim().slice(0, 40) || clean,
      preferredLang: String(preferredLang || '').slice(0, 8),
      passHash: this.hashPasscode(pass),
      watchlist: [],
      progress: {},
      history: [],
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
    };
    this.users.set(key, created);
    this.dirty = true;
    return {
      user: this.publicProfile(created),
      token: this.signToken(created.username),
    };
  }

  publicProfile(user) {
    return {
      username: user.username,
      displayName: user.displayName,
      preferredLang: user.preferredLang || '',
      watchlist: user.watchlist || [],
      progress: user.progress || {},
      history: user.history || [],
    };
  }

  syncState(user, body) {
    if (!user || !body || typeof body !== 'object') return this.publicProfile(user);
    if (Array.isArray(body.watchlist)) {
      user.watchlist = body.watchlist.slice(0, 200);
    }
    if (body.progress && typeof body.progress === 'object' && !Array.isArray(body.progress)) {
      const entries = Object.entries(body.progress).slice(0, 60);
      user.progress = Object.fromEntries(entries);
    }
    if (Array.isArray(body.history)) {
      user.history = body.history.slice(0, 80);
    }
    if (typeof body.preferredLang === 'string') {
      user.preferredLang = body.preferredLang.slice(0, 8);
    }
    this.dirty = true;
    return this.publicProfile(user);
  }

  close() {
    clearInterval(this.saveTimer);
    this.flush();
  }
}
