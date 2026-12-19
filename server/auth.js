const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');

function ensureAuthFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(AUTH_FILE)) {
    const initialData = {
      passwordHash: bcrypt.hashSync('admin', 10),
      jwtSecret: crypto.randomBytes(64).toString('hex')
    };
    fs.writeFileSync(AUTH_FILE, JSON.stringify(initialData, null, 2), { mode: 0o600 });
    return initialData;
  }

  try {
    const data = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    let dirty = false;
    if (!data.passwordHash) {
      data.passwordHash = bcrypt.hashSync('admin', 10);
      dirty = true;
    }
    if (!data.jwtSecret) {
      data.jwtSecret = crypto.randomBytes(64).toString('hex');
      dirty = true;
    }
    if (dirty) {
      fs.writeFileSync(AUTH_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
    }
    return data;
  } catch {
    const fallbackData = {
      passwordHash: bcrypt.hashSync('admin', 10),
      jwtSecret: crypto.randomBytes(64).toString('hex')
    };
    fs.writeFileSync(AUTH_FILE, JSON.stringify(fallbackData, null, 2), { mode: 0o600 });
    return fallbackData;
  }
}

const initialAuth = ensureAuthFile();

function getJwtSecret() {
  return process.env.JWT_SECRET || ensureAuthFile().jwtSecret || initialAuth.jwtSecret;
}

function getPasswordHash() {
  return ensureAuthFile().passwordHash;
}

function verifyPassword(password) {
  if (typeof password !== 'string') return false;
  const hash = getPasswordHash();
  return bcrypt.compareSync(password, hash);
}

function changePassword(newPassword) {
  const data = ensureAuthFile();
  data.passwordHash = bcrypt.hashSync(newPassword, 10);
  fs.writeFileSync(AUTH_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

function isDefaultPassword() {
  return verifyPassword('admin');
}

function generateToken() {
  return jwt.sign({ role: 'admin' }, getJwtSecret(), { expiresIn: '7d' });
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    return jwt.verify(token, getJwtSecret());
  } catch {
    return null;
  }
}

function parseTokenFromCookieHeader(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [rawName, ...rest] = part.trim().split('=');
    if (rawName === 'token') {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

function authMiddleware(req, res, next) {
  // Public routes explicitly allowed without authentication
  if (
    req.path === '/api/auth/login' ||
    req.path === '/api/auth/check' ||
    req.path === '/api/wallpapers/minecraft' ||
    req.path.startsWith('/_next') ||
    req.path === '/login' ||
    req.path === '/favicon.ico'
  ) {
    return next();
  }

  const token = req.cookies?.token || req.headers.authorization?.replace('Bearer ', '');
  if (!token) {
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    return res.redirect('/login');
  }

  const payload = verifyToken(token);
  if (!payload) {
    if (req.path.startsWith('/api/')) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    return res.redirect('/login');
  }

  req.user = payload;
  next();
}

module.exports = {
  verifyPassword,
  changePassword,
  isDefaultPassword,
  generateToken,
  verifyToken,
  parseTokenFromCookieHeader,
  authMiddleware
};
