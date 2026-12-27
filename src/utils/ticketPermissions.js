const db = require('../db');
const { isStaff } = require('./permissions');

function canDeleteTicket(member, guildId = member?.guild?.id) {
  if (!member) return false;
  if (isStaff(member)) return true;
  if (!guildId) return false;
  const configured = db.getGuild(guildId).settings.roles.ticket_delete;
  const roleIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
  return roleIds.some((roleId) => member.roles.cache.has(roleId));
}

function canWorkTickets(member, guildId = member?.guild?.id) {
  if (!member || !guildId) return false;
  if (isStaff(member)) return true;
  const roles = db.getGuild(guildId).settings.roles;
  const configured = [
    ...(Array.isArray(roles.ticket_responder) ? roles.ticket_responder : roles.ticket_responder ? [roles.ticket_responder] : []),
    ...(Array.isArray(roles.glad_summary_helper) ? roles.glad_summary_helper : roles.glad_summary_helper ? [roles.glad_summary_helper] : []),
    roles.telador,
  ].filter(Boolean);
  return configured.some((roleId) => member.roles?.cache?.has(roleId));
}

function canManageTicketMembers(member, guildId = member?.guild?.id) {
  if (!member || !guildId) return false;
  if (isStaff(member)) return true;
  const configured = db.getGuild(guildId).settings.roles.ticket_add_member;
  const roleIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
  return roleIds.some((roleId) => member.roles?.cache?.has(roleId));
}

module.exports = { canDeleteTicket, canWorkTickets, canManageTicketMembers };
