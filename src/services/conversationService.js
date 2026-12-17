const crypto = require('crypto');
const { pool } = require('../config/db');
const { MAX_MUTE_MINUTES } = require('../config');
const { isUserOnline, broadcastToUser } = require('../sockets/sseManager');

async function listConversations(userId) {
  const r = await pool.query(`
    SELECT 
      c.id, c.created_at, c.is_group, c.title, c.is_channel,
      COALESCE(
        json_agg(
          DISTINCT jsonb_build_object(
            'id', u.id, 'username', u.username, 'display_name', u.display_name,
            'name', COALESCE(u.display_name, u.username),
            'role', cp.role, 'last_seen', u.last_seen
          )
        ), '[]'::json
      ) AS participants,
      MAX(m.created_at) AS last_at,
      (
        SELECT jsonb_build_object(
          'id', m2.id, 'body', m2.body, 'sender_id', m2.sender_id,
          'sender_username', u2.username, 'created_at', m2.created_at
        )
        FROM messages m2
        JOIN users u2 ON u2.id = m2.sender_id
        WHERE m2.conversation_id = c.id
        ORDER BY m2.created_at DESC LIMIT 1
      ) AS last_message
    FROM conversations c
    JOIN conversation_participants cp ON cp.conversation_id = c.id
    JOIN users u ON u.id = cp.user_id
    LEFT JOIN messages m ON m.conversation_id = c.id
    WHERE c.id IN (SELECT conversation_id FROM conversation_participants WHERE user_id = $1)
    GROUP BY c.id
    ORDER BY last_at DESC NULLS LAST
  `, [userId]);

  return r.rows.map(row => {
    const participants = row.participants || [];
    const otherUsers = participants
      .filter(p => p.id !== userId)
      .map(p => ({ ...p, online: isUserOnline(p.id) }));
    return {
      id: row.id,
      isGroup: row.is_group || false,
      isChannel: row.is_channel || false,
      title: row.title,
      participants,
      otherUsers,
      otherUser: !row.is_group && otherUsers.length > 0 ? otherUsers[0] : null,
      lastMessage: row.last_message ? row.last_message.body : null,
      lastMessageData: row.last_message,
      lastAt: row.last_at,
      createdAt: row.created_at
    };
  });
}

