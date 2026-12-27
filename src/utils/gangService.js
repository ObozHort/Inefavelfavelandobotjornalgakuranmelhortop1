// Operacoes de gangue que mexem no Discord (cargo, anuncio, logs) e no banco ao mesmo tempo.
const { COLORS } = require('../config');
const db = require('../db');
const store = require('../store');
const { PermissionFlagsBits } = require('discord.js');
const { baseEmbed } = require('./embeds');
const { panel, btn, msg } = require('./ui');

const noMentions = { parse: [] };

function leadershipRoleName(title, gangName) {
  const prefix = `${title} • `;
  return `${prefix}${gangName}`.slice(0, 100);
}

async function fetchMemberOrNull(guild, userId) {
  const cached = guild.members.cache.get(userId);
  if (cached) return cached;
  try {
    return await guild.members.fetch(userId);
  } catch (err) {
    if (err?.code === 10007 || err?.status === 404) return null;
    throw err;
  }
}

function roleIds(value) {
  return [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];
}

async function syncLeadershipExtraRoles(guild, gang, previous = gang, previousConfig = null) {
  const configured = db.getGuild(guild.id).settings.roles;
  const currentRoles = {
    leader: roleIds(configured.gang_leader_extra),
    vice: roleIds(configured.gang_vice_extra),
  };
  const before = previousConfig || configured;
  const previousRoles = {
    leader: roleIds(before.gang_leader_extra),
    vice: roleIds(before.gang_vice_extra),
  };
  const roleIdsToSync = new Set([...currentRoles.leader, ...currentRoles.vice, ...previousRoles.leader, ...previousRoles.vice]);
  if (!roleIdsToSync.size) return gang;
  const userIds = new Set([gang.ownerId, gang.viceId, previous?.ownerId, previous?.viceId].filter(Boolean));

  for (const userId of userIds) {
    const desired = new Set([
      ...(gang.ownerId === userId ? currentRoles.leader : []),
      ...(gang.viceId === userId ? currentRoles.vice : []),
    ]);
    const member = await fetchMemberOrNull(guild, userId);
    if (!member) {
      if (gang.ownerId === userId || gang.viceId === userId) {
        throw new Error(`Lider ou vice ${userId} nao encontrado no servidor ${guild.id}.`);
      }
      continue;
    }

    for (const roleId of roleIdsToSync) {
      const hasRole = member.roles.cache.has(roleId);
      if (desired.has(roleId) && !hasRole) {
        await member.roles.add(roleId, `Cargo adicional de liderança da gangue "${gang.name}"`);
      } else if (!desired.has(roleId) && hasRole) {
        await member.roles.remove(roleId, `Cargo adicional de liderança removido da gangue "${gang.name}"`);
      }
    }
  }
  return gang;
}

