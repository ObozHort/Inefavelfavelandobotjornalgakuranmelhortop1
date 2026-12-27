const { Events } = require('discord.js');
const db = require('../db');

async function syncPairedRoles(oldMember, newMember) {
  const configured = db.peekGuild(newMember.guild.id)?.settings?.rolePairs;
  if (!Array.isArray(configured) || !configured.length) return;

  const before = oldMember.roles.cache;
  const after = newMember.roles.cache;
  const added = new Set([...after.keys()].filter((roleId) => !before.has(roleId)));
  const removed = new Set([...before.keys()].filter((roleId) => !after.has(roleId)));
  if (!added.size && !removed.size) return;

  for (const pair of configured) {
    const { roleId, linkedRoleId } = pair ?? {};
    if (!roleId || !linkedRoleId) continue;

    const primaryAdded = added.has(roleId);
    const linkedAdded = added.has(linkedRoleId);
    const primaryRemoved = removed.has(roleId);
    const linkedRemoved = removed.has(linkedRoleId);

    if ((primaryAdded && linkedRemoved) || (linkedAdded && primaryRemoved)) continue;

    if (primaryAdded && !after.has(linkedRoleId)) {
      await newMember.roles.add(linkedRoleId, 'Cargo vinculado atribuído automaticamente');
    } else if (linkedAdded && !after.has(roleId)) {
      await newMember.roles.add(roleId, 'Cargo vinculado atribuído automaticamente');
    } else if (primaryRemoved && after.has(linkedRoleId)) {
      await newMember.roles.remove(linkedRoleId, 'Cargo vinculado removido automaticamente');
    } else if (linkedRemoved && after.has(roleId)) {
      await newMember.roles.remove(roleId, 'Cargo vinculado removido automaticamente');
    }
  }
}

async function syncExistingMembers(guild, pair) {
  if (!guild?.members?.fetch || !pair?.roleId || !pair?.linkedRoleId) {
    throw new TypeError('Servidor e par de cargos válidos são obrigatórios para sincronizar membros.');
  }

  const members = await guild.members.fetch();
  const candidates = [...members.values()].filter((member) => !member.user?.bot);
  let rolesAdded = 0;
  const failures = [];

  for (let index = 0; index < candidates.length; index += 4) {
    await Promise.all(candidates.slice(index, index + 4).map(async (member) => {
      const roles = member.roles?.cache;
      const missingRole = roles?.has(pair.roleId)
        ? (roles.has(pair.linkedRoleId) ? null : pair.linkedRoleId)
        : roles?.has(pair.linkedRoleId) ? pair.roleId : null;
      if (!missingRole) return;

      try {
        await member.roles.add(missingRole, 'Sincronização de cargos vinculados');
        rolesAdded += 1;
      } catch (error) {
        failures.push({ memberId: member.id, error });
        console.error(`[paired-roles] não consegui sincronizar cargos de ${member.id}:`, error);
      }
    }));
  }

  return { membersScanned: candidates.length, rolesAdded, failures };
}

module.exports = {
  name: Events.GuildMemberUpdate,
  async execute(oldMember, newMember) {
    try {
      await syncPairedRoles(oldMember, newMember);
    } catch (error) {
      console.error(`[paired-roles] não consegui sincronizar cargos de ${newMember.id}:`, error);
    }
  },
  syncPairedRoles,
  syncExistingMembers,
};
