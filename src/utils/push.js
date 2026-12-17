const { pool } = require('../config/db');
const { webpush } = require('../config');
const { isUserOnline } = require('../sockets/sseManager');

async function sendPushNotifications(users, payload) {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return;
  for (const userId of users) {
    if (isUserOnline(userId)) continue;
    const subs = await pool.query(
      'SELECT endpoint, keys_auth, keys_p256dh FROM push_subscriptions WHERE user_id = $1',
      [userId]
    );
    for (const sub of subs.rows) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { auth: sub.keys_auth, p256dh: sub.keys_p256dh } },
          JSON.stringify(payload)
        );
      } catch (err) {
        if (err.statusCode === 410) {
          await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]);
        } else {
          console.error('Push send error:', err.message);
        }
      }
    }
  }
}

module.exports = { sendPushNotifications };