async function syncLeadershipExtrasForGuild(guild, previousConfig = null) {
  const gangs = store.listApproved(guild.id).flatMap((gang) => [gang, ...store.divisionsOf(gang.id)]);
  const failed = [];
  const configured = db.getGuild(guild.id).settings.roles;
  const before = previousConfig || configured;
  const currentRoles = {
    leader: roleIds(configured.gang_leader_extra),
    vice: roleIds(configured.gang_vice_extra),
  };
  const trackedRoleIds = new Set([
    ...currentRoles.leader,
    ...currentRoles.vice,
    ...roleIds(before.gang_leader_extra),
    ...roleIds(before.gang_vice_extra),
  ]);
  if (!trackedRoleIds.size) return { updated: gangs.length, failed };
  const desiredByUser = new Map();
  const gangIdsByUser = new Map();
  const addDesired = (userId, roleIdsToAdd, gangId) => {
    if (!userId) return;
    if (!desiredByUser.has(userId)) desiredByUser.set(userId, new Set());
    if (!gangIdsByUser.has(userId)) gangIdsByUser.set(userId, new Set());
    for (const roleId of roleIdsToAdd) desiredByUser.get(userId).add(roleId);
    gangIdsByUser.get(userId).add(gangId);
  };

  for (const gang of gangs) {
    addDesired(gang.ownerId, currentRoles.leader, gang.id);
    addDesired(gang.viceId, currentRoles.vice, gang.id);
  }

  const affectedUsers = new Set(desiredByUser.keys());
  for (const roleId of trackedRoleIds) {
    try {
      const role = await guild.roles.fetch(roleId);
      for (const userId of role?.members?.keys?.() || []) affectedUsers.add(userId);
    } catch (err) {
      if (err?.code !== 10011 && err?.status !== 404) {
        console.error(`[gang] falha ao localizar cargo adicional ${roleId}:`, err);
        failed.push({ roleId, error: err.message });
      }
    }
  }

  const failedGangIds = new Set();
  for (const userId of affectedUsers) {
    const member = await fetchMemberOrNull(guild, userId);
    if (!member) {
      const gangIds = gangIdsByUser.get(userId) || [];
      for (const gangId of gangIds) failedGangIds.add(gangId);
      if (gangIds.length) {
        const error = `Lider ou vice ${userId} nao encontrado no servidor ${guild.id}.`;
        console.error(`[gang] ${error}`);
        failed.push({ userId, gangIds, error });
      }
      continue;
    }
    const desired = desiredByUser.get(userId) || new Set();
    for (const roleId of trackedRoleIds) {
      try {
        const hasRole = member.roles.cache.has(roleId);
        if (desired.has(roleId) && !hasRole) {
          await member.roles.add(roleId, 'Sincronizacao de cargo adicional de liderança');
        } else if (!desired.has(roleId) && hasRole) {
          await member.roles.remove(roleId, 'Remocao de cargo adicional de liderança');
        }
      } catch (err) {
        for (const gangId of gangIdsByUser.get(userId) || []) failedGangIds.add(gangId);
        console.error(`[gang] falha ao sincronizar o cargo ${roleId} do usuario ${userId}:`, err);
        failed.push({ userId, roleId, error: err.message });
      }
    }
  }
  return { updated: gangs.filter((gang) => !failedGangIds.has(gang.id)).length, failed };
}

async function applyGangRoleHierarchy(guild, memberRole, leaderRole, viceRole) {
  if (!memberRole || !leaderRole || !viceRole) {
    throw new Error('Nao foi possivel encontrar o cargo de membro ou os cargos de lideranca.');
  }

  const configured = db.getGuild(guild.id).settings.cargo_hierarchy;
  const rules = Array.isArray(configured) ? configured.filter((rule) =>
    rule && ['above', 'below'].includes(rule.direction) && rule.roleId,
  ) : [];
  if (!rules.length) {
    if (leaderRole.position <= memberRole.position) {
      await leaderRole.setPosition(memberRole.position + 1, {
        reason: `Cargo de líder acima do cargo de membro de "${memberRole.name}"`,
      });
    }
    if (viceRole.position <= memberRole.position || viceRole.position <= leaderRole.position) {
      await viceRole.setPosition(Math.max(memberRole.position, leaderRole.position) + 1, {
        reason: `Cargo de vice-líder acima do cargo de membro de "${memberRole.name}"`,
      });
    }
    return;
  }

  const anchorRoles = await Promise.all(rules.map(async (rule) => {
    const role = guild.roles.cache.get(rule.roleId) ?? await guild.roles.fetch(rule.roleId);
    if (!role) throw new Error(`O cargo fixado ${rule.roleId} não existe mais.`);
    return { role, direction: rule.direction };
  }));
  const belowPosition = Math.max(
    -1,
    ...anchorRoles.filter((entry) => entry.direction === 'below').map((entry) => entry.role.position),
  );
  const abovePosition = Math.min(
    Number.POSITIVE_INFINITY,
    ...anchorRoles.filter((entry) => entry.direction === 'above').map((entry) => entry.role.position),
  );
  const lowestGangPosition = belowPosition >= 0
    ? belowPosition + 1
    : Number.isFinite(abovePosition)
      ? abovePosition - 3
      : memberRole.position + 1;
  const highestGangPosition = lowestGangPosition + 2;
  if (Number.isFinite(abovePosition) && highestGangPosition >= abovePosition) {
    throw new Error('Não há espaço entre os cargos fixados para posicionar os cargos da gangue.');
  }

  const positions = [
    { role: memberRole, position: lowestGangPosition },
    { role: leaderRole, position: lowestGangPosition + 1 },
    { role: viceRole, position: highestGangPosition },
  ];
  for (const entry of positions.sort((a, b) => b.position - a.position)) {
    if (entry.role.position !== entry.position) {
      await entry.role.setPosition(entry.position, {
        reason: `Aplicar hierarquia configurada dos cargos de gangue em ${guild.id}`,
      });
    }
  }
}

