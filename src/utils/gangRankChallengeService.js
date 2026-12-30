const gangStore = require('../store');
const { sql, transaction } = gangStore;

const DODGE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const FORCED_COOLDOWN_MS = 24 * 60 * 60 * 1000;

const toChallenge = (row) => row && ({
  id: row.id,
  guildId: row.guild_id,
  challengerGangId: row.challenger_gang_id,
  defenderGangId: row.defender_gang_id,
  challengerUserId: row.challenger_user_id,
  defenderUserId: row.defender_user_id,
  ticketChannelId: row.ticket_channel_id,
  panelMessageId: row.panel_message_id,
  matchId: row.match_id,
  rules: row.rules,
  size: row.size,
  rounds: row.rounds,
  scheduled: row.scheduled,
  confirmedChallenger: Boolean(row.confirmed_challenger),
  confirmedDefender: Boolean(row.confirmed_defender),
  status: row.status,
  createdAt: row.created_at,
  finishedAt: row.finished_at,
  deadlineAt: row.deadline_at,
  dodgeUsedAt: row.dodge_used_at,
  cooldownsAppliedAt: row.cooldowns_applied_at,
  walkover: Boolean(row.walkover),
});

const get = (id) => toChallenge(sql.prepare('SELECT * FROM gang_rank_challenges WHERE id = ?').get(id));
const getByMatch = (matchId) =>
  toChallenge(sql.prepare('SELECT * FROM gang_rank_challenges WHERE match_id = ?').get(matchId));

