const dns = require('dns');
const { Pool } = require('pg');

if (typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

function getSslConfig() {
  const url = process.env.DATABASE_URL || '';
  if (!url || url.includes('sslmode=disable')) return false;
  try {
    const hostname = new URL(url).hostname;
    if (hostname === 'localhost' || hostname === '127.0.0.1') return false;
    // Render internal DB URLs have no dots (e.g. dpg-xxxxx-a)
    if (process.env.RENDER && !hostname.includes('.')) return false;
  } catch {
    if (process.env.RENDER) return false;
  }
  return { rejectUnauthorized: false };
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: getSslConfig(),
  connectionTimeoutMillis: 15000,
  statement_timeout: 30000,
  max: 20,
  idleTimeoutMillis: 30000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});

pool.on('connect', (client) => {
  client.query("SET client_encoding TO 'UTF8'");
});

pool.on('error', (err) => {
  console.error('Unexpected DB pool error:', err);
});

async function initDb(retries = 5) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    let client;
    try {
      client = await pool.connect();

      // 1. Таблица users
      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          username VARCHAR(64) UNIQUE NOT NULL,
          password_hash VARCHAR(255) NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ DEFAULT NOW()`);
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS friend_code VARCHAR(16) UNIQUE`);
      await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name VARCHAR(64)`);

      // 2. Таблица conversations
      await client.query(`
        CREATE TABLE IF NOT EXISTS conversations (
          id SERIAL PRIMARY KEY,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      await client.query(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS is_group BOOLEAN DEFAULT false`);
      await client.query(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS title TEXT`);
      await client.query(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS user1_id INTEGER`);
      await client.query(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS user2_id INTEGER`);
      await client.query(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS is_channel BOOLEAN DEFAULT false`);

      // 3. Таблица conversation_participants
      await client.query(`
        CREATE TABLE IF NOT EXISTS conversation_participants (
          conversation_id INT REFERENCES conversations(id) ON DELETE CASCADE,
          user_id INT REFERENCES users(id) ON DELETE CASCADE,
          PRIMARY KEY (conversation_id, user_id)
        );
      `);
      await client.query(`ALTER TABLE conversation_participants ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'member'`);
      await client.query(`ALTER TABLE conversation_participants ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ`);

      // 4. Заполнение user1_id, user2_id для существующих DM
      await client.query(`
        UPDATE conversations c SET
          user1_id = sub.user1,
          user2_id = sub.user2
        FROM (
          SELECT c.id,
                MIN(cp.user_id) as user1,
                MAX(cp.user_id) as user2
          FROM conversations c
          JOIN conversation_participants cp ON cp.conversation_id = c.id
          WHERE c.is_group = false AND (c.user1_id IS NULL OR c.user2_id IS NULL)
          GROUP BY c.id
          HAVING COUNT(cp.user_id) = 2
        ) sub
        WHERE c.id = sub.id
      `);

      // 5. Таблица friends
      await client.query(`
        CREATE TABLE IF NOT EXISTS friends (
          user_id INT REFERENCES users(id) ON DELETE CASCADE,
          friend_id INT REFERENCES users(id) ON DELETE CASCADE,
          PRIMARY KEY (user_id, friend_id),
          CHECK (user_id != friend_id)
        );
      `);

      // 6. Таблица messages
      await client.query(`
        CREATE TABLE IF NOT EXISTS messages (
          id SERIAL PRIMARY KEY,
          conversation_id INT REFERENCES conversations(id) ON DELETE CASCADE,
          sender_id INT REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL
        );
      `);

      // 7. Таблица reactions
      await client.query(`
        CREATE TABLE IF NOT EXISTS reactions (
          id SERIAL PRIMARY KEY,
          message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          emoji VARCHAR(50) NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(message_id, user_id, emoji)
        );
      `);

      // 8. Таблица notifications
      await client.query(`
        CREATE TABLE IF NOT EXISTS notifications (
          id SERIAL PRIMARY KEY,
          user_id INT REFERENCES users(id) ON DELETE CASCADE,
          conversation_id INT REFERENCES conversations(id) ON DELETE CASCADE,
          message_id INT REFERENCES messages(id) ON DELETE CASCADE,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      // 9. Таблица push_subscriptions
      await client.query(`
        CREATE TABLE IF NOT EXISTS push_subscriptions (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          endpoint TEXT NOT NULL,
          keys_auth TEXT NOT NULL,
          keys_p256dh TEXT NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          UNIQUE(user_id, endpoint)
        );
      `);

      // 10. Таблица group_invites
      await client.query(`
        CREATE TABLE IF NOT EXISTS group_invites (
          id SERIAL PRIMARY KEY,
          conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          token VARCHAR(64) UNIQUE NOT NULL,
          created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          expires_at TIMESTAMPTZ,
          max_uses INTEGER DEFAULT 1,
          uses INTEGER DEFAULT 0
        );
      `);

      // 11. Индексы
      await client.query(`CREATE INDEX IF NOT EXISTS idx_users_last_seen ON users(last_seen);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_friends_user ON friends(user_id);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_friends_friend ON friends(friend_id);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_group_invites_token ON group_invites(token);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at DESC);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_notifications_user_conversation ON notifications(user_id, conversation_id);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_reactions_message ON reactions(message_id);`);
      await client.query(`CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id);`);

      // 12. Уникальный индекс для DM
      await client.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_dm 
        ON conversations (user1_id, user2_id) 
        WHERE is_group = false
      `);

      console.log(`Database initialized successfully (attempt ${attempt})`);
      return;
    } catch (err) {
      lastError = err;
      console.error(`Database init attempt ${attempt}/${retries} failed:`, err.message);
      if (attempt < retries) {
        const delay = 2000 * Math.pow(2, attempt - 1);
        console.log(`Retrying in ${delay}ms...`);
        await new Promise(r => setTimeout(r, delay));
      }
    } finally {
      if (client) {
        try { client.release(); } catch (e) {}
      }
    }
  }
  throw lastError;
}

async function runStartupMigrations() {
  const client = await pool.connect();
  try {
    await client.query(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS user1_id INTEGER, ADD COLUMN IF NOT EXISTS user2_id INTEGER`);
    await client.query(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS is_channel BOOLEAN DEFAULT false`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen TIMESTAMPTZ DEFAULT NOW()`);
    await client.query(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL`);
    console.log('All columns added/verified');
  } catch (err) {
    console.error('Failed to add columns:', err);
    throw err;
  } finally {
    client.release();
  }

  const clientIdx = await pool.connect();
  try {
    await clientIdx.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_dm 
      ON conversations (user1_id, user2_id) WHERE is_group = false
    `);
  } catch (err) {
    console.error('Failed to create DM index:', err);
  } finally {
    clientIdx.release();
  }

  const clientFK = await pool.connect();
  try {
    await clientFK.query(`
      ALTER TABLE conversations 
      DROP CONSTRAINT IF EXISTS conversations_user1_id_fkey,
      DROP CONSTRAINT IF EXISTS conversations_user2_id_fkey
    `);
    await clientFK.query(`
      ALTER TABLE conversations 
      ADD CONSTRAINT conversations_user1_id_fkey FOREIGN KEY (user1_id) REFERENCES users(id) ON DELETE CASCADE,
      ADD CONSTRAINT conversations_user2_id_fkey FOREIGN KEY (user2_id) REFERENCES users(id) ON DELETE CASCADE
    `);
  } catch (err) {
    console.error('Failed to recreate foreign keys:', err);
  } finally {
    clientFK.release();
  }
}

module.exports = { pool, initDb, runStartupMigrations };