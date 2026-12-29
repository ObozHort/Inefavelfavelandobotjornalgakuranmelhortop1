// Glad: pedido -> aceite (canal da luta) -> resultado (mesmo fluxo das partidas) -> canal do vencedor -> jornalistas.
// A partida usa o modo 'glad' (Elo da gangue); o reporte, a disputa e os prazos sao os de matchService.
const crypto = require('crypto');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const db = require('../db');
const elo = require('../eloStore');
const store = require('../store');
const { msg, panel, text } = require('./ui');
const { archiveChannel, slug } = require('./archive');
const { isStaff } = require('./permissions');
const { stableDiscordAttachmentUrl } = require('./discordImages');
const P = require('./gladPanels');

const noMentions = { parse: [] };
const MIN = 60_000;
const REQUEST_TTL_MS = 48 * 60 * MIN; // pedido sem aceite expira em 48h
const gangName = (id) => store.labelOf(id) ?? 'Gangue';
const roleIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];

function summarySendError(error) {
  const code = Number(error?.code ?? error?.rawError?.code);
  if (code === 50001) {
    return 'O bot não consegue acessar o canal dos jornalistas. Confira se o canal configurado está correto e se o bot pode ver e enviar mensagens nele.';
  }
  if (code === 50013) {
    return 'O Discord negou o envio ao canal dos jornalistas. Confira as permissões efetivas do bot, principalmente Ver canal e Enviar mensagens.';
  }
  if (code === 50035) {
    return 'O Discord rejeitou o formato da mensagem dos jornalistas. Confira os cargos configurados e consulte o log do bot para ver o detalhe.';
  }
  return `Não consegui enviar para o canal dos jornalistas. Confira o canal, os cargos e as permissões do bot${code ? ` (erro Discord ${code})` : ''}.`;
}

const view = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.EmbedLinks,
];

// canais e cargos necessarios (tudo configurado com /select_channel e /select_cargo)
function setup(guildId) {
  const s = db.getGuild(guildId).settings;
  const c = {
    requestsId: s.channels.glad_pedidos,
    newsId: s.channels.glad_jornalistas,
    categoryId: s.channels.glad_categoria ?? s.channels.partida_categoria,
    ticketCategoryId: s.channels.glad_ticket_categoria
      ?? s.channels.glad_categoria
      ?? s.channels.partida_categoria,
    archiveId: s.channels.glad_arquivo_categoria ?? s.channels.partida_arquivo_categoria,
    staffRoleIds: roleIds(s.roles.staff),
    journalistRoleIds: roleIds(s.roles.jornalista),
    leadershipRoleId: s.roles.glad_leadership,
    acceptRoleIds: [
      ...new Set([
        ...(Array.isArray(s.roles.glad_accept) ? s.roles.glad_accept : s.roles.glad_accept ? [s.roles.glad_accept] : []),
        ...(Array.isArray(s.roles.glad_leadership) ? s.roles.glad_leadership : s.roles.glad_leadership ? [s.roles.glad_leadership] : []),
      ]),
    ],
    ticketViewerRoleIds: roleIds(s.roles.ticket_viewer),
    ticketDeleteRoleIds: roleIds(s.roles.ticket_delete),
    ticketResponderRoleIds: roleIds(s.roles.ticket_responder),
    summaryRoleIds: roleIds(s.roles.glad_summary_helper),
    ticketMentionRoleIds: roleIds(s.roles.glad_ticket_mention),
  };
  c.ready = Boolean(c.requestsId && c.newsId && c.categoryId && c.staffRoleIds.length);
  return c;
}

const fetchChannel = (guild, id) => (id ? guild.channels.fetch(id).catch(() => null) : Promise.resolve(null));

function canHelpSummary(member, guildId = member?.guild?.id) {
  if (!member || !guildId) return false;
  if (isStaff(member)) return true;
  if (member.guild?.id && member.guild.id !== guildId) return false;
  const configured = db.getGuild(guildId).settings.roles.glad_summary_helper;
  const roleIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
  return roleIds.some((roleId) => member.roles?.cache?.has(roleId));
}

