console.log('[store] VERSAO NOVA com sqlite-compat');
// Banco SQLite (data/bot.sqlite) para os dados que crescem: gangues, elenco e convites.
// As configuracoes, tickets e pontos continuam em data/db.json (src/db.js).
// As proximas etapas (Elo, fila, partidas) tambem usam este arquivo.
const fs = require('fs');
const path = require('path');
const Database = require('./sqlite-compat');

const DATA_DIR = process.env.BOT_DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const sql = new Database(path.join(DATA_DIR, 'bot.sqlite'));
sql.pragma('journal_mode = WAL');
sql.pragma('foreign_keys = ON');

sql.exec(`
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS gangs (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  code TEXT,                       -- C-0001, so existe depois de aprovada
  name TEXT NOT NULL,
  role_name TEXT NOT NULL,
  role_id TEXT,
  leader_role_id TEXT,
  vice_role_id TEXT,
  glad_enabled INTEGER NOT NULL DEFAULT 0,
  color INTEGER,
  invite TEXT NOT NULL,
  invite_code TEXT NOT NULL,
  photo_url TEXT NOT NULL,
  declared_members INTEGER,
  verification TEXT,
  status TEXT NOT NULL,            -- pending | approved | rejected | removed
  owner_id TEXT NOT NULL,          -- lider
  vice_id TEXT,
  request_channel_id TEXT,
  request_message_id TEXT,
  announce_channel_id TEXT,
  announce_message_id TEXT,
  decided_by TEXT,
  decided_at INTEGER,
  reject_reason TEXT,
  removed_by TEXT,
  removed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gangs_guild ON gangs (guild_id, status);

CREATE TABLE IF NOT EXISTS gang_members (
  gang_id TEXT NOT NULL REFERENCES gangs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (gang_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_user ON gang_members (user_id);

CREATE TABLE IF NOT EXISTS gang_invites (
  id TEXT PRIMARY KEY,
  gang_id TEXT NOT NULL REFERENCES gangs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  invited_by TEXT NOT NULL,
  status TEXT NOT NULL,            -- pending | accepted | declined | expired | cancelled
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_gang ON gang_invites (gang_id, user_id, status);
`);

// divisoes de gangue: uma gangue "filha" (parent_id aponta para a gangue-mae). ALTER so se faltar.
if (!sql.prepare('PRAGMA table_info(gangs)').all().some((c) => c.name === 'parent_id')) {
  sql.exec('ALTER TABLE gangs ADD COLUMN parent_id TEXT');
}
if (!sql.prepare('PRAGMA table_info(gangs)').all().some((c) => c.name === 'leader_role_id')) {
  sql.exec('ALTER TABLE gangs ADD COLUMN leader_role_id TEXT');
}
if (!sql.prepare('PRAGMA table_info(gangs)').all().some((c) => c.name === 'vice_role_id')) {
  sql.exec('ALTER TABLE gangs ADD COLUMN vice_role_id TEXT');
}
if (!sql.prepare('PRAGMA table_info(gangs)').all().some((c) => c.name === 'glad_enabled')) {
  sql.exec('ALTER TABLE gangs ADD COLUMN glad_enabled INTEGER NOT NULL DEFAULT 0');
}
sql.exec('CREATE INDEX IF NOT EXISTS idx_gangs_parent ON gangs (parent_id, status)');

// rascunho do alistamento (DM) e pedidos de divisao (junto com a gangue ou depois dela)
sql.exec(`
CREATE TABLE IF NOT EXISTS gang_drafts (
  user_id TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, guild_id)
);
CREATE TABLE IF NOT EXISTS division_requests (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  gang_id TEXT NOT NULL REFERENCES gangs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color INTEGER,
  photo_url TEXT,
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL,            -- pending | approved | rejected; bundled é legado e não é mais criado
  request_channel_id TEXT,
  request_message_id TEXT,
  decided_by TEXT,
  reject_reason TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_divreq_gang ON division_requests (gang_id, status);
`);

