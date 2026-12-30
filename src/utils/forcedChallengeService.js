const { ChannelType, PermissionFlagsBits } = require('discord.js');
const db = require('../db');
const elo = require('../eloStore');
const store = require('../store');
const challenges = require('./gangRankChallengeService');
const { slug } = require('./archive');
const { msg, text } = require('./ui');
const forcedPanels = require('./forcedPanels');
const { matchPanel } = require('./matchPanels');
const gladPanels = require('./gladPanels');

const RESPONSE_WINDOW_MS = 24 * 60 * 60 * 1000;
const gangName = (id) => store.labelOf(id) ?? 'Gangue';
const viewPermissions = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.EmbedLinks,
];

function challengeTarget(guildId, userId, now = Date.now()) {
  const challenger = store.gangOfUser(guildId, userId);
  if (!challenger || challenger.status !== 'approved' || challenger.parentId) {
    return { error: 'Apenas líder ou vice de uma gangue aprovada (não divisão) pode disputar o Top.' };
  }
  if (!elo.canRepresent(challenger, userId)) {
    return { error: 'Apenas o líder ou vice da gangue pode iniciar a disputa.' };
  }
  const initiationCooldown = challenges.cooldownUntil(guildId, challenger.id, 'initiate', now);
  if (initiationCooldown) {
    return { error: `Sua gangue poderá iniciar outra Forced <t:${Math.floor(initiationCooldown / 1000)}:R>.` };
  }
  const ranking = challenges.forcedRanking(guildId, 11);
  const index = ranking.findIndex((entry) => entry.gangId === challenger.id);
  const position = index < 0 ? null : ranking[index].pos;
  const isUnranked = position === null;
  if (!isUnranked && (position < 2 || position > 11)) {
    return { error: `Sua gangue precisa estar entre as posições #2 e #11 para disputar. Posição atual: #${position}; gangues sem classificação podem desafiar a #11.` };
  }
  const targetEntry = isUnranked ? ranking[ranking.length - 1] : ranking[index - 1];
  if (!targetEntry) {
    return { error: 'Ainda não há nenhuma gangue classificada no Top para receber esse desafio.' };
  }
  const targetPosition = isUnranked ? targetEntry.pos : position - 1;
  const target = store.getGang(targetEntry.gangId);
  if (!target || target.status !== 'approved') return { error: 'A gangue imediatamente acima não está mais disponível.' };
  const targetCooldown = challenges.cooldownUntil(guildId, target.id, 'target', now);
  if (targetCooldown) {
    return { error: `A gangue alvo está protegida contra Forced até <t:${Math.floor(targetCooldown / 1000)}:R>.` };
  }
  return {
    challenger,
    target,
    position: isUnranked ? targetPosition + 1 : position,
    targetPosition,
    unranked: isUnranked,
  };
}

function canManageChallenge(challenge, userId) {
  const challenger = store.getGang(challenge.challengerGangId);
  const defender = store.getGang(challenge.defenderGangId);
  if (!challenger || !defender) return null;
  if (elo.canRepresent(challenger, userId)) return 'challenger';
  if (elo.canRepresent(defender, userId)) return 'defender';
  return null;
}

const leadersOf = (gang) => [...new Set([gang.ownerId, gang.viceId].filter(Boolean))];
const channelFor = (guild, channelId) =>
  channelId ? guild.channels.fetch(channelId).catch(() => null) : Promise.resolve(null);

async function updateTicketPanel(guild, challengeId) {
  const challenge = challenges.get(challengeId);
  if (!challenge || !challenge.ticketChannelId || !challenge.panelMessageId) return false;
  const channel = await channelFor(guild, challenge.ticketChannelId);
  if (!channel?.messages?.fetch) return false;
  const message = await channel.messages.fetch(challenge.panelMessageId).catch((error) => {
    if (error?.code !== 10008 && error?.status !== 404) {
      console.error(`[forced] não consegui buscar o painel da disputa ${challengeId}:`, error);
    }
    return null;
  });
  if (!message) return false;
  const confirmedBy = [
    ...(challenge.confirmedChallenger ? ['challenger'] : []),
    ...(challenge.confirmedDefender ? ['defender'] : []),
  ];
  await message.edit(msg(forcedPanels.challengePanel(challenge, confirmedBy), { allowedMentions: { parse: [] } }));
  return true;
}