function canSubmitSummary(glad, userId, member = null) {
  const match = glad?.matchId ? elo.getMatch(glad.matchId) : null;
  if (!match) return false;
  const gang = store.getGang(match.winnerId === match.aId ? match.aGang : match.bGang);
  return (
    [match.winnerId, gang?.ownerId, gang?.viceId].includes(userId) ||
    canHelpSummary(member, glad.guildId)
  );
}

async function refreshWinnerPanel(guild, glad) {
  const channel = await fetchChannel(guild, glad.winnerChannelId);
  if (!channel) return false;
  const match = elo.getMatch(glad.matchId);
  if (!match) throw new Error(`GLAD_MATCH_MISSING:${glad.id}`);
  const payload = { ...msg(P.winnerPanel(glad, match)), allowedMentions: noMentions };
  const message = glad.winnerMessageId
    ? await channel.messages.fetch(glad.winnerMessageId).catch((error) => {
        if (error?.code !== 10008 && error?.status !== 404) {
          console.error(`[glad] falha ao buscar painel vencedor ${glad.winnerMessageId}:`, error);
        }
        return null;
      })
    : null;
  if (message) {
    await message.edit(payload);
    return true;
  }
  const sent = await channel.send(payload);
  elo.updateGlad(glad.id, { winnerMessageId: sent.id });
  return true;
}

async function refreshPendingSummaryPanels(guild) {
  const pending = elo
    .gladsWithWinnerChannels(guild.id)
    .filter((glad) => glad.status === 'played' && !glad.summaryClosedAt);
  const failed = [];
  let updated = 0;
  for (const glad of pending) {
    try {
      if (await refreshWinnerPanel(guild, glad)) {
        updated += 1;
      } else {
        failed.push({ gladId: glad.id, error: 'canal do vencedor indisponível' });
        console.error(`[glad] canal do vencedor indisponível para o painel pendente ${glad.id}`);
      }
    } catch (err) {
      failed.push({ gladId: glad.id, error: err.message });
      console.error(`[glad] falha ao atualizar o painel pendente ${glad.id}:`, err);
    }
  }
  return { updated, failed };
}

// reescreve a mensagem do pedido (se ainda existir)
async function refreshRequest(guild, glad) {
  const channel = await fetchChannel(guild, glad.requestChannelId);
  const message = channel ? await channel.messages.fetch(glad.requestMessageId).catch(() => null) : null;
  if (message) await message.edit(msg(P.requestPanel(glad), { allowedMentions: noMentions })).catch(() => {});
}

// Publica o pedido no canal de pedidos. Devolve { glad } ou { error }.
async function publish(guild, data) {
  const cfg = setup(guild.id);
  const channel = await fetchChannel(guild, cfg.requestsId);
  if (!channel) return { error: 'O canal de pedidos da Glad não existe mais. Avise um administrador.' };
  const glad = elo.insertGlad({ id: crypto.randomUUID(), guildId: guild.id, ...data });
  try {
    const roleIds = cfg.acceptRoleIds;
    const components = roleIds.length
      ? [text(roleIds.map((roleId) => `<@&${roleId}>`).join(' ')), P.requestPanel(glad)]
      : P.requestPanel(glad);
    const sent = await channel.send({
      ...msg(components),
      allowedMentions: roleIds.length ? { roles: roleIds } : noMentions,
    });
    return { glad: elo.updateGlad(glad.id, { requestChannelId: channel.id, requestMessageId: sent.id }) };
  } catch (err) {
    console.error('[glad] falha ao publicar o pedido:', err);
    elo.updateGlad(glad.id, { status: 'cancelled' });
    return { error: 'Não consegui publicar o pedido no canal. Avise um administrador (permissões do bot no canal de pedidos).' };
  }
}