async function createDm(userId, otherUserIdRaw) {
  const otherId = parseInt(otherUserIdRaw, 10);
  if (!otherId || otherId <= 0 || otherId === userId) {
    return { status: 400, body: { error: 'Требуется корректный другой пользователь' } };
  }

  const userExists = await pool.query('SELECT id FROM users WHERE id = $1', [otherId]);
  if (!userExists.rows.length) return { status: 404, body: { error: 'Пользователь не найден' } };

  const isFriend = await pool.query(
    'SELECT 1 FROM friends WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1)',
    [userId, otherId]
  );
  if (!isFriend.rows.length) return { status: 403, body: { error: 'Сначала добавьте этого пользователя в друзья' } };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user1 = Math.min(userId, otherId);
    const user2 = Math.max(userId, otherId);

    const insertResult = await client.query(
      `INSERT INTO conversations (is_group, user1_id, user2_id)
       VALUES (false, $1, $2)
       ON CONFLICT (user1_id, user2_id) WHERE is_group = false
       DO NOTHING RETURNING id`,
      [user1, user2]
    );

    let conversationId;
    if (insertResult.rows.length > 0) {
      conversationId = insertResult.rows[0].id;
      await client.query(
        'INSERT INTO conversation_participants (conversation_id, user_id) VALUES ($1, $2), ($1, $3)',
        [conversationId, userId, otherId]
      );
    } else {
      const sel = await client.query(
        'SELECT id FROM conversations WHERE user1_id = $1 AND user2_id = $2 AND is_group = false',
        [user1, user2]
      );
      conversationId = sel.rows[0].id;
    }

    await client.query('COMMIT');
    broadcastToUser(otherId, { type: 'new_dm', conversationId });
    return { status: 200, body: { conversationId } };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function createGroupOrChannel(userId, title, userIds, isChannel = false) {
  if (!title?.trim() || !Array.isArray(userIds) || userIds.length < 1) {
    return { status: 400, body: { error: 'Название и хотя бы один другой пользователь обязательны' } };
  }

  const otherUserIds = userIds.map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0 && id !== userId);
  if (!otherUserIds.length) {
    return { status: 400, body: { error: 'Требуется хотя бы один корректный ID другого пользователя' } };
  }

  for (const uid of otherUserIds) {
    const exists = await pool.query('SELECT id FROM users WHERE id = $1', [uid]);
    if (!exists.rows.length) return { status: 404, body: { error: `Пользователь с ID ${uid} не существует` } };
    const isFriend = await pool.query(
      'SELECT 1 FROM friends WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1)',
      [userId, uid]
    );
    if (!isFriend.rows.length) return { status: 403, body: { error: `Пользователь ${uid} не ваш друг` } };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ins = isChannel
      ? await client.query(
          'INSERT INTO conversations (is_group, is_channel, title) VALUES (true, true, $1) RETURNING id',
          [title.trim()]
        )
      : await client.query(
          'INSERT INTO conversations (is_group, title) VALUES (true, $1) RETURNING id',
          [title.trim()]
        );
    const cid = ins.rows[0].id;
    for (const uid of [userId, ...otherUserIds]) {
      await client.query(
        'INSERT INTO conversation_participants (conversation_id, user_id, role) VALUES ($1, $2, $3)',
        [cid, uid, uid === userId ? 'owner' : 'member']
      );
    }
    await client.query('COMMIT');
    for (const uid of otherUserIds) {
      if (isChannel) {
        broadcastToUser(uid, { type: 'new_channel', conversationId: cid, channelTitle: title.trim() });
      } else {
        broadcastToUser(uid, { type: 'new_group', conversationId: cid, groupTitle: title.trim() });
      }
    }
    return { status: 200, body: { conversationId: cid } };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function getGroupById(userId, groupIdRaw) {
  const groupId = parseInt(groupIdRaw, 10);
  if (isNaN(groupId) || groupId <= 0) return { status: 400, body: { error: 'Неверный ID группы' } };

  const result = await pool.query(`
    SELECT c.id, c.title, c.created_at, c.is_channel,
           json_agg(json_build_object(
             'id', u.id, 'username', u.username, 'display_name', u.display_name,
             'name', COALESCE(u.display_name, u.username),
             'role', cp.role, 'muted_until', cp.muted_until, 'last_seen', u.last_seen
           )) as participants
    FROM conversations c
    JOIN conversation_participants cp ON cp.conversation_id = c.id
    JOIN users u ON u.id = cp.user_id
    WHERE c.id = $1 AND c.is_group = true
    GROUP BY c.id
  `, [groupId]);

  if (!result.rows.length) return { status: 404, body: { error: 'Группа не найдена' } };

  const group = result.rows[0];
  if (!group.participants.some(p => p.id === userId)) {
    return { status: 403, body: { error: 'Вы не участник этой группы' } };
  }

  group.participants = group.participants.map(p => ({ ...p, online: isUserOnline(p.id) }));
  return { status: 200, body: { ...group, isChannel: group.is_channel || false } };
}

async function createInvite(userId, convIdRaw, baseUrl) {
  const convId = parseInt(convIdRaw, 10);
  if (isNaN(convId)) return { status: 400, body: { error: 'Invalid conversation ID' } };

  const convCheck = await pool.query('SELECT is_group FROM conversations WHERE id = $1', [convId]);
  if (!convCheck.rows.length || !convCheck.rows[0].is_group) {
    return { status: 400, body: { error: 'Only groups and channels can have invites' } };
  }

  const roleRes = await pool.query(
    'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [convId, userId]
  );
  if (!roleRes.rows.length) return { status: 403, body: { error: 'Not a member' } };
  const role = roleRes.rows[0].role;
  if (role !== 'owner' && role !== 'admin') {
    return { status: 403, body: { error: 'Only owners and admins can create invites' } };
  }

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  await pool.query(
    `INSERT INTO group_invites (conversation_id, token, created_by, expires_at, max_uses, uses)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [convId, token, userId, expiresAt, null, 0]
  );

  const inviteLink = `${baseUrl}/?join=${token}`;
  return { status: 200, body: { link: inviteLink, token } };
}

async function joinByInvite(userId, token) {
  if (!token || typeof token !== 'string' || token.length > 128) {
    return { status: 400, body: { error: 'Token required' } };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inviteRes = await client.query(
      'SELECT id, conversation_id, expires_at, max_uses, uses FROM group_invites WHERE token = $1 FOR UPDATE',
      [token]
    );
    if (!inviteRes.rows.length) return { status: 404, body: { error: 'Invalid or expired invite' } };

    const invite = inviteRes.rows[0];
    if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
      await client.query('DELETE FROM group_invites WHERE id = $1', [invite.id]);
      return { status: 410, body: { error: 'Invite expired' } };
    }
    if (invite.max_uses !== null && invite.uses >= invite.max_uses) {
      await client.query('DELETE FROM group_invites WHERE id = $1', [invite.id]);
      return { status: 410, body: { error: 'Invite already used' } };
    }

    const conversationId = invite.conversation_id;
    const memberCheck = await client.query(
      'SELECT 1 FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
      [conversationId, userId]
    );
    if (!memberCheck.rows.length) {
      await client.query(
        'INSERT INTO conversation_participants (conversation_id, user_id, role) VALUES ($1, $2, $3)',
        [conversationId, userId, 'member']
      );
      const newUses = invite.uses + 1;
      if (invite.max_uses !== null && newUses >= invite.max_uses) {
        await client.query('DELETE FROM group_invites WHERE id = $1', [invite.id]);
      } else {
        await client.query('UPDATE group_invites SET uses = $1 WHERE id = $2', [newUses, invite.id]);
      }
    }

    await client.query('COMMIT');
    return { status: 200, body: { conversationId } };
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Join error:', err);
    return { status: 500, body: { error: 'Failed to join' } };
  } finally {
    client.release();
  }
}

async function leaveGroup(userId, groupIdRaw) {
  const groupId = parseInt(groupIdRaw, 10);
  if (isNaN(groupId) || groupId <= 0) return { status: 400, body: { error: 'Неверный ID группы' } };

  const check = await pool.query(`
    SELECT c.is_group, cp.role FROM conversations c
    JOIN conversation_participants cp ON cp.conversation_id = c.id
    WHERE c.id = $1 AND cp.user_id = $2
  `, [groupId, userId]);

  if (!check.rows.length || !check.rows[0].is_group) {
    return { status: 404, body: { error: 'Группа не найдена или вы не участник' } };
  }

  const isOwner = check.rows[0].role === 'owner';

  if (isOwner) {
    const admins = await pool.query(
      `SELECT user_id FROM conversation_participants WHERE conversation_id = $1 AND role = 'admin' AND user_id != $2`,
      [groupId, userId]
    );
    let newOwnerId;
    if (admins.rows.length > 0) {
      newOwnerId = admins.rows[Math.floor(Math.random() * admins.rows.length)].user_id;
    } else {
      const members = await pool.query(
        'SELECT user_id FROM conversation_participants WHERE conversation_id = $1 AND user_id != $2',
        [groupId, userId]
      );
      if (members.rows.length > 0) {
        newOwnerId = members.rows[Math.floor(Math.random() * members.rows.length)].user_id;
      }
    }
    if (newOwnerId) {
      await pool.query(
        `UPDATE conversation_participants SET role = 'owner' WHERE conversation_id = $1 AND user_id = $2`,
        [groupId, newOwnerId]
      );
      const participants = await pool.query(
        'SELECT user_id FROM conversation_participants WHERE conversation_id = $1', [groupId]
      );
      for (const row of participants.rows) {
        broadcastToUser(row.user_id, { type: 'owner_changed', conversationId: groupId, newOwnerId });
      }
    }
  }

  await pool.query(
    'DELETE FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, userId]
  );

  const left = await pool.query(
    'SELECT COUNT(*)::int AS c FROM conversation_participants WHERE conversation_id = $1', [groupId]
  );
  if (left.rows[0].c === 0) {
    await pool.query('DELETE FROM conversations WHERE id = $1', [groupId]);
  }

  return { status: 200, body: { success: true } };
}

async function listGroupMembers(userId, groupIdRaw) {
  const groupId = parseInt(groupIdRaw, 10);
  if (isNaN(groupId) || groupId <= 0) return { status: 400, body: { error: 'Неверный ID группы' } };

  const groupCheck = await pool.query('SELECT is_group FROM conversations WHERE id = $1', [groupId]);
  if (!groupCheck.rows.length) return { status: 404, body: { error: 'Группа не найдена' } };
  if (!groupCheck.rows[0].is_group) return { status: 400, body: { error: 'Это не группа' } };

  const memberCheck = await pool.query(
    'SELECT 1 FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, userId]
  );
  if (!memberCheck.rows.length) return { status: 403, body: { error: 'Вы не участник этой группы' } };

  const r = await pool.query(`
    SELECT u.id, u.username, u.display_name, cp.role
    FROM conversation_participants cp
    JOIN users u ON u.id = cp.user_id
    WHERE cp.conversation_id = $1
  `, [groupId]);

  return { status: 200, body: r.rows };
}

async function addGroupMember(userId, groupIdRaw, targetUserIdRaw) {
  const groupId = parseInt(groupIdRaw, 10);
  const targetUserId = parseInt(targetUserIdRaw, 10);

  if (isNaN(groupId) || groupId <= 0) return { status: 400, body: { error: 'Неверный ID группы' } };
  if (isNaN(targetUserId) || targetUserId <= 0) return { status: 400, body: { error: 'Требуется корректный ID пользователя' } };

  const convRes = await pool.query('SELECT id, title, is_group FROM conversations WHERE id = $1', [groupId]);
  if (!convRes.rows.length) return { status: 404, body: { error: 'Чат не найден' } };
  if (!convRes.rows[0].is_group) return { status: 400, body: { error: 'Это не группа' } };

  const roleRes = await pool.query(
    'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, userId]
  );
  if (!roleRes.rows.length) return { status: 403, body: { error: 'Вы не участник этой группы' } };
  const userRole = roleRes.rows[0].role;
  if (userRole !== 'owner' && userRole !== 'admin') {
    return { status: 403, body: { error: 'Только владельцы и администраторы могут добавлять участников' } };
  }

  const userRes = await pool.query('SELECT id, username FROM users WHERE id = $1', [targetUserId]);
  if (!userRes.rows.length) return { status: 404, body: { error: 'Пользователь не найден' } };

  const existing = await pool.query(
    'SELECT 1 FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, targetUserId]
  );
  if (existing.rows.length) return { status: 400, body: { error: 'Пользователь уже в группе' } };

  const friendCheck = await pool.query(
    'SELECT 1 FROM friends WHERE (user_id = $1 AND friend_id = $2) OR (user_id = $2 AND friend_id = $1)',
    [userId, targetUserId]
  );
  if (!friendCheck.rows.length) return { status: 403, body: { error: 'Вы можете добавлять только друзей' } };

  await pool.query(
    'INSERT INTO conversation_participants (conversation_id, user_id, role) VALUES ($1, $2, $3)',
    [groupId, targetUserId, 'member']
  );

  const participantsRes = await pool.query(
    'SELECT user_id FROM conversation_participants WHERE conversation_id = $1', [groupId]
  );

  broadcastToUser(targetUserId, { type: 'added_to_group', conversationId: groupId, groupTitle: convRes.rows[0].title });
  const memberAddedPayload = {
    type: 'member_added',
    conversationId: groupId,
    userId: targetUserId,
    user: { id: userRes.rows[0].id, username: userRes.rows[0].username, role: 'member' }
  };
  for (const { user_id } of participantsRes.rows) {
    if (user_id !== targetUserId) broadcastToUser(user_id, memberAddedPayload);
  }

  return { status: 200, body: { success: true } };
}

async function promoteMember(userId, groupIdRaw, targetUserIdRaw) {
  const groupId = parseInt(groupIdRaw, 10);
  const targetUserId = parseInt(targetUserIdRaw, 10);
  if (isNaN(groupId) || groupId <= 0 || isNaN(targetUserId) || targetUserId <= 0) {
    return { status: 400, body: { error: 'Неверные параметры' } };
  }
  const requester = await pool.query(
    'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, userId]
  );
  if (!requester.rows.length || requester.rows[0].role !== 'owner') {
    return { status: 403, body: { error: 'Только владелец группы может назначать администраторов' } };
  }
  await pool.query(
    `UPDATE conversation_participants SET role = 'admin' WHERE conversation_id = $1 AND user_id = $2`,
    [groupId, targetUserId]
  );
  return { status: 200, body: { success: true } };
}

async function demoteMember(userId, groupIdRaw, targetUserIdRaw) {
  const groupId = parseInt(groupIdRaw, 10);
  const targetUserId = parseInt(targetUserIdRaw, 10);
  if (isNaN(groupId) || groupId <= 0 || isNaN(targetUserId) || targetUserId <= 0) {
    return { status: 400, body: { error: 'Неверные параметры' } };
  }
  const requester = await pool.query(
    'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, userId]
  );
  if (!requester.rows.length || requester.rows[0].role !== 'owner') {
    return { status: 403, body: { error: 'Только владелец группы может снимать администраторов' } };
  }
  await pool.query(
    `UPDATE conversation_participants SET role = 'member' WHERE conversation_id = $1 AND user_id = $2 AND role = 'admin'`,
    [groupId, targetUserId]
  );
  return { status: 200, body: { success: true } };
}

async function muteMember(userId, groupIdRaw, targetUserIdRaw, minutesRaw) {
  const groupId = parseInt(groupIdRaw, 10);
  const targetUserId = parseInt(targetUserIdRaw, 10);
  const muteMinutes = parseInt(minutesRaw, 10);

  if (isNaN(groupId) || groupId <= 0 || isNaN(targetUserId) || targetUserId <= 0 || isNaN(muteMinutes) || muteMinutes < 1) {
    return { status: 400, body: { error: 'Неверные параметры' } };
  }
  if (muteMinutes > MAX_MUTE_MINUTES) {
    return { status: 400, body: { error: `Максимальная длительность мута: ${MAX_MUTE_MINUTES} минут` } };
  }

  const requester = await pool.query(
    'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, userId]
  );
  if (!requester.rows.length) return { status: 404, body: { error: 'Not a member' } };
  const reqRole = requester.rows[0].role;
  if (reqRole !== 'owner' && reqRole !== 'admin') {
    return { status: 403, body: { error: 'Только администраторы могут заглушать участников' } };
  }

  const target = await pool.query(
    'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, targetUserId]
  );
  if (!target.rows.length) return { status: 404, body: { error: 'User not in group' } };
  const tgtRole = target.rows[0].role;
  if (tgtRole === 'owner') return { status: 403, body: { error: 'Нельзя заглушить владельца' } };
  if (tgtRole === 'admin' && reqRole !== 'owner') {
    return { status: 403, body: { error: 'Только владелец может заглушать администраторов' } };
  }

  await pool.query(
    `UPDATE conversation_participants SET muted_until = NOW() + ($1 * interval '1 minute') WHERE conversation_id = $2 AND user_id = $3`,
    [muteMinutes, groupId, targetUserId]
  );
  return { status: 200, body: { success: true } };
}

async function unmuteMember(userId, groupIdRaw, targetUserIdRaw) {
  const groupId = parseInt(groupIdRaw, 10);
  const targetUserId = parseInt(targetUserIdRaw, 10);
  if (isNaN(groupId) || groupId <= 0 || isNaN(targetUserId) || targetUserId <= 0) {
    return { status: 400, body: { error: 'Неверные параметры' } };
  }
  const requester = await pool.query(
    'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, userId]
  );
  if (!requester.rows.length) return { status: 404, body: { error: 'Not a member' } };
  if (requester.rows[0].role !== 'owner' && requester.rows[0].role !== 'admin') {
    return { status: 403, body: { error: 'Только администраторы могут разглушать участников' } };
  }
  await pool.query(
    'UPDATE conversation_participants SET muted_until = NULL WHERE conversation_id = $1 AND user_id = $2',
    [groupId, targetUserId]
  );
  return { status: 200, body: { success: true } };
}

async function kickMember(userId, groupIdRaw, targetUserIdRaw) {
  const groupId = parseInt(groupIdRaw, 10);
  const targetUserId = parseInt(targetUserIdRaw, 10);
  if (isNaN(groupId) || groupId <= 0 || isNaN(targetUserId) || targetUserId <= 0) {
    return { status: 400, body: { error: 'Неверные параметры' } };
  }
  if (targetUserId === userId) return { status: 400, body: { error: 'Нельзя кикнуть самого себя' } };

  const allParticipants = await pool.query(
    'SELECT user_id FROM conversation_participants WHERE conversation_id = $1', [groupId]
  );
  const allUserIds = allParticipants.rows.map(r => r.user_id);

  const requester = await pool.query(
    'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, userId]
  );
  if (!requester.rows.length) return { status: 404, body: { error: 'Not a member' } };
  const reqRole = requester.rows[0].role;
  if (reqRole !== 'owner' && reqRole !== 'admin') {
    return { status: 403, body: { error: 'Только администраторы могут кикать участников' } };
  }

  const target = await pool.query(
    'SELECT role FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, targetUserId]
  );
  if (!target.rows.length) return { status: 404, body: { error: 'User not in group' } };
  const tgtRole = target.rows[0].role;
  if (tgtRole === 'owner') return { status: 403, body: { error: 'Нельзя кикнуть владельца' } };
  if (tgtRole === 'admin' && reqRole !== 'owner') {
    return { status: 403, body: { error: 'Только владелец может кикать администраторов' } };
  }

  await pool.query(
    'DELETE FROM conversation_participants WHERE conversation_id = $1 AND user_id = $2',
    [groupId, targetUserId]
  );

  const remaining = await pool.query(
    'SELECT COUNT(*)::int AS c FROM conversation_participants WHERE conversation_id = $1', [groupId]
  );

  if (remaining.rows[0].c === 0) {
    const payload = { type: 'group_deleted', conversationId: groupId };
    for (const uid of allUserIds) broadcastToUser(uid, payload);
  } else {
    broadcastToUser(targetUserId, { type: 'kicked_from_group', conversationId: groupId });
    const memberRemovedPayload = { type: 'member_removed', conversationId: groupId, userId: targetUserId };
    for (const uid of allUserIds) {
      if (uid !== targetUserId) broadcastToUser(uid, memberRemovedPayload);
    }
  }

  return { status: 200, body: { success: true } };
}

module.exports = {
  listConversations,
  createDm,
  createGroupOrChannel,
  getGroupById,
  createInvite,
  joinByInvite,
  leaveGroup,
  listGroupMembers,
  addGroupMember,
  promoteMember,
  demoteMember,
  muteMember,
  unmuteMember,
  kickMember,
};
