const store = require('../store');
const { sql } = store;

const TIME_UNITS = {
  seconds: 1000,
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
};
const SEVERITIES = ['light', 'medium', 'high', 'tempban'];

sql.exec(`
CREATE TABLE IF NOT EXISTS automod_settings (
  guild_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  trigger_role_id TEXT,
  trigger_duration_ms INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS automod_trigger_roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  UNIQUE (guild_id, role_id)
);
CREATE TABLE IF NOT EXISTS automod_words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  word TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium',
  UNIQUE (guild_id, word COLLATE NOCASE)
);
CREATE TABLE IF NOT EXISTS moderation_punishment_settings (
  guild_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  bonus_role_id TEXT,
  bonus_role_duration_ms INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS moderation_punishment_roles (
  guild_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  severity TEXT NOT NULL,
  role_duration_ms INTEGER NOT NULL DEFAULT 86400000,
  timeout_duration_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, role_id)
);
CREATE TABLE IF NOT EXISTS moderation_severity_counts (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  severity TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, severity)
);
CREATE TABLE IF NOT EXISTS moderation_migrations (
  id TEXT PRIMARY KEY,
  completed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS automod_punishment_tiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  threshold INTEGER NOT NULL,
  action TEXT NOT NULL DEFAULT 'role',
  role_id TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 86400000,
  duration_value INTEGER NOT NULL DEFAULT 1,
  duration_unit TEXT NOT NULL DEFAULT 'days',
  message TEXT NOT NULL DEFAULT 'Você recebeu uma punição automática.',
  UNIQUE (guild_id, threshold)
);
CREATE TABLE IF NOT EXISTS moderation_infractions (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
CREATE TABLE IF NOT EXISTS moderation_manual_warnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  level INTEGER NOT NULL,
  severity TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  proof TEXT NOT NULL DEFAULT '',
  staff_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  severity_counted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_moderation_manual_warnings_user
  ON moderation_manual_warnings (guild_id, user_id, id);
CREATE TABLE IF NOT EXISTS moderation_expirations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  role_id TEXT,
  expires_at INTEGER,
  remove_on_expiry INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moderation_expirations_due
  ON moderation_expirations (expires_at);
CREATE INDEX IF NOT EXISTS idx_moderation_expirations_user
  ON moderation_expirations (guild_id, user_id, kind, role_id);
`);

if (!sql.prepare('PRAGMA table_info(moderation_punishment_settings)').all()
  .some((column) => column.name === 'bonus_role_duration_ms')) {
  sql.exec('ALTER TABLE moderation_punishment_settings ADD COLUMN bonus_role_duration_ms INTEGER NOT NULL DEFAULT 0');
}

if (!sql.prepare('PRAGMA table_info(automod_words)').all().some((column) => column.name === 'severity')) {
  sql.exec("ALTER TABLE automod_words ADD COLUMN severity TEXT NOT NULL DEFAULT 'medium'");
}

if (!sql.prepare('SELECT 1 FROM moderation_migrations WHERE id = ?').get('legacy-role-punishments')) {
  sql.transaction(() => {
    sql.prepare(
      `INSERT OR IGNORE INTO automod_trigger_roles (guild_id, role_id)
       SELECT guild_id, trigger_role_id FROM automod_settings WHERE trigger_role_id IS NOT NULL`,
    ).run();
    sql.prepare(
      `INSERT OR IGNORE INTO moderation_punishment_roles
        (guild_id, role_id, severity, role_duration_ms, timeout_duration_ms)
       SELECT legacy.guild_id, legacy.role_id, 'medium', settings.trigger_duration_ms, 0
       FROM automod_trigger_roles legacy
       JOIN automod_settings settings ON settings.guild_id = legacy.guild_id`,
    ).run();
    sql.prepare('INSERT INTO moderation_migrations (id, completed_at) VALUES (?, ?)')
      .run('legacy-role-punishments', Date.now());
  })();
}