// Aceite: cria a partida (ja liberada) e o canal onde os dois representantes conversam e reportam.
// Devolve { glad, match, channel } ou { error }.
async function start(guild, glad, { acceptorId, acceptorGangId }) {
  const matchSvc = require('./matchService');
  const cfg = setup(guild.id);
  const claimed = elo.claimGlad(glad.id, { acceptedBy: acceptorId, acceptedGang: acceptorGangId });
  if (!claimed) return { error: 'Esse pedido já foi aceito ou não está mais aberto.' };

  const revert = (error) => {
    elo.updateGlad(glad.id, { status: 'open', acceptedBy: null, acceptedGang: null, matchId: null });
    return { error };
  };

  let match;
  try {
    match = elo.createGladMatch({
      guildId: guild.id,
      aId: glad.requestedBy,
      bId: acceptorId,
      aGang: glad.gangId,
      bGang: acceptorGangId,
      deadlineAt: Date.now() + 5 * MIN,
    });
  } catch (err) {
    if (err.message === 'GANG_BUSY') return revert('Uma das gangues já está em outra Glad em andamento.');
    throw err;
  }

  const [ma, mb] = await Promise.all([
    guild.members.fetch(glad.requestedBy).catch(() => null),
    guild.members.fetch(acceptorId).catch(() => null),
  ]);
  if (!ma) {
    elo.annulMatch(match.id, 'quem chamou a Glad saiu do servidor');
    elo.updateGlad(glad.id, { status: 'cancelled' });
    await refreshRequest(guild, elo.getGlad(glad.id));
    return { error: 'Quem chamou a Glad saiu do servidor. O pedido foi cancelado.' };
  }
  if (!mb) {
    elo.annulMatch(match.id, 'quem aceitou saiu do servidor');
    return revert('Não encontrei você no servidor.');
  }

  const staffRoles = (await Promise.all(
    cfg.staffRoleIds.map((roleId) => guild.roles.fetch(roleId).catch(() => null)),
  )).filter(Boolean);
  if (!staffRoles.length) {
    store.sql.prepare('DELETE FROM matches WHERE id = ?').run(match.id);
    return revert('Nenhum dos cargos de staff configurados foi encontrado. Confira os cargos da função **staff** em `/select_cargo`.');
  }

  let channel;
  try {
    const botMember = guild.members.me ?? (
      guild.client?.user?.id
        ? await guild.members.fetch(guild.client.user.id).catch(() => null)
        : null
    );
    if (!botMember) throw new Error('Não consegui carregar o membro do bot neste servidor.');
    channel = await guild.channels.create({
      name: `glad-${slug(gangName(glad.gangId), 10)}-vs-${slug(gangName(acceptorGangId), 10)}`,
      type: ChannelType.GuildText,
      parent: cfg.categoryId,
      topic: `Glad ${match.id} · ${gangName(glad.gangId)} (<@${glad.requestedBy}>) vs ${gangName(acceptorGangId)} (<@${acceptorId}>)`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, type: 0, deny: [PermissionFlagsBits.ViewChannel] },
        { id: ma.id, type: 1, allow: view },
        { id: mb.id, type: 1, allow: view },
        ...staffRoles.map((role) => ({ id: role.id, type: 0, allow: view })),
        { id: botMember.id, type: 1, allow: [...view, PermissionFlagsBits.ManageChannels] },
      ],
    });
  } catch (err) {
    const errorCode = Number(err.code ?? err.rawError?.code);
    const apiMessage = String(err.rawError?.message ?? err.message ?? 'Erro desconhecido do Discord');
    console.error('[glad] não consegui criar o canal:', {
      code: errorCode || null,
      message: apiMessage,
      categoryId: cfg.categoryId,
    });
    store.sql.prepare('DELETE FROM matches WHERE id = ?').run(match.id);
    const destination = cfg.categoryId
      ? `na categoria <#${cfg.categoryId}>`
      : 'na categoria de partidas configurada';
    const cause = errorCode === 30010
      ? 'Essa categoria já atingiu o limite de 50 canais. Configure uma categoria de arquivo em `/select_channel` ou escolha outra categoria para as partidas.'
      : errorCode === 30013
        ? 'Esse servidor já atingiu o limite total de canais do Discord; apague ou arquive canais antes de criar outros.'
        : errorCode === 50013
          ? 'O Discord negou a criação por permissão. Confira **Gerenciar canais** e se a categoria permite que o bot veja e crie canais.'
          : errorCode === 50001
            ? 'O bot não tem acesso a essa categoria; selecione uma categoria visível para ele.'
            : `Erro do Discord${errorCode ? ` ${errorCode}` : ''}: ${apiMessage.slice(0, 250)}`;
    return revert(`Não consegui criar o canal da Glad ${destination}. ${cause}`);
  }

  try {
    match = elo.updateMatch(match.id, { channelId: channel.id });
    const { matchPanel } = require('./matchPanels');
    const names = { a: gangName(glad.gangId), b: gangName(acceptorGangId) };
    const sent = await channel.send({
      ...msg([text(`<@${glad.requestedBy}> <@${acceptorId}>`), matchPanel(match, names)]),
      allowedMentions: { users: [glad.requestedBy, acceptorId] },
    });
    match = elo.updateMatch(match.id, { panelMsgId: sent.id });
  } catch (err) {
    await channel.delete('Falha ao publicar o painel da partida Glad').catch((deleteErr) => {
      console.error(`[glad] não consegui remover o canal incompleto ${channel.id}:`, deleteErr.message);
    });
    store.sql.prepare('DELETE FROM matches WHERE id = ?').run(match.id);
    return revert('Não consegui publicar o painel da Glad. Verifique as permissões do bot no canal e tente novamente.');
  }
  const fresh = elo.updateGlad(glad.id, { matchId: match.id });
  await channel.send(msg(P.matchInfoPanel(fresh), { allowedMentions: noMentions })).catch(() => {});
  await refreshRequest(guild, fresh);
  return { glad: fresh, match, channel };
}

