const { pool } = require('../config/db');

// ---- SSE state ----
const sseClients = new Map();        // userId -> Response[]
const signalingChannels = new Map(); // userId -> Set<Response>

function isUserOnline(userId) {
  const clients = sseClients.get(userId);
  return !!(clients && clients.length > 0);
}

function broadcastToUser(userId, payload) {
  const clients = sseClients.get(userId);
  if (!clients) return;
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (let i = clients.length - 1; i >= 0; i--) {
    try {
      clients[i].write(data);
    } catch {
      clients.splice(i, 1);
    }
  }
  if (clients.length === 0) sseClients.delete(userId);
}

async function getUsersToNotifyAboutStatus(userId) {
  const client = await pool.connect();
  try {
    const friendsRes = await client.query(
      'SELECT friend_id FROM friends WHERE user_id = $1', [userId]
    );
    const participantsRes = await client.query(`
      SELECT DISTINCT user_id
      FROM conversation_participants
      WHERE conversation_id IN (
        SELECT conversation_id FROM conversation_participants WHERE user_id = $1
      ) AND user_id != $1
    `, [userId]);
    return [...new Set([
      ...friendsRes.rows.map(r => r.friend_id),
      ...participantsRes.rows.map(r => r.user_id)
    ])];
  } finally {
    client.release();
  }
}

async function broadcastStatusChange(userId, online) {
  const targetUserIds = await getUsersToNotifyAboutStatus(userId);
  const payload = {
    type: 'user_status',
    userId,
    online,
    last_seen: online ? null : new Date().toISOString()
  };
  for (const targetId of targetUserIds) {
    broadcastToUser(targetId, payload);
  }
}

function closeUserConnections(userId) {
  const sseList = sseClients.get(userId);
  if (sseList) {
    sseList.forEach(c => { try { c.end(); } catch (_) {} });
    sseClients.delete(userId);
  }
  const sigSet = signalingChannels.get(userId);
  if (sigSet) {
    sigSet.forEach(c => { try { c.end(); } catch (_) {} });
    signalingChannels.delete(userId);
  }
}

function closeAllConnections() {
  for (const [, clients] of sseClients) {
    clients.forEach(c => { try { c.end(); } catch (_) {} });
  }
  sseClients.clear();

  for (const [, set] of signalingChannels) {
    set.forEach(c => { try { c.end(); } catch (_) {} });
  }
  signalingChannels.clear();
}

module.exports = {
  sseClients,
  signalingChannels,
  isUserOnline,
  broadcastToUser,
  getUsersToNotifyAboutStatus,
  broadcastStatusChange,
  closeUserConnections,
  closeAllConnections,
};
