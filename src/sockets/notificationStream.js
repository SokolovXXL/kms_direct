const { pool } = require('../config/db');
const { MAX_SSE_PER_USER } = require('../config');
const { sseClients, isUserOnline, broadcastStatusChange } = require('./sseManager');

function handleNotificationStream(req, res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const userId = req.userId;

  if (sseClients.has(userId) && sseClients.get(userId).length >= MAX_SSE_PER_USER) {
    res.status(429).end('Слишком много SSE-соединений');
    return;
  }

  const wasOnline = isUserOnline(userId);
  if (!sseClients.has(userId)) sseClients.set(userId, []);
  sseClients.get(userId).push(res);

  if (!wasOnline) {
    broadcastStatusChange(userId, true).catch(err => console.error('broadcastStatusChange error:', err));
  }

  // Keepalive пинг каждые 25 секунд
  const keepalive = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { clearInterval(keepalive); }
  }, 25000);

  req.on('close', async () => {
    clearInterval(keepalive);
    const list = sseClients.get(userId);
    if (list) {
      const i = list.indexOf(res);
      if (i !== -1) list.splice(i, 1);
      if (list.length === 0) {
        sseClients.delete(userId);
        try {
          await pool.query('UPDATE users SET last_seen = NOW() WHERE id = $1', [userId]);
          await broadcastStatusChange(userId, false);
        } catch (err) {
          console.error(`Failed to update last_seen for user ${userId}:`, err);
        }
      }
    }
  });
}

module.exports = { handleNotificationStream };