async function ensureLeadershipRolesAboveMember(memberRole, leaderRole, viceRole, guild) {
  if (!guild) {
    if (!memberRole || !leaderRole || !viceRole) {
      throw new Error('Nao foi possivel encontrar o cargo de membro ou os cargos de lideranca.');
    }
    if (leaderRole.position <= memberRole.position) {
      await leaderRole.setPosition(memberRole.position + 1, {
        reason: `Cargo de líder acima do cargo de membro de "${memberRole.name}"`,
      });
    }
    if (viceRole.position <= memberRole.position || viceRole.position <= leaderRole.position) {
      await viceRole.setPosition(Math.max(memberRole.position, leaderRole.position) + 1, {
        reason: `Cargo de vice-líder acima do cargo de membro de "${memberRole.name}"`,
      });
    }
    return;
  }
  return applyGangRoleHierarchy(guild, memberRole, leaderRole, viceRole);
}

async function syncGangRoleHierarchy(guild) {
  const gangs = store.listApproved(guild.id).flatMap((gang) => [gang, ...store.divisionsOf(gang.id)]);
  const failed = [];
  let updated = 0;
  for (const gang of gangs) {
    try {
      const [memberRole, leaderRole, viceRole] = await Promise.all([
        guild.roles.fetch(gang.roleId),
        guild.roles.fetch(gang.leaderRoleId),
        guild.roles.fetch(gang.viceRoleId),
      ]);
      await applyGangRoleHierarchy(guild, memberRole, leaderRole, viceRole);
      updated += 1;
    } catch (error) {
      failed.push({ gangId: gang.id, name: gang.name, error: error.message });
      console.error(`[gang] falha ao posicionar cargos de "${gang.name}" (${gang.id}):`, error);
    }
  }
  return { updated, failed };
}

async function grantLeadershipRolesGladAccess(guild, leaderRole, viceRole, selectedChannel = null) {
  const channelId = db.getGuild(guild.id).settings.channels.glad_pedidos;
  if (!channelId) throw new Error('Canal glad_pedidos nao configurado.');

  if (!leaderRole || !viceRole) {
    throw new Error('Nao foi possivel encontrar os cargos personalizados de lideranca.');
  }
  if (selectedChannel && selectedChannel.id !== channelId) {
    throw new Error(`O canal selecionado ${selectedChannel.id} nao corresponde ao glad_pedidos ${channelId}.`);
  }

  const channel = selectedChannel ?? await guild.channels.fetch(channelId);
  if (!channel?.permissionOverwrites) {
    throw new Error(`Canal glad_pedidos ${channelId} nao encontrado ou sem permissoes de canal.`);
  }

  const permissions = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
  ];
  for (const role of [leaderRole, viceRole]) {
    await channel.permissionOverwrites.edit(role, permissions, {
      reason: `Acesso ao canal de pedidos da Glad para a liderança de ${role.name}`,
    });
  }
}

