const { pool } = require('../config/db');
const { ALLOWED_EMOJIS } = require('../config');
const { removeUploadedFilesFromBody } = require('../utils/helpers');
const { sendPushNotifications } = require('../utils/push');
const { broadcastToUser } = require('../sockets/sseManager');
const { broadcastReaction } = require('../sockets/reactionHandler');

async function getMessages(userId, convIdRaw, query = {}) {
  const convId = parseInt(convIdRaw, 10);
  if (isNaN(convId) || convId <= 0) return { status: 400, body: { error: 'Неверный ID чата' } };

  const part = await pool.query(
    'SELECT 1 FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [convId, userId]
  );
  if (!part.rows.length) return { status: 404, body: { error: 'Чат не найден' } };

  // Пагинация
  const limit = Math.min(parseInt(query.limit, 10) || 50, 100);
  const before = query.before ? parseInt(query.before, 10) : null;

  const queryParams = [convId, userId];
  let beforeClause = '';
  if (before && !isNaN(before)) {
    queryParams.push(before);
    beforeClause = `AND m.id < $${queryParams.length}`;
  }
  queryParams.push(limit);
  const limitClause = `$${queryParams.length}`;

  const r = await pool.query(`
    SELECT 
      m.id, m.body, m.created_at, m.sender_id,
      u.username AS sender_username, u.display_name AS sender_display_name,
      m.reply_to_id,
      r.body AS reply_body,
      ru.username AS reply_sender_username, ru.display_name AS reply_sender_display_name,
      (SELECT json_agg(json_build_object('emoji', r2.emoji, 'count', r2.cnt, 'me', r2.me))
       FROM (SELECT emoji, COUNT(*) as cnt, bool_or(user_id = $2) as me
             FROM reactions WHERE message_id = m.id GROUP BY emoji) r2) AS reactions
    FROM messages m
    LEFT JOIN messages r ON r.id = m.reply_to_id
    LEFT JOIN users ru ON ru.id = r.sender_id
    JOIN users u ON u.id = m.sender_id
    WHERE m.conversation_id = $1 ${beforeClause}
    ORDER BY m.created_at ASC
    LIMIT ${limitClause}
  `, queryParams);

  const messages = r.rows.map(row => {
    const msg = {
      id: row.id,
      body: row.body,
      created_at: row.created_at,
      sender_id: row.sender_id,
      sender_username: row.sender_username,
      sender_display_name: row.sender_display_name,
      reactions: row.reactions || [],
      reply_to_id: row.reply_to_id
    };
    if (row.reply_to_id) {
      msg.reply_to = {
        id: row.reply_to_id,
        body: row.reply_body,
        senderName: row.reply_sender_display_name || row.reply_sender_username || 'Unknown'
      };
    }
    return msg;
  });

  const convCheck = await pool.query('SELECT is_group FROM conversations WHERE id = $1', [convId]);
  const isGroup = convCheck.rows[0]?.is_group || false;
  if (!isGroup) {
    const participants = await pool.query(
      'SELECT user_id FROM conversation_participants WHERE conversation_id = $1 AND user_id != $2',
      [convId, userId]
    );
    const otherUserId = participants.rows[0]?.user_id;
    if (otherUserId) {
      const notifRes = await pool.query(
        'SELECT message_id FROM notifications WHERE user_id = $1 AND conversation_id = $2',
        [otherUserId, convId]
      );
      const unreadMessageIds = new Set(notifRes.rows.map(row => row.message_id));
      for (const msg of messages) {
        if (msg.sender_id === userId) {
          msg.read = !unreadMessageIds.has(msg.id);
        }
      }
    }
  }

  return { status: 200, body: messages };
}

