const path = require('path');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');
const { JWT_SECRET, ALLOWED_MIME_TYPES, MAX_UPLOAD_SIZE, UPLOADS_DIR } = require('../config');

// ---- Multer config ----
const storage = multer.diskStorage({
  destination: UPLOADS_DIR,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, uuidv4() + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_SIZE },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(Object.assign(new Error(`Недопустимый тип файла: ${file.mimetype}`), { code: 'INVALID_MIME' }));
    }
  }
});

// ---- Rate limiters ----
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Слишком много запросов, повторите позже.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const sseConnectionLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  keyGenerator: (req) => req.userId ? String(req.userId) : req.ip,
  message: { error: 'Слишком много SSE-соединений, повторите позже.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const uploadLimiter = rateLimit({
  windowMs: 30000,
  max: 10,
  message: { error: 'Слишком много загрузок, повторите позже.' }
});

// ---- Auth middleware ----
function authMiddleware(req, res, next) {
  let token = req.cookies.token;
  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.substring(7);
  }
  if (!token) return res.status(401).json({ error: 'Не авторизован' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = payload.userId;
    next();
  } catch {
    return res.status(401).json({ error: 'Неверный токен' });
  }
}

function streamAuthMiddleware(req, res, next) {
  let token = req.cookies.token;
  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.substring(7);
  }
  if (!token) return res.status(401).end();
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = payload.userId;
    next();
  } catch {
    return res.status(401).end();
  }
}

// ---- Error handler ----
function errorHandler(err, req, res, next) {
  console.error('Unhandled error:', err.stack || err.message);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Internal server error' });
}

module.exports = {
  upload,
  authLimiter,
  sseConnectionLimiter,
  uploadLimiter,
  authMiddleware,
  streamAuthMiddleware,
  errorHandler,
};