// Chamado quando a partida da Glad termina (confirmada ou anulada), depois de arquivar o canal da luta.
async function afterResult(guild, match) {
  const glad = elo.getGladByMatch(match.id);
  if (!glad) return;

  const rankChallenges = require('./gangRankChallengeService');
  const rankChallenge = rankChallenges.getByMatch(match.id);
  if (rankChallenge) {
    const finishedChallenge = rankChallenges.update(rankChallenge.id, {
      status: match.status === 'confirmed' ? 'confirmed' : 'annulled',
      finishedAt: Date.now(),
    });
    rankChallenges.applyCompletionCooldowns(rankChallenge.id);
    if (match.status === 'confirmed' && match.winnerId === match.aId) {
      rankChallenges.applyManualChallengeResult(finishedChallenge);
    }
    await require('./forcedPanels').announce(guild, finishedChallenge, match, true);
  }

  if (match.status !== 'confirmed') {
    const g = elo.updateGlad(glad.id, { status: 'annulled' });
    await refreshRequest(guild, g);
    if (rankChallenge) {
      await require('./forcedChallengeService').updateTicketPanel(guild, rankChallenge.id);
    }
    return;
  }

  const cfg = setup(guild.id);
  const aWon = match.winnerId === match.aId;
  const winGang = store.getGang(aWon ? match.aGang : match.bGang);
  const wantedMembers = [...new Set([match.winnerId, winGang?.ownerId, winGang?.viceId].filter(Boolean))];
  const allowed = (await Promise.all(
    wantedMembers.map((id) => guild.members.fetch(id).catch(() => null)),
  )).filter(Boolean).map((member) => member.id);
  const wantedRoles = [...new Set([
    ...cfg.staffRoleIds,
    ...cfg.summaryRoleIds,
    ...cfg.ticketMentionRoleIds,
    ...cfg.ticketResponderRoleIds,
    ...cfg.ticketViewerRoleIds,
    ...cfg.ticketDeleteRoleIds,
  ].filter(Boolean))];
  const existingRoles = (await Promise.all(
    wantedRoles.map((id) => guild.roles.fetch(id).catch(() => null)),
  )).filter(Boolean).map((role) => role.id);
  const staffRoles = existingRoles.filter((id) =>
    [...cfg.staffRoleIds, ...cfg.summaryRoleIds, ...cfg.ticketMentionRoleIds, ...cfg.ticketResponderRoleIds].includes(id),
  );
  const mentionedRoles = cfg.ticketMentionRoleIds.filter((id) => existingRoles.includes(id));
  const readOnlyRoles = existingRoles.filter((id) =>
    [...cfg.ticketViewerRoleIds, ...cfg.ticketDeleteRoleIds].includes(id) && !staffRoles.includes(id),
  );

  let channel = null;
  try {
    channel = await guild.channels.create({
      name: `glad-vitoria-${slug(winGang?.name ?? 'gangue', 14)}`,
      type: ChannelType.GuildText,
      parent: cfg.ticketCategoryId,
      topic: `Resumo da vitória na Glad ${glad.id}`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, type: 0, deny: [PermissionFlagsBits.ViewChannel] },
        ...allowed.map((id) => ({ id, type: 1, allow: view })),
        ...staffRoles.map((id) => ({ id, type: 0, allow: view })),
        ...readOnlyRoles.map((id) => ({
          id,
          type: 0,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
          deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles],
        })),
        { id: guild.members.me?.id ?? guild.client.user.id, type: 1, allow: [...view, PermissionFlagsBits.ManageChannels] },
      ],
    });
  } catch (err) {
    console.error('[glad] não consegui criar o canal do vencedor:', {
      code: err.code ?? err.rawError?.code,
      message: err.rawError?.message ?? err.message,
      status: err.status,
    });
  }
  const g = elo.updateGlad(glad.id, { status: 'played', winnerChannelId: channel?.id ?? null });
  await refreshRequest(guild, g);

  if (channel) {
    const sent = await channel.send({
      ...msg([
        text([
          ...allowed.map((id) => `<@${id}>`),
          ...mentionedRoles.map((id) => `<@&${id}>`),
        ].join(' ')),
        P.winnerPanel(g, match),
      ]),
      allowedMentions: { users: allowed, roles: mentionedRoles },
    });
    elo.updateGlad(g.id, { winnerMessageId: sent.id });
  } else {
    // sem canal: avisa a staff para nao perder o resumo
    const log = await fetchChannel(guild, cfg.requestsId);
    await log
      ?.send({
        content: `⚠️ Glad ${glad.id}: não consegui criar o canal do vencedor. A gangue **${winGang?.name ?? 'vencedora'}** precisa enviar o resumo. A staff deve conferir a categoria configurada, o limite de canais e as permissões **Gerenciar canais**, **Ver canal** e **Enviar mensagens** do bot.`,
        allowedMentions: noMentions,
      })
      .catch(() => {});
  }
  if (rankChallenge) {
    await require('./forcedChallengeService').updateTicketPanel(guild, rankChallenge.id);
  }
}

