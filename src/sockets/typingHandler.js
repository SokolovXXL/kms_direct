const { pool } = require('../config/db');
const { broadcastToUser } = require('./sseManager');

async function handleTypingEvent(req, res) {
  const convId = parseInt(req.body?.conversationId, 10);
  const { action } = req.body || {};
  if (isNaN(convId) || convId <= 0) return res.status(400).json({ error: 'Неверный ID чата' });
  if (action !== 'start' && action !== 'stop') return res.status(400).json({ error: 'Действие должно быть "start" или "stop"' });

  const part = await pool.query(
    'SELECT user_id FROM conversation_participants WHERE conversation_id = $1', [convId]
  );
  if (!part.rows.some(p => p.user_id === req.userId)) {
    return res.status(403).json({ error: 'Вы не участвуете в этом чате' });
  }

  const payload = { type: 'typing', conversationId: convId, userId: req.userId, action };
  for (const { user_id } of part.rows.filter(p => p.user_id !== req.userId)) {
    broadcastToUser(user_id, payload);
  }
  res.json({ ok: true });
}

module.exports = { handleTypingEvent };