// aliados oficiais (ate MAX_ALLIES por gangue; cada jogador e aliado de no maximo uma gangue) e tempo de espera
sql.exec(`
CREATE TABLE IF NOT EXISTS gang_allies (
  gang_id TEXT NOT NULL REFERENCES gangs(id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (gang_id, user_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_allies_user ON gang_allies (guild_id, user_id);
CREATE TABLE IF NOT EXISTS gang_cooldowns (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,              -- member | ally
  until INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, kind)
);
CREATE TABLE IF NOT EXISTS gang_settings (
  guild_id TEXT PRIMARY KEY,
  timeout_hours INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS gang_alliances (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  gang_a TEXT NOT NULL REFERENCES gangs(id) ON DELETE CASCADE,
  gang_b TEXT NOT NULL REFERENCES gangs(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  accepted_by TEXT,
  status TEXT NOT NULL,             -- pending | accepted | declined | ended | cancelled
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (gang_a != gang_b)
);
CREATE INDEX IF NOT EXISTS idx_gang_alliances_a ON gang_alliances (guild_id, gang_a, status);
CREATE INDEX IF NOT EXISTS idx_gang_alliances_b ON gang_alliances (guild_id, gang_b, status);
`);
if (!sql.prepare('PRAGMA table_info(gang_invites)').all().some((c) => c.name === 'kind')) {
  sql.exec("ALTER TABLE gang_invites ADD COLUMN kind TEXT NOT NULL DEFAULT 'member'");
}

const MAX_ALLIES = 1;
const DEFAULT_TIMEOUT_HOURS = 48;
const INVITE_TTL_MS = 3 * 24 * 60 * 60 * 1000; // convite de elenco vale 3 dias

// ---------- gangues ----------

// colunas atualizaveis: nome em camelCase -> coluna
const COLS = {
  code: 'code',
  name: 'name',
  roleName: 'role_name',
  roleId: 'role_id',
  leaderRoleId: 'leader_role_id',
  viceRoleId: 'vice_role_id',
  gladEnabled: 'glad_enabled',
  color: 'color',
  invite: 'invite',
  inviteCode: 'invite_code',
  photoUrl: 'photo_url',
  declaredMembers: 'declared_members',
  verification: 'verification',
  status: 'status',
  ownerId: 'owner_id',
  viceId: 'vice_id',
  requestChannelId: 'request_channel_id',
  requestMessageId: 'request_message_id',
  announceChannelId: 'announce_channel_id',
  announceMessageId: 'announce_message_id',
  decidedBy: 'decided_by',
  decidedAt: 'decided_at',
  rejectReason: 'reject_reason',
  removedBy: 'removed_by',
  removedAt: 'removed_at',
  parentId: 'parent_id',
};
const REVERSE = Object.fromEntries(Object.entries(COLS).map(([k, v]) => [v, k]));

function toGang(row) {
  if (!row) return null;
  const gang = { id: row.id, guildId: row.guild_id, createdAt: row.created_at };
  for (const [col, key] of Object.entries(REVERSE)) gang[key] = row[col] ?? null;
  return gang;
}