// O resumo por escrito vai aos jornalistas; o canal fica aberto para uma foto opcional.
async function submitSummary(guild, glad, { userId, notes, taunt, mvps }) {
  const cfg = setup(guild.id);
  const channel = await fetchChannel(guild, cfg.newsId);
  if (!channel) return { error: 'O canal dos jornalistas não existe mais. Avise um administrador.' };
  const match = elo.getMatch(glad.matchId);
  if (!match) return { error: 'Não encontrei a partida desta Glad. Avise um administrador.' };

  const saved = elo.saveGladSummary(glad.id, { userId, notes, taunt, mvps });
  if (!saved) return { error: 'O resumo já foi enviado ou o ticket foi encerrado.' };
  elo.registerJournalismIssue(guild.id, glad.id);
  const ping = cfg.journalistRoleIds.length
    ? `${cfg.journalistRoleIds.map((id) => `<@&${id}>`).join(' ')} `
    : '';
  let sent;
  try {
    sent = await channel.send({
      ...msg([text(`${ping}📰 Novo resumo de Glad para o jornal.`), P.newsPanel(saved, match)]),
      allowedMentions: cfg.journalistRoleIds.length ? { roles: cfg.journalistRoleIds } : noMentions,
    });
  } catch (err) {
    console.error('[glad] falha ao enviar aos jornalistas:', err);
    elo.updateGlad(glad.id, {
      status: 'played',
      sumImage: null,
      sumNotes: null,
      sumTaunt: null,
      sumMvps: null,
      sumBy: null,
    });
    elo.removeUnclaimedJournalismIssue(glad.id);
    return { error: summarySendError(err) };
  }
  const done = elo.updateGlad(glad.id, { newsChannelId: channel.id, newsMessageId: sent.id });
  let winnerPanelUpdated = false;
  try {
    winnerPanelUpdated = await refreshWinnerPanel(guild, done);
  } catch (err) {
    console.error(`[glad] falha ao atualizar o painel do vencedor ${glad.id}:`, err);
  }
  return { glad: done, winnerPanelUpdated };
}