function create(challenge) {
  sql.prepare(
    `INSERT INTO gang_rank_challenges
      (id, guild_id, challenger_gang_id, defender_gang_id, challenger_user_id, defender_user_id,
       ticket_channel_id, panel_message_id, rules, size, rounds, scheduled, status, created_at, deadline_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).run(
    challenge.id,
    challenge.guildId,
    challenge.challengerGangId,
    challenge.defenderGangId,
    challenge.challengerUserId,
    challenge.defenderUserId,
    challenge.ticketChannelId ?? null,
    challenge.panelMessageId ?? null,
    challenge.rules,
    challenge.size,
    challenge.rounds,
    challenge.scheduled,
    Date.now(),
    challenge.deadlineAt ?? Date.now() + 24 * 60 * 60 * 1000,
  );
  return get(challenge.id);
}

function update(id, fields) {
  const columns = {
    ticketChannelId: 'ticket_channel_id',
    panelMessageId: 'panel_message_id',
    matchId: 'match_id',
    rules: 'rules',
    size: 'size',
    rounds: 'rounds',
    scheduled: 'scheduled',
    confirmedChallenger: 'confirmed_challenger',
    confirmedDefender: 'confirmed_defender',
    status: 'status',
    finishedAt: 'finished_at',
    deadlineAt: 'deadline_at',
    dodgeUsedAt: 'dodge_used_at',
    cooldownsAppliedAt: 'cooldowns_applied_at',
    walkover: 'walkover',
  };
  const entries = Object.entries(fields).filter(([key]) => columns[key]);
  if (entries.length) {
    sql.prepare(
      `UPDATE gang_rank_challenges SET ${entries.map(([key]) => `${columns[key]} = ?`).join(', ')} WHERE id = ?`,
    ).run(
      ...entries.map(([key, value]) => key === 'walkover' || typeof value === 'boolean' ? Number(value) : value),
      id,
    );
  }
  return get(id);
}

function findActiveForGang(guildId, gangId) {
  return toChallenge(
    sql.prepare(
      `SELECT * FROM gang_rank_challenges
       WHERE guild_id = ? AND status IN ('pending', 'negotiating', 'playing')
         AND (challenger_gang_id = ? OR defender_gang_id = ?)
       ORDER BY created_at DESC LIMIT 1`,
    ).get(guildId, gangId, gangId),
  );
}

function dueChallenges(now = Date.now()) {
  return sql.prepare(
    `SELECT * FROM gang_rank_challenges
     WHERE status IN ('pending', 'negotiating') AND deadline_at IS NOT NULL AND deadline_at <= ?
     ORDER BY deadline_at`,
  ).all(now).map(toChallenge);
}

function claimExpired(challengeId, now = Date.now()) {
  return sql.prepare(
    `UPDATE gang_rank_challenges SET status = 'resolving'
     WHERE id = ? AND status IN ('pending', 'negotiating') AND deadline_at <= ?`,
  ).run(challengeId, now).changes > 0;
}

function releaseExpiredClaim(challengeId, status) {
  sql.prepare(
    `UPDATE gang_rank_challenges SET status = ? WHERE id = ? AND status = 'resolving'`,
  ).run(status, challengeId);
}

function dodgeStatus(guildId, gangId, now = Date.now()) {
  const usage = sql.prepare(
    'SELECT used_at FROM forced_dodge_usage WHERE guild_id = ? AND gang_id = ?',
  ).get(guildId, gangId);
  const availableAt = usage ? usage.used_at + DODGE_COOLDOWN_MS : null;
  return {
    available: !availableAt || availableAt <= now,
    availableAt,
  };
}

function consumeDodge(guildId, gangId, now = Date.now()) {
  return transaction(() => {
    const status = dodgeStatus(guildId, gangId, now);
    if (!status.available) return { error: 'Sua gangue já usou o Dodge desta semana.', availableAt: status.availableAt };
    sql.prepare(
      `INSERT INTO forced_dodge_usage (guild_id, gang_id, used_at) VALUES (?, ?, ?)
       ON CONFLICT(guild_id, gang_id) DO UPDATE SET used_at = excluded.used_at`,
    ).run(guildId, gangId, now);
    return { usedAt: now, availableAt: now + DODGE_COOLDOWN_MS };
  });
}

function cooldownUntil(guildId, gangId, kind, now = Date.now()) {
  return sql.prepare(
    `SELECT until_at AS untilAt FROM forced_gang_cooldowns
     WHERE guild_id = ? AND gang_id = ? AND kind = ? AND until_at > ?`,
  ).get(guildId, gangId, kind, now)?.untilAt ?? null;
}

function applyCompletionCooldowns(challengeId, now = Date.now()) {
  return transaction(() => {
    const challenge = get(challengeId);
    if (!challenge || challenge.cooldownsAppliedAt) return false;
    const untilAt = now + FORCED_COOLDOWN_MS;
    const save = sql.prepare(
      `INSERT INTO forced_gang_cooldowns (guild_id, gang_id, kind, until_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id, gang_id, kind) DO UPDATE SET until_at = excluded.until_at`,
    );
    save.run(challenge.guildId, challenge.challengerGangId, 'initiate', untilAt);
    save.run(challenge.guildId, challenge.challengerGangId, 'target', untilAt);
    save.run(challenge.guildId, challenge.defenderGangId, 'initiate', untilAt);
    save.run(challenge.guildId, challenge.defenderGangId, 'target', untilAt);
    sql.prepare('UPDATE gang_rank_challenges SET cooldowns_applied_at = ? WHERE id = ?')
      .run(now, challengeId);
    return true;
  });
}

function hasManualTop(guildId) {
  return Boolean(sql.prepare(
    'SELECT 1 FROM forced_top_positions WHERE guild_id = ? LIMIT 1',
  ).get(guildId));
}

function isExcludedFromForcedTop(guildId, gangId) {
  return Boolean(sql.prepare(
    'SELECT 1 FROM forced_top_exclusions WHERE guild_id = ? AND gang_id = ?',
  ).get(guildId, gangId));
}

function forcedRanking(guildId, limit = 11) {
  const elo = require('../eloStore');
  const excluded = new Set(sql.prepare(
    'SELECT gang_id FROM forced_top_exclusions WHERE guild_id = ?',
  ).all(guildId).map((row) => row.gang_id));
  const liveRows = elo.forcedGangRankingPage(guildId, 0, 500)
    .filter((entry) => !excluded.has(entry.gangId));
  const manualRows = sql.prepare(
    'SELECT position, gang_id AS gangId FROM forced_top_positions WHERE guild_id = ? ORDER BY position',
  ).all(guildId);
  if (!manualRows.length) return liveRows.slice(0, limit);

  for (const entry of manualRows) elo.ensureForcedGangRating(guildId, entry.gangId);
  const liveById = new Map(liveRows.map((entry) => [entry.gangId, entry]));
  const manualByPosition = new Map(manualRows.map((entry) => [entry.position, entry.gangId]));
  const result = [];
  const used = new Set();
  const add = (gangId, position) => {
    const gang = gangStore.getGang(gangId);
    if (!gang || gang.guildId !== guildId || gang.status !== 'approved' || gang.parentId ||
        excluded.has(gangId) || used.has(gangId)) return false;
    const rating = elo.getForcedGangRating(guildId, gangId);
    const live = liveById.get(gangId);
    result.push({
      ...(live ?? {
        gangId,
        name: gang.name,
        elo: rating?.elo ?? 0,
        wins: rating?.wins ?? 0,
        losses: rating?.losses ?? 0,
      }),
      pos: position,
      name: gang.name,
    });
    used.add(gangId);
    return true;
  };
  for (let position = 1; position <= 10; position += 1) {
    if (add(manualByPosition.get(position), position)) continue;
    const next = liveRows.find((entry) => !used.has(entry.gangId));
    if (next) add(next.gangId, position);
  }
  for (const entry of liveRows) {
    if (result.length >= limit) break;
    if (!used.has(entry.gangId)) add(entry.gangId, result.length + 1);
  }
  return result.slice(0, limit);
}

function forcedPosition(guildId, gangId) {
  return forcedRanking(guildId, 500).find((entry) => entry.gangId === gangId)?.pos ?? null;
}

function saveManualTop(guildId, gangIds, { excludeGangId, includeGangId } = {}) {
  const insert = sql.prepare(
    'INSERT INTO forced_top_positions (guild_id, position, gang_id) VALUES (?, ?, ?)',
  );
  transaction(() => {
    sql.prepare('DELETE FROM forced_top_positions WHERE guild_id = ?').run(guildId);
    gangIds.slice(0, 10).forEach((gangId, index) => insert.run(guildId, index + 1, gangId));
    if (excludeGangId) {
      sql.prepare(
        'INSERT OR IGNORE INTO forced_top_exclusions (guild_id, gang_id) VALUES (?, ?)',
      ).run(guildId, excludeGangId);
    }
    if (includeGangId) {
      sql.prepare('DELETE FROM forced_top_exclusions WHERE guild_id = ? AND gang_id = ?')
        .run(guildId, includeGangId);
    }
  });
}

function setManualTopPosition(guildId, position, gangId) {
  if (!Number.isInteger(position) || position < 1 || position > 10) return { error: 'Posição inválida.' };
  const gang = gangStore.getGang(gangId);
  if (!gang || gang.guildId !== guildId || gang.status !== 'approved' || gang.parentId) {
    return { error: 'Selecione uma gangue aprovada que não seja divisão.' };
  }
  const elo = require('../eloStore');
  elo.ensureForcedGangRating(guildId, gangId);
  const ranking = forcedRanking(guildId, 500).map((entry) => entry.gangId);
  const currentIndex = ranking.indexOf(gangId);
  const targetIndex = position - 1;
  if (currentIndex >= 0) {
    ranking.splice(currentIndex, 1);
  }
  if (targetIndex > ranking.length) return { error: 'Não há gangues classificadas suficientes para inserir nessa posição.' };
  ranking.splice(targetIndex, 0, gangId);
  saveManualTop(guildId, ranking, { includeGangId: gangId });
  return { ranking: forcedRanking(guildId, 10) };
}

function removeFromForcedTop(guildId, position) {
  if (!Number.isInteger(position) || position < 1 || position > 10) return { error: 'Posição inválida.' };
  const ranking = forcedRanking(guildId, 500).map((entry) => entry.gangId);
  const gangId = ranking[position - 1];
  if (!gangId) return { error: `Não há gangue no Top #${position} para remover.` };
  ranking.splice(position - 1, 1);
  saveManualTop(guildId, ranking, { excludeGangId: gangId });
  return { gangId, ranking: forcedRanking(guildId, 10) };
}

function applyManualChallengeResult(challenge) {
  if (!hasManualTop(challenge.guildId)) return false;
  const ranking = forcedRanking(challenge.guildId, 10).map((entry) => entry.gangId);
  const challengerIndex = ranking.indexOf(challenge.challengerGangId);
  const defenderIndex = ranking.indexOf(challenge.defenderGangId);
  if (defenderIndex < 0) return false;
  if (challengerIndex < 0 && defenderIndex === ranking.length - 1) {
    ranking[defenderIndex] = challenge.challengerGangId;
  } else if (challengerIndex >= 0) {
    [ranking[challengerIndex], ranking[defenderIndex]] = [ranking[defenderIndex], ranking[challengerIndex]];
  } else return false;
  saveManualTop(challenge.guildId, ranking, { includeGangId: challenge.challengerGangId });
  return true;
}

function list(guildId, limit, offset = 0) {
  return sql.prepare(
    'SELECT * FROM gang_rank_challenges WHERE guild_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?',
  ).all(guildId, limit, offset).map(toChallenge);
}

function count(guildId) {
  return sql.prepare('SELECT COUNT(*) AS count FROM gang_rank_challenges WHERE guild_id = ?').get(guildId).count;
}

module.exports = {
  DODGE_COOLDOWN_MS,
  FORCED_COOLDOWN_MS,
  create,
  get,
  getByMatch,
  update,
  findActiveForGang,
  dueChallenges,
  claimExpired,
  releaseExpiredClaim,
  dodgeStatus,
  consumeDodge,
  cooldownUntil,
  applyCompletionCooldowns,
  forcedRanking,
  forcedPosition,
  hasManualTop,
  isExcludedFromForcedTop,
  setManualTopPosition,
  removeFromForcedTop,
  applyManualChallengeResult,
  list,
  count,
};