function settings(guildId) {
  sql.prepare('INSERT OR IGNORE INTO automod_settings (guild_id) VALUES (?)').run(guildId);
  return sql.prepare('SELECT * FROM automod_settings WHERE guild_id = ?').get(guildId);
}

function setSetting(guildId, key, value) {
  if (key === 'triggerRoleId') {
    setTriggerRoles(guildId, value ? [value] : []);
    return settings(guildId);
  }
  const columns = {
    enabled: 'enabled',
    triggerDurationMs: 'trigger_duration_ms',
  };
  const column = columns[key];
  if (!column) throw new Error(`UNKNOWN_AUTOMOD_SETTING:${key}`);
  settings(guildId);
  sql.prepare(`UPDATE automod_settings SET ${column} = ? WHERE guild_id = ?`)
    .run(key === 'enabled' ? Number(value) : value, guildId);
  return settings(guildId);
}

function triggerRoles(guildId) {
  return sql.prepare(
    'SELECT role_id FROM automod_trigger_roles WHERE guild_id = ? ORDER BY id',
  ).all(guildId).map(({ role_id }) => role_id);
}

function setTriggerRoles(guildId, roleIds) {
  const uniqueRoleIds = [...new Set(roleIds.filter(Boolean))].slice(0, 25);
  settings(guildId);
  const replaceRoles = sql.transaction(() => {
    sql.prepare('DELETE FROM automod_trigger_roles WHERE guild_id = ?').run(guildId);
    const insert = sql.prepare('INSERT INTO automod_trigger_roles (guild_id, role_id) VALUES (?, ?)');
    for (const roleId of uniqueRoleIds) insert.run(guildId, roleId);
    sql.prepare('UPDATE automod_settings SET trigger_role_id = ? WHERE guild_id = ?')
      .run(uniqueRoleIds[0] ?? null, guildId);
  });
  replaceRoles();
  return triggerRoles(guildId);
}

function words(guildId, severity = null) {
  if (severity && !SEVERITIES.slice(0, 3).includes(severity)) throw new Error('INVALID_AUTOMOD_SEVERITY');
  const query = severity
    ? 'SELECT id, word, severity FROM automod_words WHERE guild_id = ? AND severity = ? ORDER BY word COLLATE NOCASE'
    : 'SELECT id, word, severity FROM automod_words WHERE guild_id = ? ORDER BY word COLLATE NOCASE';
  return severity ? sql.prepare(query).all(guildId, severity) : sql.prepare(query).all(guildId);
}

function getWord(guildId, id) {
  return sql.prepare('SELECT id, word, severity FROM automod_words WHERE guild_id = ? AND id = ?')
    .get(guildId, id) ?? null;
}

function addWord(guildId, word, severity = 'medium') {
  if (!SEVERITIES.slice(0, 3).includes(severity)) throw new Error('INVALID_AUTOMOD_SEVERITY');
  const result = sql.prepare('INSERT INTO automod_words (guild_id, word, severity) VALUES (?, ?, ?)')
    .run(guildId, word.trim(), severity);
  return getWord(guildId, Number(result.lastInsertRowid));
}

function addWords(guildId, inputWords, severity = 'medium') {
  if (!SEVERITIES.slice(0, 3).includes(severity)) throw new Error('INVALID_AUTOMOD_SEVERITY');
  if (!Array.isArray(inputWords)) throw new Error('INVALID_AUTOMOD_WORDS');

  const existing = new Set(words(guildId).map(({ word }) => normalizeText(word)));
  const uniqueWords = new Map();
  for (const rawWord of inputWords) {
    const word = String(rawWord ?? '').trim();
    if (!word) continue;
    if (word.length > 100) throw new Error('AUTOMOD_WORD_TOO_LONG');
    const normalized = normalizeText(word);
    if (!uniqueWords.has(normalized)) uniqueWords.set(normalized, word);
  }

  const insert = sql.prepare(
    'INSERT OR IGNORE INTO automod_words (guild_id, word, severity) VALUES (?, ?, ?)',
  );
  const added = [];
  const addAll = sql.transaction(() => {
    for (const [normalized, word] of uniqueWords) {
      if (existing.has(normalized)) continue;
      const result = insert.run(guildId, word, severity);
      if (result.changes) added.push(getWord(guildId, Number(result.lastInsertRowid)));
    }
  });
  addAll();
  return { added, skipped: uniqueWords.size - added.length };
}