async function createTicket(guild, challengeData) {
  const cfg = require('./gladService').setup(guild.id);
  if (!cfg.ready) return { error: 'Configure os canais de pedidos e jornalistas, a categoria Glad e o cargo da staff antes de abrir disputas.' };
  const challenger = store.getGang(challengeData.challengerGangId);
  const defender = store.getGang(challengeData.defenderGangId);
  if (!challenger || !defender) return { error: 'Uma das gangues não está mais disponível.' };
  const leaders = [...new Set([...leadersOf(challenger), ...leadersOf(defender)])];
  const members = await Promise.all(leaders.map((id) => guild.members.fetch(id).catch(() => null)));
  const availableLeaders = members.filter(Boolean).map((member) => member.id);
  if (!availableLeaders.includes(challengeData.challengerUserId)) {
    return { error: 'Não encontrei o líder desafiante no servidor.' };
  }
  const defenderUserId = [defender.ownerId, defender.viceId].find((id) => availableLeaders.includes(id));
  if (!defenderUserId) return { error: 'Não encontrei o líder ou vice da gangue desafiada no servidor.' };
  const botId = guild.members.me?.id ?? guild.client?.user?.id;
  if (!botId) return { error: 'Não consegui identificar o bot para criar o ticket.' };
  const configuredRoleIds = [...new Set([
    ...cfg.staffRoleIds,
    cfg.rankManagerRoleId,
    ...cfg.ticketViewerRoleIds,
    ...cfg.ticketDeleteRoleIds,
    ...cfg.ticketResponderRoleIds,
  ].filter(Boolean))];
  const existingRoles = (await Promise.all(
    configuredRoleIds.map((id) => guild.roles.fetch(id).catch(() => null)),
  )).filter(Boolean);
  if (!cfg.staffRoleIds.some((id) => existingRoles.some((role) => role.id === id))) {
    return { error: 'Nenhum cargo da staff configurado foi encontrado. Atualize `/select_cargo` antes de abrir disputas.' };
  }
  const roleIds = existingRoles.map((role) => role.id);
  const overwrites = [
    { id: guild.roles.everyone.id, type: 0, deny: [PermissionFlagsBits.ViewChannel] },
    ...availableLeaders.map((id) => ({ id, type: 1, allow: viewPermissions })),
    ...roleIds.map((id) => ({ id, type: 0, allow: viewPermissions })),
    {
      id: botId,
      type: 1,
      allow: [...viewPermissions, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles],
    },
  ];
  let channel;
  try {
    channel = await guild.channels.create({
      name: `disputa-top-${slug(challenger.name, 12)}-${slug(defender.name, 12)}`,
      type: ChannelType.GuildText,
      parent: cfg.categoryId,
      topic: `Disputa pelo Top: ${challenger.name} (#${challengeData.position}) vs ${defender.name} (#${challengeData.targetPosition})`,
      permissionOverwrites: overwrites,
    });
  } catch (error) {
    console.error('[forced] não consegui criar o ticket da disputa:', error);
    return { error: 'Não consegui criar o ticket da disputa. Confira a categoria da Glad e as permissões do bot.' };
  }

  const glad = elo.insertGlad({
    id: challengeData.id,
    guildId: guild.id,
    gangId: challenger.id,
    requestedBy: challengeData.challengerUserId,
    rules: challengeData.rules,
    size: challengeData.size,
    rounds: challengeData.rounds,
    scheduled: challengeData.scheduled,
  });
  elo.updateGlad(glad.id, { requestChannelId: channel.id });
  const challenge = challenges.create({
    ...challengeData,
    defenderUserId,
    ticketChannelId: channel.id,
    panelMessageId: null,
    deadlineAt: Date.now() + RESPONSE_WINDOW_MS,
  });
  try {
    const sent = await channel.send({
      ...msg([
        text(`<@${challengeData.challengerUserId}> <@${defenderUserId}>`),
        forcedPanels.challengePanel(challenge),
      ]),
      allowedMentions: { users: [challengeData.challengerUserId, defenderUserId] },
    });
    challenges.update(challenge.id, { panelMessageId: sent.id });
    elo.updateGlad(glad.id, { requestMessageId: sent.id });
    return { challenge: challenges.get(challenge.id), channel };
  } catch (error) {
    console.error(`[forced] não consegui publicar o painel da disputa ${challenge.id}:`, error);
    challenges.update(challenge.id, { status: 'cancelled', finishedAt: Date.now() });
    elo.updateGlad(glad.id, { status: 'cancelled' });
    await channel.delete('Falha ao publicar painel de disputa').catch((deleteError) =>
      console.error(`[forced] não consegui apagar o ticket incompleto ${channel.id}:`, deleteError),
    );
    return { error: 'O ticket foi criado, mas não consegui publicar o painel da disputa.' };
  }
}

