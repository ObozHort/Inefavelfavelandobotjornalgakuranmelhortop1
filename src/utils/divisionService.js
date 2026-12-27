// Operacoes de divisao (gangue "filha") que mexem no Discord (cargo, anuncio) e no banco ao mesmo tempo.
const crypto = require('crypto');
const db = require('../db');
const store = require('../store');
const { msg } = require('./ui');
const service = require('./gangService');

const MAX_DIVISIONS = 10;

// Cria a divisao: cargo proprio, registro, lider no elenco e anuncio no canal de divisoes afiliadas.
// Lanca erro se o Discord recusar o cargo; avisos de acesso e cargo extra vao no resultado.
async function createDivision(guild, parent, { name, color, photoUrl, ownerId, createdBy }) {
  if (store.divisionsOf(parent.id).length >= MAX_DIVISIONS) {
    throw new Error(`Limite de ${MAX_DIVISIONS} divisões por gangue.`);
  }

  const createdRoles = [];
  let role;
  let leaderRole;
  let viceRole;
  try {
    role = await guild.roles.create({
      name,
      color: color ?? parent.color ?? undefined,
      mentionable: false,
      reason: `Divisão "${name}" de "${parent.name}"`,
    });
    createdRoles.push(role);
    leaderRole = await guild.roles.create({
      name: service.leadershipRoleName('Líder', name),
      permissions: [],
      mentionable: false,
      reason: `Cargo de líder da divisão "${name}"`,
    });
    createdRoles.push(leaderRole);
    viceRole = await guild.roles.create({
      name: service.leadershipRoleName('Vice-líder', name),
      permissions: [],
      mentionable: false,
      reason: `Cargo de vice-líder da divisão "${name}"`,
    });
    createdRoles.push(viceRole);
    await service.ensureLeadershipRolesAboveMember(role, leaderRole, viceRole, guild);
    const owner = await guild.members.fetch(ownerId);
    await owner.roles.add([role, leaderRole], `Líder da divisão "${name}"`);
  } catch (err) {
    for (const createdRole of createdRoles) await createdRole.delete('Falha ao criar a divisão').catch(() => {});
    throw err;
  }

  let division;
  try {
    division = store.transaction(() => {
      if (store.divisionsOf(parent.id).length >= MAX_DIVISIONS) {
        throw new Error(`Limite de ${MAX_DIVISIONS} divisões por gangue.`);
      }
      const created = store.insertGang({
        id: crypto.randomUUID(),
        guildId: guild.id,
        name,
        roleName: name,
        roleId: role.id,
        leaderRoleId: leaderRole.id,
        viceRoleId: viceRole.id,
        color: color ?? parent.color ?? null,
        invite: parent.invite,
        inviteCode: parent.inviteCode,
        photoUrl: photoUrl ?? parent.photoUrl,
        status: 'approved',
        ownerId,
        parentId: parent.id,
        code: `${parent.code ?? 'C'}-D${store.nextDivisionNumber(parent.id)}`,
        decidedBy: createdBy,
        decidedAt: Date.now(),
      });
      store.addMember(created.id, ownerId);
      return created;
    });
  } catch (err) {
    for (const createdRole of createdRoles) await createdRole.delete('Falha ao criar a divisão').catch(() => {});
    throw err;
  }

  const channelId = db.getGuild(guild.id).settings.channels.divisao_anuncio;
  const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
  let announced = false;
  if (channel) {
    try {
      const sent = await channel.send(msg(service.announcePanel(division), { allowedMentions: service.noMentions }));
      division = store.updateGang(division.id, { announceChannelId: channel.id, announceMessageId: sent.id });
      announced = true;
    } catch (err) {
      console.error('[divisao] falha ao postar anuncio:', err);
    }
  }

  let gladAccessOk = true;
  if (db.getGuild(guild.id).settings.channels.glad_pedidos) {
    try {
      await service.grantLeadershipRolesGladAccess(guild, leaderRole, viceRole);
    } catch (err) {
      gladAccessOk = false;
      console.error('[divisao] falha ao liberar acesso Glad para os cargos de liderança:', err);
    }
  }

  let extraLeadershipRolesOk = true;
  try {
    await service.syncLeadershipExtraRoles(guild, division);
  } catch (err) {
    extraLeadershipRolesOk = false;
    console.error('[divisao] falha ao entregar o cargo adicional de liderança:', err);
  }

  await service.logToStaff(guild, {
    title: '🔱 Nova divisão',
    description: `**${store.labelOf(division)}** (\`${division.code}\`) foi criada por <@${createdBy}>. Líder: <@${ownerId}>.`,
  });
  return { division, announced, gladAccessOk, extraLeadershipRolesOk };
}

// Coloca uma pessoa da gangue-mae na divisao. Devolve null se deu certo, ou o motivo de nao poder.
async function addToDivision(guild, division, userId) {
  const parent = store.getGang(division.parentId);
  if (!parent || !store.isMember(parent.id, userId)) return 'não está na gangue';
  if (store.isMember(division.id, userId)) return 'já está na divisão';
  const other = store.divisionsOf(parent.id).find((d) => d.id !== division.id && store.isMember(d.id, userId));
  if (other) return `já está na divisão ${other.name}`;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return 'não está no servidor';
  if (division.roleId) await member.roles.add(division.roleId, `Entrou na divisão "${division.name}"`);
  store.addMember(division.id, userId);
  return null;
}

async function removeFromDivision(guild, division, userId, reason) {
  store.removeMember(division.id, userId);
  if (division.viceId === userId) {
    const updated = store.updateGang(division.id, { viceId: null });
    await service.syncLeadershipRoles(guild, updated, division);
  }
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member && division.roleId) await member.roles.remove(division.roleId, reason).catch(() => {});
}

module.exports = { MAX_DIVISIONS, createDivision, addToDivision, removeFromDivision };
