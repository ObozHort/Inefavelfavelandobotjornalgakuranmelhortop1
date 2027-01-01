// Banco do modo competitivo (mesmo arquivo data/bot.sqlite do store.js):
// perfis 1v1, partidas, valores do Elo por servidor, temporadas e fila.
const crypto = require('crypto');
const gangStore = require('./store');
const { isActive: isDoubleEloActive } = require('./utils/eloDouble');
const { sql, transaction } = gangStore;
const { ELO_DEFAULTS, DEFAULT_TABLES, PLAYER_MODES, WAR_MODES, applyOverrides, calcElo, rankOf, modeInfo, tableKey, isWar } = require('./utils/ranks');

function eloMultiplier(guildId, now = Date.now()) {
  return isDoubleEloActive(guildId, now) ? require('./utils/eloDouble').getMultiplier(guildId, now) : 1;
}

sql.exec(`
CREATE TABLE IF NOT EXISTS players (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  elo INTEGER NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,   -- + vitorias seguidas / - derrotas seguidas
  peak INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  season INTEGER NOT NULL,
  mode TEXT NOT NULL DEFAULT 'solo',   -- solo | gang
  a_id TEXT NOT NULL,
  b_id TEXT NOT NULL,
  status TEXT NOT NULL,                -- open | confirmed | annulled
  source TEXT NOT NULL DEFAULT 'match',-- match | staff (lancada a mao)
  channel_id TEXT,
  score_a INTEGER,
  score_b INTEGER,
  winner_id TEXT,
  a_before INTEGER,
  a_delta INTEGER,
  b_before INTEGER,
  b_delta INTEGER,
  kind TEXT,                           -- sem uso desde a etapa 7 (era zebra | normal | fraco)
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_matches_a ON matches (guild_id, a_id, status);
CREATE INDEX IF NOT EXISTS idx_matches_b ON matches (guild_id, b_id, status);

CREATE TABLE IF NOT EXISTS elo_config (
  guild_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (guild_id, key)
);

-- ajustes do servidor sobre as tabelas de rank padrao (so o que foi editado)
CREATE TABLE IF NOT EXISTS rank_overrides (
  guild_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  rank_id TEXT NOT NULL,
  min INTEGER,
  gain INTEGER,
  loss INTEGER,
  PRIMARY KEY (guild_id, mode, rank_id)
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seasons (
  guild_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  PRIMARY KEY (guild_id, number)
);

-- perfis dos modos de time (2v2): um Elo por jogador por modo. O 1v1 continua na tabela players.
CREATE TABLE IF NOT EXISTS mode_players (
  guild_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  user_id TEXT NOT NULL,
  elo INTEGER NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  peak INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, mode, user_id)
);

-- quem jogou cada partida de time (lado a ou b) e a variacao de Elo de cada um
CREATE TABLE IF NOT EXISTS match_players (
  match_id TEXT NOT NULL,
  side TEXT NOT NULL,
  user_id TEXT NOT NULL,
  elo_before INTEGER,
  elo_delta INTEGER,
  PRIMARY KEY (match_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_match_players_user ON match_players (user_id);

CREATE TABLE IF NOT EXISTS leaderboard_interviews (
  guild_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  leader_key TEXT NOT NULL,
  leader_user_id TEXT NOT NULL,
  partner_user_id TEXT,
  since_at INTEGER NOT NULL,
  ticket_channel_id TEXT,
  ticket_claimed_at INTEGER,
  PRIMARY KEY (guild_id, mode)
);

CREATE TABLE IF NOT EXISTS match_channel_members (
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (match_id, user_id)
);

CREATE TABLE IF NOT EXISTS gang_rank_challenges (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  challenger_gang_id TEXT NOT NULL,
  defender_gang_id TEXT NOT NULL,
  challenger_user_id TEXT NOT NULL,
  defender_user_id TEXT NOT NULL,
  ticket_channel_id TEXT,
  panel_message_id TEXT,
  match_id TEXT UNIQUE,
  rules TEXT NOT NULL,
  size INTEGER NOT NULL,
  rounds INTEGER NOT NULL,
  scheduled TEXT NOT NULL,
  confirmed_challenger INTEGER NOT NULL DEFAULT 0,
  confirmed_defender INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  deadline_at INTEGER,
  dodge_used_at INTEGER,
  cooldowns_applied_at INTEGER,
  walkover INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_gang_rank_challenges_guild
  ON gang_rank_challenges (guild_id, created_at DESC);
CREATE TABLE IF NOT EXISTS forced_dodge_usage (
  guild_id TEXT NOT NULL,
  gang_id TEXT NOT NULL,
  used_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, gang_id)
);
CREATE TABLE IF NOT EXISTS forced_gang_cooldowns (
  guild_id TEXT NOT NULL,
  gang_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  until_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, gang_id, kind)
);
CREATE TABLE IF NOT EXISTS forced_top_positions (
  guild_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 10),
  gang_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, position),
  UNIQUE (guild_id, gang_id)
);
CREATE TABLE IF NOT EXISTS forced_top_exclusions (
  guild_id TEXT NOT NULL,
  gang_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, gang_id)
);
CREATE TABLE IF NOT EXISTS forced_ranking_snapshots (
  guild_id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS forced_gang_ratings (
  guild_id TEXT NOT NULL,
  gang_id TEXT NOT NULL,
  elo INTEGER NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  peak INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, gang_id)
);

-- Elo das guildas (gangues) na Glad
CREATE TABLE IF NOT EXISTS elo_reductions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  month TEXT NOT NULL,
  pct INTEGER NOT NULL,
  players INTEGER NOT NULL,
  gangs INTEGER NOT NULL,
  removed INTEGER NOT NULL,
  by_user TEXT,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS gang_ratings (
  guild_id TEXT NOT NULL,
  gang_id TEXT NOT NULL,
  elo INTEGER NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  peak INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, gang_id)
);

CREATE TABLE IF NOT EXISTS queue (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'solo',
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
`);

{
  const have = new Set(
    sql.prepare('PRAGMA table_info(gang_rank_challenges)').all().map((column) => column.name),
  );
  for (const [column, definition] of Object.entries({
    deadline_at: 'INTEGER',
    dodge_used_at: 'INTEGER',
    cooldowns_applied_at: 'INTEGER',
    walkover: 'INTEGER NOT NULL DEFAULT 0',
  })) {
    if (!have.has(column)) sql.exec(`ALTER TABLE gang_rank_challenges ADD COLUMN ${column} ${definition}`);
  }
}

// colunas da etapa 6 (fila, prazos, placares reportados, clipes). ALTER so se faltar.
const EXTRA_MATCH_COLUMNS = {
  phase: 'TEXT', // ready | playing | reporting | dispute | staff | done | annulled
  deadline_at: 'INTEGER',
  a_ready: 'INTEGER DEFAULT 0',
  b_ready: 'INTEGER DEFAULT 0',
  a_rep_self: 'INTEGER', // placar que A reportou: pontos de A
  a_rep_opp: 'INTEGER', //                         pontos de B
  b_rep_self: 'INTEGER', // placar que B reportou: pontos de B
  b_rep_opp: 'INTEGER', //                         pontos de A
  a_clip: 'TEXT',
  b_clip: 'TEXT',
  dispute_at: 'INTEGER',
  panel_msg_id: 'TEXT',
  decided_by: 'TEXT',
  annul_reason: 'TEXT',
  a_gang: 'TEXT', // guerra de guildas: gangue de cada lado
  b_gang: 'TEXT',
  a_invite_accepted: 'INTEGER DEFAULT 0',
  b_invite_accepted: 'INTEGER DEFAULT 0',
  invite_message_a: 'TEXT',
  invite_message_b: 'TEXT',
  awarded_reporter_id: 'TEXT',
  ticket_claimed_by: 'TEXT',
  reminder_message_id: 'TEXT',
};
if (!sql.prepare('PRAGMA table_info(queue)').all().some((c) => c.name === 'entity_id')) {
  sql.exec('ALTER TABLE queue ADD COLUMN entity_id TEXT'); // guerra: gangue ou divisao representada
}
{
  const have = new Set(sql.prepare('PRAGMA table_info(matches)').all().map((c) => c.name));
  for (const [col, type] of Object.entries(EXTRA_MATCH_COLUMNS)) {
    if (!have.has(col)) sql.exec(`ALTER TABLE matches ADD COLUMN ${col} ${type}`);
  }
}

