const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const { JWT_SECRET } = require('../config');
const { generateFriendCode, removeUploadedFilesFromBody } = require('../utils/helpers');
const { isUserOnline, closeUserConnections } = require('../sockets/sseManager');

async function registerUser(username, password) {
  const trimmedUsername = username?.trim();
  if (!trimmedUsername || trimmedUsername.length < 2 || trimmedUsername.length > 50) {
    return { status: 400, body: { error: 'Имя пользователя должно быть от 2 до 50 символов' } };
  }
  if (!password || password.length < 6 || password.length > 72) {
    return { status: 400, body: { error: 'Пароль должен быть от 6 до 72 символов' } };
  }

  const hash = await bcrypt.hash(password, 12);
  let friendCode = generateFriendCode();
  const MAX_ATTEMPTS = 10;

  for (let attempts = 0; attempts < MAX_ATTEMPTS; attempts++) {
    try {
      const r = await pool.query(
        'INSERT INTO users (username, password_hash, friend_code) VALUES ($1, $2, $3) RETURNING id, username, friend_code',
        [trimmedUsername, hash, friendCode]
      );
      const user = r.rows[0];
      const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '30d' });
      return {
        status: 200,
        token,
        body: { user: { id: user.id, username: user.username, friend_code: user.friend_code } }
      };
    } catch (e) {
      if (e.code === '23505') {
        if (e.constraint?.includes('friend_code')) {
          friendCode = generateFriendCode();
          continue;
        }
        return { status: 400, body: { error: 'Имя пользователя уже занято' } };
      }
      throw e;
    }
  }
  return { status: 500, body: { error: 'Не удалось сгенерировать уникальный код друга' } };
}

async function loginUser(username, password) {
  const trimmedUsername = username?.trim();
  if (!trimmedUsername || !password) {
    return { status: 400, body: { error: 'Требуется имя пользователя и пароль' } };
  }

  const r = await pool.query(
    'SELECT id, username, password_hash, friend_code FROM users WHERE username = $1',
    [trimmedUsername]
  );
  const user = r.rows[0];

  // Постоянное время для защиты от timing attack
  const dummyHash = '$2a$12$invalidhashfortimingprotection000000000000000000000000';
  const valid = user
    ? await bcrypt.compare(password, user.password_hash)
    : await bcrypt.compare(password, dummyHash).then(() => false);

  if (!user || !valid) {
    return { status: 401, body: { error: 'Неверное имя пользователя или пароль' } };
  }

  let friendCode = user.friend_code;
  if (!friendCode) {
    friendCode = generateFriendCode();
    await pool.query('UPDATE users SET friend_code = $1 WHERE id = $2', [friendCode, user.id]);
  }

  const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '30d' });
  return {
    status: 200,
    token,
    body: { user: { id: user.id, username: user.username, friend_code: friendCode } }
  };
}

function logoutUser(token) {
  if (token) {
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      closeUserConnections(payload.userId);
    } catch (_) {}
  }
}

async function getCurrentUser(userId) {
  const r = await pool.query(
    'SELECT id, username, display_name, friend_code FROM users WHERE id = $1',
    [userId]
  );
  const user = r.rows[0];
  if (!user) return null;

  if (!user.friend_code) {
    user.friend_code = generateFriendCode();
    await pool.query('UPDATE users SET friend_code = $1 WHERE id = $2', [user.friend_code, user.id]);
  }

  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name || user.username,
    friend_code: user.friend_code
  };
}

async function getDisplayName(userId) {
  const r = await pool.query('SELECT display_name, username FROM users WHERE id = $1', [userId]);
  const user = r.rows[0];
  return { displayName: user.display_name || user.username, username: user.username };
}

async function updateDisplayName(userId, displayName) {
  const trimmedName = displayName?.trim();
  if (!trimmedName || trimmedName.length < 2 || trimmedName.length > 50) {
    return { status: 400, body: { error: 'Имя должно быть от 2 до 50 символов' } };
  }
  await pool.query('UPDATE users SET display_name = $1 WHERE id = $2', [trimmedName, userId]);
  return { status: 200, body: { displayName: trimmedName } };
}

