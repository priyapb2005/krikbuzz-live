import crypto from 'node:crypto';
import { config } from './config.js';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input) {
  const pad = input.length % 4 === 0 ? '' : '='.repeat(4 - (input.length % 4));
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/') + pad;
  return Buffer.from(normalized, 'base64').toString('utf8');
}

export function signToken(payload, secret = config.jwtSecret, expiresInSec = config.jwtExpiresInSec) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + expiresInSec,
    }),
  );
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token, secret = config.jwtSecret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(base64UrlDecode(body));
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function extractBearerToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  return null;
}

export function createAuthMiddleware(db) {
  const findUser = db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?');

  function resolveUser(req) {
    const token = extractBearerToken(req);
    if (!token) return null;
    const payload = verifyToken(token);
    if (!payload?.sub) return null;
    const row = findUser.get(payload.sub);
    return row ? sanitizeUser(row) : null;
  }

  function optionalAuth(req, _res, next) {
    req.user = resolveUser(req);
    next();
  }

  function requireAuth(req, res, next) {
    const user = resolveUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    req.user = user;
    next();
  }

  function requireRole(role) {
    return (req, res, next) => {
      const user = resolveUser(req);
      if (!user) {
        return res.status(401).json({ error: 'Authentication required. Please sign in.' });
      }
      if (user.role !== role) {
        return res.status(403).json({
          error: `Forbidden: ${role} role required for this action.`,
        });
      }
      req.user = user;
      next();
    };
  }

  return { optionalAuth, requireAuth, requireRole, resolveUser };
}

export function seedAdminUser(db) {
  const existing = db
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(config.adminEmail);
  if (existing) return existing.id;

  const id = `usr_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, 'admin', ?)`,
  ).run(id, config.adminEmail, config.adminName, hashPassword(config.adminPassword), Date.now());
  return id;
}