function createStaffRematch(match, deadlineAt, originalPhase = match.phase) {
  return transaction(() => {
    const original = getMatch(match.id);
    if (!original || original.status !== 'annulled') throw new Error('REMATCH_SOURCE_NOT_ANNULLED');
    const id = crypto.randomUUID();
    const phase = staffRematchPhase(original, originalPhase);
    sql
      .prepare(
        `INSERT INTO matches (id, guild_id, season, mode, a_id, b_id, status, source, phase, deadline_at,
         created_at, a_gang, b_gang)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        original.guildId,
        currentSeason(original.guildId).number,
        original.mode,
        original.aId,
        original.bId,
        'open',
        'staff',
        phase,
        deadlineAt,
        Date.now(),
        original.aGang,
        original.bGang,
      );
    sql
      .prepare(
        `INSERT INTO match_players (match_id, side, user_id)
         SELECT ?, side, user_id FROM match_players WHERE match_id = ?`,
      )
      .run(id, original.id);
    return getMatch(id);
  });
}

function deleteOpenMatch(id) {
  return transaction(() => {
    const match = getMatch(id);
    if (!match || match.status !== 'open') return false;
    sql.prepare('DELETE FROM match_players WHERE match_id = ?').run(id);
    sql.prepare('DELETE FROM matches WHERE id = ? AND status = ?').run(id, 'open');
    return true;
  });
}

// ---------- Glad (substitui a guerra de guildas) ----------

sql.exec(`
CREATE TABLE IF NOT EXISTS match_refusals (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  date_key TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id, mode, date_key)
);
`);

sql.exec(`
CREATE TABLE IF NOT EXISTS glads (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  gang_id TEXT NOT NULL,           -- gangue (ou divisao) que chamou
  requested_by TEXT NOT NULL,      -- lider/vice que chamou
  rules TEXT NOT NULL,
  size INTEGER NOT NULL,           -- pessoas de cada lado
  rounds INTEGER NOT NULL,
  scheduled TEXT NOT NULL,         -- horario marcado (texto livre)
  status TEXT NOT NULL,            -- open | expired | cancelled | playing | annulled | played | summary_closed | summarized | claimed
  request_channel_id TEXT,
  request_message_id TEXT,
  accepted_by TEXT,
  accepted_gang TEXT,
  match_id TEXT,
  winner_channel_id TEXT,
  sum_image TEXT,
  sum_notes TEXT,
  sum_taunt TEXT,
  sum_mvps TEXT,
  sum_by TEXT,
  news_channel_id TEXT,
  news_message_id TEXT,
  posted_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_glads_gang ON glads (gang_id, status);
CREATE TABLE IF NOT EXISTS journalism_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  glad_id TEXT NOT NULL UNIQUE,
  claimed_by TEXT,
  claimed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_journalism_issues_claims
  ON journalism_issues (guild_id, claimed_by, id);
CREATE TABLE IF NOT EXISTS journalism_cooldown_bypasses (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, user_id)
);
`);
const journalismIssueColumns = new Set(sql.prepare('PRAGMA table_info(journalism_issues)').all().map((column) => column.name));
for (const [column, definition] of Object.entries({
  issue_type: "TEXT NOT NULL DEFAULT 'glad'",
  source_id: 'TEXT',
  title: 'TEXT',
  description: 'TEXT',
  thumbnail_url: 'TEXT',
  images_json: "TEXT NOT NULL DEFAULT '[]'",
  message_channel_id: 'TEXT',
  message_id: 'TEXT',
  requester_id: 'TEXT',
  photo_requested_at: 'INTEGER',
  photo_requested_by: 'TEXT',
  photo_channel_id: 'TEXT',
})) {
  if (!journalismIssueColumns.has(column)) sql.exec(`ALTER TABLE journalism_issues ADD COLUMN ${column} ${definition}`);
}
sql.exec("UPDATE journalism_issues SET source_id = glad_id WHERE source_id IS NULL AND glad_id IS NOT NULL");
sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_journalism_issue_source ON journalism_issues (guild_id, issue_type, source_id)');
sql.exec(`
CREATE TABLE IF NOT EXISTS competitive_headline_requests (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  wins INTEGER NOT NULL,
  status TEXT NOT NULL,
  summary TEXT,
  style TEXT,
  photo_prompt_message_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (guild_id, mode, user_id, wins)
);
CREATE INDEX IF NOT EXISTS idx_competitive_headlines_user
  ON competitive_headline_requests (user_id, status, created_at);
`);
const gladColumns = new Set(sql.prepare('PRAGMA table_info(glads)').all().map((column) => column.name));
if (!gladColumns.has('winner_message_id')) sql.exec('ALTER TABLE glads ADD COLUMN winner_message_id TEXT');
if (!gladColumns.has('photo_requested_at')) sql.exec('ALTER TABLE glads ADD COLUMN photo_requested_at INTEGER');
if (!gladColumns.has('photo_requested_by')) sql.exec('ALTER TABLE glads ADD COLUMN photo_requested_by TEXT');
if (!gladColumns.has('summary_closed_at')) sql.exec('ALTER TABLE glads ADD COLUMN summary_closed_at INTEGER');
if (!gladColumns.has('summary_closed_by')) sql.exec('ALTER TABLE glads ADD COLUMN summary_closed_by TEXT');
if (!gladColumns.has('ticket_claimed_by')) sql.exec('ALTER TABLE glads ADD COLUMN ticket_claimed_by TEXT');
sql.prepare(
  `UPDATE gangs
   SET photo_url = substr(photo_url, 1, instr(photo_url, '?') - 1)
   WHERE photo_url IS NOT NULL AND instr(photo_url, '?') > 0
     AND (photo_url LIKE 'https://cdn.discordapp.com/attachments/%'
       OR photo_url LIKE 'https://media.discordapp.net/attachments/%')`,
).run();
sql.prepare(
  `UPDATE glads
   SET sum_image = substr(sum_image, 1, instr(sum_image, '?') - 1)
   WHERE sum_image IS NOT NULL AND instr(sum_image, '?') > 0
     AND (sum_image LIKE 'https://cdn.discordapp.com/attachments/%'
       OR sum_image LIKE 'https://media.discordapp.net/attachments/%')`,
).run();
sql.exec(`
INSERT OR IGNORE INTO journalism_issues (guild_id, glad_id, claimed_by, claimed_at)
SELECT guild_id, id, posted_by, CASE WHEN posted_by IS NULL THEN NULL ELSE updated_at END
FROM glads
WHERE status IN ('summarized', 'posted', 'claimed')
ORDER BY created_at ASC;
`);
// a guerra de guildas virou Glad: guerras antigas encerradas viram historico da Glad; fila e partidas ainda sem placar saem
sql.prepare(`UPDATE matches SET mode = 'glad' WHERE mode IN ('war5','war7') AND status != 'open'`).run();
sql
  .prepare(
    `UPDATE matches SET status = 'annulled', phase = 'annulled', deadline_at = NULL, mode = 'glad',
     annul_reason = 'guerra de guildas substituída pela Glad', finished_at = ? WHERE mode IN ('war5','war7') AND status = 'open'`,
  )
  .run(Date.now());
sql.prepare(`DELETE FROM queue WHERE mode IN ('war5','war7')`).run();

// o 5v5 foi removido (a Glad ocupa o lugar dele): apaga partidas, perfis, tabela editada e fila do 5v5
transaction(() => {
  sql.prepare(`DELETE FROM match_players WHERE match_id IN (SELECT id FROM matches WHERE mode = 'squad')`).run();
  sql.prepare(`DELETE FROM matches WHERE mode = 'squad'`).run();
  sql.prepare(`DELETE FROM mode_players WHERE mode = 'squad'`).run();
  sql.prepare(`DELETE FROM rank_overrides WHERE mode = 'squad'`).run();
  sql.prepare(`DELETE FROM queue WHERE mode = 'squad'`).run();
});

const GLAD_COLS = {
  status: 'status',
  requestChannelId: 'request_channel_id',
  requestMessageId: 'request_message_id',
  acceptedBy: 'accepted_by',
  acceptedGang: 'accepted_gang',
  matchId: 'match_id',
  winnerChannelId: 'winner_channel_id',
  winnerMessageId: 'winner_message_id',
  sumImage: 'sum_image',
  sumNotes: 'sum_notes',
  sumTaunt: 'sum_taunt',
  sumMvps: 'sum_mvps',
  sumBy: 'sum_by',
  newsChannelId: 'news_channel_id',
  newsMessageId: 'news_message_id',
  postedBy: 'posted_by',
  photoRequestedAt: 'photo_requested_at',
  photoRequestedBy: 'photo_requested_by',
  summaryClosedAt: 'summary_closed_at',
  summaryClosedBy: 'summary_closed_by',
  ticketClaimedBy: 'ticket_claimed_by',
};
const toGlad = (r) =>
  r && {
    id: r.id,
    guildId: r.guild_id,
    gangId: r.gang_id,
    requestedBy: r.requested_by,
    rules: r.rules,
    size: r.size,
    rounds: r.rounds,
    scheduled: r.scheduled,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    ...Object.fromEntries(Object.entries(GLAD_COLS).map(([k, c]) => [k, r[c] ?? null])),
  };
const getGlad = (id) => toGlad(sql.prepare('SELECT * FROM glads WHERE id = ?').get(id));
const getGladByMatch = (matchId) => toGlad(sql.prepare('SELECT * FROM glads WHERE match_id = ?').get(matchId));
const getGladByWinnerChannel = (channelId) =>
  toGlad(sql.prepare('SELECT * FROM glads WHERE winner_channel_id = ? ORDER BY created_at DESC LIMIT 1').get(channelId));
function insertGlad(g) {
  const now = Date.now();
  sql
    .prepare(
      `INSERT INTO glads (id, guild_id, gang_id, requested_by, rules, size, rounds, scheduled, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(g.id, g.guildId, g.gangId, g.requestedBy, g.rules, g.size, g.rounds, g.scheduled, 'open', now, now);
  return getGlad(g.id);
}
function updateGlad(id, fields) {
  for (const [k, v] of Object.entries(fields)) {
    sql.prepare(`UPDATE glads SET ${GLAD_COLS[k]} = ?, updated_at = ? WHERE id = ?`).run(v ?? null, Date.now(), id);
  }
  return getGlad(id);
}
function claimGladSummaryTicket(id, userId) {
  const result = sql
    .prepare(
      `UPDATE glads SET ticket_claimed_by = ?, updated_at = ?
       WHERE id = ? AND summary_closed_at IS NULL AND status IN ('played', 'summarized', 'claimed') AND ticket_claimed_by IS NULL`,
    )
    .run(userId, Date.now(), id);
  return result.changes > 0;
}
function saveGladSummary(id, { userId, notes, taunt, mvps }) {
  return transaction(() => {
    const result = sql
      .prepare(
        `UPDATE glads SET status = 'summarized', sum_image = NULL, sum_notes = ?, sum_taunt = ?,
         sum_mvps = ?, sum_by = ?, updated_at = ?
         WHERE id = ? AND status = 'played' AND summary_closed_at IS NULL`,
      )
      .run(notes, taunt, mvps, userId, Date.now(), id);
    return result.changes ? getGlad(id) : null;
  });
}
const gladsWithWinnerChannels = (guildId) =>
  sql
    .prepare('SELECT * FROM glads WHERE guild_id = ? AND winner_channel_id IS NOT NULL')
    .all(guildId)
    .map(toGlad);

function requestGladPhoto(id, userId) {
  return transaction(() => {
    const result = sql
      .prepare(
        `UPDATE glads SET photo_requested_at = ?, photo_requested_by = ?, updated_at = ?
         WHERE id = ? AND status IN ('summarized', 'claimed') AND sum_image IS NULL
         AND photo_requested_at IS NULL AND summary_closed_at IS NULL`,
      )
      .run(Date.now(), userId, Date.now(), id);
    return result.changes ? { glad: getGlad(id) } : { error: 'PHOTO_UNAVAILABLE' };
  });
}

function saveGladPhoto(id, imageUrl) {
  return transaction(() => {
    const result = sql
      .prepare(
        `UPDATE glads SET sum_image = ?, photo_requested_at = NULL, photo_requested_by = NULL, updated_at = ?
         WHERE id = ? AND status IN ('summarized', 'claimed') AND sum_image IS NULL
         AND photo_requested_at IS NOT NULL AND summary_closed_at IS NULL`,
      )
      .run(imageUrl, Date.now(), id);
    return result.changes ? getGlad(id) : null;
  });
}

function closeGladSummary(id, userId) {
  return transaction(() => {
    const glad = getGlad(id);
    if (!glad || !['played', 'summarized', 'claimed'].includes(glad.status) || glad.summaryClosedAt) return null;
    const status = glad.status === 'played' ? 'summary_closed' : glad.status;
    sql
      .prepare(
        `UPDATE glads SET status = ?, summary_closed_at = ?, summary_closed_by = ?,
         photo_requested_at = NULL, photo_requested_by = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(status, Date.now(), userId, Date.now(), id);
    return getGlad(id);
  });
}
// pedido aberto da gangue (so um por vez)
const openGladOfGang = (guildId, gangId) =>
  toGlad(sql.prepare(`SELECT * FROM glads WHERE guild_id = ? AND gang_id = ? AND status = 'open' LIMIT 1`).get(guildId, gangId));
const gladsOlderThan = (status, before) =>
  sql.prepare('SELECT * FROM glads WHERE status = ? AND created_at < ?').all(status, before).map(toGlad);
function registerJournalismIssue(guildId, gladId) {
  sql
    .prepare('INSERT OR IGNORE INTO journalism_issues (guild_id, glad_id) VALUES (?, ?)')
    .run(guildId, gladId);
  return sql.prepare('SELECT * FROM journalism_issues WHERE glad_id = ?').get(gladId);
}
const removeUnclaimedJournalismIssue = (gladId) =>
  sql.prepare('DELETE FROM journalism_issues WHERE glad_id = ? AND claimed_by IS NULL').run(gladId).changes;

function registerJournalismStory(guildId, issueType, sourceId, {
  title,
  description,
  thumbnailUrl = null,
  images = [],
  requesterId = null,
}) {
  const storyKey = `story:${issueType}:${sourceId}`;
  sql.prepare(
    `INSERT OR IGNORE INTO journalism_issues
       (guild_id, glad_id, issue_type, source_id, title, description, thumbnail_url, images_json, requester_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(guildId, storyKey, issueType, sourceId, title, description, thumbnailUrl, JSON.stringify(images), requesterId);
  return getJournalismStoryBySource(guildId, issueType, sourceId);
}

function toCompetitiveHeadlineRequest(row) {
  return row && {
    id: row.id,
    guildId: row.guild_id,
    userId: row.user_id,
    mode: row.mode,
    wins: row.wins,
    status: row.status,
    summary: row.summary,
    style: row.style,
    photoPromptMessageId: row.photo_prompt_message_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function createCompetitiveHeadlineRequest({ id = crypto.randomUUID(), guildId, userId, mode, wins }) {
  const now = Date.now();
  const result = sql.prepare(
    `INSERT OR IGNORE INTO competitive_headline_requests
       (id, guild_id, user_id, mode, wins, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending_summary', ?, ?)`,
  ).run(id, guildId, userId, mode, wins, now, now);
  return result.changes
    ? getCompetitiveHeadlineRequest(id)
    : null;
}

function getCompetitiveHeadlineRequest(id) {
  return toCompetitiveHeadlineRequest(
    sql.prepare('SELECT * FROM competitive_headline_requests WHERE id = ?').get(id),
  );
}

function setCompetitiveHeadlineSummary(id, userId, summary, style) {
  const changed = sql.prepare(
    `UPDATE competitive_headline_requests
     SET summary = ?, style = ?, status = 'awaiting_photo', updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'pending_summary'`,
  ).run(summary, style, Date.now(), id, userId).changes;
  return changed ? getCompetitiveHeadlineRequest(id) : null;
}

function reopenCompetitiveHeadlineSummary(id, userId) {
  return sql.prepare(
    `UPDATE competitive_headline_requests
     SET summary = NULL, style = NULL, status = 'pending_summary', updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'awaiting_photo'`,
  ).run(Date.now(), id, userId).changes > 0;
}

function setCompetitiveHeadlinePhotoPrompt(id, userId, messageId) {
  return sql.prepare(
    `UPDATE competitive_headline_requests
     SET photo_prompt_message_id = ?, updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'awaiting_photo'`,
  ).run(messageId, Date.now(), id, userId).changes > 0;
}

function competitiveHeadlineRequestsForUser(userId) {
  return sql.prepare(
    `SELECT * FROM competitive_headline_requests
     WHERE user_id = ? AND status = 'awaiting_photo'
     ORDER BY created_at DESC`,
  ).all(userId).map(toCompetitiveHeadlineRequest);
}

function beginCompetitiveHeadlinePhoto(id, userId) {
  const changed = sql.prepare(
    `UPDATE competitive_headline_requests
     SET status = 'publishing', updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'awaiting_photo'`,
  ).run(Date.now(), id, userId).changes;
  return changed ? getCompetitiveHeadlineRequest(id) : null;
}

function retryCompetitiveHeadlinePhoto(id, userId) {
  return sql.prepare(
    `UPDATE competitive_headline_requests
     SET status = 'awaiting_photo', updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'publishing'`,
  ).run(Date.now(), id, userId).changes > 0;
}

function finishCompetitiveHeadlineRequest(id, userId) {
  return sql.prepare(
    `UPDATE competitive_headline_requests
     SET status = 'submitted', updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'publishing'`,
  ).run(Date.now(), id, userId).changes > 0;
}

function failCompetitiveHeadlineDelivery(id, userId) {
  return sql.prepare(
    `UPDATE competitive_headline_requests
     SET status = 'delivery_failed', updated_at = ?
     WHERE id = ? AND user_id = ? AND status = 'pending_summary'`,
  ).run(Date.now(), id, userId).changes > 0;
}

function getJournalismStoryBySource(guildId, issueType, sourceId) {
  const row = sql
    .prepare('SELECT * FROM journalism_issues WHERE guild_id = ? AND issue_type = ? AND source_id = ?')
    .get(guildId, issueType, sourceId);
  return row && {
    id: row.id,
    guildId: row.guild_id,
    issueType: row.issue_type,
    sourceId: row.source_id,
    title: row.title,
    description: row.description,
    thumbnailUrl: row.thumbnail_url,
    images: JSON.parse(row.images_json || '[]'),
    messageChannelId: row.message_channel_id,
    messageId: row.message_id,
    claimedBy: row.claimed_by,
    requesterId: row.requester_id,
    photoRequestedAt: row.photo_requested_at,
    photoRequestedBy: row.photo_requested_by,
    photoChannelId: row.photo_channel_id,
  };
}

function getJournalismStory(issueId) {
  const row = sql.prepare('SELECT * FROM journalism_issues WHERE id = ?').get(issueId);
  return row && getJournalismStoryBySource(row.guild_id, row.issue_type, row.source_id);
}

function latestUnpicturedJournalismStory(guildId, userId) {
  const row = sql.prepare(
    `SELECT id FROM journalism_issues
     WHERE guild_id = ? AND issue_type = 'manual_glad' AND requester_id = ? AND images_json = '[]'
     ORDER BY id DESC LIMIT 1`,
  ).get(guildId, userId);
  return row ? getJournalismStory(row.id) : null;
}

function hasManualHeadlineRequests(guildId) {
  return Boolean(sql.prepare(
    "SELECT 1 FROM journalism_issues WHERE guild_id = ? AND issue_type = 'manual_glad' AND images_json = '[]' LIMIT 1",
  ).get(guildId));
}

function updateJournalismStoryMessage(issueId, channelId, messageId) {
  sql.prepare('UPDATE journalism_issues SET message_channel_id = ?, message_id = ? WHERE id = ?')
    .run(channelId, messageId, issueId);
}

function requestJournalismStoryPhoto(issueId, userId, channelId) {
  return transaction(() => {
    const story = getJournalismStory(issueId);
    if (!story || story.issueType !== 'manual_glad' || story.requesterId !== userId) {
      return { error: 'PHOTO_UNAVAILABLE' };
    }
    if (story.images.length) return { error: 'PHOTO_UNAVAILABLE' };
    const result = sql.prepare(
      `UPDATE journalism_issues
       SET photo_requested_at = ?, photo_requested_by = ?, photo_channel_id = ?
       WHERE id = ? AND requester_id = ? AND images_json = '[]'`,
    ).run(Date.now(), userId, channelId, issueId, userId);
    if (!result.changes) return { error: 'PHOTO_UNAVAILABLE' };
    sql.prepare(
      `UPDATE journalism_issues
       SET photo_requested_at = NULL, photo_requested_by = NULL, photo_channel_id = NULL
       WHERE guild_id = ? AND issue_type = 'manual_glad' AND photo_requested_by = ? AND id != ?`,
    ).run(story.guildId, userId, issueId);
    return { story: getJournalismStory(issueId) };
  });
}

function cancelJournalismStoryPhotoRequest(issueId, userId) {
  return sql.prepare(
    `UPDATE journalism_issues
     SET photo_requested_at = NULL, photo_requested_by = NULL, photo_channel_id = NULL
     WHERE id = ? AND photo_requested_by = ?`,
  ).run(issueId, userId).changes > 0;
}

function pendingJournalismStoryPhoto(guildId, userId, channelId) {
  const row = sql.prepare(
    `SELECT id FROM journalism_issues
     WHERE guild_id = ? AND issue_type = 'manual_glad' AND photo_requested_by = ?
       AND photo_channel_id = ? AND photo_requested_at IS NOT NULL
     ORDER BY photo_requested_at DESC LIMIT 1`,
  ).get(guildId, userId, channelId);
  return row ? getJournalismStory(row.id) : null;
}

function saveJournalismStoryPhoto(issueId, userId, imageUrl) {
  return transaction(() => {
    const result = sql.prepare(
      `UPDATE journalism_issues
       SET images_json = ?, photo_requested_at = NULL, photo_requested_by = NULL, photo_channel_id = NULL
       WHERE id = ? AND issue_type = 'manual_glad' AND photo_requested_by = ?
         AND photo_requested_at IS NOT NULL AND images_json = '[]'`,
    ).run(JSON.stringify([imageUrl]), issueId, userId);
    return result.changes ? getJournalismStory(issueId) : null;
  });
}

function restoreJournalismStoryPhotoRequest(issueId, userId, channelId, imageUrl) {
  return sql.prepare(
    `UPDATE journalism_issues
     SET images_json = '[]', photo_requested_at = ?, photo_requested_by = ?, photo_channel_id = ?
     WHERE id = ? AND requester_id = ? AND images_json = ?`,
  ).run(Date.now(), userId, channelId, issueId, userId, JSON.stringify([imageUrl])).changes > 0;
}

function removeUnclaimedJournalismStory(guildId, issueType, sourceId) {
  return sql
    .prepare(
      `DELETE FROM journalism_issues
       WHERE guild_id = ? AND issue_type = ? AND source_id = ? AND claimed_by IS NULL`,
    )
    .run(guildId, issueType, sourceId).changes;
}

function journalismCooldownCheck(guildId, userId, issueId) {
  const bypass = sql
    .prepare('SELECT uses FROM journalism_cooldown_bypasses WHERE guild_id = ? AND user_id = ?')
    .get(guildId, userId);
  if (bypass?.uses > 0) {
    sql.prepare('UPDATE journalism_cooldown_bypasses SET uses = uses - 1 WHERE guild_id = ? AND user_id = ?')
      .run(guildId, userId);
    return { ok: true, bypassed: true };
  }
  const previousClaim = sql
    .prepare('SELECT id FROM journalism_issues WHERE guild_id = ? AND claimed_by = ? ORDER BY id DESC LIMIT 1')
    .get(guildId, userId);
  if (!previousClaim) return { ok: true, bypassed: false };
  const { count } = sql
    .prepare('SELECT COUNT(*) AS count FROM journalism_issues WHERE guild_id = ? AND id > ? AND id <= ?')
    .get(guildId, previousClaim.id, issueId);
  if (count < 3) return { ok: false, remaining: 3 - count };
  return { ok: true, bypassed: false };
}

function releaseJournalismCooldown(guildId, userId) {
  sql.prepare(
    `INSERT INTO journalism_cooldown_bypasses (guild_id, user_id, uses) VALUES (?, ?, 1)
     ON CONFLICT(guild_id, user_id) DO UPDATE SET uses = uses + 1`,
  ).run(guildId, userId);
  return sql.prepare('SELECT uses FROM journalism_cooldown_bypasses WHERE guild_id = ? AND user_id = ?')
    .get(guildId, userId).uses;
}

function claimJournalismIssue(gladId, userId) {
  return transaction(() => {
    const glad = getGlad(gladId);
    if (!glad) return { ok: false, reason: 'missing' };
    if (glad.status !== 'summarized') {
      return { ok: false, reason: 'already_claimed', claimedBy: glad.postedBy ?? null, glad };
    }

    const issue =
      sql.prepare('SELECT * FROM journalism_issues WHERE glad_id = ?').get(gladId) ??
      registerJournalismIssue(glad.guildId, gladId);
    const cooldown = journalismCooldownCheck(glad.guildId, userId, issue.id);
    if (!cooldown.ok) return { ok: false, reason: 'cooldown', remaining: cooldown.remaining };

    const now = Date.now();
    const result = sql
      .prepare(
        `UPDATE glads SET status = 'claimed', posted_by = ?, updated_at = ?
         WHERE id = ? AND status = 'summarized'`,
      )
      .run(userId, now, gladId);
    if (!result.changes) {
      const fresh = getGlad(gladId);
      return { ok: false, reason: 'already_claimed', claimedBy: fresh?.postedBy ?? null, glad: fresh };
    }
    sql
      .prepare('UPDATE journalism_issues SET claimed_by = ?, claimed_at = ? WHERE glad_id = ?')
      .run(userId, now, gladId);
    return { ok: true, glad: getGlad(gladId) };
  });
}

function claimJournalismStory(issueId, userId) {
  return transaction(() => {
    const issue = sql.prepare('SELECT * FROM journalism_issues WHERE id = ?').get(issueId);
    if (!issue || issue.issue_type === 'glad' || !issue.title) return { ok: false, reason: 'missing' };
    if (issue.claimed_by) {
      return {
        ok: false,
        reason: 'already_claimed',
        claimedBy: issue.claimed_by,
        issue: getJournalismStoryBySource(issue.guild_id, issue.issue_type, issue.source_id),
      };
    }
    const cooldown = journalismCooldownCheck(issue.guild_id, userId, issue.id);
    if (!cooldown.ok) return { ok: false, reason: 'cooldown', remaining: cooldown.remaining };
    sql.prepare('UPDATE journalism_issues SET claimed_by = ?, claimed_at = ? WHERE id = ? AND claimed_by IS NULL')
      .run(userId, Date.now(), issue.id);
    return { ok: true, issue: getJournalismStoryBySource(issue.guild_id, issue.issue_type, issue.source_id) };
  });
}
// pedidos ainda abertos (para o relogio)
// Aceita o pedido de forma atomica: so um aceite vence. Devolve o pedido, ou null se ja nao estava aberto.
function claimGlad(id, { acceptedBy, acceptedGang }) {
  const r = sql
    .prepare(`UPDATE glads SET status = 'playing', accepted_by = ?, accepted_gang = ?, updated_at = ? WHERE id = ? AND status = 'open'`)
    .run(acceptedBy, acceptedGang, Date.now(), id);
  return r.changes ? getGlad(id) : null;
}
// Cria a partida da Glad ja liberada (sem fila, sem confirmar presenca, sem lista de jogadores).
function createGladMatch({ guildId, aId, bId, aGang, bGang, deadlineAt }) {
  return transaction(() => {
    if ([aGang, bGang].some((g) => openWarOfGang(guildId, g))) throw new Error('GANG_BUSY');
    const id = crypto.randomUUID();
    sql
      .prepare(
        `INSERT INTO matches (id, guild_id, season, mode, a_id, b_id, status, phase, deadline_at, created_at, a_gang, b_gang)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(id, guildId, currentSeason(guildId).number, 'glad', aId, bId, 'open', 'playing', deadlineAt, Date.now(), aGang, bGang);
    return getMatch(id);
  });
}

// ---------- valores do Elo ----------

function getConfig(guildId) {
  const cfg = { ...ELO_DEFAULTS };
  for (const r of sql.prepare('SELECT key, value FROM elo_config WHERE guild_id = ?').all(guildId)) {
    if (r.key in cfg) cfg[r.key] = r.value;
  }
  return cfg;
}
function setConfig(guildId, key, value) {
  sql
    .prepare(
      `INSERT INTO elo_config (guild_id, key, value) VALUES (?,?,?)
       ON CONFLICT (guild_id, key) DO UPDATE SET value = excluded.value`,
    )
    .run(guildId, key, value);
}
const resetConfig = (guildId) => sql.prepare('DELETE FROM elo_config WHERE guild_id = ?').run(guildId);

// ---------- tabelas de rank ----------

// Tabela de ranks de um modo, ja com os ajustes do servidor.
function getTable(guildId, mode = 'solo') {
  mode = tableKey(mode); // war5 e war7 usam a tabela da guilda
  const base = DEFAULT_TABLES[mode];
  if (!base) throw new Error(`MODE_UNKNOWN:${mode}`);
  const rows = sql.prepare('SELECT rank_id, min, gain, loss FROM rank_overrides WHERE guild_id = ? AND mode = ?').all(guildId, mode);
  return applyOverrides(base, rows.map((r) => ({ rankId: r.rank_id, min: r.min, gain: r.gain, loss: r.loss })));
}

// grava o ajuste de um rank (campos nulos nao mudam o que ja existia)
function setRankOverride(guildId, mode, rankId, { min = null, gain = null, loss = null }) {
  sql
    .prepare(
      `INSERT INTO rank_overrides (guild_id, mode, rank_id, min, gain, loss) VALUES (?,?,?,?,?,?)
       ON CONFLICT (guild_id, mode, rank_id) DO UPDATE SET
         min = COALESCE(excluded.min, min), gain = COALESCE(excluded.gain, gain), loss = COALESCE(excluded.loss, loss)`,
    )
    .run(guildId, mode, rankId, min, gain, loss);
}
const resetTable = (guildId, mode) =>
  sql.prepare('DELETE FROM rank_overrides WHERE guild_id = ? AND mode = ?').run(guildId, mode).changes;

// ---------- temporada ----------

function currentSeason(guildId) {
  let row = sql
    .prepare('SELECT * FROM seasons WHERE guild_id = ? AND ended_at IS NULL ORDER BY number DESC LIMIT 1')
    .get(guildId);
  if (!row) {
    const last = sql.prepare('SELECT MAX(number) AS n FROM seasons WHERE guild_id = ?').get(guildId).n ?? 0;
    sql.prepare('INSERT INTO seasons (guild_id, number, started_at) VALUES (?,?,?)').run(guildId, last + 1, Date.now());
    row = sql.prepare('SELECT * FROM seasons WHERE guild_id = ? AND number = ?').get(guildId, last + 1);
  }
  return { number: row.number, startedAt: row.started_at };
}

function rotateSeason(guildId, endedAt = Date.now()) {
  return transaction(() => {
    const active = sql
      .prepare('SELECT number FROM seasons WHERE guild_id = ? AND ended_at IS NULL ORDER BY number DESC LIMIT 1')
      .get(guildId);
    const nextNumber = (sql.prepare('SELECT MAX(number) AS n FROM seasons WHERE guild_id = ?').get(guildId).n ?? 0) + 1;
    if (active) {
      sql.prepare('UPDATE seasons SET ended_at = ? WHERE guild_id = ? AND number = ?').run(endedAt, guildId, active.number);
    }
    sql.prepare('INSERT INTO seasons (guild_id, number, started_at) VALUES (?,?,?)').run(guildId, nextNumber, endedAt);
    return { number: nextNumber, startedAt: endedAt };
  });
}

// Etapa 7: o Elo passou de 0-1000 para a escala dos ranks (milhares). Uma unica vez, quem ja tinha
// perfil volta ao Elo inicial (vitorias e derrotas ficam) e comeca uma temporada nova.
// As partidas antigas continuam no historico, na escala antiga.
{
  const done = sql.prepare("SELECT 1 FROM meta WHERE key = 'elo_scale_v2'").get();
  if (!done) {
    const had = sql.prepare('SELECT COUNT(*) AS n FROM players').get().n;
    transaction(() => {
      if (had) {
        const guilds = sql.prepare('SELECT DISTINCT guild_id AS g FROM players').all().map((r) => r.g);
        for (const g of guilds) {
          const start = Math.max(getConfig(g).elo_inicial, getConfig(g).piso);
          sql.prepare('UPDATE players SET elo = ?, peak = ?, streak = 0 WHERE guild_id = ?').run(start, start, g);
          sql.prepare('UPDATE seasons SET ended_at = ? WHERE guild_id = ? AND ended_at IS NULL').run(Date.now(), g);
          sql.prepare('DELETE FROM elo_config WHERE guild_id = ? AND key IN (?,?,?,?,?)').run(g, 'ganho_zebra', 'ganho_normal', 'ganho_fraco', 'perda', 'distancia_ranks');
        }
        console.log(`[elo] etapa 7: Elo de ${had} jogador(es) voltou ao inicial na nova escala; nova temporada iniciada.`);
      }
      sql.prepare("INSERT INTO meta (key, value) VALUES ('elo_scale_v2', ?)").run(String(Date.now()));
    });
  }
}

// ---------- jogadores ----------

const toPlayer = (r) =>
  r && {
    guildId: r.guild_id,
    userId: r.user_id,
    elo: r.elo,
    wins: r.wins,
    losses: r.losses,
    streak: r.streak,
    peak: r.peak,
    createdAt: r.created_at,
  };

// tabela e filtro de cada modo (1v1 em `players`; 2v2 em `mode_players`)
function PT(mode) {
  if (!PLAYER_MODES.includes(mode)) throw new Error(`MODE_UNKNOWN:${mode}`);
  return mode === 'solo' ? { t: 'players', w: '', a: [] } : { t: 'mode_players', w: ' AND mode = ?', a: [mode] };
}

const getPlayer = (guildId, userId, mode = 'solo') => {
  const { t, w, a } = PT(mode);
  return toPlayer(sql.prepare(`SELECT * FROM ${t} WHERE guild_id = ? AND user_id = ?${w}`).get(guildId, userId, ...a));
};

function createPlayer(guildId, userId, mode = 'solo') {
  const existing = getPlayer(guildId, userId, mode);
  if (existing) return existing;
  const cfg = getConfig(guildId);
  const start = Math.max(cfg.elo_inicial, cfg.piso);
  if (mode === 'solo') {
    sql
      .prepare('INSERT INTO players (guild_id, user_id, elo, peak, created_at) VALUES (?,?,?,?,?)')
      .run(guildId, userId, start, start, Date.now());
  } else {
    sql
      .prepare('INSERT INTO mode_players (guild_id, mode, user_id, elo, peak, created_at) VALUES (?,?,?,?,?,?)')
      .run(guildId, mode, userId, start, start, Date.now());
  }
  return getPlayer(guildId, userId, mode);
}

// define o Elo (staff). Cria o perfil se nao existir. Respeita o piso.
function setElo(guildId, userId, elo, mode = 'solo') {
  const cfg = getConfig(guildId);
  const value = Math.max(cfg.piso, Math.round(elo));
  createPlayer(guildId, userId, mode);
  const { t, w, a } = PT(mode);
  sql
    .prepare(`UPDATE ${t} SET elo = ?, peak = MAX(peak, ?) WHERE guild_id = ? AND user_id = ?${w}`)
    .run(value, value, guildId, userId, ...a);
  return getPlayer(guildId, userId, mode);
}

function setRecord(guildId, userId, { wins, losses }, mode = 'solo') {
  const fields = [];
  const values = [];
  for (const [field, value] of [['wins', wins], ['losses', losses]]) {
    if (value === undefined || value === null) continue;
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`INVALID_${field.toUpperCase()}`);
    fields.push(`${field} = ?`);
    values.push(value);
  }
  if (!fields.length) throw new Error('EMPTY_RECORD');

  createPlayer(guildId, userId, mode);
  const { t, w, a } = PT(mode);
  sql
    .prepare(`UPDATE ${t} SET ${fields.join(', ')} WHERE guild_id = ? AND user_id = ?${w}`)
    .run(...values, guildId, userId, ...a);
  return getPlayer(guildId, userId, mode);
}

function resetDuoLeaderboard(guildId) {
  return transaction(() => {
    const activeMatches = sql
      .prepare("SELECT COUNT(*) AS n FROM matches WHERE guild_id = ? AND mode = 'duo' AND status = 'open'")
      .get(guildId).n;
    const queuedPlayers = sql
      .prepare("SELECT COUNT(*) AS n FROM queue WHERE guild_id = ? AND mode = 'duo'")
      .get(guildId).n;
    if (activeMatches || queuedPlayers) {
      return { blocked: true, activeMatches, queuedPlayers, players: 0 };
    }

    const cfg = getConfig(guildId);
    const initialElo = Math.max(cfg.elo_inicial, cfg.piso);
    const result = sql
      .prepare(
        `UPDATE mode_players
         SET elo = ?, peak = ?, wins = 0, losses = 0, streak = 0
         WHERE guild_id = ? AND mode = 'duo'`,
      )
      .run(initialElo, initialElo, guildId);
    return { blocked: false, activeMatches: 0, queuedPlayers: 0, players: result.changes, initialElo };
  });
}

function resetPlayerLeaderboards(guildId) {
  return transaction(() => {
    const activeMatches = sql
      .prepare("SELECT COUNT(*) AS n FROM matches WHERE guild_id = ? AND mode IN ('solo', 'duo') AND status = 'open'")
      .get(guildId).n;
    const queuedPlayers = sql
      .prepare("SELECT COUNT(*) AS n FROM queue WHERE guild_id = ? AND mode IN ('solo', 'duo')")
      .get(guildId).n;
    if (activeMatches || queuedPlayers) {
      return { blocked: true, activeMatches, queuedPlayers, players: 0 };
    }

    const initialElo = Math.max(getConfig(guildId).elo_inicial, getConfig(guildId).piso);
    const solo = sql
      .prepare('UPDATE players SET elo = ?, peak = ?, streak = 0 WHERE guild_id = ?')
      .run(initialElo, initialElo, guildId).changes;
    const duo = sql
      .prepare("UPDATE mode_players SET elo = ?, peak = ?, streak = 0 WHERE guild_id = ? AND mode = 'duo'")
      .run(initialElo, initialElo, guildId).changes;
    return { blocked: false, activeMatches: 0, queuedPlayers: 0, players: solo + duo, initialElo };
  });
}

function resetAllPlayerLeaderboards(guildId) {
  return transaction(() => {
    const activeMatches = sql
      .prepare("SELECT COUNT(*) AS n FROM matches WHERE guild_id = ? AND mode IN ('solo', 'duo') AND status = 'open'")
      .get(guildId).n;
    const queuedPlayers = sql
      .prepare("SELECT COUNT(*) AS n FROM queue WHERE guild_id = ? AND mode IN ('solo', 'duo')")
      .get(guildId).n;
    if (activeMatches || queuedPlayers) {
      return { blocked: true, activeMatches, queuedPlayers, players: 0 };
    }

    const initialElo = Math.max(getConfig(guildId).elo_inicial, getConfig(guildId).piso);
    const solo = sql
      .prepare('UPDATE players SET elo = ?, peak = ?, wins = 0, losses = 0, streak = 0 WHERE guild_id = ?')
      .run(initialElo, initialElo, guildId).changes;
    const duo = sql
      .prepare("UPDATE mode_players SET elo = ?, peak = ?, wins = 0, losses = 0, streak = 0 WHERE guild_id = ? AND mode = 'duo'")
      .run(initialElo, initialElo, guildId).changes;
    return { blocked: false, activeMatches: 0, queuedPlayers: 0, players: solo + duo, initialElo };
  });
}

function resetSelectedPlayerLeaderboards(guildId, userId) {
  return transaction(() => {
    const activeMatches = sql
      .prepare(
        `SELECT COUNT(*) AS n FROM matches
         WHERE guild_id = ? AND mode IN ('solo', 'duo') AND status = 'open'
           AND (a_id = ? OR b_id = ? OR id IN (SELECT match_id FROM match_players WHERE user_id = ?))`,
      )
      .get(guildId, userId, userId, userId).n;
    const queued = Boolean(sql.prepare('SELECT 1 FROM queue WHERE guild_id = ? AND user_id = ?').get(guildId, userId));
    if (activeMatches || queued) return { blocked: true, activeMatches, queued };

    const initialElo = Math.max(getConfig(guildId).elo_inicial, getConfig(guildId).piso);
    const before = PLAYER_MODES.map((mode) => ({ mode, player: getPlayer(guildId, userId, mode) }))
      .filter((entry) => entry.player);
    for (const mode of PLAYER_MODES) {
      const { t, w, a } = PT(mode);
      sql
        .prepare(`UPDATE ${t} SET elo = ?, peak = ?, wins = 0, losses = 0, streak = 0 WHERE guild_id = ? AND user_id = ?${w}`)
        .run(initialElo, initialElo, guildId, userId, ...a);
    }
    return {
      blocked: false,
      missing: before.length === 0,
      players: before.length,
      before,
      initialElo,
    };
  });
}

function adjustPlayerElo(guildId, userId, mode, operation, amount) {
  const before = getPlayer(guildId, userId, mode) ?? createPlayer(guildId, userId, mode);
  const cfg = getConfig(guildId);
  const value = operation === 'set'
    ? amount
    : operation === 'add'
      ? before.elo + amount
      : before.elo - amount;
  return setElo(guildId, userId, Math.max(cfg.piso, value), mode);
}

function adjustPlayerRecord(guildId, userId, mode, field, operation, amount) {
  if (!['wins', 'losses'].includes(field)) throw new Error(`INVALID_RECORD_FIELD:${field}`);
  const before = getPlayer(guildId, userId, mode) ?? createPlayer(guildId, userId, mode);
  const value = operation === 'set'
    ? amount
    : operation === 'add'
      ? before[field] + amount
      : before[field] - amount;
  return setRecord(guildId, userId, { [field]: Math.max(0, value) }, mode);
}

const countPlayers = (guildId, mode = 'solo') => {
  const { t, w, a } = PT(mode);
  return sql.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE guild_id = ?${w}`).get(guildId, ...a).n;
};
const countRanked = (guildId, mode = 'solo') => {
  const { t, w, a } = PT(mode);
  return sql.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE guild_id = ?${w} AND wins + losses > 0`).get(guildId, ...a).n;
};

// quem ja jogou vem antes de quem nunca jogou; depois Elo, vitorias e quem criou o perfil primeiro
const ORDER = '(wins + losses > 0) DESC, elo DESC, wins DESC, created_at ASC, user_id ASC';

function positionOf(guildId, userId, mode = 'solo') {
  const { t, w, a } = PT(mode);
  const r = sql
    .prepare(
      `SELECT pos FROM (SELECT user_id, ROW_NUMBER() OVER (ORDER BY ${ORDER}) AS pos
                        FROM ${t} WHERE guild_id = ?${w}) WHERE user_id = ?`,
    )
    .get(guildId, ...a, userId);
  return r?.pos ?? null;
}

// pagina do ranking (so quem ja jogou). Cada item traz a posicao.
function rankingPage(guildId, page, pageSize, mode = 'solo') {
  const { t, w, a } = PT(mode);
  return sql
    .prepare(
      `SELECT * FROM (SELECT p.*, ROW_NUMBER() OVER (ORDER BY ${ORDER}) AS pos
                      FROM ${t} p WHERE guild_id = ?${w})
       WHERE wins + losses > 0 ORDER BY pos LIMIT ? OFFSET ?`,
    )
    .all(guildId, ...a, pageSize, page * pageSize)
    .map((r) => ({ ...toPlayer(r), pos: r.pos }));
}

function mostPlayedTeammate(guildId, userId, mode = 'duo') {
  return sql
    .prepare(
      `SELECT teammate.user_id AS userId, COUNT(*) AS games
       FROM match_players mine
       JOIN match_players teammate ON teammate.match_id = mine.match_id AND teammate.side = mine.side
       JOIN matches m ON m.id = mine.match_id
       WHERE m.guild_id = ? AND m.mode = ? AND m.status = 'confirmed'
         AND mine.user_id = ? AND teammate.user_id != ?
       GROUP BY teammate.user_id
       ORDER BY games DESC, teammate.user_id ASC
       LIMIT 1`,
    )
    .get(guildId, mode, userId, userId) ?? null;
}

function getLeaderboardInterview(guildId, mode) {
  return sql
    .prepare('SELECT * FROM leaderboard_interviews WHERE guild_id = ? AND mode = ?')
    .get(guildId, mode) ?? null;
}

function trackLeaderboardInterview({ guildId, mode, leaderKey, leaderUserId, partnerUserId = null, now = Date.now() }) {
  sql.prepare(
    `INSERT INTO leaderboard_interviews
       (guild_id, mode, leader_key, leader_user_id, partner_user_id, since_at, ticket_channel_id)
     VALUES (?,?,?,?,?,?,NULL)
     ON CONFLICT(guild_id, mode) DO UPDATE SET
       since_at = CASE WHEN leaderboard_interviews.leader_key = excluded.leader_key
         THEN leaderboard_interviews.since_at ELSE excluded.since_at END,
       ticket_channel_id = CASE WHEN leaderboard_interviews.leader_key = excluded.leader_key
         THEN leaderboard_interviews.ticket_channel_id ELSE NULL END,
       leader_key = excluded.leader_key,
       leader_user_id = excluded.leader_user_id,
       partner_user_id = excluded.partner_user_id`,
  ).run(guildId, mode, leaderKey, leaderUserId, partnerUserId, now);
  return getLeaderboardInterview(guildId, mode);
}

const clearLeaderboardInterview = (guildId, mode) =>
  sql.prepare('DELETE FROM leaderboard_interviews WHERE guild_id = ? AND mode = ?').run(guildId, mode);
const claimLeaderboardInterviewTicket = (guildId, mode, leaderKey, now = Date.now()) =>
  sql.prepare(
    `UPDATE leaderboard_interviews SET ticket_channel_id = 'creating', ticket_claimed_at = ?
     WHERE guild_id = ? AND mode = ? AND leader_key = ?
       AND (ticket_channel_id IS NULL OR
         (ticket_channel_id = 'creating' AND ticket_claimed_at <= ?))`,
  ).run(now, guildId, mode, leaderKey, now - 5 * 60_000).changes > 0;
const setLeaderboardInterviewTicket = (guildId, mode, leaderKey, channelId) =>
  sql.prepare(
    `UPDATE leaderboard_interviews SET ticket_channel_id = ?, ticket_claimed_at = NULL
     WHERE guild_id = ? AND mode = ? AND leader_key = ? AND ticket_channel_id = 'creating'`,
  ).run(channelId, guildId, mode, leaderKey).changes > 0;
const releaseLeaderboardInterviewTicket = (guildId, mode, leaderKey) =>
  sql.prepare(
    `UPDATE leaderboard_interviews SET ticket_channel_id = NULL, ticket_claimed_at = NULL
     WHERE guild_id = ? AND mode = ? AND leader_key = ? AND ticket_channel_id = 'creating'`,
  ).run(guildId, mode, leaderKey).changes > 0;

// ---------- reducao mensal ----------

const getMeta = (key) => sql.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
const setMeta = (key, value) =>
  sql.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, String(value));

// Tira `pct`% do Elo de todos (1v1, 2v2 e guildas), sem passar do piso. O pico nao muda.
// Tudo numa transacao; registra no historico. Devolve { players, gangs, removed }.
function applyReduction(guildId, pct, month, by = null) {
  return transaction(() => {
    const { piso } = getConfig(guildId);
    const out = { players: 0, gangs: 0, removed: 0 };
    const tables = [
      ['players', '', [], 'players'],
      ['mode_players', ' AND mode = ?', ['duo'], 'players'],
      ['gang_ratings', '', [], 'gangs'],
    ];
    for (const [t, w, a, kind] of tables) {
      const cut = `MAX(CAST(? AS INTEGER), elo - CAST(elo * CAST(? AS INTEGER) / 100 AS INTEGER))`;
      // so conta (e mexe em) quem de fato perde Elo
      const hit = sql.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(elo - ${cut}),0) AS d FROM ${t} WHERE guild_id = ?${w} AND elo > ${cut}`).get(piso, pct, guildId, ...a, piso, pct);
      sql.prepare(`UPDATE ${t} SET elo = ${cut} WHERE guild_id = ?${w} AND elo > ${cut}`).run(piso, pct, guildId, ...a, piso, pct);
      out[kind] += hit.n;
      out.removed += hit.d;
    }
    sql.prepare('INSERT INTO elo_reductions (guild_id, month, pct, players, gangs, removed, by_user, applied_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(guildId, month, pct, out.players, out.gangs, out.removed, by, Date.now());
    return out;
  });
}
const lastReductions = (guildId, limit = 3) =>
  sql.prepare('SELECT * FROM elo_reductions WHERE guild_id = ? ORDER BY applied_at DESC LIMIT ?').all(guildId, limit);

// quem recebe o aviso: jogadores que ja jogaram (qualquer modo) e lider/vice de guildas com Elo
function warnRecipients(guildId) {
  const rows = sql
    .prepare(
      `SELECT user_id AS u FROM players WHERE guild_id = ? AND wins + losses > 0
       UNION SELECT user_id FROM mode_players WHERE guild_id = ? AND wins + losses > 0
       UNION SELECT g.owner_id FROM gang_ratings r JOIN gangs g ON g.id = r.gang_id AND g.status = 'approved' WHERE r.guild_id = ?
       UNION SELECT g.vice_id FROM gang_ratings r JOIN gangs g ON g.id = r.gang_id AND g.status = 'approved' WHERE r.guild_id = ? AND g.vice_id IS NOT NULL`,
    )
    .all(guildId, guildId, guildId, guildId);
  return rows.map((r) => r.u);
}
const guildsWithElo = () =>
  sql.prepare('SELECT guild_id AS g FROM players UNION SELECT guild_id FROM mode_players UNION SELECT guild_id FROM gang_ratings').all().map((r) => r.g);

// ---------- guildas (Elo da gangue na guerra) ----------

const toRating = (r) =>
  r && {
    guildId: r.guild_id,
    gangId: r.gang_id,
    elo: r.elo,
    wins: r.wins,
    losses: r.losses,
    streak: r.streak,
    peak: r.peak,
    createdAt: r.created_at,
  };

const getGangRating = (guildId, gangId) =>
  toRating(sql.prepare('SELECT * FROM gang_ratings WHERE guild_id = ? AND gang_id = ?').get(guildId, gangId));

function createGangRating(guildId, gangId) {
  const existing = getGangRating(guildId, gangId);
  if (existing) return existing;
  const cfg = getConfig(guildId);
  const start = Math.max(cfg.elo_inicial, cfg.piso);
  sql
    .prepare('INSERT INTO gang_ratings (guild_id, gang_id, elo, peak, created_at) VALUES (?,?,?,?,?)')
    .run(guildId, gangId, start, start, Date.now());
  return getGangRating(guildId, gangId);
}

function setGangElo(guildId, gangId, value) {
  const v = Math.max(getConfig(guildId).piso, Math.round(value));
  createGangRating(guildId, gangId);
  sql.prepare('UPDATE gang_ratings SET elo = ?, peak = MAX(peak, ?) WHERE guild_id = ? AND gang_id = ?').run(v, v, guildId, gangId);
  return getGangRating(guildId, gangId);
}

function getGangRatingForMode(guildId, gangId, mode = 'glad') {
  if (mode === 'glad') return getGangRating(guildId, gangId);
  if (mode === 'forced') return getForcedGangRating(guildId, gangId);
  throw new Error(`INVALID_GANG_RATING_MODE:${mode}`);
}

function ensureGangRatingForMode(guildId, gangId, mode = 'glad') {
  const gang = gangStore.getGang(gangId);
  if (!gang || gang.guildId !== guildId || gang.status !== 'approved' || gang.parentId) return null;
  if (mode === 'glad') return createGangRating(guildId, gangId);
  if (mode === 'forced') return ensureForcedGangRating(guildId, gangId);
  throw new Error(`INVALID_GANG_RATING_MODE:${mode}`);
}

function setGangRatingElo(guildId, gangId, mode, value) {
  if (!['glad', 'forced'].includes(mode)) throw new Error(`INVALID_GANG_RATING_MODE:${mode}`);
  const rating = ensureGangRatingForMode(guildId, gangId, mode);
  if (!rating) throw new Error('GANG_RATING_UNAVAILABLE');
  const next = Math.max(getConfig(guildId).piso, Math.round(value));
  const table = mode === 'glad' ? 'gang_ratings' : 'forced_gang_ratings';
  sql.prepare(`UPDATE ${table} SET elo = ?, peak = MAX(peak, ?) WHERE guild_id = ? AND gang_id = ?`)
    .run(next, next, guildId, gangId);
  return getGangRatingForMode(guildId, gangId, mode);
}

function adjustGangRatingElo(guildId, gangId, mode, operation, amount) {
  const before = ensureGangRatingForMode(guildId, gangId, mode);
  if (!before) throw new Error('GANG_RATING_UNAVAILABLE');
  const value = operation === 'set'
    ? amount
    : operation === 'add'
      ? before.elo + amount
      : operation === 'remove'
        ? before.elo - amount
        : null;
  if (value == null) throw new Error(`INVALID_ELO_OPERATION:${operation}`);
  return setGangRatingElo(guildId, gangId, mode, value);
}

function adjustGangRatingRecord(guildId, gangId, mode, field, operation, amount) {
  if (!['wins', 'losses'].includes(field)) throw new Error(`INVALID_RECORD_FIELD:${field}`);
  const before = ensureGangRatingForMode(guildId, gangId, mode);
  if (!before) throw new Error('GANG_RATING_UNAVAILABLE');
  const value = operation === 'set'
    ? amount
    : operation === 'add'
      ? before[field] + amount
      : operation === 'remove'
        ? before[field] - amount
        : null;
  if (value == null) throw new Error(`INVALID_ELO_OPERATION:${operation}`);
  const table = mode === 'glad' ? 'gang_ratings' : 'forced_gang_ratings';
  sql.prepare(`UPDATE ${table} SET ${field} = ? WHERE guild_id = ? AND gang_id = ?`)
    .run(Math.max(0, Math.round(value)), guildId, gangId);
  return getGangRatingForMode(guildId, gangId, mode);
}

function resetSelectedGangRatings(guildId, gangId) {
  return transaction(() => {
    const gang = gangStore.getGang(gangId);
    if (!gang || gang.guildId !== guildId || gang.status !== 'approved' || gang.parentId) {
      return { missing: true, blocked: false, ratings: 0 };
    }

    const activeGladMatches = sql.prepare(
      `SELECT COUNT(*) AS n FROM matches
       WHERE guild_id = ? AND mode = 'glad' AND status = 'open' AND (a_gang = ? OR b_gang = ?)`,
    ).get(guildId, gangId, gangId).n;
    const activeForcedChallenges = sql.prepare(
      `SELECT COUNT(*) AS n FROM gang_rank_challenges
       WHERE guild_id = ? AND status IN ('pending', 'negotiating', 'playing', 'resolving')
         AND (challenger_gang_id = ? OR defender_gang_id = ?)`,
    ).get(guildId, gangId, gangId).n;
    if (activeGladMatches || activeForcedChallenges) {
      return { blocked: true, activeGladMatches, activeForcedChallenges, ratings: 0 };
    }

    const initialElo = Math.max(getConfig(guildId).elo_inicial, getConfig(guildId).piso);
    const before = {
      glad: getGangRating(guildId, gangId),
      forced: getForcedGangRating(guildId, gangId),
    };
    if (!before.glad && !before.forced) {
      return { blocked: false, missing: true, ratings: 0 };
    }
    createGangRating(guildId, gangId);
    ensureForcedGangRatingInTransaction(guildId, gangId);
    sql.prepare(
      `UPDATE gang_ratings SET elo = ?, peak = ?, wins = 0, losses = 0, streak = 0
       WHERE guild_id = ? AND gang_id = ?`,
    ).run(initialElo, initialElo, guildId, gangId);
    sql.prepare(
      `UPDATE forced_gang_ratings SET elo = ?, peak = ?, wins = 0, losses = 0
       WHERE guild_id = ? AND gang_id = ?`,
    ).run(initialElo, initialElo, guildId, gangId);
    return { blocked: false, missing: false, ratings: 2, initialElo, before };
  });
}

const toForcedRating = (row) =>
  row && ({
    guildId: row.guild_id,
    gangId: row.gang_id,
    elo: row.elo,
    wins: row.wins,
    losses: row.losses,
    peak: row.peak,
    createdAt: row.created_at,
  });

const getForcedGangRating = (guildId, gangId) =>
  toForcedRating(sql.prepare(
    'SELECT * FROM forced_gang_ratings WHERE guild_id = ? AND gang_id = ?',
  ).get(guildId, gangId));

function ensureForcedRankingSnapshotInTransaction(guildId) {
  if (sql.prepare('SELECT 1 FROM forced_ranking_snapshots WHERE guild_id = ?').get(guildId)) return false;
  const gangs = sql.prepare(
    `SELECT r.* FROM gang_ratings r
     JOIN gangs g ON g.id = r.gang_id
     WHERE r.guild_id = ? AND g.guild_id = ? AND g.status = 'approved'
       AND g.parent_id IS NULL AND r.wins + r.losses > 0`,
  ).all(guildId, guildId);
  const insert = sql.prepare(
    `INSERT OR IGNORE INTO forced_gang_ratings
      (guild_id, gang_id, elo, wins, losses, peak, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const gang of gangs) {
    insert.run(guildId, gang.gang_id, gang.elo, gang.wins, gang.losses, gang.peak, gang.created_at);
  }
  sql.prepare('INSERT INTO forced_ranking_snapshots (guild_id, created_at) VALUES (?, ?)')
    .run(guildId, Date.now());
  return true;
}

function ensureForcedRankingSnapshot(guildId) {
  return transaction(() => ensureForcedRankingSnapshotInTransaction(guildId));
}

function ensureForcedGangRatingInTransaction(guildId, gangId) {
  ensureForcedRankingSnapshotInTransaction(guildId);
  const existing = getForcedGangRating(guildId, gangId);
  if (existing) return existing;
  const gang = gangStore.getGang(gangId);
  if (!gang || gang.guildId !== guildId || gang.status !== 'approved' || gang.parentId) return null;
  const cfg = getConfig(guildId);
  const initialElo = Math.max(cfg.elo_inicial, cfg.piso);
  sql.prepare(
    `INSERT OR IGNORE INTO forced_gang_ratings
      (guild_id, gang_id, elo, wins, losses, peak, created_at)
     VALUES (?, ?, ?, 0, 0, ?, ?)`,
  ).run(guildId, gangId, initialElo, initialElo, Date.now());
  return getForcedGangRating(guildId, gangId);
}

function ensureForcedGangRating(guildId, gangId) {
  return transaction(() => ensureForcedGangRatingInTransaction(guildId, gangId));
}

function forcedGangRankingPage(guildId, page = 0, pageSize = 500) {
  ensureForcedRankingSnapshot(guildId);
  return sql.prepare(
    `SELECT * FROM (
       SELECT r.*, g.name AS gang_name,
         ROW_NUMBER() OVER (ORDER BY r.elo DESC, r.wins DESC, r.created_at ASC, r.gang_id ASC) AS pos
       FROM forced_gang_ratings r
       JOIN gangs g ON g.id = r.gang_id AND g.guild_id = r.guild_id
         AND g.status = 'approved' AND g.parent_id IS NULL
       WHERE r.guild_id = ? AND r.wins + r.losses > 0
     ) ORDER BY pos LIMIT ? OFFSET ?`,
  ).all(guildId, pageSize, page * pageSize)
    .map((row) => ({ ...toForcedRating(row), name: row.gang_name, pos: row.pos }));
}

// so gangues/divisoes aprovadas contam no ranking (removida some dele).
// Ranking de gangues e ranking de divisoes sao separados: kind = 'gang' | 'division'.
const gangFrom = (kind) =>
  `gang_ratings r JOIN gangs g ON g.id = r.gang_id AND g.status = 'approved' AND g.parent_id IS ${kind === 'division' ? 'NOT NULL' : 'NULL'} WHERE r.guild_id = ?`;
const GANG_ORDER = '(r.wins + r.losses > 0) DESC, r.elo DESC, r.wins DESC, r.created_at ASC, r.gang_id ASC';
const kindOfId = (gangId) => (gangStore.getGang(gangId)?.parentId ? 'division' : 'gang');

const countGangRanked = (guildId, kind = 'gang') =>
  sql.prepare(`SELECT COUNT(*) AS n FROM ${gangFrom(kind)} AND r.wins + r.losses > 0`).get(guildId).n;
const countGangRatings = (guildId, kind = 'gang') => sql.prepare(`SELECT COUNT(*) AS n FROM ${gangFrom(kind)}`).get(guildId).n;

function gangPositionOf(guildId, gangId) {
  const r = sql
    .prepare(
      `SELECT pos FROM (
         SELECT r.gang_id, ROW_NUMBER() OVER (ORDER BY ${GANG_ORDER}) AS pos
         FROM ${gangFrom(kindOfId(gangId))} AND r.wins + r.losses > 0
       ) WHERE gang_id = ?`,
    )
    .get(guildId, gangId);
  return r?.pos ?? null;
}

function gangRankingPage(guildId, page, pageSize, kind = 'gang') {
  return sql
    .prepare(
      `SELECT * FROM (
         SELECT r.*, g.name AS gang_name, g.parent_id AS parent_id,
           ROW_NUMBER() OVER (ORDER BY ${GANG_ORDER}) AS pos
         FROM ${gangFrom(kind)} AND r.wins + r.losses > 0
       ) ORDER BY pos LIMIT ? OFFSET ?`,
    )
    .all(guildId, pageSize, page * pageSize)
    .map((r) => ({ ...toRating(r), name: r.parent_id ? gangStore.labelOf(r.gang_id) : r.gang_name, pos: r.pos }));
}

// Glad aberta de uma gangue
const openWarOfGang = (guildId, gangId) =>
  toMatch(
    sql
      .prepare(
        `SELECT * FROM matches WHERE guild_id = ? AND status = 'open' AND mode = 'glad'
         AND (a_gang = ? OR b_gang = ?) LIMIT 1`,
      )
      .get(guildId, gangId, gangId),
  );

const gangHistoryWhere = `guild_id = ? AND mode = 'glad' AND status = 'confirmed' AND (a_gang = ? OR b_gang = ?)`;
const gangHistoryOf = (guildId, gangId, limit, offset = 0) =>
  sql
    .prepare(`SELECT * FROM matches WHERE ${gangHistoryWhere} ORDER BY finished_at DESC, created_at DESC, rowid DESC LIMIT ? OFFSET ?`)
    .all(guildId, gangId, gangId, limit, offset)
    .map(toMatch);
const countGangHistory = (guildId, gangId) =>
  sql.prepare(`SELECT COUNT(*) AS n FROM matches WHERE ${gangHistoryWhere}`).get(guildId, gangId, gangId).n;

// quem pode representar a gangue na guerra: lider ou vice
// (divisao: lider/vice da divisao ou da gangue-mae)
const canRepresent = (gang, userId) => {
  if (!gang) return false;
  if (gang.parentId && !gang.gladEnabled) return false;
  if (gang.ownerId === userId || gang.viceId === userId) return true;
  const parent = gang.parentId ? gangStore.getGang(gang.parentId) : null;
  return Boolean(parent) && (parent.ownerId === userId || parent.viceId === userId);
};
const isGangPlayer = (gang, userId) => Boolean(gang) && (canRepresent(gang, userId) || gangStore.isMember(gang.id, userId));

// ---------- partidas ----------

const toMatch = (r) =>
  r && {
    id: r.id,
    guildId: r.guild_id,
    season: r.season,
    mode: r.mode,
    aId: r.a_id,
    bId: r.b_id,
    status: r.status,
    source: r.source,
    channelId: r.channel_id,
    scoreA: r.score_a,
    scoreB: r.score_b,
    winnerId: r.winner_id,
    aBefore: r.a_before,
    aDelta: r.a_delta,
    bBefore: r.b_before,
    bDelta: r.b_delta,
    kind: r.kind,
    createdAt: r.created_at,
    finishedAt: r.finished_at,
    phase: r.phase,
    deadlineAt: r.deadline_at,
    aReady: Boolean(r.a_ready),
    bReady: Boolean(r.b_ready),
    aRepSelf: r.a_rep_self,
    aRepOpp: r.a_rep_opp,
    bRepSelf: r.b_rep_self,
    bRepOpp: r.b_rep_opp,
    aClip: r.a_clip,
    bClip: r.b_clip,
    disputeAt: r.dispute_at,
    panelMsgId: r.panel_msg_id,
    decidedBy: r.decided_by,
    annulReason: r.annul_reason,
    aGang: r.a_gang,
    bGang: r.b_gang,
    aInviteAccepted: Boolean(r.a_invite_accepted),
    bInviteAccepted: Boolean(r.b_invite_accepted),
    inviteMessageA: r.invite_message_a,
    inviteMessageB: r.invite_message_b,
    awardedReporterId: r.awarded_reporter_id,
    ticketClaimedBy: r.ticket_claimed_by,
    reminderMessageId: r.reminder_message_id,
  };

const getMatch = (id) => toMatch(sql.prepare('SELECT * FROM matches WHERE id = ?').get(id));
const getMatchByChannel = (channelId) =>
  toMatch(sql.prepare('SELECT * FROM matches WHERE channel_id = ? ORDER BY created_at DESC LIMIT 1').get(channelId));
const closedTicketChannelIds = (guildId) =>
  sql
    .prepare(
      `SELECT channel_id AS channelId FROM matches
       WHERE guild_id = ? AND status IN ('confirmed', 'annulled') AND channel_id IS NOT NULL
       UNION
       SELECT winner_channel_id AS channelId FROM glads
       WHERE guild_id = ? AND summary_closed_at IS NOT NULL AND winner_channel_id IS NOT NULL`,
    )
    .all(guildId, guildId)
    .map((row) => row.channelId);
const matchChannelMembers = (matchId) =>
  sql.prepare('SELECT user_id AS userId FROM match_channel_members WHERE match_id = ?').all(matchId).map((row) => row.userId);
function addMatchChannelMember(matchId, userId) {
  const match = getMatch(matchId);
  if (!match) return false;
  sql.prepare('INSERT OR IGNORE INTO match_channel_members (match_id, user_id) VALUES (?, ?)').run(matchId, userId);
  return true;
}
function removeMatchChannelMember(matchId, userId) {
  return sql
    .prepare('DELETE FROM match_channel_members WHERE match_id = ? AND user_id = ?')
    .run(matchId, userId).changes > 0;
}

// partidas confirmadas de um jogador, mais recentes primeiro
function historyOf(guildId, userId, limit, offset = 0) {
  return sql
    .prepare(
      `SELECT * FROM matches WHERE guild_id = ? AND mode = 'solo' AND status = 'confirmed'
       AND (a_id = ? OR b_id = ?) ORDER BY finished_at DESC, created_at DESC, rowid DESC LIMIT ? OFFSET ?`,
    )
    .all(guildId, userId, userId, limit, offset)
    .map(toMatch);
}
const countHistory = (guildId, userId) =>
  sql
    .prepare(
      `SELECT COUNT(*) AS n FROM matches WHERE guild_id = ? AND mode = 'solo'
       AND status = 'confirmed' AND (a_id = ? OR b_id = ?)`,
    )
    .get(guildId, userId, userId).n;

// partidas abertas de um jogador no modo (representante ou escalado). mode null = todos os modos
// mode 'war' = qualquer formato de guerra; null = todos os modos
const openMatchesOf = (guildId, userId, mode = 'solo') =>
  sql
    .prepare(
      `SELECT * FROM matches WHERE guild_id = ? AND (? IS NULL OR mode = ? OR (? = 'war' AND mode = 'glad')) AND status = 'open'
       AND (a_id = ? OR b_id = ? OR id IN (SELECT match_id FROM match_players WHERE user_id = ?))
       ORDER BY created_at DESC, rowid DESC`,
    )
    .all(guildId, mode, mode, mode, userId, userId, userId)
    .map(toMatch);

const countOpenMatches = (guildId) =>
  sql.prepare(`SELECT COUNT(*) AS n FROM matches WHERE guild_id = ? AND status = 'open'`).get(guildId).n;
const countOpenPlayerMatches = (guildId) =>
  sql.prepare("SELECT COUNT(*) AS n FROM matches WHERE guild_id = ? AND mode IN ('solo', 'duo') AND status = 'open'").get(guildId).n;

// historico nos modos de time: partidas em que o jogador jogou (escalado) ou foi o representante
const teamHistoryWhere = `guild_id = ? AND mode = ? AND status = 'confirmed'
  AND (a_id = ? OR b_id = ? OR id IN (SELECT match_id FROM match_players WHERE user_id = ?))`;
const teamHistoryOf = (guildId, mode, userId, limit, offset = 0) =>
  sql
    .prepare(`SELECT * FROM matches WHERE ${teamHistoryWhere} ORDER BY finished_at DESC, created_at DESC, rowid DESC LIMIT ? OFFSET ?`)
    .all(guildId, mode, userId, userId, userId, limit, offset)
    .map(toMatch);
const countTeamHistory = (guildId, mode, userId) =>
  sql.prepare(`SELECT COUNT(*) AS n FROM matches WHERE ${teamHistoryWhere}`).get(guildId, mode, userId, userId, userId).n;

// ---------- times (2v2) ----------

const toRosterRow = (r) => ({ matchId: r.match_id, side: r.side, userId: r.user_id, before: r.elo_before, delta: r.elo_delta });

// { a: [ids], b: [ids] } e as linhas completas
function roster(matchId) {
  const rows = sql.prepare('SELECT * FROM match_players WHERE match_id = ? ORDER BY rowid').all(matchId).map(toRosterRow);
  return { a: rows.filter((r) => r.side === 'a').map((r) => r.userId), b: rows.filter((r) => r.side === 'b').map((r) => r.userId), rows };
}

// Grava a lista de jogadores de um lado (troca a anterior). Cria o perfil do modo de quem ainda nao tem.
// So enquanto a partida esta aberta e na fase `roster`. Devolve { ok } ou { error }.
function setRoster(matchId, side, userIds) {
  return transaction(() => {
    const m = getMatch(matchId);
    if (!m || m.status !== 'open' || m.phase !== 'roster') return { error: 'STALE' };
    const need = modeInfo(m.mode)?.size;
    const ids = [...new Set(userIds)];
    if (!need || ids.length !== need) return { error: 'SIZE' };
    const otherSide = side === 'a' ? 'b' : 'a';
    const others = new Set(roster(matchId)[otherSide]);
    if (ids.some((u) => others.has(u))) return { error: 'BOTH_SIDES' };
    const war = isWar(m.mode);
    if (war) {
      // na guerra so jogam membros da propria guilda
      const gang = gangStore.getGang(side === 'a' ? m.aGang : m.bGang);
      const stranger = ids.find((u) => !isGangPlayer(gang, u));
      if (stranger) return { error: 'NOT_MEMBER', userId: stranger };
    }
    for (const u of ids) {
      const busy = openMatchesOf(m.guildId, u, war ? 'war' : m.mode).find((x) => x.id !== matchId);
      if (busy) return { error: 'BUSY', userId: u };
    }
    sql.prepare('DELETE FROM match_players WHERE match_id = ? AND side = ?').run(matchId, side);
    for (const u of ids) {
      if (!war) createPlayer(m.guildId, u, m.mode); // guerra: so o Elo da guilda conta
      sql.prepare('INSERT INTO match_players (match_id, side, user_id) VALUES (?,?,?)').run(matchId, side, u);
    }
    return { ok: true, roster: roster(matchId) };
  });
}

// Aplica o resultado de uma partida de time: cada jogador ganha/perde pelo SEU rank no modo.
// side vencedor = 'a' | 'b'. Transacional. Lanca ALREADY_CLOSED se a partida ja foi encerrada.
function applyTeamResult({ matchId, winnerSide, scoreWinner = null, scoreLoser = null, decidedBy = null }) {
  return transaction(() => {
    const m = getMatch(matchId);
    if (!m) throw new Error('NO_MATCH');
    if (m.status !== 'open') throw new Error('ALREADY_CLOSED');
    const cfg = getConfig(m.guildId);
    if (isWar(m.mode)) return applyWarResult(m, winnerSide, scoreWinner, scoreLoser, decidedBy, cfg); // Glad: sem lista de jogadores
    const need = modeInfo(m.mode)?.size;
    const r = roster(matchId);
    if (!need || r.a.length !== need || r.b.length !== need) throw new Error('NO_ROSTER');
    const table = getTable(m.guildId, m.mode);
    const { t, w, a } = PT(m.mode);
    const out = { rows: [] };

    for (const row of r.rows) {
      const p = getPlayer(m.guildId, row.userId, m.mode);
      if (!p) throw new Error(`NO_PROFILE:${row.userId}`);
      const won = row.side === winnerSide;
      const rk = rankOf(table, p.elo);
      const streak = won ? (p.streak > 0 ? p.streak + 1 : 1) : p.streak < 0 ? p.streak - 1 : -1;
      const start = Math.max(1, Number.isInteger(cfg.streak_bonus_inicio) ? cfg.streak_bonus_inicio : 2);
      const active = cfg.streak_bonus_ativo !== 0;
      const bonus = won && active
        ? (streak >= start ? (streak - start + 1) * cfg.streak_bonus : 0)
        : 0;
      const after = won
        ? p.elo + (rk.gain + bonus) * eloMultiplier(m.guildId)
        : Math.max(cfg.piso, p.elo - rk.loss);
      sql
        .prepare(
          `UPDATE ${t} SET elo = ?, wins = wins + ?, losses = losses + ?, streak = ?, peak = MAX(peak, ?)
           WHERE guild_id = ? AND user_id = ?${w}`,
        )
        .run(after, won ? 1 : 0, won ? 0 : 1, streak, after, m.guildId, row.userId, ...a);
      sql.prepare('UPDATE match_players SET elo_before = ?, elo_delta = ? WHERE match_id = ? AND user_id = ?').run(p.elo, after - p.elo, matchId, row.userId);
      out.rows.push({ userId: row.userId, side: row.side, before: p.elo, delta: after - p.elo, after });
    }

    const winnerRep = winnerSide === 'a' ? m.aId : m.bId;
    const aWon = winnerSide === 'a';
    sql
      .prepare(
        `UPDATE matches SET status = 'confirmed', phase = 'done', deadline_at = NULL, winner_id = ?, score_a = ?, score_b = ?,
         decided_by = ?, finished_at = ? WHERE id = ?`,
      )
      .run(winnerRep, aWon ? scoreWinner : scoreLoser, aWon ? scoreLoser : scoreWinner, decidedBy, Date.now(), matchId);
    return out;
  });
}

// Guerra: o Elo muda na GUILDA (cada uma pelo seu rank), nao nos jogadores.
function applyWarResult(m, winnerSide, scoreWinner, scoreLoser, decidedBy, cfg) {
  const aWon = winnerSide === 'a';
  const winGang = aWon ? m.aGang : m.bGang;
  const loseGang = aWon ? m.bGang : m.aGang;
  const w = createGangRating(m.guildId, winGang);
  const l = createGangRating(m.guildId, loseGang);
  const calc = calcElo(getTable(m.guildId, m.mode), w.elo, l.elo, cfg.piso);
  const challenge = m.mode === 'glad'
    ? sql.prepare("SELECT * FROM gang_rank_challenges WHERE match_id = ? AND status = 'playing'").get(m.id)
    : null;
  let forcedRatingChange = null;
  if (challenge) {
    const forcedWinner = ensureForcedGangRatingInTransaction(m.guildId, winGang);
    const forcedLoser = ensureForcedGangRatingInTransaction(m.guildId, loseGang);
    if (!forcedWinner || !forcedLoser) throw new Error('FORCED_RATING_MISSING');
    let forcedWinnerAfter = forcedWinner.elo;
    let forcedLoserAfter = forcedLoser.elo;
    if (winGang === challenge.challenger_gang_id) {
      const gap = forcedLoser.elo - forcedWinner.elo;
      const requestedTransfer = gap >= 0 ? Math.floor(gap / 2) + 1 : 0;
      const transfer = Math.min(requestedTransfer, Math.max(0, forcedLoser.elo - cfg.piso));
      forcedWinnerAfter += transfer;
      forcedLoserAfter -= transfer;
    }
    forcedRatingChange = { forcedWinner, forcedLoser, forcedWinnerAfter, forcedLoserAfter };
  }
  let winnerAfter = w.elo + calc.winnerDelta * eloMultiplier(m.guildId);
  let loserAfter = calc.loserAfter;
  if (challenge) {
    if (winGang === challenge.challenger_gang_id) {
      const gap = l.elo - w.elo;
      const requestedTransfer = gap >= 0 ? Math.floor(gap / 2) + 1 : 0;
      const transfer = Math.min(requestedTransfer, Math.max(0, l.elo - cfg.piso));
      winnerAfter = w.elo + transfer;
      loserAfter = l.elo - transfer;
    } else {
      winnerAfter = w.elo;
      loserAfter = l.elo;
    }
  }
  const winnerDelta = winnerAfter - w.elo;
  const loserDelta = loserAfter - l.elo;
  const wStreak = w.streak > 0 ? w.streak + 1 : 1;
  const lStreak = l.streak < 0 ? l.streak - 1 : -1;
  sql
    .prepare('UPDATE gang_ratings SET elo = ?, wins = wins + 1, streak = ?, peak = MAX(peak, ?) WHERE guild_id = ? AND gang_id = ?')
    .run(winnerAfter, wStreak, winnerAfter, m.guildId, winGang);
  sql
    .prepare('UPDATE gang_ratings SET elo = ?, losses = losses + 1, streak = ? WHERE guild_id = ? AND gang_id = ?')
    .run(loserAfter, lStreak, m.guildId, loseGang);
  if (forcedRatingChange) {
    sql.prepare(
      `UPDATE forced_gang_ratings SET elo = ?, wins = wins + 1, peak = MAX(peak, ?)
       WHERE guild_id = ? AND gang_id = ?`,
    ).run(
      forcedRatingChange.forcedWinnerAfter,
      forcedRatingChange.forcedWinnerAfter,
      m.guildId,
      winGang,
    );
    sql.prepare(
      `UPDATE forced_gang_ratings SET elo = ?, losses = losses + 1
       WHERE guild_id = ? AND gang_id = ?`,
    ).run(forcedRatingChange.forcedLoserAfter, m.guildId, loseGang);
  }

  sql
    .prepare(
      `UPDATE matches SET status = 'confirmed', phase = 'done', deadline_at = NULL, winner_id = ?, score_a = ?, score_b = ?,
       a_before = ?, a_delta = ?, b_before = ?, b_delta = ?, decided_by = ?, finished_at = ? WHERE id = ?`,
    )
    .run(
      aWon ? m.aId : m.bId,
      aWon ? scoreWinner : scoreLoser,
      aWon ? scoreLoser : scoreWinner,
      aWon ? w.elo : l.elo,
      aWon ? winnerDelta : loserDelta,
      aWon ? l.elo : w.elo,
      aWon ? loserDelta : winnerDelta,
      decidedBy,
      Date.now(),
      m.id,
    );
  return {
    rows: [],
    war: true,
    ...calc,
    winnerDelta,
    loserDelta,
    winnerAfter,
    winnerGang: winGang,
    loserGang: loseGang,
    winnerBefore: w.elo,
    loserBefore: l.elo,
  };
}

const isQueued = (guildId, userId) =>
  Boolean(sql.prepare('SELECT 1 FROM queue WHERE guild_id = ? AND user_id = ?').get(guildId, userId));

const queueSize = (guildId, mode = 'solo') =>
  sql.prepare('SELECT COUNT(*) AS n FROM queue WHERE guild_id = ? AND mode = ?').get(guildId, mode).n;

// ---------- fila ----------

const joinQueue = (guildId, userId, mode = 'solo', joinedAt = Date.now(), entityId = null) =>
  sql
    .prepare('INSERT OR IGNORE INTO queue (guild_id, user_id, mode, joined_at, entity_id) VALUES (?,?,?,?,?)')
    .run(guildId, userId, mode, joinedAt, entityId);
const joinQueueAndCheckFirst = (guildId, userId, mode = 'solo', joinedAt = Date.now(), entityId = null) =>
  transaction(() => {
    const wasEmpty = queueSize(guildId, mode) === 0;
    const result = joinQueue(guildId, userId, mode, joinedAt, entityId);
    return { added: result.changes > 0, wasEmpty: wasEmpty && result.changes > 0 };
  });
const leaveQueue = (guildId, userId) =>
  sql.prepare('DELETE FROM queue WHERE guild_id = ? AND user_id = ?').run(guildId, userId).changes > 0;
const queueEntry = (guildId, userId) => {
  const r = sql.prepare('SELECT * FROM queue WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  return r && { userId: r.user_id, mode: r.mode, joinedAt: r.joined_at, entityId: r.entity_id ?? null };
};
const queueEntries = (guildId, mode = 'solo') =>
  sql
    .prepare('SELECT user_id AS userId, joined_at AS joinedAt, entity_id AS entityId FROM queue WHERE guild_id = ? AND mode = ? ORDER BY joined_at, user_id')
    .all(guildId, mode);
// servidores com 2 ou mais jogadores esperando
const guildsWithQueue = (mode = 'solo') =>
  sql
    .prepare('SELECT guild_id AS guildId FROM queue WHERE mode = ? GROUP BY guild_id HAVING COUNT(*) >= 2')
    .all(mode)
    .map((r) => r.guildId);

// ---------- ciclo da partida ----------

const MATCH_COLS = {
  channelId: 'channel_id',
  phase: 'phase',
  deadlineAt: 'deadline_at',
  aReady: 'a_ready',
  bReady: 'b_ready',
  aRepSelf: 'a_rep_self',
  aRepOpp: 'a_rep_opp',
  bRepSelf: 'b_rep_self',
  bRepOpp: 'b_rep_opp',
  aClip: 'a_clip',
  bClip: 'b_clip',
  disputeAt: 'dispute_at',
  panelMsgId: 'panel_msg_id',
  aInviteAccepted: 'a_invite_accepted',
  bInviteAccepted: 'b_invite_accepted',
  inviteMessageA: 'invite_message_a',
  inviteMessageB: 'invite_message_b',
  awardedReporterId: 'awarded_reporter_id',
  ticketClaimedBy: 'ticket_claimed_by',
  reminderMessageId: 'reminder_message_id',
};

function updateMatch(id, fields) {
  const keys = Object.keys(fields).filter((k) => MATCH_COLS[k]);
  if (keys.length) {
    sql
      .prepare(`UPDATE matches SET ${keys.map((k) => `${MATCH_COLS[k]} = ?`).join(', ')} WHERE id = ?`)
      .run(...keys.map((k) => (typeof fields[k] === 'boolean' ? Number(fields[k]) : fields[k])), id);
  }
  return getMatch(id);
}
function claimMatchTicket(id, userId) {
  const result = sql
    .prepare("UPDATE matches SET ticket_claimed_by = ? WHERE id = ? AND status = 'open' AND ticket_claimed_by IS NULL")
    .run(userId, id);
  return result.changes > 0;
}

// tira os dois da fila e cria a partida aberta, tudo de uma vez (ninguem cai em duas partidas)
function createMatchFromQueue({
  guildId,
  mode = 'solo',
  aId,
  bId,
  deadlineAt,
  aGang = null,
  bGang = null,
  phase = 'ready',
}) {
  return transaction(() => {
    const took = [aId, bId].map((u) => leaveQueue(guildId, u));
    if (!took.every(Boolean)) throw new Error('QUEUE_CHANGED');
    // uma guilda so tem uma guerra aberta por vez
    if (isWar(mode) && [aGang, bGang].some((g) => g && openWarOfGang(guildId, g))) throw new Error('QUEUE_CHANGED');
    const id = crypto.randomUUID();
    sql
      .prepare(
        `INSERT INTO matches (id, guild_id, season, mode, a_id, b_id, status, phase, deadline_at, created_at, a_gang, b_gang)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(id, guildId, currentSeason(guildId).number, mode, aId, bId, 'open', phase, deadlineAt, Date.now(), aGang, bGang);
    return getMatch(id);
  });
}

function respondMatchInvite(id, userId, accepted, deadlineAt = null) {
  return transaction(() => {
    const match = getMatch(id);
    if (!match || match.status !== 'open' || match.phase !== 'invited') return { outcome: 'stale', match };
    const side = match.aId === userId ? 'a' : match.bId === userId ? 'b' : null;
    if (!side) return { outcome: 'unauthorized', match };
    if (side === 'a' ? match.aInviteAccepted : match.bInviteAccepted) {
      return { outcome: 'already_responded', match };
    }
    if (!accepted) {
      const dateKey = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      const refusal = sql
        .prepare('SELECT count FROM match_refusals WHERE guild_id = ? AND user_id = ? AND mode = ? AND date_key = ?')
        .get(match.guildId, userId, match.mode, dateKey);
      const refusalCount = refusal?.count ?? 0;
      if (refusalCount >= 3) {
        return { outcome: 'refusal_limit', match, penalty: 0, refusalCount };
      }

      const player = getPlayer(match.guildId, userId, match.mode);
      if (!player) throw new Error(`NO_PROFILE:${userId}`);
      const rank = rankOf(getTable(match.guildId, match.mode), player.elo);
      const possibleLoss = Math.min(rank.loss, Math.max(0, player.elo - getConfig(match.guildId).piso));
      const penalty = Math.ceil(possibleLoss / 2);
      if (penalty > 0) {
        const { t, w, a } = PT(match.mode);
        const floor = getConfig(match.guildId).piso;
        sql
          .prepare(`UPDATE ${t} SET elo = MAX(?, elo - ?), peak = peak WHERE guild_id = ? AND user_id = ?${w}`)
          .run(floor, penalty, match.guildId, userId, ...a);

        const opponentId = side === 'a' ? match.bId : match.aId;
        const opponent = getPlayer(match.guildId, opponentId, match.mode);
        if (opponent) {
          sql
            .prepare(`UPDATE ${t} SET elo = elo + ?, peak = MAX(peak, elo + ?) WHERE guild_id = ? AND user_id = ?${w}`)
            .run(penalty, penalty, match.guildId, opponentId, ...a);
        }
      }
      sql
        .prepare(
          `INSERT INTO match_refusals (guild_id, user_id, mode, date_key, count) VALUES (?,?,?,?,?)
           ON CONFLICT(guild_id, user_id, mode, date_key) DO UPDATE SET count = count + 1`,
        )
        .run(match.guildId, userId, match.mode, dateKey, 1);
      const closed = annulMatch(id, `${userId} recusou a partida pelo convite`, null);
      return { outcome: closed ? 'declined' : 'stale', match: closed, penalty: closed ? penalty : 0, refusalCount: refusalCount + 1 };
    }

    const acceptedColumn = side === 'a' ? 'a_invite_accepted' : 'b_invite_accepted';
    const otherAccepted = side === 'a' ? match.bInviteAccepted : match.aInviteAccepted;
    const phase = otherAccepted ? 'ready' : 'invited';
    const nextDeadline = phase === 'ready' ? deadlineAt : null;
    sql
      .prepare(`UPDATE matches SET ${acceptedColumn} = 1, phase = ?, deadline_at = ? WHERE id = ? AND status = 'open' AND phase = 'invited'`)
      .run(phase, nextDeadline, id);
    const fresh = getMatch(id);
    return { outcome: phase === 'ready' ? 'ready' : 'accepted_waiting', match: fresh };
  });
}

const refusalDateKey = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

function matchRefusalStatus(guildId, userId, mode = 'solo') {
  const row = sql
    .prepare('SELECT count FROM match_refusals WHERE guild_id = ? AND user_id = ? AND mode = ? AND date_key = ?')
    .get(guildId, userId, mode, refusalDateKey());
  const count = row?.count ?? 0;
  return { count, remaining: Math.max(0, 3 - count), blocked: count >= 3 };
}

const confirmedOpponentPairs = (guildId, mode) =>
  sql
    .prepare(
      `SELECT a_id AS aId, b_id AS bId FROM matches
       WHERE guild_id = ? AND mode = ? AND status = 'confirmed' AND a_id IS NOT NULL AND b_id IS NOT NULL`,
    )
    .all(guildId, mode);
const recentOpponentPairs = (guildId, mode, since) =>
  sql
    .prepare(
      `SELECT a_id AS aId, b_id AS bId, created_at AS createdAt FROM matches
       WHERE guild_id = ? AND mode = ? AND created_at >= ? AND a_id IS NOT NULL AND b_id IS NOT NULL`,
    )
    .all(guildId, mode, since);

function staffRematchPhase(match, originalPhase = match.phase) {
  if (match.mode === 'solo' || isWar(match.mode)) return 'playing';
  const needed = modeInfo(match.mode).size;
  const savedRoster = roster(match.id);
  if (savedRoster.a.length === needed && savedRoster.b.length === needed) return 'playing';
  return originalPhase === 'ready' ? 'ready' : 'roster';
}

// desfaz createMatchFromQueue (ex.: o Discord recusou criar o canal): devolve os dois a fila
function undoMatch(match, joinedAtByUser = {}) {
  transaction(() => {
    sql.prepare('DELETE FROM matches WHERE id = ?').run(match.id);
    for (const u of [match.aId, match.bId]) joinQueue(match.guildId, u, match.mode, joinedAtByUser[u] ?? Date.now());
  });
}

// partidas abertas com prazo vencido
const dueMatches = (now = Date.now()) =>
  sql
    .prepare(`SELECT * FROM matches WHERE status = 'open' AND deadline_at IS NOT NULL AND deadline_at <= ?`)
    .all(now)
    .map(toMatch);

// partidas abertas (para religar o painel depois de reiniciar, se precisar)
const allOpenMatches = () => sql.prepare(`SELECT * FROM matches WHERE status = 'open'`).all().map(toMatch);

// Anula uma partida ainda aberta. Devolve a partida, ou null se ja estava encerrada.
function annulMatch(id, reason, decidedBy = null) {
  const r = sql
    .prepare(
      `UPDATE matches SET status = 'annulled', phase = 'annulled', deadline_at = NULL, annul_reason = ?,
       decided_by = ?, finished_at = ? WHERE id = ? AND status = 'open'`,
    )
    .run(reason, decidedBy, Date.now(), id);
  return r.changes ? getMatch(id) : null;
}

// Aplica o resultado de uma partida 1v1 (as duas pontas precisam ter perfil).
// Tudo numa transacao: Elo, vitorias/derrotas, sequencia, pico e registro da partida.
// Se `matchId` existir, atualiza essa partida aberta; senao cria uma ja confirmada.
function applyResult({ guildId, mode = 'solo', winnerId, loserId, scoreWinner = null, scoreLoser = null, source = 'match', matchId, channelId, decidedBy = null }) {
  if (winnerId === loserId) throw new Error('SAME_PLAYER');

  return transaction(() => {
    const w = getPlayer(guildId, winnerId);
    const l = getPlayer(guildId, loserId);
    if (!w) throw new Error(`NO_PROFILE:${winnerId}`);
    if (!l) throw new Error(`NO_PROFILE:${loserId}`);

    const existing = matchId ? getMatch(matchId) : null;
    if (matchId && !existing) throw new Error('NO_MATCH');
    if (existing && existing.status !== 'open') throw new Error('ALREADY_CLOSED');
    if (existing && ![existing.aId, existing.bId].every((u) => [winnerId, loserId].includes(u))) {
      throw new Error('WRONG_PLAYERS');
    }

    const cfg = getConfig(guildId);
    const calc = calcElo(getTable(guildId, mode), w.elo, l.elo, cfg.piso);
    const wStreak = w.streak > 0 ? w.streak + 1 : 1;
    const lStreak = l.streak < 0 ? l.streak - 1 : -1;
    const start = Math.max(1, Number.isInteger(cfg.streak_bonus_inicio) ? cfg.streak_bonus_inicio : 2);
    const active = cfg.streak_bonus_ativo !== 0;
    const winnerBonus = active && wStreak >= start
      ? (wStreak - start + 1) * cfg.streak_bonus
      : 0;
    calc.winnerDelta = (calc.winnerDelta + winnerBonus) * eloMultiplier(guildId);
    calc.winnerAfter = w.elo + calc.winnerDelta;

    sql
      .prepare(
        'UPDATE players SET elo = ?, wins = wins + 1, streak = ?, peak = MAX(peak, ?) WHERE guild_id = ? AND user_id = ?',
      )
      .run(calc.winnerAfter, wStreak, calc.winnerAfter, guildId, winnerId);
    sql
      .prepare('UPDATE players SET elo = ?, losses = losses + 1, streak = ? WHERE guild_id = ? AND user_id = ?')
      .run(calc.loserAfter, lStreak, guildId, loserId);

    const now = Date.now();
    const id = existing?.id ?? crypto.randomUUID();
    // a_id/b_id seguem a ordem original da partida (se ja existia); senao vencedor = A
    const aIsWinner = existing ? existing.aId === winnerId : true;

    const row = {
      score_a: aIsWinner ? scoreWinner : scoreLoser,
      score_b: aIsWinner ? scoreLoser : scoreWinner,
      a_before: aIsWinner ? w.elo : l.elo,
      a_delta: aIsWinner ? calc.winnerDelta : calc.loserDelta,
      b_before: aIsWinner ? l.elo : w.elo,
      b_delta: aIsWinner ? calc.loserDelta : calc.winnerDelta,
    };

    if (existing) {
      sql
        .prepare(
          `UPDATE matches SET status = 'confirmed', phase = 'done', deadline_at = NULL, winner_id = ?, score_a = ?,
           score_b = ?, a_before = ?, a_delta = ?, b_before = ?, b_delta = ?, kind = ?, decided_by = ?, finished_at = ?
           WHERE id = ?`,
        )
        .run(winnerId, row.score_a, row.score_b, row.a_before, row.a_delta, row.b_before, row.b_delta, null, decidedBy, now, id);
    } else {
      sql
        .prepare(
          `INSERT INTO matches (id, guild_id, season, mode, a_id, b_id, status, source, channel_id, score_a, score_b,
           winner_id, a_before, a_delta, b_before, b_delta, kind, created_at, finished_at, phase, decided_by)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          id, guildId, currentSeason(guildId).number, mode, winnerId, loserId, 'confirmed', source, channelId ?? null,
          row.score_a, row.score_b, winnerId, row.a_before, row.a_delta, row.b_before, row.b_delta, null, now, now,
          'done', decidedBy,
        );
    }

    return { matchId: id, ...calc, winnerBefore: w.elo, loserBefore: l.elo };
  });
}

module.exports = {
  getConfig,
  setConfig,
  resetConfig,
  getTable,
  setRankOverride,
  resetTable,
  currentSeason,
  rotateSeason,
  getPlayer,
  createPlayer,
  setElo,
  setRecord,
  resetDuoLeaderboard,
  resetSelectedPlayerLeaderboards,
  resetAllPlayerLeaderboards,
  resetPlayerLeaderboards,
  adjustPlayerElo,
  adjustPlayerRecord,
  countPlayers,
  countRanked,
  positionOf,
  rankingPage,
  mostPlayedTeammate,
  getLeaderboardInterview,
  trackLeaderboardInterview,
  clearLeaderboardInterview,
  claimLeaderboardInterviewTicket,
  setLeaderboardInterviewTicket,
  releaseLeaderboardInterviewTicket,
  getMatch,
  getMatchByChannel,
  matchChannelMembers,
  addMatchChannelMember,
  removeMatchChannelMember,
  historyOf,
  countHistory,
  openMatchesOf,
  countOpenMatches,
  countOpenPlayerMatches,
  isQueued,
  queueSize,
  joinQueue,
  joinQueueAndCheckFirst,
  leaveQueue,
  queueEntry,
  queueEntries,
  guildsWithQueue,
  teamHistoryOf,
  countTeamHistory,
  roster,
  setRoster,
  applyTeamResult,
  getMeta,
  setMeta,
  applyReduction,
  lastReductions,
  warnRecipients,
  guildsWithElo,
  getGangRating,
  createGangRating,
  setGangElo,
  getGangRatingForMode,
  ensureGangRatingForMode,
  adjustGangRatingElo,
  adjustGangRatingRecord,
  resetSelectedGangRatings,
  getForcedGangRating,
  ensureForcedRankingSnapshot,
  ensureForcedGangRating,
  forcedGangRankingPage,
  countGangRanked,
  countGangRatings,
  gangPositionOf,
  gangRankingPage,
  openWarOfGang,
  gangHistoryOf,
  countGangHistory,
  canRepresent,
  isGangPlayer,
  updateMatch,
  claimMatchTicket,
  createMatchFromQueue,
  closedTicketChannelIds,
  respondMatchInvite,
  matchRefusalStatus,
  confirmedOpponentPairs,
  recentOpponentPairs,
  createStaffRematch,
  staffRematchPhase,
  deleteOpenMatch,
  createGladMatch,
  getGlad,
  getGladByMatch,
  getGladByWinnerChannel,
  gladsWithWinnerChannels,
  insertGlad,
  updateGlad,
  claimGladSummaryTicket,
  saveGladSummary,
  requestGladPhoto,
  saveGladPhoto,
  closeGladSummary,
  openGladOfGang,
  gladsOlderThan,
  registerJournalismIssue,
  removeUnclaimedJournalismIssue,
  registerJournalismStory,
  createCompetitiveHeadlineRequest,
  getCompetitiveHeadlineRequest,
  setCompetitiveHeadlineSummary,
  reopenCompetitiveHeadlineSummary,
  setCompetitiveHeadlinePhotoPrompt,
  competitiveHeadlineRequestsForUser,
  beginCompetitiveHeadlinePhoto,
  retryCompetitiveHeadlinePhoto,
  finishCompetitiveHeadlineRequest,
  failCompetitiveHeadlineDelivery,
  getJournalismStoryBySource,
  getJournalismStory,
  latestUnpicturedJournalismStory,
  hasManualHeadlineRequests,
  updateJournalismStoryMessage,
  requestJournalismStoryPhoto,
  cancelJournalismStoryPhotoRequest,
  pendingJournalismStoryPhoto,
  saveJournalismStoryPhoto,
  restoreJournalismStoryPhotoRequest,
  removeUnclaimedJournalismStory,
  releaseJournalismCooldown,
  claimJournalismIssue,
  claimJournalismStory,
  claimGlad,
  undoMatch,
  dueMatches,
  allOpenMatches,
  annulMatch,
  applyResult,
};