async function syncGladRequestChannelAccess(guild, selectedChannel) {
  const gangs = store
    .listApproved(guild.id)
    .flatMap((gang) => [gang, ...store.divisionsOf(gang.id)]);
  const granted = [];
  const failed = [];

  for (const gang of gangs) {
    try {
      if (!gang.leaderRoleId || !gang.viceRoleId) {
        throw new Error('A gangue nao possui os dois cargos personalizados de lideranca.');
      }
      const [leaderRole, viceRole] = await Promise.all([
        guild.roles.fetch(gang.leaderRoleId),
        guild.roles.fetch(gang.viceRoleId),
      ]);
      if (!leaderRole || !viceRole) {
        throw new Error('Um dos cargos personalizados de lideranca nao existe mais no servidor.');
      }
      await grantLeadershipRolesGladAccess(guild, leaderRole, viceRole, selectedChannel);
      granted.push(gang);
    } catch (err) {
      console.error(`[gang] falha ao liberar acesso Glad para "${gang.name}" (${gang.id}):`, err);
      failed.push(gang);
    }
  }

  return { granted, failed };
}

async function syncLeadershipRoles(guild, gang, previous = gang) {
  let current = gang;
  const definitions = [
    { field: 'leaderRoleId', title: 'Líder', userId: gang.ownerId, previousUserId: previous?.ownerId },
    { field: 'viceRoleId', title: 'Vice-líder', userId: gang.viceId, previousUserId: previous?.viceId },
  ];

  for (const definition of definitions) {
    let role = current[definition.field]
      ? await guild.roles.fetch(current[definition.field])
      : null;
    const name = leadershipRoleName(definition.title, gang.name);
    if (!role) {
      role = await guild.roles.create({
        name,
        permissions: [],
        mentionable: false,
        reason: `Cargo de ${definition.title.toLowerCase()} da gangue "${gang.name}"`,
      });
    } else if (role.name !== name) {
      await role.edit({ name }, `Atualizacao do cargo de ${definition.title.toLowerCase()} da gangue`);
    }

    if (current[definition.field] !== role.id) {
      current = store.updateGang(current.id, { [definition.field]: role.id });
    }

    const keepUserId = definition.userId;
    const staleUserIds = new Set(
      [...role.members.keys(), definition.previousUserId].filter((id) => id && id !== keepUserId),
    );
    for (const userId of staleUserIds) {
      const member = await fetchMemberOrNull(guild, userId);
      if (member?.roles.cache.has(role.id)) {
        await member.roles.remove(role, `Atualizacao da lideranca de "${gang.name}"`);
      }
    }

    if (keepUserId) {
      const member = await fetchMemberOrNull(guild, keepUserId);
      if (!member) {
        throw new Error(`Lider ou vice ${keepUserId} nao encontrado no servidor ${guild.id}.`);
      }
      if (!member.roles.cache.has(role.id)) {
        await member.roles.add(role, `Cargo de ${definition.title.toLowerCase()} de "${gang.name}"`);
      }
    }
  }

  const [memberRole, leaderRole, viceRole] = await Promise.all([
    guild.roles.fetch(current.roleId),
    guild.roles.fetch(current.leaderRoleId),
    guild.roles.fetch(current.viceRoleId),
  ]);
  await ensureLeadershipRolesAboveMember(memberRole, leaderRole, viceRole, guild);
  await syncLeadershipExtraRoles(guild, current, previous);

  return store.getGang(gang.id);
}

// Anuncio publico da divisao (canal de divisoes afiliadas).
function divisionAnnouncePanel(division) {
  const parent = store.getGang(division.parentId);
  return panel({
    title: `🔱 ${division.name}`,
    color: division.color ?? parent?.color ?? COLORS.success,
    description: `Divisão afiliada de **${parent?.name ?? 'gangue'}**.`,
    fields: [
      { name: 'Divisão', value: division.name },
      { name: 'Gangue', value: parent?.name ?? '—' },
      { name: 'Cargo', value: division.roleId ? `<@&${division.roleId}>` : division.roleName },
      { name: 'Líder', value: `<@${division.ownerId}>` },
    ],
    image: division.photoUrl,
    buttons: parent ? [btn({ label: 'Entrar no servidor da gangue', emoji: '🔗', url: parent.invite })] : [],
  });
}