function updateWord(guildId, id, word, severity = null) {
  if (severity && !SEVERITIES.slice(0, 3).includes(severity)) throw new Error('INVALID_AUTOMOD_SEVERITY');
  const result = severity
    ? sql.prepare('UPDATE automod_words SET word = ?, severity = ? WHERE guild_id = ? AND id = ?')
      .run(word.trim(), severity, guildId, id)
    : sql.prepare('UPDATE automod_words SET word = ? WHERE guild_id = ? AND id = ?')
      .run(word.trim(), guildId, id);
  return result.changes ? getWord(guildId, id) : null;
}

function removeWord(guildId, id) {
  return sql.prepare('DELETE FROM automod_words WHERE guild_id = ? AND id = ?').run(guildId, id).changes > 0;
}

function tiers(guildId) {
  return sql.prepare('SELECT * FROM automod_punishment_tiers WHERE guild_id = ? ORDER BY threshold')
    .all(guildId);
}

function getTier(guildId, id) {
  return sql.prepare('SELECT * FROM automod_punishment_tiers WHERE guild_id = ? AND id = ?')
    .get(guildId, id) ?? null;
}

function addTier(guildId) {
  const threshold = (sql.prepare(
    'SELECT COALESCE(MAX(threshold), 0) + 1 AS next FROM automod_punishment_tiers WHERE guild_id = ?',
  ).get(guildId).next);
  const result = sql.prepare(
    `INSERT INTO automod_punishment_tiers
      (guild_id, threshold, action, duration_ms, duration_value, duration_unit, message)
     VALUES (?, ?, 'role', ?, 1, 'days', 'Você recebeu uma punição automática.')`,
  ).run(guildId, threshold, TIME_UNITS.days);
  return getTier(guildId, Number(result.lastInsertRowid));
}

function updateTier(guildId, id, fields) {
  const tier = getTier(guildId, id);
  if (!tier) return null;
  const threshold = fields.threshold ?? tier.threshold;
  const durationValue = fields.durationValue ?? tier.duration_value;
  const durationUnit = fields.durationUnit ?? tier.duration_unit;
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 1_000_000) {
    throw new Error('INVALID_TIER_THRESHOLD');
  }
  if (!Number.isSafeInteger(durationValue) || durationValue < 0 || durationValue > 1_000_000) {
    throw new Error('INVALID_TIER_DURATION');
  }
  if (durationUnit !== 'permanent' && !TIME_UNITS[durationUnit]) {
    throw new Error('INVALID_TIER_DURATION_UNIT');
  }
  const durationMs = durationUnit === 'permanent' ? 0 : durationValue * TIME_UNITS[durationUnit];
  sql.prepare(
    `UPDATE automod_punishment_tiers
     SET threshold = ?, duration_value = ?, duration_unit = ?, duration_ms = ?, message = ?
     WHERE guild_id = ? AND id = ?`,
  ).run(threshold, durationValue, durationUnit, durationMs, fields.message ?? tier.message, guildId, id);
  return getTier(guildId, id);
}

function setTierAction(guildId, id, action) {
  if (!['role', 'timeout', 'kick', 'ban'].includes(action)) throw new Error('INVALID_TIER_ACTION');
  sql.prepare('UPDATE automod_punishment_tiers SET action = ? WHERE guild_id = ? AND id = ?')
    .run(action, guildId, id);
  return getTier(guildId, id);
}

function setTierRole(guildId, id, roleId) {
  sql.prepare('UPDATE automod_punishment_tiers SET role_id = ? WHERE guild_id = ? AND id = ?')
    .run(roleId, guildId, id);
  return getTier(guildId, id);
}