async function sendMessage(userId, convIdRaw, bodyText, replyToId) {
  const convId = parseInt(convIdRaw, 10);
  if (isNaN(convId) || convId <= 0) return { status: 400, body: { error: 'Неверный ID чата' } };

  const messageBody = String(bodyText || '').trim();
  if (!messageBody) return { status: 400, body: { error: 'Текст сообщения обязателен' } };
  if (messageBody.length > 5000) {
    return { status: 400, body: { error: 'Сообщение слишком длинное (максимум 5000 символов)' } };
  }

  const part = await pool.query(
    'SELECT user_id FROM conversation_participants WHERE conversation_id = $1', [convId]
  );
  if (!part.rows.length) return { status: 404, body: { error: 'Чат не найден' } };
  if (!part.rows.some(p => p.user_id === userId)) {
    return { status: 403, body: { error: 'Вы не участвуете в этом чате' } };
  }

  const convInfo = await pool.query('SELECT is_channel FROM conversations WHERE id = $1', [convId]);
  if (!convInfo.rows.length) return { status: 404, body: { error: 'Чат не найден' } };
  if (convInfo.rows[0].is_channel) {
    const roleRes = await pool.query(
      'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
      [convId, userId]
    );
    if (roleRes.rows[0]?.role !== 'owner') {
      return { status: 403, body: { error: 'В каналах только владелец может отправлять сообщения' } };
    }
  }

  const muteCheck = await pool.query(
    'SELECT muted_until FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [convId, userId]
  );
  if (muteCheck.rows[0]?.muted_until && new Date(muteCheck.rows[0].muted_until) > new Date()) {
    return { status: 403, body: { error: 'Вы заглушены' } };
  }

  const replyToIdNum = replyToId ? parseInt(replyToId, 10) : null;
  if (replyToIdNum) {
    const orig = await pool.query('SELECT id, conversation_id FROM messages WHERE id = $1', [replyToIdNum]);
    if (!orig.rows.length) return { status: 400, body: { error: 'Сообщение для ответа не существует' } };
    if (orig.rows[0].conversation_id !== convId) {
      return { status: 400, body: { error: 'Сообщение для ответа из другого чата' } };
    }
  }

  const ins = await pool.query(`
    WITH new_msg AS (
      INSERT INTO messages (conversation_id, sender_id, body, reply_to_id)
      VALUES ($1, $2, $3, $4)
      RETURNING *
    )
    SELECT m.*, u.username AS sender_username, u.display_name AS sender_display_name,
           r.body AS reply_body, ru.username AS reply_sender_username, ru.display_name AS reply_sender_display_name
    FROM new_msg m
    JOIN users u ON u.id = m.sender_id
    LEFT JOIN messages r ON r.id = m.reply_to_id
    LEFT JOIN users ru ON ru.id = r.sender_id
  `, [convId, userId, messageBody, replyToIdNum]);

  const fullMsg = ins.rows[0];
  let msgType = 'text';
  try {
    const parsed = JSON.parse(fullMsg.body);
    if (['file', 'gallery', 'composite'].includes(parsed.type)) msgType = parsed.type;
  } catch (_) {}

  const resultMsg = {
    id: fullMsg.id, body: fullMsg.body, created_at: fullMsg.created_at,
    sender_id: fullMsg.sender_id, sender_username: fullMsg.sender_username,
    sender_display_name: fullMsg.sender_display_name, message_type: msgType
  };
  if (fullMsg.reply_to_id) {
    resultMsg.reply_to = {
      id: fullMsg.reply_to_id, body: fullMsg.reply_body,
      senderName: fullMsg.reply_sender_display_name || fullMsg.reply_sender_username || 'Unknown'
    };
  }

  const otherUserIds = part.rows.filter(p => p.user_id !== userId).map(p => p.user_id);
  for (const uid of otherUserIds) {
    await pool.query(
      'INSERT INTO notifications (user_id, conversation_id, message_id) VALUES ($1, $2, $3)',
      [uid, convId, resultMsg.id]
    );
    broadcastToUser(uid, { type: 'new_message', conversationId: convId, message: resultMsg });
  }

  const pushPayload = {
    title: `Новое сообщение от ${resultMsg.sender_username}`,
    body: messageBody.length > 100 ? messageBody.slice(0, 97) + '...' : messageBody,
    icon: '/images/logo.png',
    data: { conversationId: convId, messageId: resultMsg.id },
  };
  sendPushNotifications(otherUserIds, pushPayload).catch(err => console.error('Push error:', err));

  return { status: 201, body: resultMsg };
}

async function deleteMessage(userId, messageIdRaw) {
  const messageId = parseInt(messageIdRaw, 10);
  if (isNaN(messageId) || messageId <= 0) return { status: 400, body: { error: 'Invalid message ID' } };

  const r = await pool.query(
    'SELECT id, sender_id, conversation_id, body FROM messages WHERE id = $1', [messageId]
  );
  if (!r.rows.length) return { status: 404, body: { error: 'Сообщение не найдено' } };

  const message = r.rows[0];

  if (message.sender_id !== userId) {
    const roleCheck = await pool.query(
      'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
      [message.conversation_id, userId]
    );
    const role = roleCheck.rows[0]?.role;
    if (!role || (role !== 'owner' && role !== 'admin')) {
      return { status: 403, body: { error: 'Нет прав для удаления этого сообщения' } };
    }
  }

  await removeUploadedFilesFromBody(message.body);

  await pool.query('DELETE FROM notifications WHERE message_id = $1', [messageId]);
  await pool.query('DELETE FROM messages WHERE id = $1', [messageId]);

  const participants = await pool.query(
    'SELECT user_id FROM conversation_participants WHERE conversation_id = $1', [message.conversation_id]
  );
  const deletePayload = { type: 'message_deleted', conversationId: message.conversation_id, messageId: message.id };
  for (const row of participants.rows) {
    broadcastToUser(row.user_id, deletePayload);
  }

  return { status: 200, body: { success: true } };
}

async function toggleReaction(userId, messageIdRaw, emoji) {
  const messageId = parseInt(messageIdRaw, 10);

  if (isNaN(messageId) || messageId <= 0 || !emoji || typeof emoji !== 'string' || emoji.length > 50) {
    return { status: 400, body: { error: 'Неверный ID сообщения или эмодзи' } };
  }

  if (!ALLOWED_EMOJIS.has(emoji)) {
    return { status: 400, body: { error: 'Недопустимый эмодзи' } };
  }

  const msg = await pool.query('SELECT conversation_id FROM messages WHERE id = $1', [messageId]);
  if (!msg.rows.length) return { status: 404, body: { error: 'Сообщение не найдено' } };

  const convId = msg.rows[0].conversation_id;
  const part = await pool.query(
    'SELECT 1 FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [convId, userId]
  );
  if (!part.rows.length) return { status: 403, body: { error: 'Вы не участвуете в этом чате' } };

  const existing = await pool.query(
    'SELECT id FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3',
    [messageId, userId, emoji]
  );

  let action;
  if (existing.rows.length) {
    await pool.query('DELETE FROM reactions WHERE id = $1', [existing.rows[0].id]);
    action = 'remove';
  } else {
    await pool.query('INSERT INTO reactions (message_id, user_id, emoji) VALUES ($1, $2, $3)', [messageId, userId, emoji]);
    action = 'add';
  }

  const participants = await pool.query(
    'SELECT user_id FROM conversation_participants WHERE conversation_id = $1', [convId]
  );
  const payload = { type: 'reaction', messageId, userId, emoji, action };
  broadcastReaction(participants.rows, payload);

  return { status: 200, body: { success: true, action } };
}

module.exports = {
  getMessages,
  sendMessage,
  deleteMessage,
  toggleReaction,
};