async function requestPhoto(guild, glad, userId) {
  const channel = await fetchChannel(guild, glad.winnerChannelId);
  if (!channel) return { error: 'O canal do vencedor não está mais disponível. Avise a staff.' };
  const requested = elo.requestGladPhoto(glad.id, userId);
  if (requested.error) return { error: 'A foto já foi solicitada, o resumo ainda não foi enviado ou o ticket foi encerrado.' };
  try {
    await channel.send({
      ...msg([
        panel({
          title: '📸 Envie a foto da Glad',
          description: 'Anexe uma imagem nesta conversa. Assim que recebermos o arquivo, ela será adicionada ao histórico e o ticket será encerrado.',
          color: 0x5865f2,
        }),
      ]),
      allowedMentions: noMentions,
    });
  } catch (err) {
    elo.updateGlad(glad.id, { photoRequestedAt: null, photoRequestedBy: null });
    console.error(`[glad] falha ao solicitar foto ${glad.id}:`, err);
    return { error: 'Não consegui publicar o pedido de foto neste ticket. Confira as permissões do bot.' };
  }
  return { glad: requested.glad };
}

async function closeSummaryChannel(guild, glad, userId) {
  const closed = elo.closeGladSummary(glad.id, userId);
  if (!closed) return { error: 'Este ticket já foi encerrado ou não está aguardando resumo.' };
  const cfg = setup(guild.id);
  const match = elo.getMatch(closed.matchId);
  const win = await fetchChannel(guild, closed.winnerChannelId);
  if (!win) return { glad: closed, error: 'O registro foi encerrado, mas não encontrei o canal para arquivar.' };

  const winnerGang = match
    ? store.getGang(match.winnerId === match.aId ? match.aGang : match.bGang)
    : null;
  const userIds = [...new Set([match?.winnerId, winnerGang?.ownerId, winnerGang?.viceId].filter(Boolean))];
  const viewerRoleIds = [
    ...cfg.staffRoleIds,
    ...cfg.summaryRoleIds,
    ...cfg.ticketMentionRoleIds,
    ...cfg.ticketViewerRoleIds,
    ...cfg.ticketDeleteRoleIds,
    ...cfg.ticketResponderRoleIds,
  ];
  try {
    await refreshWinnerPanel(guild, closed);
  } catch (err) {
    console.error(`[glad] falha ao atualizar o painel antes de arquivar ${closed.id}:`, err);
  }
  const problems = await archiveChannel(win, {
    userIds,
    viewerRoleIds,
    name: `fim-${win.name}`,
    categoryId: cfg.archiveId,
    reason: `Glad ${closed.id}: ticket encerrado`,
  });
  if (problems.length) console.error(`[glad] arquivamento incompleto da Glad ${closed.id}:`, problems);
  return { glad: closed, problems };
}

