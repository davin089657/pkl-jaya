const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { URL } = require('url');

const PORT = Number(process.env.PORT) || 3000;
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 3443;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const GOOGLE_CLIENT_ID =
  process.env.GOOGLE_WEB_CLIENT_ID ||
  '149388158628-8bv9pk5jj7b0nmflcg56bcbundfhs3hn.apps.googleusercontent.com';

const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DATA_FILE = path.join(DATA_DIR, 'db.json');
const USERS_DIR = path.join(DATA_DIR, 'users');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const ADMIN_NOTIF_STATE_FILE = path.join(DATA_DIR, 'admin-notifications-state.json');
const ADMIN_SECURITY_ALERTS_FILE = path.join(DATA_DIR, 'admin-security-alerts.json');
const SECURITY_CAPTURES_DIR = path.join(DATA_DIR, 'security-captures');
const SECRET_FILE = path.join(DATA_DIR, '.session-secret');
const FACE_PENDING_TTL_MS = 15 * 60 * 1000; // Token sementara verifikasi wajah (15 menit)
const MAX_BODY_FACE_BYTES = 8 * 1024 * 1024; // Maks 8 MB (hingga 2 frame selfie live)

let _faceEngine = null;
function getFaceEngine() {
  if (!_faceEngine) {
    _faceEngine = require('./face-verify');
  }
  return _faceEngine;
}
const CERT_DIR = path.join(__dirname, 'certs');
const CERT_FILE = path.join(CERT_DIR, 'cert.pem');
const KEY_FILE = path.join(CERT_DIR, 'key.pem');
const FALLBACK_DIR = process.env.FALLBACK_DIR || path.join(__dirname, '..', 'web-fallback');
const DIST_DIR = path.join(__dirname, '..', 'dist');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 hari
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB per gambar
const MAX_BODY_SYNC_BYTES = 15 * 1024 * 1024; // 15 MB untuk sync
const MAX_BODY_AUTH_BYTES = 1 * 1024 * 1024; // 1 MB untuk auth/admin

const ALLOWED_ORIGINS = new Set([
  'https://pkljaya.my.id',
  'https://www.pkljaya.my.id',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:8081',
  'http://localhost:19006',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
]);

const DEFAULT_DB = {
  rev: 0,
  updatedAt: null,
  reports: [],
  removedIds: [],
  absensiEntries: [],
  absensiProfile: {},
  absensiCustomStatuses: [],
  draftPhotos: [],
  quickTemplates: [],
  profilUser: {},
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const ALLOWED_UPLOAD_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

// Cache tile peta in-memory agar tidak terkena limit / "Access blocked" dari OpenStreetMap
const mapTileCache = new Map();
const MAX_TILE_CACHE = 500;
const TILE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function fetchRemoteTile(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'PKL-JAYA-Magang/1.3 (+https://pkljaya.my.id)',
          Accept: 'image/png,image/*;q=0.8',
          Referer: 'https://pkljaya.my.id/',
        },
        timeout: 8000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('TIMEOUT'));
    });
    req.on('error', reject);
  });
}

async function getMapTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  const cached = mapTileCache.get(key);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.buf;
  }
  const sources = [
    `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    `https://a.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}.png`,
  ];
  for (const src of sources) {
    try {
      const buf = await fetchRemoteTile(src);
      if (buf && buf.length > 100) {
        if (mapTileCache.size >= MAX_TILE_CACHE) {
          const oldestKey = mapTileCache.keys().next().value;
          if (oldestKey) mapTileCache.delete(oldestKey);
        }
        mapTileCache.set(key, { buf, expiresAt: Date.now() + TILE_CACHE_TTL_MS });
        return buf;
      }
    } catch {}
  }
  return null;
}

// ============ HELPER KEAMANAN (20 SECURITY CHECKS) ============

function safeChmod(targetPath, mode) {
  try {
    if (fs.existsSync(targetPath)) fs.chmodSync(targetPath, mode);
  } catch {}
}

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(USERS_DIR)) fs.mkdirSync(USERS_DIR, { recursive: true, mode: 0o700 });
  safeChmod(DATA_DIR, 0o700);
  safeChmod(USERS_DIR, 0o700);
}

// Hapus kunci berbahaya (anti Prototype Pollution / NoSQL-style object injection)
function stripDangerousKeys(value, depth = 0) {
  if (depth > 10 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => stripDangerousKeys(item, depth + 1));
  const clean = {};
  for (const key of Object.keys(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    clean[key] = stripDangerousKeys(value[key], depth + 1);
  }
  return clean;
}

function sanitizeText(val, maxLen = 500) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

// ===== PROTEKSI LAYER-7 ANTI-DDOS, RATE LIMITING & AUTO-BAN SEMENTARA =====
const RATE_BUCKET_MAX_SIZE = 10000;
const VIOLATION_MAX_SIZE = 5000;
const BLOCKED_IP_MAX_SIZE = 5000;
const VIOLATION_WINDOW_MS = 60 * 1000;
const VIOLATION_BAN_THRESHOLD = 15; // 15 pelanggaran rate-limit/menit -> ban otomatis 10 menit
const TEMP_BAN_DURATION_MS = 10 * 60 * 1000;
const MAX_CONCURRENT_APK_DOWNLOADS = 4;
const MAX_URL_LENGTH = 2048;

const rateBuckets = new Map();
const violationBuckets = new Map();
const blockedIps = new Map();
let activeApkDownloads = 0;

function isLoopbackAddress(addr) {
  const ip = String(addr || '').trim();
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function getClientIp(req) {
  const remote = (req && req.socket && req.socket.remoteAddress) || 'unknown';
  // Hanya percaya header proxy Cloudflare/XFF bila koneksi masuk dari cloudflared lokal (loopback)
  if (isLoopbackAddress(remote) && req && req.headers) {
    const cfIp = String(req.headers['cf-connecting-ip'] || '').trim();
    if (cfIp) return cfIp.slice(0, 64);
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff.slice(0, 64);
  }
  return String(remote).slice(0, 64);
}

function pruneMapIfNeeded(map, maxSize, now) {
  if (map.size < maxSize) return;
  for (const [k, v] of map.entries()) {
    const exp = typeof v === 'number' ? v : v && v.resetAt;
    if (exp && now > exp) map.delete(k);
  }
  while (map.size >= maxSize) {
    const firstKey = map.keys().next().value;
    if (firstKey === undefined) break;
    map.delete(firstKey);
  }
}

function getTempBanRemainingSec(ip) {
  const until = blockedIps.get(ip);
  if (!until) return 0;
  const now = Date.now();
  if (now >= until) {
    blockedIps.delete(ip);
    return 0;
  }
  return Math.max(1, Math.ceil((until - now) / 1000));
}

function recordRateViolation(ip) {
  if (!ip || ip === 'unknown' || isLoopbackAddress(ip)) return;
  const now = Date.now();
  let v = violationBuckets.get(ip);
  if (!v || now > v.resetAt) {
    v = { count: 0, resetAt: now + VIOLATION_WINDOW_MS };
  }
  v.count += 1;
  violationBuckets.set(ip, v);
  pruneMapIfNeeded(violationBuckets, VIOLATION_MAX_SIZE, now);
  if (v.count >= VIOLATION_BAN_THRESHOLD) {
    pruneMapIfNeeded(blockedIps, BLOCKED_IP_MAX_SIZE, now);
    blockedIps.set(ip, now + TEMP_BAN_DURATION_MS);
    violationBuckets.delete(ip);
  }
}

function checkRateLimit(req, bucketName, maxReq = 15, windowMs = 15 * 60 * 1000, customKey = null) {
  const ip = getClientIp(req);
  const key = customKey ? `${bucketName}:${customKey}` : `${bucketName}:${ip}`;
  const now = Date.now();
  let entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
  }
  entry.count += 1;
  rateBuckets.set(key, entry);
  pruneMapIfNeeded(rateBuckets, RATE_BUCKET_MAX_SIZE, now);
  if (entry.count > maxReq) {
    if (!customKey) recordRateViolation(ip);
    return false;
  }
  return true;
}

function getRateLimitRetryAfterSec(req, bucketName, fallbackSec = 60, customKey = null) {
  const ip = getClientIp(req);
  const key = customKey ? `${bucketName}:${customKey}` : `${bucketName}:${ip}`;
  const entry = rateBuckets.get(key);
  if (!entry) return fallbackSec;
  return Math.max(1, Math.ceil((entry.resetAt - Date.now()) / 1000));
}

function isHttpsRequest(req) {
  if (!req) return false;
  if (req.socket && req.socket.encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  const cfVisitor = String(req.headers['cf-visitor'] || '').toLowerCase();
  if (cfVisitor.includes('"https"')) return true;
  const host = String(req.headers.host || '').split(':')[0].trim().toLowerCase();
  return host === 'pkljaya.my.id' || host === 'www.pkljaya.my.id';
}

function getCorsHeaders(req) {
  const origin = req && req.headers ? String(req.headers.origin || '') : '';
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Auth-Token',
    Vary: 'Origin',
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function getSecurityHeaders(req) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'geolocation=(self), microphone=(self), camera=(self)',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://accounts.google.com https://apis.google.com",
      "style-src 'self' 'unsafe-inline' https://accounts.google.com",
      "img-src 'self' data: blob: https://lh3.googleusercontent.com https://*.googleusercontent.com https://tile.openstreetmap.org https://*.tile.openstreetmap.org",
      "media-src 'self' blob: data:",
      "frame-src 'self' https://accounts.google.com https://www.openstreetmap.org",
      "connect-src 'self' https://pkljaya.my.id https://accounts.google.com https://nominatim.openstreetmap.org https://script.google.com https://script.googleusercontent.com",
      "font-src 'self' data:",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'self'",
    ].join('; '),
  };
  if (isHttpsRequest(req)) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

// Cek apakah path mencoba mengakses file sensitif (.env, .git, DB, key, dll.)
function isBlockedSensitivePath(pathname) {
  const lower = String(pathname || '').toLowerCase();
  const segments = lower.split('/').filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.') || seg === '..')) {
    return true;
  }
  // Blokir akses ke direktori server/ atau node_modules/ di root,
  // tetapi izinkan aset font/gambar bawaan Expo Web di dalam /assets/node_modules/...
  const isExpoPublicAsset =
    segments[0] === 'assets' &&
    segments[1] === 'node_modules' &&
    /\.(ttf|woff|woff2|otf|png|jpg|jpeg|webp|svg)$/i.test(lower);
  if (!isExpoPublicAsset && segments.some((seg) => seg === 'server' || seg === 'node_modules')) {
    return true;
  }
  if (
    lower.endsWith('.env') ||
    lower.endsWith('.pem') ||
    lower.endsWith('.key') ||
    lower.endsWith('.map') ||
    lower.includes('users.json') ||
    lower.includes('db.json') ||
    lower.includes('settings.json') ||
    lower.includes('session-secret')
  ) {
    return true;
  }
  return false;
}

// ============ AUTH GOOGLE + SESI AMAN ============

function getSessionSecret() {
  ensureDirs();
  if (fs.existsSync(SECRET_FILE)) {
    safeChmod(SECRET_FILE, 0o600);
    return fs.readFileSync(SECRET_FILE, 'utf8').trim();
  }
  const secret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 });
  safeChmod(SECRET_FILE, 0o600);
  return secret;
}

const SESSION_SECRET = getSessionSecret();

function signValue(value) {
  return crypto.createHmac('sha256', SESSION_SECRET).update(value).digest('base64url');
}

function safeEqualString(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Token sesi bertanda waktu kedaluwarsa (TTL 30 hari) & tanda tangan HMAC-SHA256
function makeSessionToken(sub) {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(`${sub}|${exp}`).toString('base64url');
  return `${payload}.${signValue(payload)}`;
}

// Token sementara khusus tahap verifikasi wajah (TTL 15 menit) — ditolak di semua endpoint data/absensi!
function makeFacePendingToken(sub) {
  const exp = Date.now() + FACE_PENDING_TTL_MS;
  const payload = Buffer.from(`face_pending:${sub}|${exp}`).toString('base64url');
  return `${payload}.${signValue(payload)}`;
}

function verifyFacePendingToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const dot = token.lastIndexOf('.');
  const b64 = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  if (!b64 || !mac || !safeEqualString(signValue(b64), mac)) return null;
  try {
    const decoded = Buffer.from(b64, 'base64url').toString('utf8');
    const [rawKey, expStr] = decoded.split('|');
    const exp = Number(expStr);
    if (!rawKey || !rawKey.startsWith('face_pending:') || !Number.isFinite(exp) || Date.now() >= exp) {
      return null;
    }
    const sub = sanitizeSub(rawKey.slice('face_pending:'.length));
    return sub || null;
  } catch {
    return null;
  }
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const dot = token.lastIndexOf('.');
  const b64 = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  if (!b64 || !mac) return null;

  // Format baru: base64url("sub|exp").hmac(b64)
  if (safeEqualString(signValue(b64), mac)) {
    try {
      const decoded = Buffer.from(b64, 'base64url').toString('utf8');
      const [sub, expStr] = decoded.split('|');
      const exp = Number(expStr);
      // Tolak token sementara verifikasi wajah agar tidak bisa dipakai mengakses data sebelum wajah cocok!
      if (sub && !sub.startsWith('face_pending:') && Number.isFinite(exp) && Date.now() < exp) {
        return sanitizeSub(sub);
      }
      return null;
    } catch {
      return null;
    }
  }

  // Kompatibilitas mundur sementara untuk token lama (base64url(sub).hmac(sub))
  try {
    const sub = Buffer.from(b64, 'base64url').toString('utf8');
    if (sub && !sub.includes('|') && safeEqualString(signValue(sub), mac)) {
      return sanitizeSub(sub);
    }
  } catch {}
  return null;
}