function removeTier(guildId, id) {
  return sql.prepare('DELETE FROM automod_punishment_tiers WHERE guild_id = ? AND id = ?')
    .run(guildId, id).changes > 0;
}

function countInfractions(guildId, userId) {
  return sql.prepare('SELECT count FROM moderation_infractions WHERE guild_id = ? AND user_id = ?')
    .get(guildId, userId)?.count ?? 0;
}

function incrementInfractions(guildId, userId) {
  const now = Date.now();
  sql.prepare(
    `INSERT INTO moderation_infractions (guild_id, user_id, count, updated_at) VALUES (?, ?, 1, ?)
     ON CONFLICT(guild_id, user_id) DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`,
  ).run(guildId, userId, now);
  return countInfractions(guildId, userId);
}

function recordManualWarning(guildId, userId, {
  level,
  severity,
  reason = '',
  proof = '',
  staffId,
  severityCounted = false,
}) {
  const result = sql.prepare(
    `INSERT INTO moderation_manual_warnings
      (guild_id, user_id, level, severity, reason, proof, staff_id, created_at, severity_counted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(guildId, userId, level, severity, reason, proof, staffId, Date.now(), Number(severityCounted));
  return sql.prepare('SELECT * FROM moderation_manual_warnings WHERE id = ?')
    .get(Number(result.lastInsertRowid));
}

function manualWarnings(guildId, userId) {
  return sql.prepare(
    `SELECT * FROM moderation_manual_warnings
     WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 25`,
  ).all(guildId, userId);
}

function nextManualWarningLevel(guildId, userId) {
  const maxLevel = sql.prepare(
    'SELECT MAX(level) AS level FROM moderation_manual_warnings WHERE guild_id = ? AND user_id = ?',
  ).get(guildId, userId)?.level ?? 0;
  return Math.min(maxLevel + 1, 3);
}

function removeManualWarning(guildId, userId, id) {
  const warning = sql.prepare(
    'SELECT * FROM moderation_manual_warnings WHERE guild_id = ? AND user_id = ? AND id = ?',
  ).get(guildId, userId, id);
  if (!warning) return null;

  const remove = sql.transaction(() => {
    sql.prepare('DELETE FROM moderation_manual_warnings WHERE id = ?').run(id);
    sql.prepare(
      `UPDATE moderation_infractions
       SET count = MAX(count - 1, 0), updated_at = ?
       WHERE guild_id = ? AND user_id = ?`,
    ).run(Date.now(), guildId, userId);
    sql.prepare(
      `DELETE FROM moderation_infractions
       WHERE guild_id = ? AND user_id = ? AND count = 0`,
    ).run(guildId, userId);
    if (warning.severity_counted && warning.severity !== 'tempban') {
      sql.prepare(
        `UPDATE moderation_severity_counts
         SET count = MAX(count - 1, 0), updated_at = ?
         WHERE guild_id = ? AND user_id = ? AND severity = ?`,
      ).run(Date.now(), guildId, userId, warning.severity);
      sql.prepare(
        `DELETE FROM moderation_severity_counts
         WHERE guild_id = ? AND user_id = ? AND severity = ? AND count = 0`,
      ).run(guildId, userId, warning.severity);
    }
  });
  remove();
  return warning;
}

function activeRolePunishments(guildId, userId, now = Date.now()) {
  return sql.prepare(
    `SELECT DISTINCT role_id FROM moderation_expirations
     WHERE guild_id = ? AND user_id = ? AND kind = 'role' AND role_id IS NOT NULL
       AND (expires_at IS NULL OR expires_at > ?) ORDER BY role_id`,
  ).all(guildId, userId, now).map(({ role_id }) => role_id);
}

function removeRolePunishments(guildId, userId, roleId) {
  return sql.prepare(
    `DELETE FROM moderation_expirations
     WHERE guild_id = ? AND user_id = ? AND kind = 'role' AND role_id = ?`,
  ).run(guildId, userId, roleId).changes;
}

function tierForCount(guildId, count) {
  return sql.prepare(
    `SELECT * FROM automod_punishment_tiers
     WHERE guild_id = ? AND threshold <= ? ORDER BY threshold DESC LIMIT 1`,
  ).get(guildId, count) ?? null;
}

function scheduleExpiration({ guildId, userId, kind, roleId = null, expiresAt, removeOnExpiry = false }) {
  return sql.prepare(
    `INSERT INTO moderation_expirations
      (guild_id, user_id, kind, role_id, expires_at, remove_on_expiry, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(guildId, userId, kind, roleId, expiresAt, Number(removeOnExpiry), Date.now()).lastInsertRowid;
}

function dueExpirations(now = Date.now()) {
  return sql.prepare(
    'SELECT * FROM moderation_expirations WHERE expires_at IS NOT NULL AND expires_at <= ? ORDER BY expires_at',
  ).all(now);
}

function hasActiveGrant(guildId, userId, roleId, excludeId, now = Date.now()) {
  return Boolean(sql.prepare(
    `SELECT 1 FROM moderation_expirations
     WHERE guild_id = ? AND user_id = ? AND kind = 'role' AND role_id = ? AND id != ?
       AND (expires_at IS NULL OR expires_at > ?) LIMIT 1`,
  ).get(guildId, userId, roleId, excludeId, now));
}

function removeExpiration(id) {
  return sql.prepare('DELETE FROM moderation_expirations WHERE id = ?').run(id).changes > 0;
}

function hasPermanentBan(guildId, userId, excludeId, now = Date.now()) {
  return Boolean(sql.prepare(
    `SELECT 1 FROM moderation_expirations
     WHERE guild_id = ? AND user_id = ? AND kind = 'ban' AND id != ?
       AND (expires_at IS NULL OR expires_at > ?) LIMIT 1`,
  ).get(guildId, userId, excludeId, now));
}

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR');
}

function findMatchingWord(guildId, content) {
  const withoutLinks = String(content ?? '')
    .replace(/(?:https?:\/\/|www\.)[^\s<>]+/gi, ' ')
    .replace(/\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s<>]*)?/gi, ' ');
  const withoutMentions = withoutLinks
    .replace(/<@!?\d+>|<@&\d+>|@everyone\b|@here\b/gi, ' ');
  const normalized = normalizeText(withoutMentions);
  const severityOrder = { light: 1, medium: 2, high: 3 };
  return words(guildId)
    .filter(({ word }) => normalized.includes(normalizeText(word)))
    .sort((a, b) => severityOrder[b.severity] - severityOrder[a.severity])[0] ?? null;
}