async function submitPhoto(guild, glad, attachment, userId) {
  if (!attachment?.url) return { error: 'Não encontrei o arquivo de imagem enviado.' };
  const saved = elo.saveGladPhoto(glad.id, stableDiscordAttachmentUrl(attachment.url));
  if (!saved) return { error: 'A foto não foi solicitada, já foi enviada ou o ticket foi encerrado.' };

  const cfg = setup(guild.id);
  const match = elo.getMatch(saved.matchId);
  const news = await fetchChannel(guild, saved.newsChannelId || cfg.newsId);
  const message = news && saved.newsMessageId
    ? await news.messages.fetch(saved.newsMessageId).catch((err) => {
        console.error(`[glad] falha ao buscar o resumo dos jornalistas ${saved.id}:`, err);
        return null;
      })
    : null;
  if (message && match) {
    try {
      await message.edit({
        ...msg(P.newsPanel(saved, match)),
        allowedMentions: noMentions,
      });
    } catch (err) {
      console.error(`[glad] falha ao atualizar a foto no histórico ${saved.id}:`, err);
    }
  } else {
    console.error(`[glad] não encontrei a mensagem do histórico para anexar a foto da Glad ${saved.id}`);
  }

  const result = await closeSummaryChannel(guild, saved, userId);
  return result.error
    ? { glad: result.glad || saved, error: result.error }
    : { glad: result.glad, problems: result.problems || [] };
}

async function syncSummaryRole(guild, previousRoles, nextRoles) {
  const asIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];
  const previous = asIds(previousRoles);
  const next = asIds(nextRoles);
  const cfg = setup(guild.id);
  const protectedRoles = new Set([
    ...cfg.staffRoleIds,
    ...cfg.ticketViewerRoleIds,
    ...cfg.ticketDeleteRoleIds,
    ...cfg.ticketResponderRoleIds,
    ...cfg.summaryRoleIds,
    ...cfg.ticketMentionRoleIds,
  ].filter(Boolean));
  const failed = [];
  let updated = 0;
  for (const glad of elo.gladsWithWinnerChannels(guild.id)) {
    const channel = await fetchChannel(guild, glad.winnerChannelId);
    if (!channel) continue;
    try {
      for (const roleId of previous) {
        if (
          !next.includes(roleId) &&
          !protectedRoles.has(roleId) &&
          channel.permissionOverwrites.cache.has(roleId)
        ) {
          await channel.permissionOverwrites.delete(roleId);
        }
      }
      const wasArchivedByLegacyFlow =
        ['summarized', 'claimed', 'posted'].includes(glad.status) && !glad.winnerMessageId;
      const isClosed = glad.summaryClosedAt || glad.status === 'summary_closed' || wasArchivedByLegacyFlow;
      const permissions = isClosed
        ? { ViewChannel: true, ReadMessageHistory: true, SendMessages: false }
        : { ViewChannel: true, ReadMessageHistory: true, SendMessages: true, AttachFiles: true, EmbedLinks: true };
      for (const roleId of next) await channel.permissionOverwrites.edit(roleId, permissions);
      updated += 1;
    } catch (err) {
      failed.push({ channelId: channel.id, error: err.rawError?.message ?? err.message });
    }
  }
  return { updated, failed };
}

