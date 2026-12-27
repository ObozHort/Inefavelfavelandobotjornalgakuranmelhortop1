const { PermissionFlagsBits } = require('discord.js');
const db = require('../db');

// Staff = quem tem o cargo de staff configurado (/select_cargo) ou e administrador.
function isStaff(member) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (!member.guild?.id) return false;
  const configured = db.getGuild(member.guild.id).settings.roles.staff;
  const roleIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
  return roleIds.some((roleId) => member.roles?.cache?.has(roleId));
}

function canManageModeration(member, functionKey) {
  if (!member) return false;
  if (isAdmin(member)) return true;
  if (!member.guild?.id) return false;

  const configured = db.getGuild(member.guild.id).settings.roles[functionKey];
  if (configured == null) return isStaff(member);
  const roleIds = Array.isArray(configured) ? configured : [configured];
  return roleIds.some((roleId) => roleId && member.roles?.cache?.has(roleId));
}

// Jornalista = quem tem o cargo de jornalista configurado (/select_cargo) ou e staff.
function isJournalist(member) {
  if (!member) return false;
  if (isStaff(member)) return true;
  if (!member.guild?.id) return false;
  const configured = db.getGuild(member.guild.id).settings.roles.jornalista;
  const roleIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
  return roleIds.some((roleId) => roleId && member.roles?.cache?.has(roleId));
}

function canManageGang(member) {
  if (!member) return false;
  if (isStaff(member)) return true;
  if (!member.guild?.id) return false;
  const configured = db.getGuild(member.guild.id).settings.roles.gang_manager;
  const roleIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
  return roleIds.some((roleId) => member.roles.cache.has(roleId));
}

const isAdmin = (member) => Boolean(member?.permissions?.has?.(PermissionFlagsBits.Administrator));

function isRankManager(member) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (!member.guild?.id) return false;
  const configured = db.getGuild(member.guild.id).settings.roles.rank_manager;
  const roleIds = [...new Set((Array.isArray(configured) ? configured : [configured]).filter(Boolean))];
  if (roleIds.some((roleId) => member.roles?.cache?.has(roleId))) return true;
  const configuredRoles = roleIds
    .map((roleId) => member.guild.roles?.cache?.get(roleId))
    .filter(Boolean);
  return configuredRoles.some(
    (role) => member.roles?.highest?.position > role.position,
  );
}

function canManageConfiguredRole(member, functionKey) {
  if (!member) return false;
  if (isAdmin(member)) return true;
  if (!member.guild?.id) return false;
  const configured = db.getGuild(member.guild.id).settings.roles[functionKey];
  if (configured == null) return isRankManager(member);
  const roleIds = [...new Set((Array.isArray(configured) ? configured : [configured]).filter(Boolean))];
  return roleIds.some((roleId) => member.roles?.cache?.has(roleId));
}

function canUseConfiguredCommand(member, functionKey, { publicWhenUnconfigured = false } = {}) {
  if (!member) return false;
  if (isAdmin(member)) return true;
  if (!member.guild?.id) return false;

  const configured = db.getGuild(member.guild.id).settings.roles[functionKey];
  const roleIds = [...new Set((Array.isArray(configured) ? configured : [configured]).filter(Boolean))];
  if (!roleIds.length) return publicWhenUnconfigured;
  return roleIds.some((roleId) => member.roles?.cache?.has(roleId));
}

function canManageEvent(member, event = null) {
  if (!member) return false;
  if (member.permissions.has(PermissionFlagsBits.Administrator) || event?.organizerId === member.id) {
    return true;
  }
  const configured = db.getGuild(member.guild.id).settings.roles.event_manager;
  const roleIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
  return roleIds.some((roleId) => member.roles.cache.has(roleId));
}

function canConfigureEloEvent(member) {
  if (!member) return false;
  if (isAdmin(member)) return true;
  if (!member.guild?.id) return false;
  const roles = db.getGuild(member.guild.id).settings.roles;
  const configured = roles.elo_event_manager ?? roles.event_manager;
  const roleIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
  return roleIds.some((roleId) => roleId && member.roles?.cache?.has(roleId));
}

function canManageJournalistCooldown(member) {
  if (!member) return false;
  if (isAdmin(member)) return true;
  if (!member.guild?.id) return false;
  const configured = db.getGuild(member.guild.id).settings.roles.journalist_cooldown_manager;
  if (configured == null) return isStaff(member);
  const roleIds = Array.isArray(configured) ? configured : [configured];
  return roleIds.some((roleId) => roleId && member.roles?.cache?.has(roleId));
}

module.exports = {
  isStaff,
  isJournalist,
  isAdmin,
  isRankManager,
  canManageConfiguredRole,
  canUseConfiguredCommand,
  canManageModeration,
  canManageEvent,
  canConfigureEloEvent,
  canManageJournalistCooldown,
  canManageGang,
};