function loadUsers() {
  ensureDirs();
  try {
    if (!fs.existsSync(USERS_FILE)) return {};
    return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveUsers(users) {
  ensureDirs();
  const tmp = USERS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(users, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, USERS_FILE);
  safeChmod(USERS_FILE, 0o600);
}

function loadSettings() {
  ensureDirs();
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return {};
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveSettings(settings) {
  ensureDirs();
  const tmp = SETTINGS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, SETTINGS_FILE);
  safeChmod(SETTINGS_FILE, 0o600);
}

// ===== NOTIFIKASI KETERLAMBATAN SISWA (> 08:00 WIB) UNTUK ADMIN =====
const DEFAULT_LATE_CUTOFF = '08:00';

function parseHHMMToMinutes(raw) {
  const m = String(raw || '').trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function getTodayWibISO() {
  const nowWib = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return nowWib.toISOString().slice(0, 10);
}

function getCurrentWibHHMM() {
  const nowWib = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const hh = String(nowWib.getUTCHours()).padStart(2, '0');
  const mm = String(nowWib.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function getWibDayOfWeek(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return -1;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

function isWeekendWibISO(iso) {
  const d = getWibDayOfWeek(iso);
  return d === 0 || d === 6;
}

function getStaticTimesForDateServer(iso) {
  const d = getWibDayOfWeek(iso);
  // Senin-Kamis keluar 16:30, Jum'at keluar 15:30 (konsisten dengan geofence.ts & LaporanExcelScreen.tsx)
  return { masuk: '07:30', keluar: d === 5 ? '15:30' : '16:30' };
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (v) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isWithinGeofenceServer(distanceMeters, radiusMeters, accuracyMeters) {
  // Rumus identik dengan klien (src/lib/geofence.ts) agar status dalam/luar zona selalu konsisten
  const tolerance =
    Number.isFinite(accuracyMeters) && accuracyMeters > 0
      ? Math.min(30, Math.round(accuracyMeters * 0.5))
      : 0;
  return distanceMeters <= radiusMeters + tolerance;
}

function normalizeGeofenceList(rawList, legacySingle) {
  const src = Array.isArray(rawList) && rawList.length > 0
    ? rawList
    : legacySingle && typeof legacySingle === 'object'
      ? [legacySingle]
      : [];
  const out = [];
  const seenIds = new Set();
  for (let i = 0; i < src.length && out.length < 20; i++) {
    const g = src[i];
    if (!g || typeof g !== 'object') continue;
    const lat = Number(g.lat);
    const lng = Number(g.lng);
    const radiusRaw = Number(g.radius);
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180) continue;
    let id = sanitizeText(g.id || '', 48).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!id || seenIds.has(id)) id = `loc_${out.length + 1}`;
    seenIds.add(id);
    const name = sanitizeText(g.name || '', 60) || (out.length === 0 ? 'Kantor Utama' : `Lokasi ${out.length + 1}`);
    const radius = Math.min(5000, Math.max(10, Number.isFinite(radiusRaw) && radiusRaw > 0 ? Math.round(radiusRaw) : 150));
    out.push({ id, name, lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), radius });
  }
  return out;
}

function getConfiguredGeofences(settings) {
  if (!settings || typeof settings !== 'object') return [];
  return normalizeGeofenceList(settings.geofences, settings.geofence);
}

function findMatchingGeofenceServer(userLat, userLng, userAcc, zones) {
  if (!Array.isArray(zones) || zones.length === 0) return { inside: false, matchedZone: null, nearestZone: null, distanceMeters: null };
  let bestMatched = null;
  let bestMatchedDist = Infinity;
  let nearestZone = null;
  let nearestDist = Infinity;
  for (const z of zones) {
    const dist = Math.round(haversineMeters(userLat, userLng, z.lat, z.lng));
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestZone = z;
    }
    if (isWithinGeofenceServer(dist, z.radius, userAcc) && dist < bestMatchedDist) {
      bestMatchedDist = dist;
      bestMatched = z;
    }
  }
  if (bestMatched) {
    return {
      inside: true,
      matchedZone: bestMatched,
      distanceMeters: bestMatchedDist,
      nearestZone,
      nearestDistanceMeters: nearestDist,
    };
  }
  return {
    inside: false,
    matchedZone: null,
    distanceMeters: nearestDist,
    nearestZone,
    nearestDistanceMeters: nearestDist,
  };
}

function loadAdminNotifState() {
  ensureDirs();
  try {
    if (!fs.existsSync(ADMIN_NOTIF_STATE_FILE)) return { readIds: [] };
    const parsed = JSON.parse(fs.readFileSync(ADMIN_NOTIF_STATE_FILE, 'utf8'));
    return {
      readIds: Array.isArray(parsed && parsed.readIds) ? parsed.readIds.map(String) : [],
    };
  } catch {
    return { readIds: [] };
  }
}

function saveAdminNotifState(state) {
  ensureDirs();
  const clean = {
    readIds: Array.from(new Set(Array.isArray(state && state.readIds) ? state.readIds.map(String) : [])).slice(-2000),
    updatedAt: new Date().toISOString(),
  };
  const tmp = ADMIN_NOTIF_STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, ADMIN_NOTIF_STATE_FILE);
  safeChmod(ADMIN_NOTIF_STATE_FILE, 0o600);
  return clean;
}

function collectLateNotifications(users) {
  const settings = loadSettings();
  const cutoff =
    settings && typeof settings.lateCutoff === 'string' && parseHHMMToMinutes(settings.lateCutoff) !== null
      ? settings.lateCutoff
      : DEFAULT_LATE_CUTOFF;
  const cutoffMins = parseHHMMToMinutes(cutoff);
  const todayWib = getTodayWibISO();
  const state = loadAdminNotifState();
  const readSet = new Set(state.readIds);
  const items = [];

  for (const key of Object.keys(users)) {
    if (key.startsWith('__')) continue;
    const u = users[key];
    if (!u || typeof u !== 'object' || u.mergedInto || u.role === 'admin') continue;
    const sub = u.sub || key;
    let db = null;
    try {
      db = loadDbFor(sub);
    } catch {
      continue;
    }
    const entries = Array.isArray(db && db.absensiEntries) ? db.absensiEntries : [];
    const displayName =
      (db && db.profilUser && (db.profilUser.nama || db.profilUser.name)) ||
      (db && db.absensiProfile && db.absensiProfile.nama) ||
      u.name ||
      u.email ||
      sub;
    for (const e of entries) {
      if (!e || typeof e !== 'object') continue;
      const status = String(e.status || 'masuk').toLowerCase();
      if (status !== 'masuk') continue;
      const jamRealtime = String(e.jamRealtimeMasuk || '').trim();
      const arrivalMins = parseHHMMToMinutes(jamRealtime);
      // Lewat dari 08:00 -> mulai 08:01 ke atas dianggap telat
      if (arrivalMins === null || arrivalMins <= cutoffMins) continue;
      const date = String(e.date || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const id = `late:${sub}:${date}`;
      items.push({
        id,
        sub,
        userName: String(displayName),
        userEmail: u.email || null,
        date,
        jamRealtimeMasuk: jamRealtime,
        cutoff,
        lateMinutes: arrivalMins - cutoffMins,
        kegiatan: String(e.kegiatan || ''),
        keterangan: String(e.keterangan || ''),
        isToday: date === todayWib,
        read: readSet.has(id),
      });
    }
  }

  items.sort((a, b) => {
    const cmpDate = b.date.localeCompare(a.date);
    if (cmpDate !== 0) return cmpDate;
    return b.jamRealtimeMasuk.localeCompare(a.jamRealtimeMasuk);
  });

  const unreadCount = items.filter((i) => !i.read).length;
  const todayLateCount = items.filter((i) => i.isToday).length;
  const todayUnreadCount = items.filter((i) => i.isToday && !i.read).length;
  return {
    cutoff,
    today: todayWib,
    unreadCount,
    todayLateCount,
    todayUnreadCount,
    notifications: items.slice(0, 200),
  };
}

function resolveCanonicalSub(users, rawSub) {
  let cur = sanitizeSub(rawSub);
  if (!cur || !users || typeof users !== 'object') return null;
  const visited = new Set();
  for (let i = 0; i < 6; i++) {
    if (visited.has(cur)) break;
    visited.add(cur);
    const rec = users[cur];
    if (!rec || typeof rec !== 'object') return null;
    if (rec.mergedInto && typeof rec.mergedInto === 'string') {
      const next = sanitizeSub(rec.mergedInto);
      if (next && users[next] && typeof users[next] === 'object') {
        cur = next;
        continue;
      }
      return null;
    }
    return cur;
  }
  return users[cur] && typeof users[cur] === 'object' && !users[cur].mergedInto ? cur : null;
}

function findUserByLogin(users, login) {
  const target = String(login || '').toLowerCase().trim();
  if (!target) return null;
  for (const key of Object.keys(users)) {
    const u = users[key];
    if (!u || typeof u !== 'object' || u.mergedInto) continue;
    const email = String(u.email || '').toLowerCase();
    const username = String(u.username || '').toLowerCase();
    if (email === target || username === target) return { key, user: u };
  }
  return null;
}

// Pastikan akun admin default tersedia saat instalasi baru (password diambil dari env ADMIN_INITIAL_PASSWORD atau di-generate acak)
function ensureAdminUser() {
  const users = loadUsers();
  const existingAdminKey = Object.keys(users).find(
    (k) => users[k] && typeof users[k] === 'object' && users[k].role === 'admin'
  );
  if (existingAdminKey) {
    let dirty = false;
    if (!users[existingAdminKey].email) {
      users[existingAdminKey].email = 'admin@pkljaya.my.id';
      dirty = true;
    }
    if (!users[existingAdminKey].username) {
      users[existingAdminKey].username = 'admin';
      dirty = true;
    }
    if (dirty) saveUsers(users);
    return;
  }
  const initialPassword =
    (process.env.ADMIN_INITIAL_PASSWORD && String(process.env.ADMIN_INITIAL_PASSWORD).trim()) ||
    crypto.randomBytes(12).toString('hex');
  const salt = crypto.randomBytes(16).toString('hex');
  users['admin'] = {
    sub: 'admin',
    username: 'admin',
    name: 'Admin',
    email: 'admin@pkljaya.my.id',
    role: 'admin',
    provider: 'local',
    salt,
    passHash: hashPassword(initialPassword, salt),
    picture: null,
    createdAt: new Date().toISOString(),
  };
  saveUsers(users);
  if (process.env.ADMIN_INITIAL_PASSWORD) {
    console.log('[AUTH] Akun admin siap digunakan (username: admin, password dari env ADMIN_INITIAL_PASSWORD).');
  } else {
    console.log(`[AUTH] Akun admin baru dibuat (username: admin, password sementara: ${initialPassword}). Segera ganti setelah login.`);
  }
}

function fetchGoogleTokenInfo(idToken) {
  return new Promise((resolve, reject) => {
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    https
      .get(url, (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            const json = JSON.parse(raw);
            if (res.statusCode !== 200) return reject(new Error('Token Google tidak valid'));
            if (GOOGLE_CLIENT_ID && json.aud && json.aud !== GOOGLE_CLIENT_ID) {
              return reject(new Error('Audience token Google tidak cocok'));
            }
            resolve(json);
          } catch (e) {
            reject(e);
          }
        });
      })
      .on('error', reject);
  });
}

function sanitizeSub(sub) {
  return String(sub || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

// ===== LOGIN EMAIL/USERNAME + PASSWORD (hash scrypt + salt) =====
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function verifyPassword(password, salt, expectedHash) {
  if (!salt || !expectedHash) return false;
  const attempt = hashPassword(password, salt);
  const stored = Buffer.from(expectedHash, 'hex');
  const given = Buffer.from(attempt, 'hex');
  if (stored.length !== given.length) return false;
  return crypto.timingSafeEqual(stored, given);
}

function isValidEmail(email) {
  return email.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

function findUserByEmail(users, email) {
  const target = String(email || '').toLowerCase().trim();
  for (const key of Object.keys(users)) {
    const u = users[key];
    if (u && typeof u === 'object' && !u.mergedInto && String(u.email || '').toLowerCase() === target) {
      return { key, user: u };
    }
  }
  return null;
}

function rewriteUploadSubPrefix(value, sourceSub, targetSub) {
  if (typeof value !== 'string' || !value) return value;
  const fromPrefix = `/uploads/${sourceSub}/`;
  const toPrefix = `/uploads/${targetSub}/`;
  return value.includes(fromPrefix) ? value.split(fromPrefix).join(toPrefix) : value;
}

// Gabungkan seluruh data (absensi, laporan, profil, template, draf, & file upload) dari sourceSub ke targetSub tanpa menghapus folder lama
function mergeUserDbInto(sourceSub, targetSub) {
  if (!sourceSub || !targetSub || sourceSub === targetSub) return false;
  ensureUserDirs(targetSub);

  // Salin file foto upload dari folder lama ke folder target tanpa menghapus file asli
  try {
    const srcUp = userUploadsDir(sourceSub);
    const dstUp = userUploadsDir(targetSub);
    if (fs.existsSync(srcUp)) {
      for (const f of fs.readdirSync(srcUp)) {
        const srcFile = path.join(srcUp, f);
        const dstFile = path.join(dstUp, f);
        if (fs.statSync(srcFile).isFile() && !fs.existsSync(dstFile)) {
          fs.copyFileSync(srcFile, dstFile);
          safeChmod(dstFile, 0o600);
        }
      }
    }
  } catch (e) {
    console.error('Gagal menyalin folder upload saat penyatuan akun:', e);
  }

  const srcDb = loadDbFor(sourceSub);
  const dstDb = loadDbFor(targetSub);
  const srcRev = Number(srcDb.rev) || 0;
  const dstRev = Number(dstDb.rev) || 0;
  const srcIsNewer =
    srcRev > dstRev ||
    (srcRev === dstRev && String(srcDb.updatedAt || '') > String(dstDb.updatedAt || ''));
  const olderDb = srcIsNewer ? dstDb : srcDb;
  const newerDb = srcIsNewer ? srcDb : dstDb;

  const rewriteReport = (r) =>
    r && typeof r === 'object'
      ? {
          ...r,
          image: rewriteUploadSubPrefix(r.image, sourceSub, targetSub),
        }
      : r;

  const repMap = new Map();
  for (const r of Array.isArray(olderDb.reports) ? olderDb.reports : []) {
    if (r && r.id !== undefined) repMap.set(String(r.id), rewriteReport(r));
  }
  for (const r of Array.isArray(newerDb.reports) ? newerDb.reports : []) {
    if (r && r.id !== undefined) repMap.set(String(r.id), rewriteReport(r));
  }
  const mergedReports = Array.from(repMap.values())
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, 500);

  const activeRepIds = new Set(mergedReports.map((r) => String(r.id)));
  const mergedRemovedIds = Array.from(
    new Set([
      ...(Array.isArray(olderDb.removedIds) ? olderDb.removedIds : []).map(String),
      ...(Array.isArray(newerDb.removedIds) ? newerDb.removedIds : []).map(String),
    ])
  )
    .filter((id) => !activeRepIds.has(id))
    .map((x) => (Number.isFinite(Number(x)) ? Number(x) : x));

  const mergedAbsensi = mergeAbsensiEntriesSafe(olderDb.absensiEntries, newerDb.absensiEntries, [], {
    trustVerification: true,
  });
  const mergedProfilUser = mergeProfileSafe(olderDb.profilUser, newerDb.profilUser);
  const mergedAbsensiProfile = mergeProfileSafe(olderDb.absensiProfile, newerDb.absensiProfile);

  const mergedCustomStatuses = Array.from(
    new Set([
      ...(Array.isArray(olderDb.absensiCustomStatuses) ? olderDb.absensiCustomStatuses : []),
      ...(Array.isArray(newerDb.absensiCustomStatuses) ? newerDb.absensiCustomStatuses : []),
    ])
  ).slice(0, 100);

  const mergedQuickTemplates = Array.from(
    new Set([
      ...(Array.isArray(olderDb.quickTemplates) ? olderDb.quickTemplates : []),
      ...(Array.isArray(newerDb.quickTemplates) ? newerDb.quickTemplates : []),
    ])
  ).slice(0, 100);

  const draftMap = new Map();
  const addDrafts = (list) => {
    for (const d of Array.isArray(list) ? list : []) {
      if (!d || typeof d !== 'object') continue;
      const fixed = {
        ...d,
        uri: rewriteUploadSubPrefix(d.uri, sourceSub, targetSub),
        image: rewriteUploadSubPrefix(d.image, sourceSub, targetSub),
      };
      const k = String(fixed.id || fixed.uri || fixed.image || '');
      if (k) draftMap.set(k, fixed);
    }
  };
  addDrafts(olderDb.draftPhotos);
  addDrafts(newerDb.draftPhotos);

  const mergedDb = {
    ...dstDb,
    rev: Math.max(srcRev, dstRev) + 1,
    updatedAt: new Date().toISOString(),
    reports: mergedReports,
    removedIds: mergedRemovedIds,
    absensiEntries: mergedAbsensi,
    absensiProfile: mergedAbsensiProfile,
    absensiCustomStatuses: mergedCustomStatuses,
    draftPhotos: Array.from(draftMap.values()).slice(0, 200),
    quickTemplates: mergedQuickTemplates,
    profilUser: mergedProfilUser,
  };
  saveDbFor(targetSub, mergedDb);
  // Bawa juga profil wajah terdaftar jika akun target belum mendaftar wajah
  try {
    if (!hasFaceEnrolled(targetSub) && hasFaceEnrolled(sourceSub)) {
      const srcFace = loadFaceProfile(sourceSub);
      if (srcFace) {
        saveFaceProfile(targetSub, {
          ...srcFace,
          refPhotoPath: rewriteUploadSubPrefix(srcFace.refPhotoPath, sourceSub, targetSub),
          updatedAt: new Date().toISOString(),
        });
      }
    }
  } catch {}
  return true;
}

// Satukan otomatis semua akun dengan email terverifikasi yang sama (admin_precreated, local/Email+Password, maupun duplikat)
// ke akun Google kanonik (targetSub) tanpa menghapus data lama dan tanpa memutus sesi perangkat yang sudah login
function unifyAccountsForGoogle(users, targetSub, verifiedEmail) {
  const target = String(verifiedEmail || '').toLowerCase().trim();
  if (!target || !users[targetSub]) return false;
  let changed = false;
  for (const key of Object.keys(users)) {
    if (key === targetSub || key.startsWith('__')) continue;
    const u = users[key];
    if (!u || typeof u !== 'object' || u.mergedInto || u.role === 'admin') continue;
    if (String(u.email || '').toLowerCase() !== target) continue;
    try {
      mergeUserDbInto(key, targetSub);
      // Pertahankan kredensial password (Email+Password) agar user tetap bisa login lewat Google maupun Email+Password
      if (u.passHash && u.salt) {
        const curUpdated = String(users[targetSub].passwordUpdatedAt || '');
        const srcUpdated = String(u.passwordUpdatedAt || '');
        if (!users[targetSub].passHash || srcUpdated >= curUpdated) {
          users[targetSub].salt = u.salt;
          users[targetSub].passHash = u.passHash;
          if (u.passwordUpdatedAt) users[targetSub].passwordUpdatedAt = u.passwordUpdatedAt;
        }
      }
      if (u.username && !users[targetSub].username) {
        users[targetSub].username = u.username;
      }
      if (u.createdAt && (!users[targetSub].createdAt || u.createdAt < users[targetSub].createdAt)) {
        users[targetSub].createdAt = u.createdAt;
      }
      if (users[targetSub].passHash) {
        users[targetSub].provider = 'google+local';
      }
      if (u.provider === 'admin_precreated') {
        delete users[key];
      } else {
        // Tandai sebagai alias mergedInto agar token sesi lama di HP/browser lain otomatis tetap terhubung ke akun utama
        users[key] = {
          ...u,
          mergedInto: targetSub,
          mergedAt: new Date().toISOString(),
        };
      }
      changed = true;
    } catch (e) {
      console.error(`Gagal menyatukan akun ${key} ke ${targetSub}:`, e);
    }
  }
  return changed;
}

// Jalankan penyatuan satu kali saat server mulai untuk akun duplikat (Google + Email lokal) yang sudah terlanjur terbentuk
function unifyExistingDuplicateAccounts() {
  const users = loadUsers();
  let anyChanged = false;
  const googleKeys = Object.keys(users).filter((k) => {
    if (k.startsWith('__')) return false;
    const u = users[k];
    if (!u || typeof u !== 'object' || u.mergedInto || u.role === 'admin' || !u.email) return false;
    return u.provider === 'google' || u.provider === 'google+local' || /^\d{15,30}$/.test(k);
  });
  for (const gKey of googleKeys) {
    const u = users[gKey];
    if (!u || u.mergedInto) continue;
    if (unifyAccountsForGoogle(users, gKey, u.email)) {
      anyChanged = true;
      console.log(`Penyatuan akun otomatis selesai untuk ${u.email} -> ${gKey}`);
    }
  }
  if (anyChanged) {
    saveUsers(users);
  }
}

// ============ PENYIMPANAN PER-USER ============

function userDir(sub) {
  const safe = sanitizeSub(sub);
  return path.join(USERS_DIR, safe);
}

function userDbFile(sub) {
  return path.join(userDir(sub), 'db.json');
}

function userFaceFile(sub) {
  return path.join(userDir(sub), 'face-profile.json');
}

function loadFaceProfile(sub) {
  if (!sub) return null;
  const f = userFaceFile(sub);
  try {
    if (!fs.existsSync(f)) return null;
    const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!parsed || !Array.isArray(parsed.descriptors) || parsed.descriptors.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveFaceProfile(sub, profile) {
  ensureUserDirs(sub);
  const f = userFaceFile(sub);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(profile, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, f);
  safeChmod(f, 0o600);
}

function deleteFaceProfile(sub) {
  if (!sub) return false;
  const f = userFaceFile(sub);
  try {
    const existing = loadFaceProfile(sub);
    if (existing && typeof existing.refPhotoPath === 'string' && existing.refPhotoPath.startsWith('/uploads/')) {
      const filename = path.basename(existing.refPhotoPath);
      const base = path.resolve(userUploadsDir(sub));
      const photoFile = path.resolve(base, filename);
      if (photoFile.startsWith(base + path.sep) && fs.existsSync(photoFile)) {
        fs.unlinkSync(photoFile);
      }
    }
    if (fs.existsSync(f)) {
      fs.unlinkSync(f);
      return true;
    }
  } catch {}
  return false;
}

function hasFaceEnrolled(sub) {
  return !!loadFaceProfile(sub);
}

function decodeBase64ImageToBuffer(dataUriOrBase64) {
  let b64 = String(dataUriOrBase64 || '').trim();
  if (!b64) throw new Error('Foto wajah wajib diambil lewat kamera.');
  if (b64.startsWith('data:')) {
    const commaIdx = b64.indexOf(',');
    if (commaIdx === -1) throw new Error('Format data URI foto tidak valid.');
    b64 = b64.slice(commaIdx + 1);
  }
  if (b64.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 1024) {
    throw new Error('Ukuran foto melebihi batas maksimal 5 MB.');
  }
  const buf = Buffer.from(b64, 'base64');
  const ext = scanImageBuffer(buf);
  return { buf, ext };
}

function saveSecurityCapture(buf, ext, prefix = 'mismatch') {
  try {
    ensureDirs();
    if (!fs.existsSync(SECURITY_CAPTURES_DIR)) {
      fs.mkdirSync(SECURITY_CAPTURES_DIR, { recursive: true, mode: 0o700 });
    }
    const safePrefix = String(prefix).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'capture';
    const filename = `${safePrefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
    const target = path.join(SECURITY_CAPTURES_DIR, filename);
    fs.writeFileSync(target, buf, { mode: 0o600 });
    // Pertahankan maksimal 60 foto tangkapan keamanan terbaru
    const files = fs.readdirSync(SECURITY_CAPTURES_DIR).sort();
    while (files.length > 60) {
      const oldest = files.shift();
      if (oldest) fs.rmSync(path.join(SECURITY_CAPTURES_DIR, oldest), { force: true });
    }
    return `/security-captures/${filename}`;
  } catch {
    return null;
  }
}

function loadSecurityAlerts() {
  ensureDirs();
  try {
    if (!fs.existsSync(ADMIN_SECURITY_ALERTS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(ADMIN_SECURITY_ALERTS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSecurityAlerts(list) {
  ensureDirs();
  const trimmed = (Array.isArray(list) ? list : []).slice(0, 150);
  const tmp = ADMIN_SECURITY_ALERTS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, ADMIN_SECURITY_ALERTS_FILE);
  safeChmod(ADMIN_SECURITY_ALERTS_FILE, 0o600);
  return trimmed;
}

function appendSecurityAlert(alert) {
  const list = loadSecurityAlerts();
  const entry = {
    id: `sec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    createdAt: new Date().toISOString(),
    date: getTodayWibISO(),
    read: false,
    ...alert,
  };
  list.unshift(entry);
  saveSecurityAlerts(list);
  return entry;
}

function findDuplicateFaceOwner(users, excludeSub, candidateDescriptor) {
  const engine = getFaceEngine();
  let bestMatch = null;
  for (const key of Object.keys(users)) {
    if (key === excludeSub || key.startsWith('__')) continue;
    const u = users[key];
    if (!u || typeof u !== 'object' || u.mergedInto || u.role === 'admin') continue;
    const otherSub = u.sub || key;
    if (otherSub === excludeSub) continue;
    const prof = loadFaceProfile(otherSub);
    if (!prof || !Array.isArray(prof.descriptors)) continue;
    const cmp = engine.compareDescriptorToProfile(
      candidateDescriptor,
      prof.descriptors,
      engine.DUPLICATE_FACE_THRESHOLD
    );
    if (cmp.matched && (!bestMatch || cmp.distance < bestMatch.distance)) {
      bestMatch = {
        sub: otherSub,
        name: u.name || u.email || otherSub,
        email: u.email || null,
        distance: cmp.distance,
        similarity: cmp.similarity,
      };
    }
  }
  return bestMatch;
}

function getUserFacePhotoUrl(req, sub) {
  const fp = loadFaceProfile(sub);
  if (!fp || !fp.refPhotoPath) return null;
  return req ? resolveImageUrlForClient(req, fp.refPhotoPath) : fp.refPhotoPath;
}

function buildAuthResponsePayload(sub, userObj, req) {
  const role = userObj.role || 'user';
  const facePhotoUrl = getUserFacePhotoUrl(req, sub);
  const publicUser = {
    sub,
    name: userObj.name || '',
    email: userObj.email || null,
    picture: userObj.picture || null,
    facePhotoUrl,
    username: userObj.username || null,
    role,
  };
  // Admin dan peserta yang SUDAH mendaftarkan wajah langsung masuk tanpa scan wajah ulang saat buka/login.
  // Pendaftaran wajah hanya wajib 1x saat pembuatan akun / pertama kali; selanjutnya verifikasi wajah
  // dilakukan untuk mengesahkan absensi saat berada di lokasi kantor (geofence).
  if (role === 'admin' || hasFaceEnrolled(sub)) {
    return {
      ok: true,
      requiresFaceVerification: false,
      faceEnrolled: role === 'admin' ? true : true,
      token: makeSessionToken(sub),
      user: publicUser,
    };
  }
  return {
    ok: true,
    requiresFaceVerification: true,
    faceMode: 'enroll',
    pendingToken: makeFacePendingToken(sub),
    user: publicUser,
  };
}

function userUploadsDir(sub) {
  return path.join(userDir(sub), 'uploads');
}

function ensureUserDirs(sub) {
  const dir = userDir(sub);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const up = userUploadsDir(sub);
  if (!fs.existsSync(up)) fs.mkdirSync(up, { recursive: true, mode: 0o700 });
}

function migrateLegacyDataIfNeeded(sub) {
  const users = loadUsers();
  if (users.__legacyMigratedFor) return false;
  ensureUserDirs(sub);
  const destDb = userDbFile(sub);
  if (fs.existsSync(DATA_FILE) && !fs.existsSync(destDb)) {
    fs.copyFileSync(DATA_FILE, destDb);
    safeChmod(destDb, 0o600);
  }
  if (fs.existsSync(UPLOADS_DIR)) {
    for (const f of fs.readdirSync(UPLOADS_DIR)) {
      const src = path.join(UPLOADS_DIR, f);
      if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(userUploadsDir(sub), f));
    }
  }
  users.__legacyMigratedFor = sub;
  saveUsers(users);
  return true;
}

// ============ VALIDASI & SCAN FILE UPLOAD (MAGIC BYTES) ============

function scanImageBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    throw new Error('File gambar tidak valid atau kosong.');
  }
  if (buf.length > MAX_UPLOAD_BYTES) {
    throw new Error('Ukuran file melebihi batas maksimal 5 MB.');
  }

  let detectedExt = null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    detectedExt = 'jpg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  else if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    detectedExt = 'png';
  }
  // WebP: RIFF....WEBP
  else if (
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    detectedExt = 'webp';
  }

  if (!detectedExt) {
    throw new Error('Hanya file gambar asli (JPG, PNG, WebP) yang diperbolehkan.');
  }

  // Scan konten untuk mendeteksi polyglot / sisipan script berbahaya
  const headText = buf.slice(0, Math.min(buf.length, 4096)).toString('latin1').toLowerCase();
  const forbiddenSignatures = ['<script', '<?php', '<!doctype html', '<html', '<svg', 'javascript:'];
  for (const sig of forbiddenSignatures) {
    if (headText.includes(sig)) {
      throw new Error('File terdeteksi mengandung konten berbahaya dan ditolak.');
    }
  }

  return detectedExt;
}

