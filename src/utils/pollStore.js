const { randomUUID } = require('node:crypto');
const { sql } = require('../store');

sql.exec(`
CREATE TABLE IF NOT EXISTS scheduled_polls (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  creator_id TEXT NOT NULL,
  question TEXT NOT NULL,
  options_json TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  lease_until INTEGER,
  retry_at INTEGER,
  message_id TEXT,
  sent_at INTEGER,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_scheduled_polls_due
  ON scheduled_polls (status, scheduled_at, lease_until);
CREATE INDEX IF NOT EXISTS idx_scheduled_polls_guild
  ON scheduled_polls (guild_id, status, scheduled_at);
`);
if (!sql.prepare('PRAGMA table_info(scheduled_polls)').all().some((column) => column.name === 'retry_at')) {
  sql.exec('ALTER TABLE scheduled_polls ADD COLUMN retry_at INTEGER');
}

function toPoll(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    creatorId: row.creator_id,
    question: row.question,
    options: JSON.parse(row.options_json),
    scheduledAt: row.scheduled_at,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    leaseUntil: row.lease_until,
    messageId: row.message_id,
    sentAt: row.sent_at,
    lastError: row.last_error,
  };
}

function createPoll(input, now = Date.now()) {
  const poll = {
    id: input.id ?? randomUUID(),
    guildId: String(input.guildId ?? ''),
    channelId: String(input.channelId ?? ''),
    creatorId: String(input.creatorId ?? ''),
    question: String(input.question ?? '').trim(),
    options: Array.isArray(input.options) ? input.options.map((option) => String(option).trim()) : [],
    scheduledAt: Number(input.scheduledAt),
  };
  if (
    !poll.guildId || !poll.channelId || !poll.creatorId ||
    !poll.question || poll.question.length > 300 ||
    poll.options.length < 2 || poll.options.length > 10 ||
    poll.options.some((option) => !option || option.length > 55) ||
    new Set(poll.options.map((option) => option.toLocaleLowerCase('pt-BR'))).size !== poll.options.length ||
    !Number.isSafeInteger(poll.scheduledAt) || poll.scheduledAt <= now
  ) {
    throw new Error('INVALID_POLL');
  }
  sql.prepare(`
    INSERT INTO scheduled_polls
      (id, guild_id, channel_id, creator_id, question, options_json, scheduled_at, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(
    poll.id,
    poll.guildId,
    poll.channelId,
    poll.creatorId,
    poll.question,
    JSON.stringify(poll.options),
    poll.scheduledAt,
    now,
    now,
  );
  return getPoll(poll.id);
}

function getPoll(id) {
  return toPoll(sql.prepare('SELECT * FROM scheduled_polls WHERE id = ?').get(id));
}

function listPolls(guildId, { status = 'pending', limit = 25 } = {}) {
  const rows = sql.prepare(`
    SELECT * FROM scheduled_polls
    WHERE guild_id = ? AND status = ?
    ORDER BY scheduled_at ASC
    LIMIT ?
  `).all(String(guildId), status, Math.max(1, Math.min(25, Number(limit) || 25)));
  return rows.map(toPoll);
}

function updatePoll(id, guildId, creatorId, changes, now = Date.now()) {
  const poll = getPoll(id);
  if (!poll || poll.guildId !== String(guildId)) return { error: 'NOT_FOUND' };
  if (poll.creatorId !== String(creatorId)) return { error: 'NOT_OWNER' };
  if (poll.status !== 'pending') return { error: 'NOT_PENDING' };
  try {
    const updated = {
      ...poll,
      channelId: changes.channelId === undefined ? poll.channelId : String(changes.channelId),
      question: changes.question === undefined ? poll.question : String(changes.question).trim(),
      options: changes.options === undefined
        ? poll.options
        : Array.isArray(changes.options) ? changes.options.map((option) => String(option).trim()) : [],
      scheduledAt: changes.scheduledAt === undefined ? poll.scheduledAt : Number(changes.scheduledAt),
    };
    if (
      !updated.channelId || !updated.question || updated.question.length > 300 ||
      updated.options.length < 2 || updated.options.length > 10 ||
      updated.options.some((option) => !option || option.length > 55) ||
      new Set(updated.options.map((option) => option.toLocaleLowerCase('pt-BR'))).size !== updated.options.length ||
      !Number.isSafeInteger(updated.scheduledAt) || updated.scheduledAt <= now
    ) return { error: 'INVALID_POLL' };

    const result = sql.prepare(`
      UPDATE scheduled_polls
      SET channel_id = ?, question = ?, options_json = ?, scheduled_at = ?, retry_at = NULL, last_error = NULL, updated_at = ?
      WHERE id = ? AND guild_id = ? AND creator_id = ? AND status = 'pending'
    `).run(
      updated.channelId,
      updated.question,
      JSON.stringify(updated.options),
      updated.scheduledAt,
      now,
      String(id),
      String(guildId),
      String(creatorId),
    );
    return result.changes ? { poll: getPoll(id) } : { error: 'NOT_PENDING' };
  } catch (error) {
    if (error.message === 'INVALID_POLL') return { error: 'INVALID_POLL' };
    throw error;
  }
}

function cancelPoll(id, guildId, creatorId, now = Date.now()) {
  const result = sql.prepare(`
    UPDATE scheduled_polls
    SET status = 'cancelled', updated_at = ?
    WHERE id = ? AND guild_id = ? AND creator_id = ? AND status = 'pending'
  `).run(now, String(id), String(guildId), String(creatorId));
  if (result.changes) return { cancelled: true };
  const poll = getPoll(id);
  if (!poll || poll.guildId !== String(guildId)) return { error: 'NOT_FOUND' };
  if (poll.creatorId !== String(creatorId)) return { error: 'NOT_OWNER' };
  return { error: 'NOT_PENDING' };
}

function recoverInterrupted(now = Date.now()) {
  return sql.prepare(`
    UPDATE scheduled_polls
    SET status = 'pending', lease_until = NULL, retry_at = NULL, updated_at = ?
    WHERE status = 'sending'
  `).run(now).changes;
}

function claimDue(now = Date.now(), leaseMs = 120_000, limit = 25) {
  const transaction = sql.transaction(() => {
    const rows = sql.prepare(`
      SELECT id FROM scheduled_polls
      WHERE (status = 'pending' AND COALESCE(retry_at, scheduled_at) <= ?)
         OR (status = 'sending' AND lease_until <= ?)
      ORDER BY scheduled_at ASC
      LIMIT ?
    `).all(now, now, Math.max(1, Math.min(100, Number(limit) || 25)));
    const claim = sql.prepare(`
      UPDATE scheduled_polls
      SET status = 'sending', lease_until = ?, retry_at = NULL, updated_at = ?
      WHERE id = ? AND (
        (status = 'pending' AND COALESCE(retry_at, scheduled_at) <= ?)
        OR (status = 'sending' AND lease_until <= ?)
      )
    `);
    const ids = [];
    for (const { id } of rows) {
      if (claim.run(now + leaseMs, now, id, now, now).changes) ids.push(id);
    }
    return ids.map(getPoll);
  });
  return transaction();
}

function markSent(id, messageId, now = Date.now()) {
  return sql.prepare(`
    UPDATE scheduled_polls
    SET status = 'sent', message_id = ?, sent_at = ?, lease_until = NULL, retry_at = NULL, last_error = NULL, updated_at = ?
    WHERE id = ? AND status = 'sending'
  `).run(String(messageId), now, now, String(id)).changes > 0;
}

function markFailed(id, error, now = Date.now()) {
  return sql.prepare(`
    UPDATE scheduled_polls
    SET status = 'pending', lease_until = NULL, retry_at = ?, last_error = ?, updated_at = ?
    WHERE id = ? AND status = 'sending'
  `).run(now + 5 * 60_000, String(error).slice(0, 1000), now, String(id)).changes > 0;
}

module.exports = {
  createPoll,
  getPoll,
  listPolls,
  updatePoll,
  cancelPoll,
  recoverInterrupted,
  claimDue,
  markSent,
  markFailed,
};