// Anuncio publico da gangue aprovada.
function announcePanel(gang) {
  if (gang.parentId) return divisionAnnouncePanel(gang);
  return panel({
    title: `🏴 ${gang.name}`,
    color: gang.color ?? COLORS.success,
    description: 'Uma nova gangue foi aprovada!',
    thumbnail: undefined,
    fields: [
      { name: 'Nome da gangue', value: gang.name },
      { name: 'Convite permanente', value: gang.invite },
      { name: 'Cargo', value: `<@&${gang.roleId}>` },
      { name: 'Lider', value: `<@${gang.ownerId}>` },
    ],
    image: gang.photoUrl,
    buttons: [btn({ label: 'Entrar no servidor da gangue', emoji: '🔗', url: gang.invite })],
  });
}

async function dmUser(client, userId, payload) {
  try {
    const user = await client.users.fetch(userId);
    await user.send(payload);
  } catch {
    /* DM fechada: sem problema */
  }
}

// registro para a administracao (canal de aprovacao)
async function logToStaff(guild, { title, description, color = COLORS.warning }) {
  const id = db.getGuild(guild.id).settings.channels.gangue_aprovacao;
  const channel = id ? await guild.channels.fetch(id).catch(() => null) : null;
  if (!channel) return;
  await channel
    .send({ embeds: [baseEmbed({ title, description, color })], allowedMentions: noMentions })
    .catch(() => {});
}

async function fetchAnnounce(guild, gang) {
  if (!gang.announceChannelId || !gang.announceMessageId) return null;
  const channel = await guild.channels.fetch(gang.announceChannelId).catch(() => null);
  return channel?.messages ? channel.messages.fetch(gang.announceMessageId).catch(() => null) : null;
}

// Regrava o anuncio publico depois de uma mudanca (nome, cor, lider...).
async function refreshAnnounce(guild, gang) {
  const message = await fetchAnnounce(guild, gang);
  if (message) await message.edit({ ...msg(announcePanel(gang)), allowedMentions: noMentions }).catch(() => {});
}

// Entra no elenco e recebe o cargo. Lanca erro se o Discord recusar o cargo.
async function addToGang(guild, gang, userId) {
  const member = await guild.members.fetch(userId);
  if (gang.roleId) await member.roles.add(gang.roleId, `Entrou na gangue "${gang.name}"`);
  store.addMember(gang.id, userId);
}

async function removeFromGang(guild, gang, userId, reason) {
  store.removeMember(gang.id, userId);
  if (gang.viceId === userId) {
    const updated = store.updateGang(gang.id, { viceId: null });
    await syncLeadershipRoles(guild, updated, gang);
  }
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member && gang.roleId) await member.roles.remove(gang.roleId, reason).catch(() => {});
  if (!gang.parentId) await leftGang(guild, gang, userId, reason); // sai tambem das divisoes
}

// Quem saiu da gangue sai das divisoes dela; lider de divisao que sai passa a lideranca adiante.
async function leftGang(guild, gang, userId, reason = 'Saiu da gangue') {
  const member = await guild.members.fetch(userId).catch(() => null);
  for (const division of store.divisionsOf(gang.id)) {
    const was = store.isMember(division.id, userId) || division.ownerId === userId || division.viceId === userId;
    if (!was) continue;
    store.removeMember(division.id, userId);
    if (member && division.roleId) await member.roles.remove(division.roleId, reason).catch(() => {});
    if (division.viceId === userId) {
      const updated = store.updateGang(division.id, { viceId: null });
      await syncLeadershipRoles(guild, updated, division);
    }
    if (division.ownerId === userId) await divisionSuccession(guild, store.getGang(division.id), userId);
  }
}