function saveBase64ToUploadFile(dataUriOrBase64, prefix = 'img', _mimeHint = 'image/jpeg', uploadsDir) {
  const targetDir = uploadsDir || UPLOADS_DIR;
  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });

  let base64 = String(dataUriOrBase64 || '');
  if (base64.startsWith('data:')) {
    const commaIdx = base64.indexOf(',');
    if (commaIdx === -1) throw new Error('Format data URI tidak valid.');
    base64 = base64.slice(commaIdx + 1);
  }

  // Estimasi cepat sebelum alokasi buffer agar tidak memakan RAM berlebihan
  if (base64.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 1024) {
    throw new Error('Ukuran file melebihi batas maksimal 5 MB.');
  }

  const buffer = Buffer.from(base64, 'base64');
  const verifiedExt = scanImageBuffer(buffer);

  const cleanPrefix = String(prefix).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  const filename = `${cleanPrefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${verifiedExt}`;
  const filePath = path.join(targetDir, filename);
  fs.writeFileSync(filePath, buffer, { mode: 0o640 });

  const baseName = uploadsDir && uploadsDir !== UPLOADS_DIR ? path.basename(path.dirname(uploadsDir)) : null;
  return baseName ? `/uploads/${baseName}/${filename}` : `/uploads/${filename}`;
}

function extractInlineImages(db, uploadsDir) {
  let changed = false;
  if (Array.isArray(db.reports)) {
    db.reports = db.reports.map((r) => {
      if (r && typeof r.image === 'string' && r.image.startsWith('data:image')) {
        try {
          const urlPath = saveBase64ToUploadFile(r.image, `laporan_${r.id || 'item'}`, 'image/jpeg', uploadsDir);
          changed = true;
          return { ...r, image: urlPath };
        } catch {
          return { ...r, image: null };
        }
      }
      return r;
    });
  }
  if (Array.isArray(db.draftPhotos)) {
    db.draftPhotos = db.draftPhotos.map((d) => {
      if (d && typeof d.uri === 'string' && d.uri.startsWith('data:image')) {
        try {
          const urlPath = saveBase64ToUploadFile(d.uri, `draft_${d.id || 'item'}`, 'image/jpeg', uploadsDir);
          changed = true;
          return { ...d, uri: urlPath };
        } catch {
          return d;
        }
      }
      return d;
    });
  }
  return changed;
}

function loadDbFor(sub) {
  const dbFile = sub ? userDbFile(sub) : DATA_FILE;
  try {
    ensureDirs();
    if (sub) ensureUserDirs(sub);
    if (!fs.existsSync(dbFile)) {
      fs.writeFileSync(dbFile, JSON.stringify(DEFAULT_DB, null, 2), { mode: 0o600 });
      return { ...DEFAULT_DB };
    }
    const parsed = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    const db = {
      rev: Number(parsed.rev) || 0,
      updatedAt: parsed.updatedAt || null,
      reports: Array.isArray(parsed.reports) ? parsed.reports : [],
      removedIds: Array.isArray(parsed.removedIds) ? parsed.removedIds : [],
      absensiEntries: Array.isArray(parsed.absensiEntries) ? parsed.absensiEntries : [],
      absensiProfile: parsed.absensiProfile && typeof parsed.absensiProfile === 'object' ? parsed.absensiProfile : {},
      absensiCustomStatuses: Array.isArray(parsed.absensiCustomStatuses) ? parsed.absensiCustomStatuses : [],
      draftPhotos: Array.isArray(parsed.draftPhotos) ? parsed.draftPhotos : [],
      quickTemplates: Array.isArray(parsed.quickTemplates) ? parsed.quickTemplates : [],
      profilUser: parsed.profilUser && typeof parsed.profilUser === 'object' ? parsed.profilUser : {},
    };
    if (extractInlineImages(db, sub ? userUploadsDir(sub) : UPLOADS_DIR)) {
      saveDbFor(sub, db);
    }
    return db;
  } catch {
    return { ...DEFAULT_DB };
  }
}

function saveDbFor(sub, db) {
  const dbFile = sub ? userDbFile(sub) : DATA_FILE;
  ensureDirs();
  if (sub) ensureUserDirs(sub);
  extractInlineImages(db, sub ? userUploadsDir(sub) : UPLOADS_DIR);
  // Simpan backup otomatis sebelum menimpa db.json agar data user tidak pernah hilang permanen
  try {
    if (fs.existsSync(dbFile)) {
      const prevContent = fs.readFileSync(dbFile);
      const prevFile = path.join(path.dirname(dbFile), 'db.prev.json');
      fs.writeFileSync(prevFile, prevContent, { mode: 0o600 });
      const backupDir = path.join(path.dirname(dbFile), 'backups');
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
      const dayKey = new Date().toISOString().slice(0, 10);
      const dailyFile = path.join(backupDir, `db-${dayKey}.json`);
      let shouldWriteDaily = !fs.existsSync(dailyFile);
      if (!shouldWriteDaily) {
        try {
          const prevJson = JSON.parse(prevContent.toString('utf8'));
          const dailyJson = JSON.parse(fs.readFileSync(dailyFile, 'utf8'));
          const prevScore =
            (Array.isArray(prevJson.absensiEntries) ? prevJson.absensiEntries.length : 0) +
            (Array.isArray(prevJson.reports) ? prevJson.reports.length : 0);
          const dailyScore =
            (Array.isArray(dailyJson.absensiEntries) ? dailyJson.absensiEntries.length : 0) +
            (Array.isArray(dailyJson.reports) ? dailyJson.reports.length : 0);
          if (prevScore > dailyScore) shouldWriteDaily = true;
        } catch {}
      }
      if (shouldWriteDaily) {
        fs.writeFileSync(dailyFile, prevContent, { mode: 0o600 });
      }
      // Pertahankan maksimal 14 snapshot harian terbaru
      const allBackups = fs
        .readdirSync(backupDir)
        .filter((f) => f.startsWith('db-') && f.endsWith('.json'))
        .sort();
      while (allBackups.length > 14) {
        const oldest = allBackups.shift();
        if (oldest) fs.rmSync(path.join(backupDir, oldest), { force: true });
      }
    }
  } catch {}
  const tmp = dbFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, dbFile);
  safeChmod(dbFile, 0o600);
}

function stripClientFaceVerificationFields(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const copy = { ...entry };
  delete copy.faceVerified;
  delete copy.faceVerifiedAt;
  delete copy.faceVerifiedTime;
  delete copy.faceVerifiedSimilarity;
  delete copy.faceVerifiedDistanceMeters;
  delete copy.faceVerifiedLocationName;
  delete copy.faceVerifiedLat;
  delete copy.faceVerifiedLng;
  return copy;
}

function pickServerFaceVerificationFields(entry) {
  if (!entry || typeof entry !== 'object' || !entry.faceVerified) return {};
  return {
    faceVerified: true,
    ...(entry.faceVerifiedAt ? { faceVerifiedAt: entry.faceVerifiedAt } : {}),
    ...(entry.faceVerifiedTime ? { faceVerifiedTime: entry.faceVerifiedTime } : {}),
    ...(typeof entry.faceVerifiedSimilarity === 'number'
      ? { faceVerifiedSimilarity: entry.faceVerifiedSimilarity }
      : {}),
    ...(typeof entry.faceVerifiedDistanceMeters === 'number'
      ? { faceVerifiedDistanceMeters: entry.faceVerifiedDistanceMeters }
      : {}),
    ...(entry.faceVerifiedLocationName ? { faceVerifiedLocationName: entry.faceVerifiedLocationName } : {}),
    ...(typeof entry.faceVerifiedLat === 'number' ? { faceVerifiedLat: entry.faceVerifiedLat } : {}),
    ...(typeof entry.faceVerifiedLng === 'number' ? { faceVerifiedLng: entry.faceVerifiedLng } : {}),
  };
}

function mergeAbsensiEntriesSafe(existingList, incomingList, deletedIds, options = {}) {
  const trustVerification = !!options.trustVerification;
  const delSet = new Set(Array.isArray(deletedIds) ? deletedIds.map((x) => String(x)) : []);
  const byKey = new Map();
  for (const e of Array.isArray(existingList) ? existingList : []) {
    if (!e || typeof e !== 'object') continue;
    if (e.id && delSet.has(String(e.id))) continue;
    const key = e.date ? `d:${String(e.date)}` : `id:${String(e.id || '')}`;
    if (key) byKey.set(key, e);
  }
  for (const rawInc of Array.isArray(incomingList) ? incomingList : []) {
    if (!rawInc || typeof rawInc !== 'object') continue;
    if (rawInc.id && delSet.has(String(rawInc.id))) continue;
    const key = rawInc.date ? `d:${String(rawInc.date)}` : `id:${String(rawInc.id || '')}`;
    if (!key) continue;
    const inc = trustVerification ? rawInc : stripClientFaceVerificationFields(rawInc);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, inc);
    } else {
      const incStatus = inc.status || 'masuk';
      const prevStatus = prev.status || 'masuk';
      const serverFaceMeta = trustVerification ? {} : pickServerFaceVerificationFields(prev);
      // Jika keduanya 'masuk', pertahankan jam kedatangan pertama (prev.jamRealtimeMasuk) & status verifikasi wajah server
      if (incStatus === 'masuk' && prevStatus === 'masuk') {
        byKey.set(key, {
          ...prev,
          ...inc,
          jamRealtimeMasuk: prev.jamRealtimeMasuk || inc.jamRealtimeMasuk || '',
          kegiatan: (inc.kegiatan && String(inc.kegiatan).trim()) ? inc.kegiatan : (prev.kegiatan || ''),
          keterangan: (inc.keterangan && String(inc.keterangan).trim()) ? inc.keterangan : (prev.keterangan || ''),
          ...serverFaceMeta,
        });
      } else if (incStatus === 'masuk') {
        byKey.set(key, { ...inc, ...serverFaceMeta });
      } else {
        // Status berubah menjadi non-masuk (sakit/izin/alpha/libur/sekolah) -> jangan bawa lencana faceVerified
        byKey.set(key, inc);
      }
    }
  }
  return Array.from(byKey.values())
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
    .slice(0, 1000);
}