function punishmentSettings(guildId) {
  sql.prepare('INSERT OR IGNORE INTO moderation_punishment_settings (guild_id) VALUES (?)').run(guildId);
  return sql.prepare('SELECT * FROM moderation_punishment_settings WHERE guild_id = ?').get(guildId);
}

function setPunishmentEnabled(guildId, enabled) {
  punishmentSettings(guildId);
  sql.prepare('UPDATE moderation_punishment_settings SET enabled = ? WHERE guild_id = ?')
    .run(Number(Boolean(enabled)), guildId);
  return punishmentSettings(guildId);
}

function setBonusRole(guildId, roleId) {
  punishmentSettings(guildId);
  sql.prepare('UPDATE moderation_punishment_settings SET bonus_role_id = ? WHERE guild_id = ?')
    .run(roleId, guildId);
  return punishmentSettings(guildId);
}

function setBonusRoleDuration(guildId, durationMs) {
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) throw new Error('INVALID_BONUS_ROLE_DURATION');
  punishmentSettings(guildId);
  sql.prepare('UPDATE moderation_punishment_settings SET bonus_role_duration_ms = ? WHERE guild_id = ?')
    .run(durationMs, guildId);
  return punishmentSettings(guildId);
}

function punishmentRoles(guildId) {
  return sql.prepare(
    'SELECT * FROM moderation_punishment_roles WHERE guild_id = ? ORDER BY severity, role_id',
  ).all(guildId);
}