async function submitProposal(guild, userId, data) {
  const target = challengeTarget(guild.id, userId);
  if (target.error) return target;
  const { challenger, target: defender, position, targetPosition } = target;
  if (defender.id !== data.defenderGangId) {
    return { error: 'A posição mudou. Atualize o painel e desafie a gangue que está imediatamente acima.' };
  }
  if (elo.openWarOfGang(guild.id, challenger.id) || elo.openGladOfGang(guild.id, challenger.id) ||
      elo.openWarOfGang(guild.id, defender.id) || elo.openGladOfGang(guild.id, defender.id) ||
      challenges.findActiveForGang(guild.id, challenger.id) || challenges.findActiveForGang(guild.id, defender.id)) {
    return { error: 'Uma das gangues já está em uma Glad ou em outra disputa aberta.' };
  }
  const proposal = {
    id: require('crypto').randomUUID(),
    guildId: guild.id,
    challengerGangId: challenger.id,
    defenderGangId: defender.id,
    challengerUserId: userId,
    rules: data.rules,
    size: data.size,
    rounds: data.rounds,
    scheduled: data.scheduled,
    position,
    targetPosition,
  };
  return createTicket(guild, proposal);
}

async function acceptChallenge(guild, challenge, userId) {
  const side = canManageChallenge(challenge, userId);
  if (side !== 'defender') return { error: 'Só o líder ou vice da gangue desafiada pode aceitar a Forced.' };
  if (challenge.status !== 'pending') return { error: 'Essa Forced já foi aceita ou encerrada.' };
  if (challenge.deadlineAt && challenge.deadlineAt <= Date.now()) {
    return { error: 'O prazo de 24 horas terminou. A staff está registrando o resultado por W.O.' };
  }
  const updated = challenges.update(challenge.id, { status: 'negotiating' });
  const glad = elo.updateGlad(challenge.id, {
    acceptedBy: userId,
    acceptedGang: challenge.defenderGangId,
  });
  if (!glad) return { error: 'O registro da Glad não está mais disponível.' };
  await updateTicketPanel(guild, challenge.id);
  return { challenge: updated };
}

async function dodge(guild, challenge, userId) {
  const side = canManageChallenge(challenge, userId);
  if (side !== 'defender') return { error: 'Só o líder ou vice da gangue forçada pode usar o Dodge.' };
  if (!['pending', 'negotiating'].includes(challenge.status)) {
    return { error: 'O Dodge só pode ser usado antes de a partida começar.' };
  }
  if (!challenge.deadlineAt || challenge.deadlineAt <= Date.now()) {
    return { error: 'O prazo terminou. A staff está registrando o resultado por W.O.' };
  }
  const used = challenges.consumeDodge(challenge.guildId, challenge.defenderGangId);
  if (used.error) {
    return {
      error: `${used.error} Disponível novamente <t:${Math.floor(used.availableAt / 1000)}:R>.`,
    };
  }
  const updated = challenges.update(challenge.id, {
    deadlineAt: challenge.deadlineAt + RESPONSE_WINDOW_MS,
    dodgeUsedAt: used.usedAt,
  });
  await updateTicketPanel(guild, challenge.id);
  return { challenge: updated };
}

async function updateRules(guild, challenge, { userId, rules, size, rounds, scheduled }) {
  if (!canManageChallenge(challenge, userId)) return { error: 'Só os líderes ou vices das duas gangues podem editar as regras.' };
  if (challenge.status !== 'negotiating') return { error: 'As regras não podem mais ser alteradas depois que a partida começou.' };
  challenges.update(challenge.id, {
    rules,
    size,
    rounds,
    scheduled,
    confirmedChallenger: false,
    confirmedDefender: false,
  });
  const updatedGlad = elo.updateGlad(challenge.id, { rules, size, rounds, scheduled });
  if (!updatedGlad) return { error: 'O registro da Glad não existe mais.' };
  const updated = challenges.get(challenge.id);
  await updateTicketPanel(guild, challenge.id);
  return { challenge: updated };
}