const CLEARABLE_PROFILE_FIELDS = new Set(['tanggalMasuk']);

function mergeProfileSafe(existingProf, incomingProf) {
  const base = existingProf && typeof existingProf === 'object' ? { ...existingProf } : {};
  if (!incomingProf || typeof incomingProf !== 'object') return base;
  for (const [k, v] of Object.entries(incomingProf)) {
    if (typeof v === 'string') {
      if (v.trim() !== '' || CLEARABLE_PROFILE_FIELDS.has(k)) base[k] = v;
    } else if (v !== null && v !== undefined) {
      base[k] = v;
    }
  }
  return base;
}

function mergeState(current, incoming) {
  const incomingDeleted = [
    ...(Array.isArray(incoming.removedIds) ? incoming.removedIds : []),
    ...(Array.isArray(incoming.deletedIds) ? incoming.deletedIds : []),
    ...(Array.isArray(incoming.deletions) ? incoming.deletions.map((d) => (d && d.id ? d.id : d)) : []),
  ];
  const removedSet = new Set([
    ...(current.removedIds || []).map(String),
    ...incomingDeleted.map(String),
  ]);

  const byId = new Map();
  for (const r of current.reports || []) {
    if (!r || r.id === undefined) continue;
    const key = String(r.id);
    if (!removedSet.has(key)) byId.set(key, r);
  }
  const incomingReports = Array.isArray(incoming.reports)
    ? incoming.reports
    : Array.isArray(incoming.upserts)
      ? incoming.upserts
      : [];
  for (const r of incomingReports.slice(0, 500)) {
    if (!r || r.id === undefined) continue;
    const key = String(r.id);
    if (removedSet.has(key)) continue;
    byId.set(key, r);
  }

  const reports = Array.from(byId.values()).sort((a, b) => Number(b.id) - Number(a.id));
  const removedIds = Array.from(removedSet)
    .map((x) => (Number.isFinite(Number(x)) ? Number(x) : x));

  return {
    ...current,
    rev: (current.rev || 0) + 1,
    updatedAt: new Date().toISOString(),
    reports,
    removedIds,
  };
}

function sendJson(req, res, status, payload, extraHeaders = null) {
  if (!res || res.writableEnded || res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...getCorsHeaders(req),
    ...getSecurityHeaders(req),
    ...(extraHeaders || {}),
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, callback, maxBytes = MAX_BODY_SYNC_BYTES) {
  const chunks = [];
  let size = 0;
  let aborted = false;
  const safeInvoke = (err, data) => {
    try {
      Promise.resolve(callback(err, data)).catch(() => {});
    } catch {}
  };
  // Timeout 15 detik anti Slow-POST (R.U.D.Y.) agar socket tidak ditahan penyerang
  const bodyTimer = setTimeout(() => {
    if (aborted) return;
    aborted = true;
    safeInvoke(new Error('BODY_TIMEOUT'));
    req.destroy();
  }, 15000);
  const clearTimer = () => clearTimeout(bodyTimer);

  req.on('data', (c) => {
    if (aborted) return;
    size += c.length;
    if (size > maxBytes) {
      aborted = true;
      clearTimer();
      safeInvoke(new Error('PAYLOAD_TOO_LARGE'));
      req.destroy();
      return;
    }
    chunks.push(c);
  });
  req.on('end', () => {
    clearTimer();
    if (aborted) return;
    try {
      const raw = Buffer.concat(chunks).toString('utf8');
      const parsed = raw ? JSON.parse(raw) : {};
      const body = stripDangerousKeys(parsed);
      safeInvoke(null, body);
    } catch {
      safeInvoke(new Error('INVALID_JSON'));
    }
  });
  req.on('close', clearTimer);
  req.on('error', () => {
    clearTimer();
    if (!aborted) {
      aborted = true;
      safeInvoke(new Error('READ_ERROR'));
    }
  });
}

function resolveImageUrlForClient(req, imgPath) {
  if (!imgPath || typeof imgPath !== 'string') return imgPath;
  if (imgPath.startsWith('/uploads/') || imgPath.startsWith('/security-captures/')) {
    const proto = isHttpsRequest(req) ? 'https' : 'http';
    const host = req.headers.host || `localhost:${PORT}`;
    return `${proto}://${host}${imgPath}`;
  }
  return imgPath;
}

function formatDbForClient(req, db) {
  return {
    ...db,
    revision: db.rev || 0,
    deletions: (db.removedIds || []).map((id) => ({ id: String(id) })),
    reports: (db.reports || []).map((r) => ({
      ...r,
      image: resolveImageUrlForClient(req, r.image),
    })),
    draftPhotos: (db.draftPhotos || []).map((d) => ({
      ...d,
      uri: resolveImageUrlForClient(req, d.uri),
    })),
  };
}

function normalizeIncomingImageUrl(imgUrl) {
  if (!imgUrl || typeof imgUrl !== 'string') return imgUrl;
  const uploadsIdx = imgUrl.indexOf('/uploads/');
  if (uploadsIdx !== -1 && (imgUrl.startsWith('http://') || imgUrl.startsWith('https://'))) {
    return imgUrl.slice(uploadsIdx);
  }
  return imgUrl;
}

function normalizeRedirects(res) {
  const originalWriteHead = res.writeHead.bind(res);
  res.writeHead = function patchedWriteHead(statusCode, ...rest) {
    if (statusCode >= 300 && statusCode < 400) {
      const headers = rest.find((arg) => arg && typeof arg === 'object') || {};
      const locationKey = Object.keys(headers).find((k) => k.toLowerCase() === 'location');
      if (locationKey) {
        let location = headers[locationKey];
        if (typeof location === 'string' && /^http:\/\//i.test(location) && isHttpsRequest(res.req)) {
          headers[locationKey] = location.replace(/^http:\/\//i, 'https://');
        }
      }
    }
    return originalWriteHead(statusCode, ...rest);
  };
}

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.ttf', '.ico']);
const MAX_CACHED_STATIC_BYTES = 8 * 1024 * 1024;
const MAX_STATIC_CACHE_ITEMS = 60;
const staticAssetCache = new Map();

const ICON_FONTS_REL_DIR = path.join(
  'assets',
  'node_modules',
  '@expo',
  'vector-icons',
  'build',
  'vendor',
  'react-native-vector-icons',
  'Fonts'
);
const PRELOAD_FONT_FAMILIES = [
  { prefix: 'Ionicons.', family: 'ionicons' },
  { prefix: 'MaterialCommunityIcons.', family: 'material-community' },
];

function findPreloadIconFonts(baseDir) {
  const fontsDir = path.join(baseDir, ICON_FONTS_REL_DIR);
  if (!fs.existsSync(fontsDir)) return [];
  let files = [];
  try {
    files = fs.readdirSync(fontsDir);
  } catch {
    return [];
  }
  const found = [];
  for (const item of PRELOAD_FONT_FAMILIES) {
    const match = files.find((f) => f.startsWith(item.prefix) && f.endsWith('.ttf'));
    if (match) {
      const urlPath = '/' + path.join(ICON_FONTS_REL_DIR, match).split(path.sep).join('/');
      found.push({ family: item.family, href: urlPath });
    }
  }
  return found;
}

function buildEnhancedIndexHtml(resolvedHtmlPath, rawBuf) {
  try {
    const baseDir = path.dirname(resolvedHtmlPath);
    const fonts = findPreloadIconFonts(baseDir);
    if (!fonts.length) return rawBuf;
    const html = rawBuf.toString('utf8');
    if (html.includes('id="expo-generated-fonts"')) return rawBuf;
    const preloadTags = fonts
      .map((f) => `<link rel="preload" href="${f.href}" as="font" type="font/ttf" crossorigin />`)
      .join('\n');
    const fontFaceCss = fonts
      .map((f) => `@font-face{font-family:${JSON.stringify(f.family)};src:url(${JSON.stringify(f.href)});font-display:block}`)
      .join('');
    const inject = `${preloadTags}\n<style id="expo-generated-fonts">${fontFaceCss}</style>\n</head>`;
    const updated = html.replace('</head>', inject);
    return Buffer.from(updated, 'utf8');
  } catch {
    return rawBuf;
  }
}

function isHashedImmutableAsset(resolvedPath) {
  const normalized = resolvedPath.split(path.sep).join('/');
  if (normalized.includes('/_expo/static/')) return true;
  return /\.[a-f0-9]{8,}\.(js|mjs|css|ttf|woff|woff2|png|jpg|jpeg|webp|svg|ico)$/i.test(normalized);
}

function getCompressedStaticEntry(resolved, ext, stat) {
  const cacheKey = `${resolved}|${stat.mtimeMs}|${stat.size}`;
  const cached = staticAssetCache.get(cacheKey);
  if (cached) return cached;

  let raw = fs.readFileSync(resolved);
  if (ext === '.html' && path.basename(resolved) === 'index.html') {
    raw = buildEnhancedIndexHtml(resolved, raw);
  }
  const hash = crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
  const etag = `"${hash}"`;
  const br = zlib.brotliCompressSync(raw, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
  });
  const gz = zlib.gzipSync(raw, { level: 6 });

  if (staticAssetCache.size >= MAX_STATIC_CACHE_ITEMS) {
    const oldestKey = staticAssetCache.keys().next().value;
    if (oldestKey) staticAssetCache.delete(oldestKey);
  }
  const entry = { raw, br, gz, etag };
  staticAssetCache.set(cacheKey, entry);
  return entry;
}

function serveStaticFile(req, res, filePath, allowedExts = null) {
  try {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) return false;
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) return false;
    const ext = path.extname(resolved).toLowerCase();
    if (allowedExts && !allowedExts.has(ext)) return false;
    const contentType = MIME_TYPES[ext];
    if (!contentType) return false;

    const cacheControl =
      ext === '.html'
        ? 'no-cache'
        : isHashedImmutableAsset(resolved)
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=86400';

    const baseHeaders = {
      ...getCorsHeaders(req),
      ...getSecurityHeaders(req),
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
    };

    if (COMPRESSIBLE_EXTS.has(ext) && stat.size <= MAX_CACHED_STATIC_BYTES) {
      const entry = getCompressedStaticEntry(resolved, ext, stat);
      const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
      if (ifNoneMatch && (ifNoneMatch === entry.etag || ifNoneMatch === `W/${entry.etag}`)) {
        res.writeHead(304, {
          ...baseHeaders,
          ETag: entry.etag,
          Vary: 'Origin, Accept-Encoding',
        });
        res.end();
        return true;
      }

      const acceptEnc = String(req.headers['accept-encoding'] || '').toLowerCase();
      let payload = entry.raw;
      let encoding = null;
      if (acceptEnc.includes('br')) {
        payload = entry.br;
        encoding = 'br';
      } else if (acceptEnc.includes('gzip')) {
        payload = entry.gz;
        encoding = 'gzip';
      }

      const headers = {
        ...baseHeaders,
        ETag: entry.etag,
        Vary: 'Origin, Accept-Encoding',
        'Content-Length': payload.length,
        ...(encoding ? { 'Content-Encoding': encoding } : {}),
      };
      res.writeHead(200, headers);
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(payload);
      }
      return true;
    }

    const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
    const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
    if (ifNoneMatch && ifNoneMatch === etag) {
      res.writeHead(304, { ...baseHeaders, ETag: etag });
      res.end();
      return true;
    }
    res.writeHead(200, {
      ...baseHeaders,
      ETag: etag,
      'Content-Length': stat.size,
    });
    if (req.method === 'HEAD') {
      res.end();
    } else {
      fs.createReadStream(resolved).pipe(res);
    }
    return true;
  } catch {
    return false;
  }
}

