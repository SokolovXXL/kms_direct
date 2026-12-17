const express = require('express');
const { pool } = require('../config/db');
const { authMiddleware, streamAuthMiddleware, sseConnectionLimiter } = require('../utils/middleware');
const { broadcastToUser } = require('../sockets/sseManager');
const { handleNotificationStream } = require('../sockets/notificationStream');
const { handleSignalingStream, handleSignalingMessage } = require('../sockets/signalingStream');

const router = express.Router();

// ---- Push notifications ----
router.post('/api/push/subscribe', authMiddleware, async (req, res) => {
  const { subscription } = req.body;
  if (!subscription?.endpoint) {
    return res.status(400).json({ error: 'Неверная подписка' });
  }
  const client = await pool.connect();
  try {
    await client.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, keys_auth, keys_p256dh)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, endpoint) DO UPDATE
       SET keys_auth = EXCLUDED.keys_auth, keys_p256dh = EXCLUDED.keys_p256dh`,
      [req.userId, subscription.endpoint, subscription.keys.auth, subscription.keys.p256dh]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('Failed to save push subscription:', err);
    res.status(500).json({ error: 'Не удалось сохранить подписку' });
  } finally {
    client.release();
  }
});

// ---- Notifications ----
router.get('/api/notifications/count', authMiddleware, async (req, res) => {
  const r = await pool.query('SELECT COUNT(*)::int AS c FROM notifications WHERE user_id = $1', [req.userId]);
  res.json({ count: r.rows[0].c });
});

router.get('/api/notifications', authMiddleware, async (req, res) => {
  const r = await pool.query(
    'SELECT conversation_id, COUNT(*)::int AS c FROM notifications WHERE user_id = $1 GROUP BY conversation_id',
    [req.userId]
  );
  const byConvo = {};
  r.rows.forEach(row => { byConvo[row.conversation_id] = row.c; });
  res.json(byConvo);
});

router.get('/api/notifications/stream', streamAuthMiddleware, sseConnectionLimiter, handleNotificationStream);

router.post('/api/notifications/read', authMiddleware, async (req, res) => {
  const { conversationId } = req.body || {};
  if (conversationId != null) {
    const convId = parseInt(conversationId, 10);
    if (!isNaN(convId) && convId > 0) {
      const notifResult = await pool.query(
        'SELECT message_id FROM notifications WHERE user_id = $1 AND conversation_id = $2',
        [req.userId, convId]
      );
      const messageIds = notifResult.rows.map(r => r.message_id);
      if (messageIds.length > 0) {
        await pool.query(
          'DELETE FROM notifications WHERE user_id = $1 AND conversation_id = $2',
          [req.userId, convId]
        );
        const senderRes = await pool.query(
          'SELECT DISTINCT sender_id FROM messages WHERE id = ANY($1::int[])', [messageIds]
        );
        for (const { sender_id } of senderRes.rows) {
          if (sender_id !== req.userId) {
            broadcastToUser(sender_id, {
              type: 'messages_read',
              conversationId: convId,
              messageIds,
              readerId: req.userId
            });
          }
        }
      }
    }
  }
  res.json({ ok: true });
});

// ---- Signaling ----
router.get('/api/signaling', streamAuthMiddleware, sseConnectionLimiter, handleSignalingStream);
router.post('/api/signaling', authMiddleware, handleSignalingMessage);

module.exports = router;