// O lider da divisao saiu: passa para o vice, depois para o membro mais antigo; sem ninguem, a divisao acaba.
async function divisionSuccession(guild, division, leaverId) {
  const rest = store.members(division.id).map((m) => m.userId).filter((id) => id !== leaverId);
  if (!rest.length) return dissolve(guild, division, 'system');
  const next = division.viceId && rest.includes(division.viceId) ? division.viceId : rest[0];
  let updated = store.updateGang(division.id, { ownerId: next, viceId: next === division.viceId ? null : division.viceId });
  updated = await syncLeadershipRoles(guild, updated, division);
  await refreshAnnounce(guild, updated);
  await logToStaff(guild, {
    title: '👑 Troca de liderança de divisão',
    description: `O líder da divisão **${store.labelOf(division.id)}** saiu. A liderança passou para <@${next}>.`,
  });
  return undefined;
}

// Apaga a gangue: cargo, anuncio, elenco e convites em aberto.
async function dissolve(guild, gang, byUserId) {
  if (!gang.parentId) {
    for (const division of store.divisionsOf(gang.id)) await dissolve(guild, division, byUserId); // leva as divisoes junto
  }
  for (const roleId of [gang.roleId, gang.leaderRoleId, gang.viceRoleId].filter(Boolean)) {
    await guild.roles.delete(roleId, `Gangue "${gang.name}" dissolvida`).catch(() => {});
  }
  const message = await fetchAnnounce(guild, gang);
  if (message) await message.delete().catch(() => {});

  store.transaction(() => {
    store.cancelInvitesOf(gang.id);
    store.endGangAlliances(gang.id);
    store.clearMembers(gang.id);
    store.clearAllies(gang.id);
    store.updateGang(gang.id, { status: 'removed', removedBy: byUserId, removedAt: Date.now(), viceId: null });
  });
  try {
    await syncLeadershipExtrasForGuild(guild);
  } catch (err) {
    console.error(`[gang] falha ao limpar cargos adicionais após remover "${gang.name}":`, err);
  }

  await logToStaff(guild, {
    title: gang.parentId ? '🗑️ Divisão removida' : '🗑️ Gangue removida',
    description: `**${store.labelOf(gang)}** (\`${gang.code ?? '—'}\`) foi removida por ${
      byUserId === 'system' ? 'o sistema' : `<@${byUserId}>`
    }.`,
  });
}

// O lider saiu do servidor: passa para o vice, depois para o membro mais antigo.
async function succession(guild, gang, leaverId) {
  store.removeMember(gang.id, leaverId);
  await leftGang(guild, gang, leaverId);
  const rest = store.members(gang.id).map((m) => m.userId);
  if (!rest.length) return dissolve(guild, gang, 'system');

  const next = gang.viceId && rest.includes(gang.viceId) ? gang.viceId : rest[0];
  let updated = store.updateGang(gang.id, { ownerId: next, viceId: next === gang.viceId ? null : gang.viceId });
  updated = await syncLeadershipRoles(guild, updated, gang);
  await refreshAnnounce(guild, updated);
  await logToStaff(guild, {
    title: '👑 Troca automática de liderança',
    description: `O líder de **${gang.name}** saiu do servidor. A liderança passou para <@${next}>.`,
  });
  await dmUser(guild.client, next, {
    embeds: [
      baseEmbed({
        title: '👑 Você é o novo líder',
        color: COLORS.success,
        description: `O líder de **${gang.name}** saiu do servidor e a liderança passou para você.`,
      }),
    ],
  });
  return undefined;
}

module.exports = {
  noMentions,
  leadershipRoleName,
  ensureLeadershipRolesAboveMember,
  applyGangRoleHierarchy,
  syncGangRoleHierarchy,
  syncLeadershipExtraRoles,
  syncLeadershipExtrasForGuild,
  grantLeadershipRolesGladAccess,
  syncGladRequestChannelAccess,
  syncLeadershipRoles,
  announcePanel,
  dmUser,
  logToStaff,
  refreshAnnounce,
  addToGang,
  removeFromGang,
  leftGang,
  divisionSuccession,
  divisionAnnouncePanel,
  dissolve,
  succession,
};