async function syncTicketResponderRole(guild, previousRoles, nextRoles, { canRespond = false } = {}) {
  const asIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];
  const previous = asIds(previousRoles);
  const next = asIds(nextRoles);
  const cfg = setup(guild.id);
  const protectedRoles = new Set([
    ...cfg.staffRoleIds,
    ...cfg.summaryRoleIds,
    ...cfg.ticketMentionRoleIds,
    ...cfg.ticketViewerRoleIds,
    ...cfg.ticketDeleteRoleIds,
  ].filter(Boolean));
  const failed = [];
  let updated = 0;
  for (const glad of elo.gladsWithWinnerChannels(guild.id)) {
    const channel = await fetchChannel(guild, glad.winnerChannelId);
    if (!channel) continue;
    try {
      for (const roleId of previous) {
        if (!next.includes(roleId) && !protectedRoles.has(roleId) && channel.permissionOverwrites.cache.has(roleId)) {
          await channel.permissionOverwrites.delete(roleId);
        }
      }
          const permissions = !canRespond || glad.summaryClosedAt || glad.status === 'summary_closed'
        ? { ViewChannel: true, ReadMessageHistory: true, SendMessages: false }
        : { ViewChannel: true, ReadMessageHistory: true, SendMessages: true, AttachFiles: true, EmbedLinks: true };
      for (const roleId of next) await channel.permissionOverwrites.edit(roleId, permissions);
      updated += 1;
    } catch (err) {
      failed.push({ channelId: channel.id, error: err.rawError?.message ?? err.message });
    }
  }
  return { updated, failed };
}

async function syncAcceptRole(guild, previousRoles, nextRoles) {
  const asIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];
  const previous = asIds(previousRoles);
  const next = asIds(nextRoles);
  const cfg = setup(guild.id);
  const channel = cfg.requestsId ? await fetchChannel(guild, cfg.requestsId) : null;
  if (!channel?.permissionOverwrites) return { updated: 0, failed: [{ channelId: cfg.requestsId, error: 'Canal de pedidos não encontrado' }] };
  const failed = [];
  let updated = 0;
  try {
    for (const roleId of previous) {
      if (!next.includes(roleId) && channel.permissionOverwrites.cache.has(roleId)) {
        await channel.permissionOverwrites.delete(roleId);
      }
    }
    for (const roleId of next) {
      await channel.permissionOverwrites.edit(roleId, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
      });
    }
    updated = next.length;
  } catch (err) {
    failed.push({ channelId: channel.id, error: err.rawError?.message ?? err.message });
  }
  return { updated, failed };
}

// O jornalista resgata a manchete; a cada resgate precisa deixar passar dois resumos.
async function claimHeadline(guild, glad, userId) {
  const result = elo.claimJournalismIssue(glad.id, userId);
  if (!result.ok) return result;
  const g = result.glad;
  const match = elo.getMatch(g.matchId);
  const channel = await fetchChannel(guild, g.newsChannelId);
  const message = channel ? await channel.messages.fetch(g.newsMessageId).catch(() => null) : null;
  if (message) {
    try {
      await message.edit({
        ...msg([P.newsPanel(g, match, { claimed: true, claimedBy: userId })]),
        allowedMentions: noMentions,
      });
    } catch (err) {
      console.error(`[glad] falha ao atualizar a manchete resgatada ${g.id}:`, err);
    }
  }
  return { ok: true, glad: g };
}

// Relogio: pedidos sem aceite expiram depois de REQUEST_TTL_MS.
async function tick(client) {
  for (const glad of elo.gladsOlderThan('open', Date.now() - REQUEST_TTL_MS)) {
    const fresh = elo.updateGlad(glad.id, { status: 'expired' });
    const guild = await client.guilds.fetch(glad.guildId).catch(() => null);
    if (guild) await refreshRequest(guild, fresh);
  }
}

module.exports = {
  setup,
  publish,
  start,
  afterResult,
  submitSummary,
  requestPhoto,
  submitPhoto,
  closeSummaryChannel,
  canHelpSummary,
  canSubmitSummary,
  syncSummaryRole,
  syncTicketResponderRole,
  syncAcceptRole,
  refreshPendingSummaryPanels,
  claimHeadline,
  refreshRequest,
  tick,
  REQUEST_TTL_MS,
};