function getPunishmentRole(guildId, roleId) {
  return sql.prepare(
    'SELECT * FROM moderation_punishment_roles WHERE guild_id = ? AND role_id = ?',
  ).get(guildId, roleId) ?? null;
}

function savePunishmentRole(guildId, roleId, fields = {}) {
  const current = getPunishmentRole(guildId, roleId);
  const severity = fields.severity ?? current?.severity ?? 'light';
  const roleDurationMs = fields.roleDurationMs ?? current?.role_duration_ms ?? TIME_UNITS.days;
  const timeoutDurationMs = fields.timeoutDurationMs ?? current?.timeout_duration_ms ?? 0;
  if (!SEVERITIES.includes(severity)) throw new Error('INVALID_AUTOMOD_SEVERITY');
  if (!Number.isSafeInteger(roleDurationMs) || roleDurationMs < 0) throw new Error('INVALID_ROLE_DURATION');
  if (!Number.isSafeInteger(timeoutDurationMs) || timeoutDurationMs < 0) throw new Error('INVALID_TIMEOUT_DURATION');
  sql.prepare(
    `INSERT INTO moderation_punishment_roles
      (guild_id, role_id, severity, role_duration_ms, timeout_duration_ms)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guild_id, role_id) DO UPDATE SET
       severity = excluded.severity,
       role_duration_ms = excluded.role_duration_ms,
       timeout_duration_ms = excluded.timeout_duration_ms`,
  ).run(guildId, roleId, severity, roleDurationMs, timeoutDurationMs);
  return getPunishmentRole(guildId, roleId);
}

function removePunishmentRole(guildId, roleId) {
  return sql.prepare('DELETE FROM moderation_punishment_roles WHERE guild_id = ? AND role_id = ?')
    .run(guildId, roleId).changes > 0;
}

function incrementSeverityCount(guildId, userId, severity) {
  if (!SEVERITIES.includes(severity)) throw new Error('INVALID_AUTOMOD_SEVERITY');
  const now = Date.now();
  sql.prepare(
    `INSERT INTO moderation_severity_counts (guild_id, user_id, severity, count, updated_at)
     VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(guild_id, user_id, severity)
     DO UPDATE SET count = count + 1, updated_at = excluded.updated_at`,
  ).run(guildId, userId, severity, now);
  return severityCount(guildId, userId, severity);
}

function severityCount(guildId, userId, severity) {
  return sql.prepare(
    'SELECT count FROM moderation_severity_counts WHERE guild_id = ? AND user_id = ? AND severity = ?',
  ).get(guildId, userId, severity)?.count ?? 0;
}

function hasManagedRoleGrant(guildId, userId, roleId, now = Date.now()) {
  return Boolean(sql.prepare(
    `SELECT 1 FROM moderation_expirations
     WHERE guild_id = ? AND user_id = ? AND kind = 'role' AND role_id = ?
       AND remove_on_expiry = 1 AND (expires_at IS NULL OR expires_at > ?) LIMIT 1`,
  ).get(guildId, userId, roleId, now));
}

module.exports = {
  TIME_UNITS,
  settings,
  setSetting,
  triggerRoles,
  setTriggerRoles,
  words,
  getWord,
  addWord,
  addWords,
  updateWord,
  removeWord,
  tiers,
  getTier,
  addTier,
  updateTier,
  setTierAction,
  setTierRole,
  removeTier,
  countInfractions,
  incrementInfractions,
  recordManualWarning,
  manualWarnings,
  nextManualWarningLevel,
  removeManualWarning,
  activeRolePunishments,
  removeRolePunishments,
  tierForCount,
  scheduleExpiration,
  dueExpirations,
  hasActiveGrant,
  removeExpiration,
  hasPermanentBan,
  normalizeText,
  findMatchingWord,
  SEVERITIES,
  punishmentSettings,
  setPunishmentEnabled,
  setBonusRole,
  setBonusRoleDuration,
  punishmentRoles,
  getPunishmentRole,
  savePunishmentRole,
  removePunishmentRole,
  incrementSeverityCount,
  severityCount,
  hasManagedRoleGrant,
};
