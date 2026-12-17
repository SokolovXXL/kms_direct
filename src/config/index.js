const path = require('path');
const fs = require('fs');
const webpush = require('web-push');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  console.error('FATAL: JWT_SECRET env variable is not set');
  process.exit(1);
}

// ---- VAPID setup ----
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@example.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
} else {
  console.warn('VAPID keys missing – push notifications disabled');
}

// ---- Uploads directory ----
try {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
} catch (err) {
  if (err.code !== 'EEXIST') {
    console.error('Failed to create uploads directory:', err);
    process.exit(1);
  }
}

// ---- Allowed MIME types ----
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml',
  'video/mp4', 'video/webm', 'video/ogg', 'video/quicktime',
  'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/mp4',
  'application/pdf', 'application/zip', 'application/x-zip-compressed',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain', 'text/csv',
]);

const MAX_UPLOAD_SIZE = parseInt(process.env.MAX_UPLOAD_SIZE || String(100 * 1024 * 1024), 10);

const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  maxAge: 1000 * 60 * 60 * 24 * 30
};

const MAX_SSE_PER_USER = 5;
const MAX_SIGNALING_PER_USER = 5;
const ALLOWED_EMOJIS = new Set(['like', 'heart', 'laugh', 'wow', 'sad', 'angry']);
const MAX_MUTE_MINUTES = 525600;

module.exports = {
  ROOT_DIR,
  UPLOADS_DIR,
  PUBLIC_DIR,
  PORT,
  JWT_SECRET,
  ALLOWED_MIME_TYPES,
  MAX_UPLOAD_SIZE,
  COOKIE_OPTIONS,
  MAX_SSE_PER_USER,
  MAX_SIGNALING_PER_USER,
  ALLOWED_EMOJIS,
  MAX_MUTE_MINUTES,
  webpush,
};