const requestHandler = (req, res) => {
  try {
    // 1. Tolak cepat URL kelewat panjang & IP yang sedang terkena auto-ban sementara (hemat CPU)
    if (!req.url || req.url.length > MAX_URL_LENGTH) {
      return sendJson(req, res, 414, { error: 'URL terlalu panjang' });
    }
    const clientIp = getClientIp(req);
    const banSec = getTempBanRemainingSec(clientIp);
    if (banSec > 0) {
      return sendJson(
        req,
        res,
        429,
        { error: 'Terlalu banyak permintaan mencurigakan. Akses dibatasi sementara.' },
        { 'Retry-After': String(banSec) }
      );
    }

    // 2. Global Layer-7 Rate Limit per IP (300 req/menit — longgar untuk Wi-Fi kantor, menahan HTTP flood)
    if (!checkRateLimit(req, 'global', 300, 60 * 1000)) {
      const retry = getRateLimitRetryAfterSec(req, 'global', 60);
      return sendJson(
        req,
        res,
        429,
        { error: 'Terlalu banyak permintaan dari jaringan Anda. Coba lagi sebentar lagi.' },
        { 'Retry-After': String(retry) }
      );
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...getCorsHeaders(req),
        ...getSecurityHeaders(req),
      });
      return res.end();
    }

    normalizeRedirects(res);

    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      return sendJson(req, res, 400, { error: 'Permintaan URL tidak valid' });
    }

    const pathname = parsedUrl.pathname;
    const action = parsedUrl.searchParams.get('action');

    // Canonical redirect: www.pkljaya.my.id -> https://pkljaya.my.id (mencegah Google OAuth origin_mismatch)
    const reqHost = String(req.headers.host || '').split(':')[0].trim().toLowerCase();
    if ((req.method === 'GET' || req.method === 'HEAD') && reqHost === 'www.pkljaya.my.id') {
      const safePath = pathname.replace(/^\/+/, '/');
      const targetUrl = `https://pkljaya.my.id${safePath}${parsedUrl.search}`;
      res.writeHead(301, {
        Location: targetUrl,
        ...getSecurityHeaders(req),
      });
      return res.end();
    }

    // Blokir akses langsung ke file sensitif (.env, DB, secret, key, dll.)
    if (isBlockedSensitivePath(pathname)) {
      return sendJson(req, res, 403, { error: 'Akses ditolak' });
    }

    // Resolve user dari header token sesi (X-Auth-Token) & ikuti alias mergedInto ke akun kanonik
    const rawAuthSub = verifySessionToken(req.headers['x-auth-token'] || parsedUrl.searchParams.get('auth_token'));
    const allUsers = rawAuthSub ? loadUsers() : null;
    const resolvedSub = rawAuthSub && allUsers ? resolveCanonicalSub(allUsers, rawAuthSub) : null;
    const currentUser = resolvedSub && allUsers && allUsers[resolvedSub] && typeof allUsers[resolvedSub] === 'object'
      ? allUsers[resolvedSub]
      : null;
    const authSub = currentUser ? resolvedSub : null;

    // 0. Login dengan Google ID Token -> sesi per-user (otomatis satukan dengan akun Email/Password & pra-buat)
    if (req.method === 'POST' && (pathname === '/auth/google' || action === 'auth-google')) {
      if (!checkRateLimit(req, 'auth', 20)) {
        return sendJson(req, res, 429, { error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' });
      }
      return readJsonBody(req, async (err, body) => {
        if (err || !body || typeof body.idToken !== 'string' || !body.idToken.trim()) {
          return sendJson(req, res, 400, { error: 'Token login tidak valid' });
        }
        try {
          const info = await fetchGoogleTokenInfo(body.idToken.trim());
          const sub = sanitizeSub(info.sub);
          const emailVerified = info.email_verified === true || info.email_verified === 'true';
          if (!sub || !emailVerified || !info.email) {
            return sendJson(req, res, 401, { error: 'Verifikasi Google gagal' });
          }
          const users = loadUsers();
          const verifiedEmail = sanitizeText(info.email, 120).toLowerCase();
          if (!users[sub]) users[sub] = {};
          users[sub] = {
            ...users[sub],
            sub,
            name: sanitizeText(info.name || users[sub].name || verifiedEmail.split('@')[0], 80),
            email: verifiedEmail,
            picture: typeof info.picture === 'string' && info.picture.startsWith('https://') ? info.picture.slice(0, 500) : null,
            role: users[sub].role || 'user',
            provider: users[sub].passHash ? 'google+local' : 'google',
            lastLoginAt: new Date().toISOString(),
          };
          delete users[sub].mergedInto;
          unifyAccountsForGoogle(users, sub, verifiedEmail);
          saveUsers(users);
          migrateLegacyDataIfNeeded(sub);
          return sendJson(req, res, 200, buildAuthResponsePayload(sub, users[sub], req));
        } catch {
          return sendJson(req, res, 401, { error: 'Verifikasi Google gagal. Silakan coba lagi.' });
        }
      }, MAX_BODY_AUTH_BYTES);
    }

    // 0b. Daftar akun email + password (password di-hash scrypt + salt, role selalu 'user')
    if (req.method === 'POST' && (pathname === '/auth/register' || action === 'auth-register')) {
      if (!checkRateLimit(req, 'auth', 15)) {
        return sendJson(req, res, 429, { error: 'Terlalu banyak percobaan pendaftaran. Coba lagi nanti.' });
      }
      return readJsonBody(req, (err, body) => {
        if (err || !body) return sendJson(req, res, 400, { error: 'Data pendaftaran tidak valid' });
        const email = sanitizeText(body.email, 120).toLowerCase();
        const password = String(body.password || '');
        const name = sanitizeText(body.name || email.split('@')[0], 80);
        if (!isValidEmail(email)) return sendJson(req, res, 400, { error: 'Format email tidak valid' });
        if (password.length < 6 || password.length > 128) {
          return sendJson(req, res, 400, { error: 'Password harus antara 6 hingga 128 karakter' });
        }
        const users = loadUsers();
        const existingFound = findUserByEmail(users, email);
        if (existingFound && existingFound.user.provider !== 'admin_precreated') {
          const msg = !existingFound.user.passHash
            ? 'Email ini sudah terdaftar lewat Google. Silakan masuk menggunakan tombol "Login dengan Google".'
            : 'Email sudah terdaftar. Silakan masuk.';
          return sendJson(req, res, 409, { error: msg });
        }
        const sub = existingFound ? existingFound.key : 'u' + crypto.randomBytes(8).toString('hex');
        const salt = crypto.randomBytes(16).toString('hex');
        users[sub] = {
          ...(existingFound ? existingFound.user : {}),
          sub,
          name,
          email,
          role: 'user',
          provider: 'local',
          salt,
          passHash: hashPassword(password, salt),
          picture: null,
          createdAt: (existingFound && existingFound.user.createdAt) || new Date().toISOString(),
          lastLoginAt: new Date().toISOString(),
        };
        saveUsers(users);
        ensureUserDirs(sub);
        return sendJson(req, res, 200, buildAuthResponsePayload(sub, users[sub], req));
      }, MAX_BODY_AUTH_BYTES);
    }

    // 0c. Masuk dengan email/username + password
    if (req.method === 'POST' && (pathname === '/auth/login' || action === 'auth-login')) {
      if (!checkRateLimit(req, 'auth', 15)) {
        return sendJson(req, res, 429, { error: 'Terlalu banyak percobaan login. Tunggu 15 menit lalu coba lagi.' });
      }
      return readJsonBody(req, (err, body) => {
        if (err || !body) return sendJson(req, res, 400, { error: 'Data login tidak valid' });
        const login = sanitizeText(body.email || body.username, 120).toLowerCase();
        const password = String(body.password || '');
        if (!login || !password || password.length > 128) {
          return sendJson(req, res, 401, { error: 'Email/username atau password salah' });
        }
        const users = loadUsers();
        const found = findUserByLogin(users, login);
        if (!found || !found.user.passHash || !verifyPassword(password, found.user.salt, found.user.passHash)) {
          return sendJson(req, res, 401, {
            error: 'Email/username atau password salah. Jika akun terdaftar lewat Google, gunakan tombol "Login dengan Google".',
          });
        }
        const sub = found.user.sub;
        found.user.lastLoginAt = new Date().toISOString();
        users[found.key] = found.user;
        saveUsers(users);
        ensureUserDirs(sub);
        return sendJson(req, res, 200, buildAuthResponsePayload(sub, found.user, req));
      }, MAX_BODY_AUTH_BYTES);
    }

    // 0c2. Pendaftaran Wajah Pertama Kali (Anti-Titip Absen & Anti-Akun Ganda)
    if (req.method === 'POST' && pathname === '/auth/face/enroll') {
      if (!checkRateLimit(req, 'face_enroll', 10, 10 * 60 * 1000)) {
        const retry = getRateLimitRetryAfterSec(req, 'face_enroll', 60);
        return sendJson(
          req,
          res,
          429,
          { error: 'Terlalu banyak percobaan pendaftaran wajah. Tunggu beberapa menit lagi.' },
          { 'Retry-After': String(retry) }
        );
      }
      const pendingSubRaw = verifyFacePendingToken(req.headers['x-auth-token']);
      const users = loadUsers();
      const pendingSub = pendingSubRaw ? resolveCanonicalSub(users, pendingSubRaw) : null;
      const pendingUser = pendingSub && users[pendingSub] ? users[pendingSub] : null;
      if (!pendingSub || !pendingUser) {
        return sendJson(req, res, 401, { error: 'Sesi verifikasi wajah kedaluwarsa. Silakan login ulang.' });
      }
      if (hasFaceEnrolled(pendingSub)) {
        return sendJson(req, res, 409, {
          error: 'Wajah untuk akun ini sudah terdaftar. Silakan gunakan verifikasi wajah.',
        });
      }
      return readJsonBody(req, async (err, body) => {
        if (err || !body || typeof body.imageBase64 !== 'string') {
          return sendJson(req, res, 400, { error: 'Foto wajah dari kamera wajib dikirim.' });
        }
        try {
          const primary = decodeBase64ImageToBuffer(body.imageBase64);
          const engine = getFaceEngine();
          const extracted = await engine.extractSingleFaceDescriptor(primary.buf);
          if (!extracted.ok) {
            return sendJson(req, res, 400, { error: extracted.error, code: extracted.code });
          }

          const descriptorsToSave = [extracted.descriptor];

          // Kumpulkan frame tambahan (livenessBase64 / samples[]) agar pendaftaran Face ID
          // langsung menyimpan hingga 3 sudut/variasi wajah seperti Face ID HP
          const extraFrames = [];
          if (typeof body.livenessBase64 === 'string' && body.livenessBase64.trim()) {
            extraFrames.push(body.livenessBase64);
          }
          if (Array.isArray(body.samples)) {
            for (const s of body.samples) {
              if (typeof s === 'string' && s.trim() && extraFrames.length < 3) {
                extraFrames.push(s);
              }
            }
          }

          if (extraFrames.length > 0) {
            const lastBuf = decodeBase64ImageToBuffer(extraFrames[extraFrames.length - 1]).buf;
            const diffCheck = await engine.checkFramesNotIdentical(primary.buf, lastBuf);
            if (!diffCheck.ok) {
              return sendJson(req, res, 400, {
                error: 'Kamera terdeteksi diam/beku. Gerakkan sedikit kepala atau kedipkan mata lalu coba lagi.',
                code: 'STATIC_FRAME',
              });
            }
            for (const rawFrame of extraFrames) {
              if (descriptorsToSave.length >= 3) break;
              try {
                const fBuf = decodeBase64ImageToBuffer(rawFrame).buf;
                const extExtra = await engine.extractSingleFaceDescriptor(fBuf);
                if (!extExtra.ok) continue;
                const selfDist = engine.euclideanDistance(extracted.descriptor, extExtra.descriptor);
                if (selfDist > 0.54) {
                  return sendJson(req, res, 400, {
                    error: 'Wajah berubah selama pemindaian. Pastikan hanya Anda di depan kamera dan tetap menghadap kamera.',
                    code: 'LIVENESS_MISMATCH',
                  });
                }
                if (selfDist >= 0.08) {
                  descriptorsToSave.push(extExtra.descriptor);
                }
              } catch {}
            }
          }

          // Anti-Kecurangan: pastikan wajah ini belum terdaftar pada akun peserta lain!
          let dupOwner = null;
          for (const dVec of descriptorsToSave) {
            dupOwner = findDuplicateFaceOwner(users, pendingSub, dVec);
            if (dupOwner) break;
          }
          if (dupOwner) {
            const capturePath = saveSecurityCapture(primary.buf, primary.ext, 'dup_enroll');
            appendSecurityAlert({
              type: 'duplicate_face_enroll',
              sub: pendingSub,
              userName: pendingUser.name || pendingUser.email || pendingSub,
              userEmail: pendingUser.email || null,
              matchedOwnerSub: dupOwner.sub,
              matchedOwnerName: dupOwner.name,
              matchedOwnerEmail: dupOwner.email,
              similarity: dupOwner.similarity,
              distance: dupOwner.distance,
              ip: clientIp,
              capturePath,
              message: `Wajah yang dicoba didaftarkan pada akun ${pendingUser.name || pendingUser.email} cocok (${dupOwner.similarity}%) dengan akun lain milik ${dupOwner.name}.`,
            });
            return sendJson(req, res, 403, {
              error: `Pendaftaran ditolak! Wajah ini sudah terdaftar pada akun peserta lain (${dupOwner.name}). Setiap peserta hanya boleh memakai 1 akun miliknya sendiri.`,
              code: 'DUPLICATE_FACE',
            });
          }

          ensureUserDirs(pendingSub);
          const refPhotoPath = saveBase64ToUploadFile(
            body.imageBase64,
            'face_ref',
            'image/jpeg',
            userUploadsDir(pendingSub)
          );
          const nowIso = new Date().toISOString();
          saveFaceProfile(pendingSub, {
            enrolledAt: nowIso,
            updatedAt: nowIso,
            lastVerifiedAt: nowIso,
            model: 'face-api-resnet34-128d',
            score: extracted.score,
            anchorCount: descriptorsToSave.length,
            descriptors: descriptorsToSave,
            refPhotoPath,
          });
          pendingUser.faceEnrolledAt = nowIso;
          pendingUser.lastLoginAt = nowIso;
          users[pendingSub] = pendingUser;
          saveUsers(users);

          const facePhotoUrl = resolveImageUrlForClient(req, refPhotoPath);
          return sendJson(req, res, 200, {
            ok: true,
            faceEnrolled: true,
            facePhotoUrl,
            token: makeSessionToken(pendingSub),
            user: {
              sub: pendingSub,
              name: pendingUser.name,
              email: pendingUser.email || null,
              picture: pendingUser.picture || null,
              facePhotoUrl,
              username: pendingUser.username || null,
              role: pendingUser.role || 'user',
            },
          });
        } catch (e) {
          return sendJson(req, res, 400, {
            error: (e && e.message) || 'Gagal memproses pendaftaran wajah. Coba lagi.',
          });
        }
      }, MAX_BODY_FACE_BYTES);
    }

    // 0c3. Verifikasi Wajah Saat Login (Cegah Titip Absen di HP Teman)
    if (req.method === 'POST' && pathname === '/auth/face/verify') {
      if (!checkRateLimit(req, 'face_verify', 24, 10 * 60 * 1000)) {
        const retry = getRateLimitRetryAfterSec(req, 'face_verify', 60);
        return sendJson(
          req,
          res,
          429,
          { error: 'Terlalu banyak percobaan verifikasi wajah. Tunggu beberapa menit lalu coba lagi.' },
          { 'Retry-After': String(retry) }
        );
      }
      const pendingSubRaw = verifyFacePendingToken(req.headers['x-auth-token']);
      const users = loadUsers();
      const pendingSub = pendingSubRaw ? resolveCanonicalSub(users, pendingSubRaw) : null;
      const pendingUser = pendingSub && users[pendingSub] ? users[pendingSub] : null;
      if (!pendingSub || !pendingUser) {
        return sendJson(req, res, 401, { error: 'Sesi verifikasi wajah kedaluwarsa. Silakan login ulang.' });
      }
      const faceProfile = loadFaceProfile(pendingSub);
      if (!faceProfile) {
        return sendJson(req, res, 409, {
          error: 'Akun ini belum mendaftarkan wajah. Silakan daftar wajah terlebih dahulu.',
          code: 'NOT_ENROLLED',
        });
      }
      return readJsonBody(req, async (err, body) => {
        if (err || !body || typeof body.imageBase64 !== 'string') {
          return sendJson(req, res, 400, { error: 'Foto wajah dari kamera wajib dikirim.' });
        }
        try {
          const primary = decodeBase64ImageToBuffer(body.imageBase64);
          const engine = getFaceEngine();
          const extracted = await engine.extractSingleFaceDescriptor(primary.buf);
          if (!extracted.ok) {
            return sendJson(req, res, 400, { error: extracted.error, code: extracted.code });
          }

          if (typeof body.livenessBase64 === 'string' && body.livenessBase64.trim()) {
            const second = decodeBase64ImageToBuffer(body.livenessBase64);
            const diffCheck = await engine.checkFramesNotIdentical(primary.buf, second.buf);
            if (!diffCheck.ok) {
              return sendJson(req, res, 400, {
                error: 'Kamera terdeteksi diam/beku. Gerakkan sedikit wajah atau kedipkan mata lalu coba lagi.',
                code: 'STATIC_FRAME',
              });
            }
          }

          const cmp = engine.compareDescriptorToProfile(
            extracted.descriptor,
            faceProfile.descriptors,
            engine.FACE_MATCH_THRESHOLD
          );

          if (!cmp.matched) {
            if (!checkRateLimit(req, 'face_mismatch', 6, 10 * 60 * 1000)) {
              const retry = getRateLimitRetryAfterSec(req, 'face_mismatch', 60);
              return sendJson(
                req,
                res,
                429,
                {
                  error: 'Terlalu banyak percobaan wajah tidak cocok. Akses diblokir sementara selama 10 menit.',
                  code: 'FACE_MISMATCH_LOCKED',
                },
                { 'Retry-After': String(retry) }
              );
            }
            const capturePath = saveSecurityCapture(primary.buf, primary.ext, 'mismatch');
            appendSecurityAlert({
              type: 'face_mismatch',
              sub: pendingSub,
              userName: pendingUser.name || pendingUser.email || pendingSub,
              userEmail: pendingUser.email || null,
              similarity: cmp.similarity,
              distance: cmp.distance,
              ip: clientIp,
              capturePath,
              message: `Percobaan login ke akun ${pendingUser.name || pendingUser.email} ditolak — wajah tidak cocok (kemiripan ${cmp.similarity}%).`,
            });
            return sendJson(req, res, 403, {
              error: `Verifikasi wajah gagal! Wajah tidak cocok dengan pemilik akun (kemiripan ${cmp.similarity}%). Percobaan ini telah dicatat untuk Admin.`,
              code: 'FACE_MISMATCH',
              similarity: cmp.similarity,
            });
          }

          const nowIso = new Date().toISOString();
          const descriptors = Array.isArray(faceProfile.descriptors) ? [...faceProfile.descriptors] : [];
          // Pembelajaran adaptif terkunci ke jangkar asli (descriptors[0]) agar anti-drift:
          // Hanya simpan variasi baru (kacamata tipis/topi/cahaya) jika tetap dekat dengan jangkar awal (<= 0.48).
          const anchorCount = Math.max(1, Math.min(3, Number(faceProfile.anchorCount) || 1));
          const anchorDist = descriptors[0]
            ? engine.euclideanDistance(extracted.descriptor, descriptors[0])
            : cmp.distance;
          if (cmp.distance <= 0.48 && anchorDist <= 0.48 && cmp.distance >= 0.16) {
            if (descriptors.length < 5) {
              descriptors.push(extracted.descriptor);
            } else if (descriptors.length > anchorCount) {
              descriptors.splice(anchorCount, 1);
              descriptors.push(extracted.descriptor);
            }
          }
          saveFaceProfile(pendingSub, {
            ...faceProfile,
            descriptors,
            lastVerifiedAt: nowIso,
            updatedAt: nowIso,
          });
          pendingUser.lastLoginAt = nowIso;
          users[pendingSub] = pendingUser;
          saveUsers(users);

          return sendJson(req, res, 200, {
            ok: true,
            verified: true,
            similarity: cmp.similarity,
            token: makeSessionToken(pendingSub),
            user: {
              sub: pendingSub,
              name: pendingUser.name,
              email: pendingUser.email || null,
              picture: pendingUser.picture || null,
              facePhotoUrl: getUserFacePhotoUrl(req, pendingSub),
              username: pendingUser.username || null,
              role: pendingUser.role || 'user',
            },
          });
        } catch (e) {
          return sendJson(req, res, 400, {
            error: (e && e.message) || 'Gagal memproses verifikasi wajah. Coba lagi.',
          });
        }
      }, MAX_BODY_FACE_BYTES);
    }

    // 0c4. Status Face ID pengguna aktif (untuk layar Profil)
    if (req.method === 'GET' && pathname === '/auth/face/status') {
      if (!authSub || !currentUser) return sendJson(req, res, 401, { error: 'Silakan login terlebih dahulu' });
      const fp = loadFaceProfile(authSub);
      const facePhotoUrl = fp && fp.refPhotoPath ? resolveImageUrlForClient(req, fp.refPhotoPath) : null;
      return sendJson(req, res, 200, {
        ok: true,
        enrolled: !!fp,
        sampleCount: fp && Array.isArray(fp.descriptors) ? fp.descriptors.length : 0,
        enrolledAt: fp?.enrolledAt || null,
        lastVerifiedAt: fp?.lastVerifiedAt || null,
        facePhotoUrl,
      });
    }

    // 0c5. Tambah Tampilan Alternatif Face ID (mis. saat memakai kacamata, hijab, atau topi)
    // Tetap aman: wajib sesi aktif + tetap cek bukan wajah akun lain + tetap cocok dengan pemilik asli!
    if (req.method === 'POST' && pathname === '/auth/face/add-appearance') {
      if (!authSub || !currentUser) return sendJson(req, res, 401, { error: 'Silakan login terlebih dahulu' });
      if (!checkRateLimit(req, 'face_alt', 12, 10 * 60 * 1000)) {
        return sendJson(req, res, 429, { error: 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.' });
      }
      const existingProfile = loadFaceProfile(authSub);
      if (!existingProfile || !Array.isArray(existingProfile.descriptors) || existingProfile.descriptors.length === 0) {
        return sendJson(req, res, 409, {
          error: 'Face ID belum terdaftar. Silakan keluar dan masuk ulang untuk mendaftarkan wajah terlebih dahulu.',
          code: 'NOT_ENROLLED',
        });
      }
      return readJsonBody(req, async (err, body) => {
        if (err || !body || typeof body.imageBase64 !== 'string') {
          return sendJson(req, res, 400, { error: 'Foto wajah dari kamera wajib dikirim.' });
        }
        try {
          const primary = decodeBase64ImageToBuffer(body.imageBase64);
          const engine = getFaceEngine();
          const extracted = await engine.extractSingleFaceDescriptor(primary.buf);
          if (!extracted.ok) {
            return sendJson(req, res, 400, { error: extracted.error, code: extracted.code });
          }

          if (typeof body.livenessBase64 === 'string' && body.livenessBase64.trim()) {
            const second = decodeBase64ImageToBuffer(body.livenessBase64);
            const diffCheck = await engine.checkFramesNotIdentical(primary.buf, second.buf);
            if (!diffCheck.ok) {
              return sendJson(req, res, 400, {
                error: 'Kamera terdeteksi diam/beku. Gerakkan sedikit kepala atau kedipkan mata lalu coba lagi.',
                code: 'STATIC_FRAME',
              });
            }
          }

          // Anti-curang #1: Tidak boleh mendaftarkan wajah peserta lain sebagai tampilan alternatif!
          const users = loadUsers();
          const dupOwner = findDuplicateFaceOwner(users, authSub, extracted.descriptor);
          if (dupOwner) {
            const capturePath = saveSecurityCapture(primary.buf, primary.ext, 'alt_dup');
            appendSecurityAlert({
              type: 'duplicate_face_enroll',
              sub: authSub,
              userName: currentUser.name || currentUser.email || authSub,
              userEmail: currentUser.email || null,
              matchedOwnerSub: dupOwner.sub,
              matchedOwnerName: dupOwner.name,
              matchedOwnerEmail: dupOwner.email,
              similarity: dupOwner.similarity,
              distance: dupOwner.distance,
              ip: clientIp,
              capturePath,
              message: `Akun ${currentUser.name || currentUser.email} mencoba menambah tampilan alternatif menggunakan wajah akun lain milik ${dupOwner.name}.`,
            });
            return sendJson(req, res, 403, {
              error: `Ditolak! Wajah ini terdaftar pada akun lain (${dupOwner.name}).`,
              code: 'DUPLICATE_FACE',
            });
          }

          // Anti-curang #2 (Anchor Lock): SELALU bandingkan dengan jangkar wajah asli pendaftaran awal
          // (bukan hasil tampilan alternatif sebelumnya) agar tidak mungkin disusupi wajah teman lewat template drift!
          const anchorCount = Math.max(1, Math.min(3, Number(existingProfile.anchorCount) || 1));
          const anchorOnly = existingProfile.descriptors.slice(0, anchorCount);
          const cmp = engine.compareDescriptorToProfile(
            extracted.descriptor,
            anchorOnly,
            engine.ALTERNATE_APPEARANCE_THRESHOLD
          );
          if (!cmp.matched) {
            const capturePath = saveSecurityCapture(primary.buf, primary.ext, 'alt_mismatch');
            appendSecurityAlert({
              type: 'face_mismatch',
              sub: authSub,
              userName: currentUser.name || currentUser.email || authSub,
              userEmail: currentUser.email || null,
              similarity: cmp.similarity,
              distance: cmp.distance,
              ip: clientIp,
              capturePath,
              message: `Percobaan tambah tampilan alternatif di akun ${currentUser.name || currentUser.email} ditolak — wajah berbeda jauh (kemiripan ${cmp.similarity}%).`,
            });
            return sendJson(req, res, 403, {
              error: `Wajah tidak cocok dengan pemilik akun (kemiripan ${cmp.similarity}%). Hanya pemilik asli yang dapat menambah variasi kacamata/atribut.`,
              code: 'FACE_MISMATCH',
              similarity: cmp.similarity,
            });
          }

          const descriptors = [...existingProfile.descriptors];
          if (descriptors.length < 6) {
            descriptors.push(extracted.descriptor);
          } else if (descriptors.length > anchorCount) {
            descriptors.splice(anchorCount, 1);
            descriptors.push(extracted.descriptor);
          }
          const nowIso = new Date().toISOString();
          saveFaceProfile(authSub, {
            ...existingProfile,
            descriptors,
            updatedAt: nowIso,
          });
          return sendJson(req, res, 200, {
            ok: true,
            sampleCount: descriptors.length,
            similarity: cmp.similarity,
          });
        } catch (e) {
          return sendJson(req, res, 400, {
            error: (e && e.message) || 'Gagal menambah tampilan alternatif Face ID.',
          });
        }
      }, MAX_BODY_FACE_BYTES);
    }

    // 0c6. Pendaftaran wajah 1x untuk akun lama yang sudah login namun belum punya profil wajah
    if (req.method === 'POST' && pathname === '/auth/face/enroll-session') {
      if (!authSub || !currentUser) return sendJson(req, res, 401, { error: 'Silakan login terlebih dahulu' });
      if (!checkRateLimit(req, 'face_enroll', 12, 10 * 60 * 1000)) {
        return sendJson(req, res, 429, { error: 'Terlalu banyak percobaan pendaftaran wajah. Coba lagi nanti.' });
      }
      if (hasFaceEnrolled(authSub)) {
        return sendJson(req, res, 200, { ok: true, alreadyEnrolled: true });
      }
      return readJsonBody(req, async (err, body) => {
        if (err || !body || typeof body.imageBase64 !== 'string') {
          return sendJson(req, res, 400, { error: 'Foto wajah dari kamera wajib dikirim.' });
        }
        try {
          const primary = decodeBase64ImageToBuffer(body.imageBase64);
          const engine = getFaceEngine();
          const extracted = await engine.extractSingleFaceDescriptor(primary.buf);
          if (!extracted.ok) {
            return sendJson(req, res, 400, { error: extracted.error, code: extracted.code });
          }

          const descriptorsToSave = [extracted.descriptor];
          const extraFrames = [];
          if (typeof body.livenessBase64 === 'string' && body.livenessBase64.trim()) {
            extraFrames.push(body.livenessBase64);
          }
          if (Array.isArray(body.samples)) {
            for (const s of body.samples) {
              if (typeof s === 'string' && s.trim() && extraFrames.length < 3) extraFrames.push(s);
            }
          }
          if (extraFrames.length > 0) {
            const lastBuf = decodeBase64ImageToBuffer(extraFrames[extraFrames.length - 1]).buf;
            const diffCheck = await engine.checkFramesNotIdentical(primary.buf, lastBuf);
            if (!diffCheck.ok) {
              return sendJson(req, res, 400, {
                error: 'Kamera terdeteksi diam/beku. Gerakkan sedikit kepala atau kedipkan mata lalu coba lagi.',
                code: 'STATIC_FRAME',
              });
            }
            for (const rawFrame of extraFrames) {
              if (descriptorsToSave.length >= 3) break;
              try {
                const fBuf = decodeBase64ImageToBuffer(rawFrame).buf;
                const extExtra = await engine.extractSingleFaceDescriptor(fBuf);
                if (!extExtra.ok) continue;
                const selfDist = engine.euclideanDistance(extracted.descriptor, extExtra.descriptor);
                if (selfDist > 0.54) {
                  return sendJson(req, res, 400, {
                    error: 'Wajah berubah selama pemindaian. Pastikan hanya Anda di depan kamera.',
                    code: 'LIVENESS_MISMATCH',
                  });
                }
                if (selfDist >= 0.08) descriptorsToSave.push(extExtra.descriptor);
              } catch {}
            }
          }

          const users = loadUsers();
          let dupOwner = null;
          for (const dVec of descriptorsToSave) {
            dupOwner = findDuplicateFaceOwner(users, authSub, dVec);
            if (dupOwner) break;
          }
          if (dupOwner) {
            const capturePath = saveSecurityCapture(primary.buf, primary.ext, 'dup_enroll');
            appendSecurityAlert({
              type: 'duplicate_face_enroll',
              sub: authSub,
              userName: currentUser.name || currentUser.email || authSub,
              userEmail: currentUser.email || null,
              matchedOwnerSub: dupOwner.sub,
              matchedOwnerName: dupOwner.name,
              matchedOwnerEmail: dupOwner.email,
              similarity: dupOwner.similarity,
              distance: dupOwner.distance,
              ip: clientIp,
              capturePath,
              message: `Wajah yang dicoba didaftarkan pada akun ${currentUser.name || currentUser.email} cocok (${dupOwner.similarity}%) dengan akun lain milik ${dupOwner.name}.`,
            });
            return sendJson(req, res, 403, {
              error: `Pendaftaran ditolak! Wajah ini sudah terdaftar pada akun peserta lain (${dupOwner.name}).`,
              code: 'DUPLICATE_FACE',
            });
          }

          ensureUserDirs(authSub);
          const refPhotoPath = saveBase64ToUploadFile(
            body.imageBase64,
            'face_ref',
            'image/jpeg',
            userUploadsDir(authSub)
          );
          const nowIso = new Date().toISOString();
          saveFaceProfile(authSub, {
            enrolledAt: nowIso,
            updatedAt: nowIso,
            lastVerifiedAt: nowIso,
            model: 'face-api-resnet34-128d',
            score: extracted.score,
            anchorCount: descriptorsToSave.length,
            descriptors: descriptorsToSave,
            refPhotoPath,
          });
          if (users[authSub]) {
            users[authSub].faceEnrolledAt = nowIso;
            saveUsers(users);
          }
          return sendJson(req, res, 200, {
            ok: true,
            faceEnrolled: true,
            sampleCount: descriptorsToSave.length,
            facePhotoUrl: resolveImageUrlForClient(req, refPhotoPath),
          });
        } catch (e) {
          return sendJson(req, res, 400, {
            error: (e && e.message) || 'Gagal mendaftarkan wajah.',
          });
        }
      }, MAX_BODY_FACE_BYTES);
    }

    // 0c7. Verifikasi Wajah + Tanggal WIB + Lokasi Geofence Kantor untuk Mengesahkan Absensi Hari Ini
    // - Memvalidasi tanggal hari ini (WIB, bukan Sabtu/Minggu)
    // - Memvalidasi GPS berada di dalam radius geofence kantor
    // - Memvalidasi wajah cocok dengan pemilik akun
    // - PENTING: Jam realtime masuk (jamRealtimeMasuk) tetap memakai waktu kedatangan pertama
    //   (dari auto-detect geofence saat tiba, atau verifikasi pertama hari itu).
    //   Verifikasi lanjutan/kedua TIDAK pernah mengubah jam realtime awal!
    if (req.method === 'POST' && pathname === '/attendance/verify-face') {
      if (!authSub || !currentUser) return sendJson(req, res, 401, { error: 'Silakan login terlebih dahulu' });
      if (!checkRateLimit(req, 'att_face_verify', 24, 10 * 60 * 1000)) {
        const retry = getRateLimitRetryAfterSec(req, 'att_face_verify', 60);
        return sendJson(
          req,
          res,
          429,
          { error: 'Terlalu banyak percobaan verifikasi absensi. Tunggu sebentar lalu coba lagi.' },
          { 'Retry-After': String(retry) }
        );
      }

      const todayWib = getTodayWibISO();
      if (isWeekendWibISO(todayWib)) {
        return sendJson(req, res, 400, {
          error: 'Hari Sabtu & Minggu otomatis libur, tidak perlu verifikasi absensi.',
          code: 'WEEKEND_HOLIDAY',
        });
      }

      const faceProfile = loadFaceProfile(authSub);
      if (!faceProfile || !Array.isArray(faceProfile.descriptors) || faceProfile.descriptors.length === 0) {
        return sendJson(req, res, 409, {
          error: 'Wajah Anda belum terdaftar. Daftarkan wajah terlebih dahulu (cukup 1 kali).',
          code: 'NOT_ENROLLED',
        });
      }

      const settings = loadSettings();
      const zones = getConfiguredGeofences(settings);
      if (zones.length === 0) {
        return sendJson(req, res, 400, {
          error: 'Titik lokasi geofence magang belum diatur oleh Admin.',
          code: 'NO_GEOFENCE_CONFIG',
        });
      }

      return readJsonBody(req, async (err, body) => {
        if (err || !body || typeof body.imageBase64 !== 'string') {
          return sendJson(req, res, 400, { error: 'Foto wajah dari kamera wajib dikirim.' });
        }

        // 1. Validasi tanggal perangkat terhadap tanggal server WIB
        if (typeof body.clientDate === 'string' && body.clientDate.trim()) {
          const cleanClientDate = body.clientDate.trim().slice(0, 10);
          if (cleanClientDate !== todayWib) {
            return sendJson(req, res, 400, {
              error: `Tanggal perangkat (${cleanClientDate}) tidak sesuai dengan tanggal hari ini (${todayWib}). Pastikan jam & tanggal HP otomatis.`,
              code: 'DATE_MISMATCH',
              serverDate: todayWib,
            });
          }
        }

        // 2. Validasi GPS berada dalam salah satu radius geofence (kantor, terminal, dll.)
        const userLat = Number(body.latitude);
        const userLng = Number(body.longitude);
        const userAcc = Number(body.accuracy);
        if (!Number.isFinite(userLat) || !Number.isFinite(userLng)) {
          return sendJson(req, res, 400, {
            error: 'Lokasi GPS tidak terdeteksi. Aktifkan GPS dan izinkan lokasi untuk verifikasi absensi.',
            code: 'LOCATION_REQUIRED',
          });
        }
        const geoMatch = findMatchingGeofenceServer(userLat, userLng, userAcc, zones);
        if (!geoMatch.inside || !geoMatch.matchedZone) {
          const near = geoMatch.nearestZone;
          const nearLabel = near ? `${near.name} (jarak ${geoMatch.nearestDistanceMeters}m, batas ${near.radius}m)` : `jarak ${geoMatch.distanceMeters}m`;
          return sendJson(req, res, 403, {
            error: `Anda berada di luar semua area lokasi magang — terdekat: ${nearLabel}. Verifikasi wajah hanya dapat dilakukan saat berada di area kantor/terminal.`,
            code: 'OUTSIDE_GEOFENCE',
            distanceMeters: geoMatch.nearestDistanceMeters,
            radius: near ? near.radius : undefined,
            nearestLocationName: near ? near.name : undefined,
          });
        }
        const matchedZone = geoMatch.matchedZone;
        const distMeters = geoMatch.distanceMeters;

        // 3. Validasi wajah 128D pemilik akun
        try {
          const primary = decodeBase64ImageToBuffer(body.imageBase64);
          const engine = getFaceEngine();
          const extracted = await engine.extractSingleFaceDescriptor(primary.buf);
          if (!extracted.ok) {
            return sendJson(req, res, 400, { error: extracted.error, code: extracted.code });
          }

          if (typeof body.livenessBase64 === 'string' && body.livenessBase64.trim()) {
            const second = decodeBase64ImageToBuffer(body.livenessBase64);
            const diffCheck = await engine.checkFramesNotIdentical(primary.buf, second.buf);
            if (!diffCheck.ok) {
              return sendJson(req, res, 400, {
                error: 'Kamera terdeteksi diam/beku. Gerakkan sedikit wajah atau kedipkan mata lalu coba lagi.',
                code: 'STATIC_FRAME',
              });
            }
          }

          const cmp = engine.compareDescriptorToProfile(
            extracted.descriptor,
            faceProfile.descriptors,
            engine.FACE_MATCH_THRESHOLD
          );
          if (!cmp.matched) {
            if (!checkRateLimit(req, 'face_mismatch', 6, 10 * 60 * 1000)) {
              const retry = getRateLimitRetryAfterSec(req, 'face_mismatch', 60);
              return sendJson(
                req,
                res,
                429,
                {
                  error: 'Terlalu banyak percobaan wajah tidak cocok. Tunggu 10 menit lalu coba lagi.',
                  code: 'FACE_MISMATCH_LOCKED',
                },
                { 'Retry-After': String(retry) }
              );
            }
            const capturePath = saveSecurityCapture(primary.buf, primary.ext, 'att_mismatch');
            appendSecurityAlert({
              type: 'attendance_face_mismatch',
              sub: authSub,
              userName: currentUser.name || currentUser.email || authSub,
              userEmail: currentUser.email || null,
              similarity: cmp.similarity,
              distance: cmp.distance,
              distanceMeters: distMeters,
              ip: clientIp,
              capturePath,
              message: `Verifikasi wajah absensi tanggal ${todayWib} pada akun ${currentUser.name || currentUser.email} ditolak — wajah tidak cocok (kemiripan ${cmp.similarity}%, jarak ${distMeters}m dari kantor).`,
            });
            return sendJson(req, res, 403, {
              error: `Verifikasi wajah gagal! Wajah tidak cocok dengan pemilik akun (kemiripan ${cmp.similarity}%). Percobaan ini telah dicatat untuk Admin.`,
              code: 'FACE_MISMATCH',
              similarity: cmp.similarity,
            });
          }

          // Pembelajaran adaptif terkunci jangkar agar makin cepat & tahan kacamata/cahaya
          const nowIso = new Date().toISOString();
          const nowHHMM = getCurrentWibHHMM();
          const descriptors = Array.isArray(faceProfile.descriptors) ? [...faceProfile.descriptors] : [];
          const anchorCount = Math.max(1, Math.min(3, Number(faceProfile.anchorCount) || 1));
          const anchorDist = descriptors[0]
            ? engine.euclideanDistance(extracted.descriptor, descriptors[0])
            : cmp.distance;
          if (cmp.distance <= 0.48 && anchorDist <= 0.48 && cmp.distance >= 0.16) {
            if (descriptors.length < 5) {
              descriptors.push(extracted.descriptor);
            } else if (descriptors.length > anchorCount) {
              descriptors.splice(anchorCount, 1);
              descriptors.push(extracted.descriptor);
            }
          }
          saveFaceProfile(authSub, {
            ...faceProfile,
            descriptors,
            lastVerifiedAt: nowIso,
            updatedAt: nowIso,
          });

          // 4. Catat / sahkan absensi hari ini dengan mempertahankan waktu kedatangan awal (verifikasi pertama saja!)
          const db = loadDbFor(authSub);
          const list = Array.isArray(db.absensiEntries) ? [...db.absensiEntries] : [];
          const existingIdx = list.findIndex((e) => e && e.date === todayWib);
          const existing = existingIdx >= 0 ? list[existingIdx] : null;
          const staticTimes = getStaticTimesForDateServer(todayWib);

          // Jika hari ini sudah pernah diverifikasi wajah sebelumnya:
          // JANGAN ubah jamRealtimeMasuk ataupun jam verifikasi pertama!
          if (existing && existing.faceVerified) {
            return sendJson(req, res, 200, {
              ok: true,
              alreadyVerified: true,
              keptArrivalTime: true,
              date: todayWib,
              similarity: cmp.similarity,
              distanceMeters: distMeters,
              locationName: existing.faceVerifiedLocationName || matchedZone.name,
              entry: existing,
              absensiEntries: list,
            });
          }

          const hadArrivalTime = !!(
            existing &&
            typeof existing.jamRealtimeMasuk === 'string' &&
            existing.jamRealtimeMasuk.trim() !== ''
          );
          const preservedRealtime = hadArrivalTime ? existing.jamRealtimeMasuk.trim() : nowHHMM;

          const updatedEntry = existing
            ? {
                ...existing,
                status: existing.status && existing.status !== 'masuk' ? existing.status : 'masuk',
                jamStatikMasuk: existing.jamStatikMasuk || staticTimes.masuk,
                jamKeluar: existing.jamKeluar || staticTimes.keluar,
                jamRealtimeMasuk: preservedRealtime,
                faceVerified: true,
                faceVerifiedAt: nowIso,
                faceVerifiedTime: nowHHMM,
                faceVerifiedSimilarity: cmp.similarity,
                faceVerifiedDistanceMeters: distMeters,
                faceVerifiedLocationName: matchedZone.name,
                faceVerifiedLat: Number(userLat.toFixed(6)),
                faceVerifiedLng: Number(userLng.toFixed(6)),
              }
            : {
                id: `${Date.now()}_${todayWib}`,
                date: todayWib,
                status: 'masuk',
                jamStatikMasuk: staticTimes.masuk,
                jamRealtimeMasuk: preservedRealtime,
                jamKeluar: staticTimes.keluar,
                kegiatan: '',
                keterangan: '',
                faceVerified: true,
                faceVerifiedAt: nowIso,
                faceVerifiedTime: nowHHMM,
                faceVerifiedSimilarity: cmp.similarity,
                faceVerifiedDistanceMeters: distMeters,
                faceVerifiedLocationName: matchedZone.name,
                faceVerifiedLat: Number(userLat.toFixed(6)),
                faceVerifiedLng: Number(userLng.toFixed(6)),
              };

          if (existingIdx >= 0) {
            list[existingIdx] = updatedEntry;
          } else {
            list.unshift(updatedEntry);
          }
          db.absensiEntries = list.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
          db.rev = (db.rev || 0) + 1;
          db.updatedAt = nowIso;
          saveDbFor(authSub, db);

          return sendJson(req, res, 200, {
            ok: true,
            alreadyVerified: false,
            keptArrivalTime: hadArrivalTime,
            date: todayWib,
            similarity: cmp.similarity,
            distanceMeters: distMeters,
            locationName: matchedZone.name,
            entry: updatedEntry,
            absensiEntries: db.absensiEntries,
          });
        } catch (e) {
          return sendJson(req, res, 400, {
            error: (e && e.message) || 'Gagal memproses verifikasi wajah absensi.',
          });
        }
      }, MAX_BODY_FACE_BYTES);
    }

    // 0d. Ganti password aman (wajib sesi valid + verifikasi password lama)
    if (req.method === 'POST' && pathname === '/auth/change-password') {
      if (!authSub || !currentUser) return sendJson(req, res, 401, { error: 'Silakan login terlebih dahulu' });
      if (!checkRateLimit(req, 'pwd', 10)) {
        return sendJson(req, res, 429, { error: 'Terlalu banyak percobaan ganti password. Coba lagi nanti.' });
      }
      return readJsonBody(req, (err, body) => {
        if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
        const currentPassword = String(body.currentPassword || '');
        const newPassword = String(body.newPassword || '');
        if (newPassword.length < 6 || newPassword.length > 128) {
          return sendJson(req, res, 400, { error: 'Password baru harus 6 hingga 128 karakter' });
        }
        const users = loadUsers();
        const target = users[authSub];
        if (!target || !target.passHash || !verifyPassword(currentPassword, target.salt, target.passHash)) {
          return sendJson(req, res, 401, { error: 'Password saat ini tidak sesuai' });
        }
        const newSalt = crypto.randomBytes(16).toString('hex');
        target.salt = newSalt;
        target.passHash = hashPassword(newPassword, newSalt);
        target.passwordUpdatedAt = new Date().toISOString();
        users[authSub] = target;
        saveUsers(users);
        return sendJson(req, res, 200, { ok: true, token: makeSessionToken(authSub) });
      }, MAX_BODY_AUTH_BYTES);
    }

    // Endpoint data wajib login (server-side auth check ketat, termasuk POST /)
    const protectedActions = ['status', 'getAll', 'app-data', 'push', 'upload-photo'];
    const protectedPaths = ['/status', '/sync', '/app-data', '/upload-photo', '/download-backup', '/settings'];
    const isProtected =
      protectedPaths.includes(pathname) ||
      (action && protectedActions.includes(action)) ||
      (req.method === 'POST' && pathname === '/');
    if (isProtected && !authSub) {
      return sendJson(req, res, 401, { error: 'Silakan login terlebih dahulu' });
    }

    // Rate limit khusus endpoint API/Sync/Admin (maks 120 req/menit per IP)
    if ((isProtected || pathname.startsWith('/admin')) && !checkRateLimit(req, 'api', 120, 60 * 1000)) {
      const retry = getRateLimitRetryAfterSec(req, 'api', 30);
      return sendJson(
        req,
        res,
        429,
        { error: 'Permintaan API terlalu cepat. Tunggu beberapa detik lalu coba lagi.' },
        { 'Retry-After': String(retry) }
      );
    }

    // ===== Endpoint Admin (role diverifikasi ketat dari database server) =====
    const isAdmin = !!(currentUser && currentUser.role === 'admin');

    if (pathname.startsWith('/admin')) {
      if (!authSub) return sendJson(req, res, 401, { error: 'Silakan login terlebih dahulu' });
      if (!isAdmin) return sendJson(req, res, 403, { error: 'Akses admin diperlukan' });

      if (req.method === 'GET' && pathname === '/admin/notifications') {
        const users = loadUsers();
        const summary = collectLateNotifications(users);
        return sendJson(req, res, 200, { ok: true, ...summary });
      }

      if (req.method === 'POST' && pathname === '/admin/notifications/read') {
        return readJsonBody(req, (err, body) => {
          if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
          const users = loadUsers();
          const state = loadAdminNotifState();
          const nextSet = new Set(state.readIds);
          if (body.all === true) {
            const summary = collectLateNotifications(users);
            for (const item of summary.notifications) {
              nextSet.add(item.id);
            }
          } else if (Array.isArray(body.ids)) {
            for (const id of body.ids) {
              const cleanId = sanitizeText(id, 120);
              if (cleanId) nextSet.add(cleanId);
            }
          } else if (typeof body.id === 'string' && body.id.trim()) {
            nextSet.add(sanitizeText(body.id, 120));
          }
          saveAdminNotifState({ readIds: Array.from(nextSet) });
          const updated = collectLateNotifications(users);
          return sendJson(req, res, 200, { ok: true, ...updated });
        }, MAX_BODY_AUTH_BYTES);
      }

      if (req.method === 'GET' && pathname === '/admin/security-alerts') {
        const list = loadSecurityAlerts().map((a) => ({
          ...a,
          captureUrl: a.capturePath ? resolveImageUrlForClient(req, a.capturePath) : null,
        }));
        const unreadCount = list.filter((a) => !a.read).length;
        return sendJson(req, res, 200, { ok: true, unreadCount, alerts: list });
      }

      if (req.method === 'POST' && pathname === '/admin/security-alerts/read') {
        return readJsonBody(req, (err, body) => {
          if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
          const list = loadSecurityAlerts();
          for (const item of list) {
            if (body.all === true || (typeof body.id === 'string' && item.id === body.id)) {
              item.read = true;
            }
          }
          saveSecurityAlerts(list);
          const formatted = list.map((a) => ({
            ...a,
            captureUrl: a.capturePath ? resolveImageUrlForClient(req, a.capturePath) : null,
          }));
          return sendJson(req, res, 200, {
            ok: true,
            unreadCount: formatted.filter((a) => !a.read).length,
            alerts: formatted,
          });
        }, MAX_BODY_AUTH_BYTES);
      }

      if (req.method === 'POST' && pathname === '/admin/reset-face') {
        return readJsonBody(req, (err, body) => {
          if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
          const rawSub = sanitizeSub(body.sub);
          if (!rawSub) return sendJson(req, res, 400, { error: 'Sub user wajib diisi' });
          const users = loadUsers();
          const canonicalSub = resolveCanonicalSub(users, rawSub);
          if (!canonicalSub || !users[canonicalSub]) {
            return sendJson(req, res, 404, { error: 'User tidak ditemukan' });
          }
          deleteFaceProfile(canonicalSub);
          delete users[canonicalSub].faceEnrolledAt;
          saveUsers(users);
          return sendJson(req, res, 200, { ok: true, sub: canonicalSub, faceEnrolled: false });
        }, MAX_BODY_AUTH_BYTES);
      }

      if (req.method === 'GET' && pathname === '/admin/users') {
        const users = loadUsers();
        const list = Object.keys(users)
          .filter((k) => !k.startsWith('__') && users[k] && typeof users[k] === 'object' && !users[k].mergedInto)
          .map((k) => {
            const u = users[k];
            const targetSub = u.sub || k;
            let db = null;
            try {
              db = loadDbFor(targetSub);
            } catch {}
            const faceProf = loadFaceProfile(targetSub);
            return {
              sub: targetSub,
              name: u.name || '',
              email: u.email || null,
              username: u.username || null,
              role: u.role || 'user',
              provider: u.provider || 'google',
              lastLoginAt: u.lastLoginAt || null,
              attendanceCount: Array.isArray(db && db.absensiEntries) ? db.absensiEntries.length : 0,
              reportCount: Array.isArray(db && db.reports) ? db.reports.length : 0,
              faceEnrolled: !!faceProf,
              faceEnrolledAt: (faceProf && faceProf.enrolledAt) || null,
              facePhotoUrl: faceProf && faceProf.refPhotoPath ? resolveImageUrlForClient(req, faceProf.refPhotoPath) : null,
            };
          })
          .sort((a, b) => String(a.name).localeCompare(String(b.name)));
        return sendJson(req, res, 200, { ok: true, users: list });
      }

      if (req.method === 'GET' && pathname === '/admin/user-data') {
        const rawSub = sanitizeSub(parsedUrl.searchParams.get('sub'));
        if (!rawSub) return sendJson(req, res, 400, { error: 'Sub user wajib diisi' });
        const users = loadUsers();
        const sub = resolveCanonicalSub(users, rawSub);
        if (!sub || !users[sub]) return sendJson(req, res, 404, { error: 'User tidak ditemukan' });
        const db = loadDbFor(sub);
        return sendJson(req, res, 200, { ok: true, ...formatDbForClient(req, db) });
      }

      if (req.method === 'POST' && pathname === '/admin/create-user') {
        return readJsonBody(req, (err, body) => {
          if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
          const email = sanitizeText(body.email, 120).toLowerCase();
          const name = sanitizeText(body.name || email.split('@')[0], 80);
          if (!name) return sendJson(req, res, 400, { error: 'Nama peserta wajib diisi' });
          if (!isValidEmail(email)) return sendJson(req, res, 400, { error: 'Format email tidak valid' });
          const users = loadUsers();
          const existing = findUserByEmail(users, email);
          if (existing) {
            return sendJson(req, res, 409, {
              error: 'Email tersebut sudah ada di daftar pengguna. Silakan cari di daftar.',
            });
          }
          const sub = 'pre_' + crypto.randomBytes(6).toString('hex');
          users[sub] = {
            sub,
            name,
            email,
            role: 'user',
            provider: 'admin_precreated',
            picture: null,
            createdAt: new Date().toISOString(),
            lastLoginAt: null,
          };
          saveUsers(users);
          ensureUserDirs(sub);
          const db = loadDbFor(sub);
          db.profilUser = { ...(db.profilUser || {}), nama: name };
          db.absensiProfile = { ...(db.absensiProfile || {}), nama: name };
          db.rev = (Number(db.rev) || 0) + 1;
          db.updatedAt = new Date().toISOString();
          saveDbFor(sub, db);
          return sendJson(req, res, 200, {
            ok: true,
            user: {
              sub,
              name,
              email,
              username: null,
              role: 'user',
              provider: 'admin_precreated',
              lastLoginAt: null,
              attendanceCount: 0,
              reportCount: 0,
            },
          });
        }, MAX_BODY_AUTH_BYTES);
      }

      if (req.method === 'POST' && pathname === '/admin/add-attendance') {
        return readJsonBody(req, (err, body) => {
          if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
          const sub = sanitizeSub(body.sub);
          if (!sub) return sendJson(req, res, 400, { error: 'Sub user wajib diisi' });
          const rawEntry = body.entry && typeof body.entry === 'object' ? body.entry : null;
          if (!rawEntry) return sendJson(req, res, 400, { error: 'Data absensi wajib diisi' });
          const date = sanitizeText(rawEntry.date, 20);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return sendJson(req, res, 400, { error: 'Format tanggal harus YYYY-MM-DD' });
          }
          const validStatuses = new Set(['masuk', 'sekolah', 'izin', 'sakit', 'alpha', 'libur', 'custom']);
          const status = validStatuses.has(String(rawEntry.status || 'masuk'))
            ? String(rawEntry.status || 'masuk')
            : 'masuk';
          const users = loadUsers();
          const canonicalSub = resolveCanonicalSub(users, sub);
          if (!canonicalSub || !users[canonicalSub]) return sendJson(req, res, 404, { error: 'User tidak ditemukan' });
          const db = loadDbFor(canonicalSub);
          const existingList = Array.isArray(db.absensiEntries) ? [...db.absensiEntries] : [];
          if (existingList.length >= 1000) {
            return sendJson(req, res, 400, { error: 'Batas maksimum entri absensi tercapai' });
          }
          const reqId = sanitizeText(rawEntry.id || '', 80);
          const idxById = reqId ? existingList.findIndex((e) => String(e.id) === reqId) : -1;
          const idxByDate = existingList.findIndex((e) => String(e.date) === date);
          const targetIdx = idxById >= 0 ? idxById : idxByDate;
          const finalId =
            targetIdx >= 0
              ? String(existingList[targetIdx].id || `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`)
              : reqId || `adm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const preservedFaceMeta =
            targetIdx >= 0 && status === 'masuk'
              ? pickServerFaceVerificationFields(existingList[targetIdx])
              : {};
          const nextEntry = {
            id: finalId,
            date,
            status,
            ...(status === 'custom' ? { customStatus: sanitizeText(rawEntry.customStatus || '', 120) } : {}),
            jamStatikMasuk: sanitizeText(rawEntry.jamStatikMasuk || '', 20),
            jamRealtimeMasuk: sanitizeText(rawEntry.jamRealtimeMasuk || '', 20),
            jamKeluar: sanitizeText(rawEntry.jamKeluar || '', 20),
            kegiatan: sanitizeText(rawEntry.kegiatan || '', 500),
            keterangan: sanitizeText(rawEntry.keterangan || '', 300),
            ...preservedFaceMeta,
          };
          if (targetIdx >= 0) {
            existingList[targetIdx] = nextEntry;
          } else {
            existingList.push(nextEntry);
          }
          existingList.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
          db.absensiEntries = existingList;
          db.rev = (Number(db.rev) || 0) + 1;
          db.updatedAt = new Date().toISOString();
          saveDbFor(canonicalSub, db);
          return sendJson(req, res, 200, {
            ok: true,
            rev: db.rev,
            entry: nextEntry,
            entries: db.absensiEntries,
          });
        }, MAX_BODY_AUTH_BYTES);
      }

      if (req.method === 'POST' && pathname === '/admin/update-attendance') {
        return readJsonBody(req, (err, body) => {
          if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
          const sub = sanitizeSub(body.sub);
          if (!sub) return sendJson(req, res, 400, { error: 'Sub user wajib diisi' });
          if (!Array.isArray(body.entries) || body.entries.length > 1000) {
            return sendJson(req, res, 400, { error: 'Daftar absensi tidak valid' });
          }
          const users = loadUsers();
          const canonicalSub = resolveCanonicalSub(users, sub);
          if (!canonicalSub || !users[canonicalSub]) return sendJson(req, res, 404, { error: 'User tidak ditemukan' });
          const db = loadDbFor(canonicalSub);
          db.absensiEntries = body.entries;
          db.rev = (Number(db.rev) || 0) + 1;
          db.updatedAt = new Date().toISOString();
          saveDbFor(canonicalSub, db);
          return sendJson(req, res, 200, { ok: true, rev: db.rev });
        }, MAX_BODY_AUTH_BYTES);
      }

      if (req.method === 'POST' && pathname === '/admin/update-reports') {
        return readJsonBody(req, (err, body) => {
          if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
          const sub = sanitizeSub(body.sub);
          if (!sub) return sendJson(req, res, 400, { error: 'Sub user wajib diisi' });
          if (!Array.isArray(body.reports) || body.reports.length > 1000) {
            return sendJson(req, res, 400, { error: 'Daftar laporan tidak valid' });
          }
          const users = loadUsers();
          const canonicalSub = resolveCanonicalSub(users, sub);
          if (!canonicalSub || !users[canonicalSub]) return sendJson(req, res, 404, { error: 'User tidak ditemukan' });
          const db = loadDbFor(canonicalSub);
          db.reports = body.reports;
          db.rev = (Number(db.rev) || 0) + 1;
          db.updatedAt = new Date().toISOString();
          saveDbFor(canonicalSub, db);
          return sendJson(req, res, 200, { ok: true, rev: db.rev });
        }, MAX_BODY_AUTH_BYTES);
      }

      if (req.method === 'POST' && pathname === '/admin/reset-password') {
        return readJsonBody(req, (err, body) => {
          if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
          const sub = sanitizeSub(body.sub);
          const newPassword = String(body.newPassword || '');
          if (!sub || newPassword.length < 6 || newPassword.length > 128) {
            return sendJson(req, res, 400, { error: 'User atau password baru tidak valid (minimal 6 karakter)' });
          }
          const users = loadUsers();
          const canonicalSub = resolveCanonicalSub(users, sub);
          if (!canonicalSub || !users[canonicalSub] || typeof users[canonicalSub] !== 'object') {
            return sendJson(req, res, 404, { error: 'User tidak ditemukan' });
          }
          const salt = crypto.randomBytes(16).toString('hex');
          users[canonicalSub].salt = salt;
          users[canonicalSub].passHash = hashPassword(newPassword, salt);
          users[canonicalSub].passwordUpdatedAt = new Date().toISOString();
          if (users[canonicalSub].provider === 'google') {
            users[canonicalSub].provider = 'google+local';
          }
          saveUsers(users);
          return sendJson(req, res, 200, { ok: true });
        }, MAX_BODY_AUTH_BYTES);
      }

      if (req.method === 'POST' && pathname === '/admin/settings') {
        return readJsonBody(req, (err, body) => {
          if (err || !body) return sendJson(req, res, 400, { error: 'Data tidak valid' });
          const normalized = normalizeGeofenceList(body.geofences, body.geofence);
          if (normalized.length === 0) {
            return sendJson(req, res, 400, { error: 'Minimal 1 lokasi geofence dengan koordinat latitude/longitude valid wajib diisi.' });
          }
          const settings = loadSettings();
          settings.geofences = normalized;
          // Pertahankan settings.geofence menunjuk lokasi utama (indeks 0) demi kompatibilitas aplikasi lama
          settings.geofence = normalized[0];
          saveSettings(settings);
          return sendJson(req, res, 200, {
            ok: true,
            geofence: settings.geofence,
            geofences: settings.geofences,
          });
        }, MAX_BODY_AUTH_BYTES);
      }

      return sendJson(req, res, 404, { error: 'Endpoint admin tidak ditemukan' });
    }

    // Pengaturan geofence (multi-lokasi) untuk user yang login
    if (req.method === 'GET' && pathname === '/settings') {
      const settings = loadSettings();
      const zones = getConfiguredGeofences(settings);
      return sendJson(req, res, 200, {
        ok: true,
        geofence: zones[0] || null,
        geofences: zones,
      });
    }

    // 0e. Proxy tile peta ter-cache (mengatasi "Access blocked" dari tile.openstreetmap.org di Web/APK)
    const tileMatch = req.method === 'GET' && pathname.match(/^\/map-tile\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/);
    if (tileMatch) {
      if (!checkRateLimit(req, 'map', 240, 60 * 1000)) {
        const retry = getRateLimitRetryAfterSec(req, 'map', 30);
        return sendJson(req, res, 429, { error: 'Permintaan tile peta terlalu banyak' }, { 'Retry-After': String(retry) });
      }
      const z = parseInt(tileMatch[1], 10);
      const x = parseInt(tileMatch[2], 10);
      const y = parseInt(tileMatch[3], 10);
      const maxTile = Math.pow(2, z);
      if (z < 10 || z > 19 || x < 0 || x >= maxTile || y < 0 || y >= maxTile) {
        return sendJson(req, res, 400, { error: 'Koordinat tile tidak valid' });
      }
      const cacheKey = `${z}/${x}/${y}`;
      const isCached = mapTileCache.has(cacheKey);
      if (!isCached && !checkRateLimit(req, 'map_upstream', 100, 60 * 1000, 'global')) {
        return sendJson(req, res, 429, { error: 'Batas muat peta sementara tercapai, coba sebentar lagi' }, { 'Retry-After': '15' });
      }
      return getMapTile(z, x, y).then((buf) => {
        if (!buf) return sendJson(req, res, 502, { error: 'Gagal memuat tile peta' });
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': buf.length,
          'Cache-Control': 'public, max-age=86400',
          ...getCorsHeaders(req),
          ...getSecurityHeaders(req),
        });
        res.end(buf);
      });
    }

    // 1b. Foto tangkapan keamanan (face mismatch) — HANYA dapat diakses Admin terverifikasi!
    if (req.method === 'GET' && pathname.startsWith('/security-captures/')) {
      if (!authSub || !isAdmin) {
        return sendJson(req, res, 403, { error: 'Akses admin diperlukan' });
      }
      const filename = path.basename(pathname.slice('/security-captures/'.length));
      const base = path.resolve(SECURITY_CAPTURES_DIR);
      const filePath = path.resolve(base, filename);
      if (filePath.startsWith(base + path.sep) && serveStaticFile(req, res, filePath, ALLOWED_UPLOAD_EXTS)) return;
      return sendJson(req, res, 404, { error: 'Foto tidak ditemukan' });
    }

    // 1. Layani file foto: ketat hanya ekstensi gambar terverifikasi (anti path traversal & anti XSS)
    if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
      const parts = pathname.split('/').filter(Boolean);
      if (parts.length === 3) {
        const sub = sanitizeSub(parts[1]);
        const filename = path.basename(parts[2]);
        const base = path.resolve(userUploadsDir(sub));
        const filePath = path.resolve(base, filename);
        if (filePath.startsWith(base + path.sep) && serveStaticFile(req, res, filePath, ALLOWED_UPLOAD_EXTS)) return;
      } else if (parts.length === 2) {
        const filename = path.basename(parts[1]);
        const base = path.resolve(UPLOADS_DIR);
        const filePath = path.resolve(base, filename);
        if (filePath.startsWith(base + path.sep) && serveStaticFile(req, res, filePath, ALLOWED_UPLOAD_EXTS)) return;
      }
      return sendJson(req, res, 404, { error: 'Foto tidak ditemukan' });
    }

    // 2. Endpoint Status
    if (req.method === 'GET' && (pathname === '/status' || action === 'status')) {
      const db = loadDbFor(authSub);
      return sendJson(req, res, 200, {
        ok: true,
        rev: db.rev,
        revision: db.rev,
        updatedAt: db.updatedAt,
        count: db.reports.length,
      });
    }

    // 3. Endpoint Ambil Semua Data Laporan (/sync atau ?action=getAll)
    if (req.method === 'GET' && (pathname === '/sync' || action === 'getAll')) {
      const db = loadDbFor(authSub);
      return sendJson(req, res, 200, formatDbForClient(req, db));
    }

    // 4. Endpoint Ambil Data Aplikasi Lengkap (/app-data atau ?action=app-data)
    if (req.method === 'GET' && (pathname === '/app-data' || action === 'app-data')) {
      const db = loadDbFor(authSub);
      return sendJson(req, res, 200, formatDbForClient(req, db));
    }

    // 5. Endpoint Upload Foto dengan validasi ukuran (max 5 MB) + scan magic bytes
    if (req.method === 'POST' && (pathname === '/upload-photo' || action === 'upload-photo')) {
      return readJsonBody(req, (err, body) => {
        if (err) {
          const status = err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
          return sendJson(req, res, status, { error: status === 413 ? 'Ukuran file terlalu besar (maks 5 MB)' : 'Data foto tidak valid' });
        }
        if (!body || typeof body.base64 !== 'string' || !body.base64.trim()) {
          return sendJson(req, res, 400, { error: 'Data foto base64 wajib dikirim' });
        }
        try {
          const relUrl = saveBase64ToUploadFile(
            body.base64,
            `laporan_${body.id || 'photo'}`,
            body.mime,
            userUploadsDir(authSub)
          );
          const fullUrl = resolveImageUrlForClient(req, relUrl);
          return sendJson(req, res, 200, { ok: true, url: fullUrl, path: relUrl });
        } catch (e) {
          return sendJson(req, res, 400, { error: e.message || 'File gambar ditolak oleh sistem keamanan' });
        }
      }, MAX_BODY_SYNC_BYTES);
    }

    // 6. Endpoint Simpan Data Aplikasi (Absensi Excel, Profil, Template, Draf)
    if (req.method === 'POST' && (pathname === '/app-data' || action === 'app-data')) {
      return readJsonBody(req, (err, body) => {
        if (err || !body) return sendJson(req, res, 400, { error: 'Format data tidak valid' });
        const current = loadDbFor(authSub);
        if (Array.isArray(body.absensiEntries)) {
          current.absensiEntries = mergeAbsensiEntriesSafe(
            current.absensiEntries,
            body.absensiEntries,
            body.deletedAbsensiIds
          );
        }
        if (body.absensiProfile && typeof body.absensiProfile === 'object') {
          current.absensiProfile = mergeProfileSafe(current.absensiProfile, body.absensiProfile);
        }
        if (Array.isArray(body.absensiCustomStatuses)) {
          current.absensiCustomStatuses = body.absensiCustomStatuses.slice(0, 50).map((s) => sanitizeText(s, 100)).filter(Boolean);
        }
        if (Array.isArray(body.draftPhotos)) {
          current.draftPhotos = body.draftPhotos.slice(0, 100).map((d) => ({
            ...d,
            uri: normalizeIncomingImageUrl(d.uri),
          }));
        }
        if (Array.isArray(body.quickTemplates)) {
          current.quickTemplates = body.quickTemplates.slice(0, 50).map((s) => sanitizeText(s, 300)).filter(Boolean);
        }
        if (body.profilUser && typeof body.profilUser === 'object') {
          current.profilUser = mergeProfileSafe(current.profilUser, body.profilUser);
        }
        current.rev = (current.rev || 0) + 1;
        current.updatedAt = new Date().toISOString();
        saveDbFor(authSub, current);
        return sendJson(req, res, 200, formatDbForClient(req, current));
      }, MAX_BODY_SYNC_BYTES);
    }

    // 7. Endpoint Sinkronisasi Laporan Kegiatan (/sync atau ?action=push)
    if (req.method === 'POST' && (pathname === '/sync' || action === 'push' || pathname === '/')) {
      return readJsonBody(req, (err, body) => {
        if (err || !body) {
          return sendJson(req, res, 400, { error: 'Format data tidak valid' });
        }
        if (Array.isArray(body.reports)) {
          body.reports = body.reports.slice(0, 500).map((r) => ({
            ...r,
            image: normalizeIncomingImageUrl(r.image),
          }));
        }
        if (Array.isArray(body.upserts)) {
          body.upserts = body.upserts.slice(0, 500).map((r) => ({
            ...r,
            image: normalizeIncomingImageUrl(r.image),
          }));
        }
        const current = loadDbFor(authSub);
        const next = mergeState(current, body);
        saveDbFor(authSub, next);
        return sendJson(req, res, 200, formatDbForClient(req, next));
      }, MAX_BODY_SYNC_BYTES);
    }

    // 8. Endpoint Download Aplikasi Android (.apk) — dilindungi rate-limit & batas unduhan paralel anti-DDoS bandwidth
    if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '/download-apk' || action === 'download-apk')) {
      const apkFile = path.join(__dirname, 'apk', 'pkl-jaya.apk');
      if (!fs.existsSync(apkFile)) {
        return sendJson(req, res, 404, { error: 'APK belum tersedia' });
      }
      const stat = fs.statSync(apkFile);
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': 'attachment; filename="PKL JAYA.apk"',
          'Content-Length': stat.size,
          ...getCorsHeaders(req),
          ...getSecurityHeaders(req),
        });
        return res.end();
      }
      if (!checkRateLimit(req, 'apk', 4, 10 * 60 * 1000)) {
        const retry = getRateLimitRetryAfterSec(req, 'apk', 60);
        return sendJson(
          req,
          res,
          429,
          { error: 'Terlalu banyak unduhan APK dari jaringan Anda. Coba lagi beberapa menit lagi.' },
          { 'Retry-After': String(retry) }
        );
      }
      if (activeApkDownloads >= MAX_CONCURRENT_APK_DOWNLOADS) {
        return sendJson(
          req,
          res,
          503,
          { error: 'Server unduhan APK sedang sibuk. Tunggu sebentar lalu coba lagi.' },
          { 'Retry-After': '30' }
        );
      }
      activeApkDownloads += 1;
      let released = false;
      const releaseSlot = () => {
        if (released) return;
        released = true;
        activeApkDownloads = Math.max(0, activeApkDownloads - 1);
      };
      // Beri waktu longgar 3 menit khusus unduhan file APK 75 MB untuk sinyal seluler lambat
      if (typeof req.setTimeout === 'function') req.setTimeout(180000);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Disposition': 'attachment; filename="PKL JAYA.apk"',
        'Content-Length': stat.size,
        ...getCorsHeaders(req),
        ...getSecurityHeaders(req),
      });
      const stream = fs.createReadStream(apkFile);
      stream.on('error', () => {
        releaseSlot();
        if (!res.writableEnded) res.end();
      });
      res.on('finish', releaseSlot);
      res.on('close', () => {
        releaseSlot();
        if (!stream.destroyed) stream.destroy();
      });
      stream.pipe(res);
      return;
    }

    // 9. Endpoint Download Backup Lengkap (.json) — wajib login (authSub)
    if (req.method === 'GET' && pathname === '/download-backup') {
      const db = loadDbFor(authSub);
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `Backup_Server_Magang_${dateStr}.json`;

      const backupPayload = {
        app: 'PKL_JAYA',
        version: '1.0.1',
        exportedAt: new Date().toISOString(),
        kegiatan_harian_custom: db.reports || [],
        kegiatan_harian_removed: db.removedIds || [],
        absensi_excel_entries: db.absensiEntries || [],
        absensi_excel_profile: db.absensiProfile || {},
        absensi_custom_statuses: db.absensiCustomStatuses || [],
        kegiatan_harian_draft_photos: db.draftPhotos || [],
        kegiatan_quick_templates_custom: db.quickTemplates || [],
        profil_user: db.profilUser || {},
      };

      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        ...getCorsHeaders(req),
        ...getSecurityHeaders(req),
      });
      return res.end(JSON.stringify(backupPayload, null, 2));
    }

    // 10. Layani Web Build (dist/) dengan proteksi path traversal & header keamanan
    if (req.method === 'GET' || req.method === 'HEAD') {
      let decoded;
      try {
        const safePath = pathname === '/' ? '/index.html' : pathname;
        decoded = decodeURIComponent(safePath);
      } catch {
        return sendJson(req, res, 400, { error: 'URL tidak valid' });
      }
      if (isBlockedSensitivePath(decoded)) {
        return sendJson(req, res, 403, { error: 'Akses ditolak' });
      }
      for (const baseDir of [DIST_DIR, FALLBACK_DIR]) {
        const resolvedBase = path.resolve(baseDir);
        if (!fs.existsSync(resolvedBase)) continue;
        const candidate = path.resolve(resolvedBase, '.' + decoded);
        if (
          (candidate === resolvedBase || candidate.startsWith(resolvedBase + path.sep)) &&
          serveStaticFile(req, res, candidate)
        ) {
          return;
        }
        const indexHtml = path.join(resolvedBase, 'index.html');
        if (serveStaticFile(req, res, indexHtml)) {
          return;
        }
      }
    }

    return sendJson(req, res, 404, { error: 'Endpoint tidak ditemukan' });
  } catch {
    if (!res.headersSent) {
      return sendJson(req, res, 500, { error: 'Terjadi kesalahan internal pada server' });
    }
  }
};

function getLocalIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

// Perketat izin file DB & sertifikat saat server mulai
ensureDirs();
safeChmod(USERS_FILE, 0o600);
safeChmod(DATA_FILE, 0o600);
safeChmod(SETTINGS_FILE, 0o600);
safeChmod(SECRET_FILE, 0o600);
safeChmod(KEY_FILE, 0o600);
safeChmod(path.join(__dirname, '..', '.env'), 0o600);
ensureAdminUser();
unifyExistingDuplicateAccounts();

// Hardening socket & timeout anti-Slowloris / exhaustion pada server HTTP & HTTPS
function hardenHttpServer(srv) {
  srv.headersTimeout = 10000;      // Maks 10 detik untuk mengirim header (blokir Slowloris)
  srv.requestTimeout = 35000;      // Maks 35 detik per request normal
  srv.keepAliveTimeout = 5000;     // Putus koneksi keep-alive idle setelah 5 detik
  srv.maxRequestsPerSocket = 100;  // Cegah satu socket menahan worker terus-menerus
  srv.maxHeadersCount = 64;        // Batasi header berlebihan
  srv.maxConnections = 250;        // Batas keras total koneksi TCP serentak
  return srv;
}

const server = hardenHttpServer(http.createServer(requestHandler));

let secureServer = null;
if (fs.existsSync(CERT_FILE) && fs.existsSync(KEY_FILE)) {
  secureServer = hardenHttpServer(
    https.createServer(
      { cert: fs.readFileSync(CERT_FILE), key: fs.readFileSync(KEY_FILE) },
      requestHandler,
    )
  );
}

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIps();
  console.log('=====================================================');
  console.log('  Server Web & Database Laporan Magang Aktif! (Hardened)');
  console.log(`  Mode      : ${IS_PRODUCTION ? 'production' : 'standard'}`);
  console.log(`  Port HTTP : ${PORT}`);
  if (secureServer) console.log(`  Port HTTPS: ${HTTPS_PORT}`);
  console.log(`  Akses Web : http://localhost:${PORT}`);
  if (ips.length) {
    ips.forEach((ip) => console.log(`  Akses LAN : http://${ip}:${PORT}`));
  }
  console.log('=====================================================');
  // Pra-pemanasan model AI pengenalan wajah di latar belakang agar verifikasi pertama langsung cepat (<300ms)
  setTimeout(() => {
    getFaceEngine()
      .warmUpModels()
      .catch(() => {});
  }, 600);
});

if (secureServer) {
  secureServer.listen(HTTPS_PORT, '0.0.0.0', () => {
    console.log(`  Akses HTTPS Lokal : https://localhost:${HTTPS_PORT}`);
  });
}
