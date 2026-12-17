const fs = require('fs');
const path = require('path');
const { PUBLIC_DIR } = require('../config');
const authRoutes = require('./auth.routes');
const usersRoutes = require('./users.routes');
const conversationsRoutes = require('./conversations.routes');
const messagesRoutes = require('./messages.routes');
const notificationsRoutes = require('./notifications.routes');
const filesRoutes = require('./files.routes');
const { errorHandler } = require('../utils/middleware');

function registerRoutes(app) {
  app.use(notificationsRoutes);
  app.use(authRoutes);
  app.use(usersRoutes);
  app.use(conversationsRoutes);
  app.use(messagesRoutes);
  app.use(filesRoutes);

  // ---- Error handler ----
  app.use(errorHandler);

  // ---- Serve index.html with VAPID key substitution ----
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Не найдено' });
    const indexPath = path.join(PUBLIC_DIR, 'index.html');
    fs.readFile(indexPath, 'utf8', (err, html) => {
      if (err) return res.status(500).end();
      const safeVapidKey = (process.env.VAPID_PUBLIC_KEY || '').replace(/[^A-Za-z0-9\-_]/g, '');
      const result = html.replace('__VAPID_PUBLIC_KEY__', safeVapidKey);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(result);
    });
  });
}

module.exports = { registerRoutes };