async function changePassword(userId, oldPassword, newPassword) {
  if (!oldPassword || !newPassword) {
    return { status: 400, body: { error: 'Старый и новый пароль обязательны' } };
  }
  if (newPassword.length < 6 || newPassword.length > 72) {
    return { status: 400, body: { error: 'Новый пароль должен быть от 6 до 72 символов' } };
  }
  const userRes = await pool.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  if (!userRes.rows[0]) return { status: 404, body: { error: 'Пользователь не найден' } };

  const isValid = await bcrypt.compare(oldPassword, userRes.rows[0].password_hash);
  if (!isValid) return { status: 401, body: { error: 'Неверный старый пароль' } };

  const newHash = await bcrypt.hash(newPassword, 12);
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, userId]);
  return { status: 200, body: { success: true } };
}

async function deleteAccount(userId, password) {
  const r = await pool.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  const user = r.rows[0];
  if (!user) return { status: 404, body: { error: 'Не найдено' } };
  if (!password || !(await bcrypt.compare(password, user.password_hash))) {
    return { status: 401, body: { error: 'Требуется пароль для удаления аккаунта' } };
  }

  const messagesResult = await pool.query('SELECT body FROM messages WHERE sender_id = $1', [userId]);
  const messages = messagesResult.rows;

  closeUserConnections(userId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM notifications WHERE message_id IN (SELECT id FROM messages WHERE sender_id = $1)', [userId]);
    await client.query('DELETE FROM notifications WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM messages WHERE sender_id = $1', [userId]);
    await client.query('DELETE FROM conversation_participants WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM friends WHERE user_id = $1 OR friend_id = $1', [userId]);
    await client.query(`
      DELETE FROM conversations
      WHERE id IN (
        SELECT c.id FROM conversations c
        LEFT JOIN conversation_participants cp ON cp.conversation_id = c.id
        GROUP BY c.id HAVING COUNT(cp.user_id) = 0
      )
    `);
    await client.query('DELETE FROM users WHERE id = $1', [userId]);
    await client.query('COMMIT');

    for (const msg of messages) {
      await removeUploadedFilesFromBody(msg.body);
    }

    return { status: 200, clearCookie: true, body: { ok: true } };
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('Delete account error:', e);
    return { status: 500, body: { error: 'Не удалось удалить аккаунт' } };
  } finally {
    client.release();
  }
}

async function listFriends(userId) {
  const r = await pool.query(`
    SELECT u.id, u.username, u.display_name, u.friend_code, u.last_seen,
           COALESCE(u.display_name, u.username) AS name
    FROM friends f
    JOIN users u ON u.id = f.friend_id
    WHERE f.user_id = $1
    ORDER BY u.username
  `, [userId]);

  return r.rows.map(u => ({ ...u, online: isUserOnline(u.id) }));
}

async function addFriendByCode(userId, friendCodeRaw) {
  const code = String(friendCodeRaw || '').trim().toUpperCase();
  if (!code) return { status: 400, body: { error: 'Требуется код друга' } };

  const other = await pool.query('SELECT id, username FROM users WHERE UPPER(friend_code) = $1', [code]);
  const friend = other.rows[0];

  if (!friend) return { status: 404, body: { error: 'Пользователь с таким кодом не найден' } };
  if (friend.id === userId) return { status: 400, body: { error: 'Нельзя добавить самого себя' } };

  try {
    await pool.query(
      'INSERT INTO friends (user_id, friend_id) VALUES ($1, $2), ($2, $1) ON CONFLICT (user_id, friend_id) DO NOTHING',
      [userId, friend.id]
    );
  } catch (e) {
    if (e.code === '23503') return { status: 400, body: { error: 'Неверный пользователь' } };
    throw e;
  }

  return { status: 200, body: { id: friend.id, username: friend.username } };
}

module.exports = {
  registerUser,
  loginUser,
  logoutUser,
  getCurrentUser,
  getDisplayName,
  updateDisplayName,
  changePassword,
  deleteAccount,
  listFriends,
  addFriendByCode,
};