function insertGang(gang) {
  if (!gang.id || !gang.guildId) throw new Error('INVALID_GANG_REGISTRATION');
  const normalized = {
    ...gang,
    name: String(gang.name ?? '').trim(),
    roleName: String(gang.roleName ?? gang.name ?? '').trim(),
    invite: String(gang.invite ?? '').trim(),
    inviteCode: String(gang.inviteCode ?? '').trim(),
    photoUrl: String(gang.photoUrl ?? ''),
  };
  if (!normalized.name || !normalized.roleName || !normalized.ownerId) {
    throw new Error('INVALID_GANG_REGISTRATION_FIELDS');
  }
  const keys = Object.keys(COLS).filter((k) => normalized[k] !== undefined);
  const cols = ['id', 'guild_id', 'created_at', ...keys.map((k) => COLS[k])];
  const vals = [normalized.id, normalized.guildId, normalized.createdAt ?? Date.now(), ...keys.map((k) => normalized[k])];
  sql
    .prepare(`INSERT INTO gangs (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
    .run(...vals);
  return getGang(normalized.id);
}

function getGang(id) {
  return toGang(sql.prepare('SELECT * FROM gangs WHERE id = ?').get(id));
}

function updateGang(id, fields) {
  const keys = Object.keys(fields).filter((k) => COLS[k]);
  if (!keys.length) return getGang(id);
  sql
    .prepare(`UPDATE gangs SET ${keys.map((k) => `${COLS[k]} = ?`).join(', ')} WHERE id = ?`)
    .run(...keys.map((k) => fields[k]), id);
  return getGang(id);
}

const ACTIVE = ['pending', 'approved'];

function activeGangs(guildId) {
  return sql
    .prepare(`SELECT * FROM gangs WHERE guild_id = ? AND parent_id IS NULL AND status IN ('pending','approved')`)
    .all(guildId)
    .map(toGang);
}

function listApproved(guildId) {
  return sql
    .prepare(`SELECT * FROM gangs WHERE guild_id = ? AND status = 'approved' AND parent_id IS NULL ORDER BY name COLLATE NOCASE`)
    .all(guildId)
    .map(toGang);
}

function findByName(guildId, name) {
  return toGang(
    sql
      .prepare(
        `SELECT * FROM gangs WHERE guild_id = ? AND status = 'approved' AND parent_id IS NULL AND name = ? COLLATE NOCASE`,
      )
      .get(guildId, name),
  );
}

// nome ou convite ja usado por gangue ativa/pendente (ignora a propria gangue em `exceptId`)
function nameTaken(guildId, name, exceptId = '') {
  return Boolean(
    sql
      .prepare(
        `SELECT 1 FROM gangs WHERE guild_id = ? AND status IN ('pending','approved')
         AND name = ? COLLATE NOCASE AND id != ?`,
      )
      .get(guildId, name, exceptId),
  );
}
function roleNameTaken(guildId, roleName, exceptId = '') {
  return Boolean(
    sql
      .prepare(
        `SELECT 1 FROM gangs WHERE guild_id = ? AND status IN ('pending','approved')
         AND role_name = ? COLLATE NOCASE AND id != ?`,
      )
      .get(guildId, roleName, exceptId),
  );
}
function inviteTaken(guildId, code) {
  return Boolean(
    sql
      .prepare(
        `SELECT 1 FROM gangs WHERE guild_id = ? AND status IN ('pending','approved') AND invite_code = ? COLLATE NOCASE`,
      )
      .get(guildId, code),
  );
}

// solicitacao pendente ou gangue ativa em que o usuario e dono
function ownedActive(guildId, userId) {
  return toGang(
    sql
      .prepare(
        `SELECT * FROM gangs WHERE guild_id = ? AND owner_id = ? AND parent_id IS NULL AND status IN ('pending','approved') LIMIT 1`,
      )
      .get(guildId, userId),
  );
}

// gangue aprovada da qual o usuario faz parte (lider, vice ou membro)
function gangOfUser(guildId, userId) {
  return toGang(
    sql
      .prepare(
        `SELECT g.* FROM gangs g
         LEFT JOIN gang_members m ON m.gang_id = g.id AND m.user_id = ?
         WHERE g.guild_id = ? AND g.status = 'approved' AND g.parent_id IS NULL
           AND (m.user_id IS NOT NULL OR g.owner_id = ? OR g.vice_id = ?)
         ORDER BY CASE WHEN g.owner_id = ? THEN 0 WHEN g.vice_id = ? THEN 1 ELSE 2 END
         LIMIT 1`,
      )
      .get(userId, guildId, userId, userId, userId, userId),
  );
}

// gangues aprovadas em que o usuario esta (para limpar quando sai do servidor)
function gangsOfUser(guildId, userId) {
  return sql
    .prepare(
      `SELECT g.* FROM gangs g JOIN gang_members m ON m.gang_id = g.id
       WHERE g.guild_id = ? AND g.status = 'approved' AND g.parent_id IS NULL AND m.user_id = ?`,
    )
    .all(guildId, userId)
    .map(toGang);
}

function nextCode(guildId) {
  const row = sql
    .prepare(`SELECT MAX(CAST(SUBSTR(code, 3) AS INTEGER)) AS n FROM gangs WHERE guild_id = ? AND code IS NOT NULL`)
    .get(guildId);
  return `C-${String((row?.n ?? 0) + 1).padStart(4, '0')}`;
}

// ---------- rascunho do alistamento ----------

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
function getDraft(userId, guildId) {
  const row = sql.prepare('SELECT * FROM gang_drafts WHERE user_id = ? AND guild_id = ?').get(userId, guildId);
  if (!row) return null;
  if (Date.now() - row.updated_at > DRAFT_TTL_MS) {
    deleteDraft(userId, guildId);
    return null;
  }
  return JSON.parse(row.data);
}
function saveDraft(userId, guildId, data) {
  sql
    .prepare(
      `INSERT INTO gang_drafts (user_id, guild_id, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, guild_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    )
    .run(userId, guildId, JSON.stringify(data), Date.now());
}
const deleteDraft = (userId, guildId) =>
  sql.prepare('DELETE FROM gang_drafts WHERE user_id = ? AND guild_id = ?').run(userId, guildId);

// ---------- pedidos de divisao ----------

const toDivReq = (r) =>
  r && {
    id: r.id,
    guildId: r.guild_id,
    gangId: r.gang_id,
    name: r.name,
    color: r.color,
    photoUrl: r.photo_url,
    requestedBy: r.requested_by,
    status: r.status,
    requestChannelId: r.request_channel_id,
    requestMessageId: r.request_message_id,
    decidedBy: r.decided_by,
    rejectReason: r.reject_reason,
    createdAt: r.created_at,
  };

function insertDivisionRequest(r) {
  sql
    .prepare(
      `INSERT INTO division_requests (id, guild_id, gang_id, name, color, photo_url, requested_by, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(r.id, r.guildId, r.gangId, r.name, r.color ?? null, r.photoUrl ?? null, r.requestedBy, r.status, Date.now());
  return getDivisionRequest(r.id);
}
const getDivisionRequest = (id) => toDivReq(sql.prepare('SELECT * FROM division_requests WHERE id = ?').get(id));
const divisionRequestsOf = (gangId, status) =>
  sql
    .prepare('SELECT * FROM division_requests WHERE gang_id = ? AND status = ? ORDER BY created_at, rowid')
    .all(gangId, status)
    .map(toDivReq);
function updateDivisionRequest(id, fields) {
  const map = {
    status: 'status',
    requestChannelId: 'request_channel_id',
    requestMessageId: 'request_message_id',
    decidedBy: 'decided_by',
    rejectReason: 'reject_reason',
  };
  for (const [k, v] of Object.entries(fields)) {
    sql.prepare(`UPDATE division_requests SET ${map[k]} = ? WHERE id = ?`).run(v ?? null, id);
  }
  return getDivisionRequest(id);
}
// nome ja usado por gangue/divisao ativa ou por um pedido de divisao em andamento
const divisionNameTaken = (guildId, name) =>
  nameTaken(guildId, name) ||
  Boolean(
    sql
      .prepare(
        `SELECT 1 FROM division_requests WHERE guild_id = ? AND status IN ('bundled','pending') AND name = ? COLLATE NOCASE`,
      )
      .get(guildId, name),
  );

// ---------- divisoes ----------

// divisoes ativas de uma gangue
const divisionsOf = (gangId) =>
  sql
    .prepare(`SELECT * FROM gangs WHERE parent_id = ? AND status = 'approved' ORDER BY name COLLATE NOCASE`)
    .all(gangId)
    .map(toGang);

// divisoes aprovadas (de qualquer gangue) em que o usuario esta no elenco
const divisionsOfUser = (guildId, userId) =>
  sql
    .prepare(
      `SELECT d.* FROM gangs d JOIN gang_members m ON m.gang_id = d.id
       WHERE d.guild_id = ? AND d.parent_id IS NOT NULL AND d.status = 'approved' AND m.user_id = ?
       ORDER BY d.name COLLATE NOCASE`,
    )
    .all(guildId, userId)
    .map(toGang);

// numero para o codigo da divisao (C-0001-D1, C-0001-D2...)
const nextDivisionNumber = (gangId) =>
  (sql.prepare(`SELECT COUNT(*) AS n FROM gangs WHERE parent_id = ?`).get(gangId).n ?? 0) + 1;

// "Nezumi · Akuma Kai" para divisao; so o nome para gangue
function labelOf(gangOrId) {
  const g = typeof gangOrId === 'string' ? getGang(gangOrId) : gangOrId;
  if (!g) return null;
  const parent = g.parentId ? getGang(g.parentId) : null;
  return parent ? `${parent.name} · ${g.name}` : g.name;
}

// "familia": o id da gangue-mae (ou da propria gangue)
const rootId = (gang) => gang.parentId ?? gang.id;

// ---------- elenco ----------

const members = (gangId) =>
  sql
    .prepare('SELECT user_id AS userId, joined_at AS joinedAt FROM gang_members WHERE gang_id = ? ORDER BY joined_at')
    .all(gangId);
const memberCount = (gangId) =>
  sql.prepare('SELECT COUNT(*) AS n FROM gang_members WHERE gang_id = ?').get(gangId).n;
const isMember = (gangId, userId) =>
  Boolean(sql.prepare('SELECT 1 FROM gang_members WHERE gang_id = ? AND user_id = ?').get(gangId, userId));
const addMember = (gangId, userId) =>
  sql
    .prepare('INSERT OR IGNORE INTO gang_members (gang_id, user_id, joined_at) VALUES (?, ?, ?)')
    .run(gangId, userId, Date.now());
const removeMember = (gangId, userId) =>
  sql.prepare('DELETE FROM gang_members WHERE gang_id = ? AND user_id = ?').run(gangId, userId);
const clearMembers = (gangId) => sql.prepare('DELETE FROM gang_members WHERE gang_id = ?').run(gangId);

// ---------- convites de elenco ----------

function createInvite({ id, gangId, userId, invitedBy, kind = 'member' }) {
  sql
    .prepare('INSERT INTO gang_invites (id, gang_id, user_id, invited_by, status, created_at, kind) VALUES (?,?,?,?,?,?,?)')
    .run(id, gangId, userId, invitedBy, 'pending', Date.now(), kind);
}
const getInvite = (id) => {
  const r = sql.prepare('SELECT * FROM gang_invites WHERE id = ?').get(id);
  return r && { id: r.id, gangId: r.gang_id, userId: r.user_id, invitedBy: r.invited_by, status: r.status, createdAt: r.created_at, kind: r.kind };
};
const setInviteStatus = (id, status) =>
  sql.prepare('UPDATE gang_invites SET status = ? WHERE id = ?').run(status, id);

// convite em aberto (e ainda dentro do prazo) desse usuario para essa gangue
function openInvite(gangId, userId, kind = 'member') {
  const r = sql
    .prepare(`SELECT id, created_at FROM gang_invites WHERE gang_id = ? AND user_id = ? AND status = 'pending' AND kind = ?`)
    .get(gangId, userId, kind);
  if (!r) return null;
  if (Date.now() - r.created_at > INVITE_TTL_MS) {
    setInviteStatus(r.id, 'expired');
    return null;
  }
  return r.id;
}
const cancelInvitesOf = (gangId) =>
  sql.prepare(`UPDATE gang_invites SET status = 'cancelled' WHERE gang_id = ? AND status = 'pending'`).run(gangId);

// ---------- aliados oficiais ----------

const allies = (gangId) =>
  sql.prepare('SELECT user_id AS userId, joined_at AS joinedAt FROM gang_allies WHERE gang_id = ? ORDER BY joined_at').all(gangId);
const allyCount = (gangId) => sql.prepare('SELECT COUNT(*) AS n FROM gang_allies WHERE gang_id = ?').get(gangId).n;
const isAlly = (gangId, userId) =>
  Boolean(sql.prepare('SELECT 1 FROM gang_allies WHERE gang_id = ? AND user_id = ?').get(gangId, userId));
// gangue de que o usuario e aliado oficial (so uma por servidor)
function allyOf(guildId, userId) {
  const r = sql
    .prepare(
      `SELECT g.* FROM gangs g JOIN gang_allies a ON a.gang_id = g.id
       WHERE a.guild_id = ? AND a.user_id = ? AND g.status = 'approved' LIMIT 1`,
    )
    .get(guildId, userId);
  return toGang(r);
}
// Adiciona se ainda ha vaga e o jogador nao e aliado de ninguem. Devolve true/false.
function addAlly(gangId, guildId, userId) {
  return transaction(() => {
    if (allyCount(gangId) >= MAX_ALLIES) return false;
    return sql.prepare('INSERT OR IGNORE INTO gang_allies (gang_id, guild_id, user_id, joined_at) VALUES (?,?,?,?)').run(gangId, guildId, userId, Date.now()).changes > 0;
  });
}
const removeAlly = (gangId, userId) => sql.prepare('DELETE FROM gang_allies WHERE gang_id = ? AND user_id = ?').run(gangId, userId).changes > 0;
const clearAllies = (gangId) => sql.prepare('DELETE FROM gang_allies WHERE gang_id = ?').run(gangId);
const removeAllyEverywhere = (guildId, userId) => sql.prepare('DELETE FROM gang_allies WHERE guild_id = ? AND user_id = ?').run(guildId, userId);

// ---------- aliancas entre gangues ----------

const toGangAlliance = (r) =>
  r && {
    id: r.id,
    guildId: r.guild_id,
    gangA: r.gang_a,
    gangB: r.gang_b,
    requestedBy: r.requested_by,
    acceptedBy: r.accepted_by,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };

const getGangAlliance = (id) =>
  toGangAlliance(sql.prepare('SELECT * FROM gang_alliances WHERE id = ?').get(id));

function gangAlliance(guildId, gangId) {
  return toGangAlliance(
    sql
      .prepare(
        `SELECT a.* FROM gang_alliances a
         JOIN gangs ga ON ga.id = a.gang_a AND ga.guild_id = a.guild_id AND ga.status = 'approved' AND ga.parent_id IS NULL
         JOIN gangs gb ON gb.id = a.gang_b AND gb.guild_id = a.guild_id AND gb.status = 'approved' AND gb.parent_id IS NULL
         WHERE a.guild_id = ? AND a.status IN ('pending', 'accepted') AND (a.gang_a = ? OR a.gang_b = ?)
         ORDER BY a.created_at DESC LIMIT 1`,
      )
      .get(guildId, gangId, gangId),
  );
}

function createGangAlliance({ id, guildId, gangA, gangB, requestedBy }) {
  return transaction(() => {
    if (gangA === gangB) return { ok: false, reason: 'same_gang' };
    const from = getGang(gangA);
    const to = getGang(gangB);
    if (
      !from || !to ||
      from.guildId !== guildId || to.guildId !== guildId ||
      from.status !== 'approved' || to.status !== 'approved' ||
      from.parentId || to.parentId
    ) {
      return { ok: false, reason: 'invalid_gang' };
    }
    if (gangAlliance(guildId, gangA)) return { ok: false, reason: 'source_busy' };
    if (gangAlliance(guildId, gangB)) return { ok: false, reason: 'target_busy' };

    const now = Date.now();
    sql
      .prepare(
        `INSERT INTO gang_alliances (id, guild_id, gang_a, gang_b, requested_by, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(id, guildId, gangA, gangB, requestedBy, now, now);
    return { ok: true, alliance: getGangAlliance(id) };
  });
}

function respondGangAlliance(id, userId, accept) {
  return transaction(() => {
    const alliance = getGangAlliance(id);
    if (!alliance || alliance.status !== 'pending') return { ok: false, reason: 'closed' };
    const target = getGang(alliance.gangB);
    if (
      !target || target.status !== 'approved' || target.guildId !== alliance.guildId ||
      target.ownerId !== userId
    ) {
      return { ok: false, reason: 'not_authorized' };
    }
    const status = accept ? 'accepted' : 'declined';
    sql
      .prepare('UPDATE gang_alliances SET status = ?, accepted_by = ?, updated_at = ? WHERE id = ? AND status = ?')
      .run(status, accept ? userId : null, Date.now(), id, 'pending');
    return { ok: true, alliance: getGangAlliance(id) };
  });
}

function closeGangAlliance(id, gangId, userId) {
  return transaction(() => {
    const alliance = getGangAlliance(id);
    if (!alliance || !['pending', 'accepted'].includes(alliance.status)) return { ok: false, reason: 'closed' };
    if (alliance.gangA !== gangId && alliance.gangB !== gangId) return { ok: false, reason: 'not_authorized' };
    const gang = getGang(gangId);
    if (!gang || (gang.ownerId !== userId && gang.viceId !== userId)) {
      return { ok: false, reason: 'not_authorized' };
    }
    const status = alliance.status === 'accepted' ? 'ended' : 'cancelled';
    sql
      .prepare('UPDATE gang_alliances SET status = ?, updated_at = ? WHERE id = ? AND status = ?')
      .run(status, Date.now(), id, alliance.status);
    return { ok: true, alliance: getGangAlliance(id) };
  });
}

const endGangAlliances = (gangId) =>
  sql
    .prepare(
      `UPDATE gang_alliances SET status = 'cancelled', updated_at = ?
       WHERE (gang_a = ? OR gang_b = ?) AND status IN ('pending', 'accepted')`,
    )
    .run(Date.now(), gangId, gangId);

// ---------- tempo de espera depois de sair de uma gangue ----------

function timeoutHours(guildId) {
  return sql.prepare('SELECT timeout_hours AS h FROM gang_settings WHERE guild_id = ?').get(guildId)?.h ?? DEFAULT_TIMEOUT_HOURS;
}
function setTimeoutHours(guildId, hours) {
  sql
    .prepare('INSERT INTO gang_settings (guild_id, timeout_hours) VALUES (?, ?) ON CONFLICT (guild_id) DO UPDATE SET timeout_hours = excluded.timeout_hours')
    .run(guildId, hours);
}
// kind: 'member' (vaga de membro) ou 'ally' (vaga de aliado)
function startCooldown(guildId, userId, kind) {
  const hours = timeoutHours(guildId);
  if (!hours) return null;
  const until = Date.now() + hours * 3_600_000;
  sql
    .prepare('INSERT INTO gang_cooldowns (guild_id, user_id, kind, until) VALUES (?,?,?,?) ON CONFLICT (guild_id, user_id, kind) DO UPDATE SET until = excluded.until')
    .run(guildId, userId, kind, until);
  return until;
}
// timestamp em que a espera acaba, ou null se esta livre
function cooldownUntil(guildId, userId, kind) {
  // Leaving either kind of slot blocks entry into both kinds.
  const now = Date.now();
  sql.prepare('DELETE FROM gang_cooldowns WHERE guild_id = ? AND user_id = ? AND until <= ?').run(guildId, userId, now);
  return sql
    .prepare('SELECT MAX(until) AS until FROM gang_cooldowns WHERE guild_id = ? AND user_id = ?')
    .get(guildId, userId).until ?? null;
}
const clearCooldown = (guildId, userId) => sql.prepare('DELETE FROM gang_cooldowns WHERE guild_id = ? AND user_id = ?').run(guildId, userId);

const transaction = (fn) => sql.transaction(fn)();
const approveGangRecord = (gangId, fields) =>
  transaction(() => {
    const gang = getGang(gangId);
    if (!gang || gang.status !== 'pending') return null;
    addMember(gangId, gang.ownerId);
    return updateGang(gangId, fields);
  });

// ---------- migracao do db.json (uma vez) ----------

function migrateFromJson() {
  if (sql.prepare(`SELECT 1 FROM meta WHERE key = 'gangs_migrated'`).get()) return;
  const jsonDb = require('./db');
  let moved = 0;
  transaction(() => {
    for (const guildId of jsonDb.guildIds()) {
      const old = Object.values(jsonDb.getGuild(guildId).gangs ?? {}).sort((a, b) => a.createdAt - b.createdAt);
      for (const x of old) {
        if (getGang(x.id)) continue;
        const approved = x.status === 'approved';
        insertGang({
          id: x.id,
          guildId,
          createdAt: x.createdAt,
          code: approved ? nextCode(guildId) : null,
          name: x.name,
          roleName: x.roleName,
          roleId: x.roleId ?? null,
          invite: x.invite,
          inviteCode: x.inviteCode,
          photoUrl: x.photoUrl,
          declaredMembers: x.declaredMembers ?? null,
          verification: x.verification ?? null,
          status: x.status,
          ownerId: x.ownerId,
          requestChannelId: x.requestChannelId ?? null,
          requestMessageId: x.requestMessageId ?? null,
          announceChannelId: x.announceChannelId ?? null,
          announceMessageId: x.announceMessageId ?? null,
          decidedBy: x.decidedBy ?? null,
          decidedAt: x.decidedAt ?? null,
          rejectReason: x.rejectReason ?? null,
          removedBy: x.removedBy ?? null,
          removedAt: x.removedAt ?? null,
        });
        if (approved) addMember(x.id, x.ownerId);
        moved += 1;
      }
    }
    sql.prepare(`INSERT INTO meta (key, value) VALUES ('gangs_migrated', ?)`).run(String(Date.now()));
  });
  if (moved) console.log(`[store] ${moved} gangue(s) migrada(s) do db.json para o SQLite.`);
}
migrateFromJson();

module.exports = {
  sql,
  ACTIVE,
  INVITE_TTL_MS,
  insertGang,
  getGang,
  updateGang,
  activeGangs,
  listApproved,
  findByName,
  nameTaken,
  roleNameTaken,
  inviteTaken,
  ownedActive,
  gangOfUser,
  MAX_ALLIES,
  DEFAULT_TIMEOUT_HOURS,
  allies,
  allyCount,
  isAlly,
  allyOf,
  addAlly,
  removeAlly,
  clearAllies,
  removeAllyEverywhere,
  getGangAlliance,
  gangAlliance,
  createGangAlliance,
  respondGangAlliance,
  closeGangAlliance,
  endGangAlliances,
  timeoutHours,
  setTimeoutHours,
  startCooldown,
  cooldownUntil,
  clearCooldown,
  getDraft,
  saveDraft,
  deleteDraft,
  insertDivisionRequest,
  getDivisionRequest,
  divisionRequestsOf,
  updateDivisionRequest,
  divisionNameTaken,
  divisionsOf,
  divisionsOfUser,
  nextDivisionNumber,
  labelOf,
  rootId,
  gangsOfUser,
  nextCode,
  members,
  memberCount,
  isMember,
  addMember,
  removeMember,
  clearMembers,
  createInvite,
  getInvite,
  setInviteStatus,
  openInvite,
  cancelInvitesOf,
  transaction,
  approveGangRecord,
};
