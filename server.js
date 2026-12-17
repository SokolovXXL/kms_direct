require('dotenv').config();
require('express-async-errors');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');

const { PORT, PUBLIC_DIR } = require('./src/config');
const { pool, initDb, runStartupMigrations } = require('./src/config/db');
const { registerRoutes } = require('./src/routes');
const { closeAllConnections } = require('./src/sockets/sseManager');

// ---- App setup ----
const app = express();
app.set('trust proxy', 1);

// ---- Helmet / CSP ----
app.use(helmet());
app.use(
  helmet.contentSecurityPolicy({
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'", 'blob:'],
      frameSrc: ["'none'"],
      workerSrc: ["'self'"],
    },
  })
);

app.use(cors({
  origin: process.env.NODE_ENV === 'production' ? process.env.FRONTEND_URL : `http://localhost:${PORT}`,
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// Статика без index.html (отдаём его отдельно с подстановкой VAPID)
app.use(express.static(PUBLIC_DIR, { index: false }));

// ---- Global error handlers ----
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  setTimeout(() => process.exit(1), 1000);
});

// ---- Register routes & SSE handlers ----
registerRoutes(app);

// ---- Main ----
let server;

async function main() {
  try {
    await initDb();
    await runStartupMigrations();
    console.log('Database initialization complete');
  } catch (e) {
    console.error('DB init failed:', e.message);
    process.exit(1);
  }

  server = app.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
}

// ---- Graceful shutdown ----
async function shutdown(signal) {
  console.log(`${signal} received, shutting down gracefully...`);

  closeAllConnections();

  if (server) {
    server.close(() => {
      console.log('HTTP server closed');
      pool.end().then(() => {
        console.log('Database pool closed');
        process.exit(0);
      }).catch(err => {
        console.error('Error closing pool:', err);
        process.exit(1);
      });
    });
  } else {
    await pool.end().catch(() => {});
    process.exit(0);
  }

  setTimeout(() => {
    console.error('Forced shutdown due to timeout');
    process.exit(1);
  }, 10000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

main();
