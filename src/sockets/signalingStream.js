const { pool } = require('../config/db');
const { MAX_SIGNALING_PER_USER } = require('../config');
const { signalingChannels } = require('./sseManager');

function handleSignalingStream(req, res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const userId = req.userId;

  if (signalingChannels.has(userId) && signalingChannels.get(userId).size >= MAX_SIGNALING_PER_USER) {
    res.status(429).end('Слишком много сигнальных соединений');
    return;
  }

  if (!signalingChannels.has(userId)) signalingChannels.set(userId, new Set());
  signalingChannels.get(userId).add(res);

  const keepalive = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { clearInterval(keepalive); }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepalive);
    const set = signalingChannels.get(userId);
    if (set) {
      set.delete(res);
      if (set.size === 0) signalingChannels.delete(userId);
    }
  });
}

async function handleSignalingMessage(req, res) {
  const { type, targetUserId, offer, answer, candidate, conversationId } = req.body || {};
  if (!type || !targetUserId) return res.status(400).json({ error: 'Требуется тип и целевой пользователь' });

  const VALID_TYPES = new Set(['offer', 'answer', 'ice-candidate', 'call-ended', 'call-rejected']);
  if (!VALID_TYPES.has(type)) return res.status(400).json({ error: 'Неизвестный тип сигнала' });

  const targetId = parseInt(targetUserId, 10);
  if (isNaN(targetId) || targetId <= 0) return res.status(400).json({ error: 'Неверный ID целевого пользователя' });

  const userExists = await pool.query('SELECT id FROM users WHERE id = $1', [targetId]);
  if (!userExists.rows.length) return res.status(404).json({ error: 'Целевой пользователь не найден' });

  const areFriends = await pool.query(
    'SELECT 1 FROM friends WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1)',
    [req.userId, targetId]
  );
  if (!areFriends.rows.length) {
    const common = await pool.query(`
      SELECT 1 FROM conversation_participants cp1
      JOIN conversation_participants cp2 ON cp1.conversation_id = cp2.conversation_id
      WHERE cp1.user_id = $1 AND cp2.user_id = $2 LIMIT 1
    `, [req.userId, targetId]);
    if (!common.rows.length) return res.status(403).json({ error: 'Нет общего чата или дружбы' });
  }

  const payload = { type, fromUserId: req.userId };
  if (type === 'offer') { if (!offer) return res.status(400).json({ error: 'Требуется offer' }); payload.offer = offer; }
  else if (type === 'answer') { if (!answer) return res.status(400).json({ error: 'Требуется answer' }); payload.answer = answer; }
  else if (type === 'ice-candidate') { if (!candidate) return res.status(400).json({ error: 'Требуется candidate' }); payload.candidate = candidate; }
  else if (conversationId) { payload.conversationId = conversationId; }

  const channels = signalingChannels.get(targetId);
  if (channels) {
    const eventName = type;
    for (const client of Array.from(channels)) {
      try {
        client.write(`event: ${eventName}\n`);
        client.write(`data: ${JSON.stringify(payload)}\n\n`);
      } catch {
        channels.delete(client);
      }
    }
    if (channels.size === 0) signalingChannels.delete(targetId);
  }

  res.json({ ok: true });
}

module.exports = {
  handleSignalingStream,
  handleSignalingMessage,
};