async function startMatch(guild, challenge) {
  const refreshed = challenges.get(challenge.id);
  if (!refreshed || refreshed.status !== 'negotiating' ||
      !refreshed.confirmedChallenger || !refreshed.confirmedDefender) {
    return { error: 'Os dois lados precisam confirmar as regras antes de iniciar.' };
  }
  const glad = elo.getGlad(challenge.id);
  const channel = await channelFor(guild, refreshed.ticketChannelId);
  if (!glad || !channel?.send) return { error: 'O ticket da disputa ou o registro da Glad não está disponível.' };
  let match;
  try {
    match = elo.createGladMatch({
      guildId: guild.id,
      aId: refreshed.challengerUserId,
      bId: refreshed.defenderUserId,
      aGang: refreshed.challengerGangId,
      bGang: refreshed.defenderGangId,
      deadlineAt: Date.now() + 5 * 60_000,
    });
    elo.updateMatch(match.id, { channelId: channel.id });
    elo.updateGlad(glad.id, { status: 'playing', matchId: match.id });
    challenges.update(challenge.id, { matchId: match.id, status: 'playing', deadlineAt: null });
    const currentGlad = elo.getGlad(glad.id);
    const sent = await channel.send({
      ...msg([
        text(`<@${refreshed.challengerUserId}> <@${refreshed.defenderUserId}>`),
        matchPanel(elo.getMatch(match.id), {
          a: gangName(refreshed.challengerGangId),
          b: gangName(refreshed.defenderGangId),
        }),
        gladPanels.matchInfoPanel(currentGlad),
      ]),
      allowedMentions: { users: [refreshed.challengerUserId, refreshed.defenderUserId] },
    });
    match = elo.updateMatch(match.id, { panelMsgId: sent.id });
    await updateTicketPanel(guild, challenge.id);
    await forcedPanels.announce(guild, refreshed, match);
    return { match };
  } catch (error) {
    console.error(`[forced] não consegui iniciar a partida da disputa ${challenge.id}:`, error);
    if (match) elo.annulMatch(match.id, 'falha ao iniciar a disputa pelo Top');
    challenges.update(challenge.id, { status: 'cancelled', finishedAt: Date.now() });
    elo.updateGlad(glad.id, { status: 'cancelled' });
    await updateTicketPanel(guild, challenge.id);
    return { error: 'Não consegui iniciar a partida. A disputa foi cancelada; avise a staff se o erro continuar.' };
  }
}

async function confirmRules(guild, challenge, userId) {
  const side = canManageChallenge(challenge, userId);
  if (!side) return { error: 'Só os líderes ou vices das duas gangues podem confirmar as regras.' };
  if (challenge.status !== 'negotiating') return { error: 'Essa disputa já foi iniciada ou encerrada.' };
  const updated = challenges.update(challenge.id, {
    [side === 'challenger' ? 'confirmedChallenger' : 'confirmedDefender']: true,
  });
  if (updated.confirmedChallenger && updated.confirmedDefender) {
    return startMatch(guild, updated);
  }
  await updateTicketPanel(guild, challenge.id);
  return { challenge: updated };
}

async function cancel(guild, challenge, userId, staff = false) {
  if (!staff) return { error: 'Somente a staff pode cancelar uma Forced depois que ela foi solicitada.' };
  if (!['pending', 'negotiating'].includes(challenge.status)) return { error: 'A disputa só pode ser cancelada antes de iniciar a partida.' };
  challenges.update(challenge.id, { status: 'cancelled', finishedAt: Date.now(), deadlineAt: null });
  elo.updateGlad(challenge.id, { status: 'cancelled' });
  await updateTicketPanel(guild, challenge.id);
  return { challenge: challenges.get(challenge.id) };
}

async function resolveWalkover(guild, challenge, now = Date.now()) {
  if (!challenges.claimExpired(challenge.id, now)) return false;
  try {
    const match = elo.createGladMatch({
      guildId: challenge.guildId,
      aId: challenge.challengerUserId,
      bId: challenge.defenderUserId,
      aGang: challenge.challengerGangId,
      bGang: challenge.defenderGangId,
      deadlineAt: now + RESPONSE_WINDOW_MS,
    });
    elo.updateMatch(match.id, { channelId: challenge.ticketChannelId });
    challenges.update(challenge.id, {
      matchId: match.id,
      status: 'playing',
      deadlineAt: null,
      walkover: true,
    });
    elo.updateGlad(challenge.id, { status: 'playing', matchId: match.id });
    elo.applyTeamResult({ matchId: match.id, winnerSide: 'a' });
    await require('./gladService').afterResult(guild, elo.getMatch(match.id));
    return true;
  } catch (error) {
    console.error(`[forced] não consegui registrar o W.O. da disputa ${challenge.id}:`, error);
    const current = challenges.get(challenge.id);
    if (current?.status === 'resolving') challenges.releaseExpiredClaim(challenge.id, challenge.status);
    return false;
  }
}

async function tick(client, now = Date.now()) {
  for (const challenge of challenges.dueChallenges(now)) {
    const guild = client.guilds.cache.get(challenge.guildId) ??
      await client.guilds.fetch(challenge.guildId).catch((error) => {
        console.error(`[forced] não consegui acessar o servidor ${challenge.guildId} para o W.O.:`, error);
        return null;
      });
    if (guild) await resolveWalkover(guild, challenge, now);
  }
}

module.exports = {
  RESPONSE_WINDOW_MS,
  challengeTarget,
  canManageChallenge,
  submitProposal,
  acceptChallenge,
  dodge,
  updateRules,
  confirmRules,
  cancel,
  updateTicketPanel,
  resolveWalkover,
  tick,
};
