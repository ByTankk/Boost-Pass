import { DatabaseSync } from 'node:sqlite';

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS grants (
      guild_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      retry_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, role_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS replies (
      channel_id TEXT NOT NULL,
      message_id TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL,
      retry_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS grants_by_expiry ON grants (expires_at);
    CREATE INDEX IF NOT EXISTS replies_by_expiry ON replies (expires_at);
  `);

  const getGrant = db.prepare(`
    SELECT expires_at AS expiresAt FROM grants WHERE guild_id = ? AND role_id = ? AND user_id = ?
  `);
  const saveGrant = db.prepare(`
    INSERT INTO grants (guild_id, role_id, user_id, expires_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (guild_id, role_id, user_id)
    DO UPDATE SET expires_at = excluded.expires_at, retry_at = 0
  `);
  const dueGrants = db.prepare(`
    SELECT guild_id AS guildId, role_id AS roleId, user_id AS userId
    FROM grants WHERE expires_at <= ? AND retry_at <= ?
  `);
  const deleteGrant = db.prepare('DELETE FROM grants WHERE guild_id = ? AND role_id = ? AND user_id = ?');
  const retryGrant = db.prepare('UPDATE grants SET retry_at = ? WHERE guild_id = ? AND role_id = ? AND user_id = ?');

  const saveReply = db.prepare('INSERT INTO replies (channel_id, message_id, expires_at) VALUES (?, ?, ?)');
  const dueReplies = db.prepare(`
    SELECT channel_id AS channelId, message_id AS messageId
    FROM replies WHERE expires_at <= ? AND retry_at <= ?
  `);
  const deleteReply = db.prepare('DELETE FROM replies WHERE message_id = ?');
  const retryReply = db.prepare('UPDATE replies SET retry_at = ? WHERE message_id = ?');

  return {
    getGrant: ({ guildId, roleId, userId }) => getGrant.get(guildId, roleId, userId),
    saveGrant: ({ guildId, roleId, userId }, expiresAt) => saveGrant.run(guildId, roleId, userId, expiresAt),
    dueGrants: (now) => dueGrants.all(now, now),
    deleteGrant: ({ guildId, roleId, userId }) => deleteGrant.run(guildId, roleId, userId),
    retryGrant: ({ guildId, roleId, userId }, retryAt) => retryGrant.run(retryAt, guildId, roleId, userId),
    saveReply: (channelId, messageId, expiresAt) => saveReply.run(channelId, messageId, expiresAt),
    dueReplies: (now) => dueReplies.all(now, now),
    deleteReply: (messageId) => deleteReply.run(messageId),
    retryReply: (messageId, retryAt) => retryReply.run(retryAt, messageId),
    close: () => db.close(),
  };
}
