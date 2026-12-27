// Fila, pareamento e ciclo de vida das partidas 1v1 (tudo que mexe no Discord e no banco).
//
// Fases de uma partida aberta (coluna `phase`):
//   invited   -> 1v1/2v2 aguardam aceite/recusa no privado
//   ready     -> os dois confirmam presenca (prazo_resposta)
//   roster    -> so 2v2: cada representante informa os jogadores do time (prazo_resposta)
//   playing   -> luta; fica aberta ate alguem reportar
//   reporting -> um reportou; aguarda o outro lado e envia lembretes a cada cinco minutos
//   dispute   -> placares diferentes: clipes + decisao do Rank Manager (prazo_clipe)
//   staff     -> prazo dos clipes acabou; o Rank Manager decide
// Fim: status 'confirmed' (Elo aplicado) ou 'annulled' (Elo intacto). O canal e arquivado, nunca apagado.
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const db = require('../db');
const { COLORS } = require('../config');
const elo = require('../eloStore');
const { msg, text, btn, panel } = require('./ui');
const { archiveChannel, slug } = require('./archive');
const queueStatusPanel = require('./queueStatusPanel');
const store = require('../store');
const { rankIndex, modeInfo, isWar, QUEUE_MODES } = require('./ranks');
const {
  matchPanel,
  foundPanel,
  inviteDmOutcomePanel,
  resultDmPanel,
} = require('./matchPanels');

const noMentions = { parse: [] };
const MIN = 60_000;
const REPORT_CONFIRMATION_MS = 5 * MIN;

function queuesPaused(guildId) {
  return Boolean(db.peekGuild(guildId)?.settings?.matchmaking_paused);
}

function setQueuesPaused(guildId, paused) {
  db.getGuild(guildId).settings.matchmaking_paused = Boolean(paused);
  db.save();
  return queuesPaused(guildId);
}

// ---------- busca na fila ----------

const WINDOW_BASE = 2; // prioriza partidas com diferenca de ate dois ranks
const WINDOW_EVERY_MS = 15_000; // depois de 15s, permite qualquer rank
const REMATCH_COOLDOWN_MS = 60_000;

const queueWindow = (joinedAt, now = Date.now()) =>
  Math.max(0, now - joinedAt) >= WINDOW_EVERY_MS ? Number.POSITIVE_INFINITY : WINDOW_BASE;

// "de Prata III ate Platina I": os ranks que a busca aceita agora
function queueRange(table, eloValue, joinedAt, now = Date.now()) {
  const w = queueWindow(joinedAt, now);
  const i = rankIndex(table, eloValue);
  return { min: table[Math.max(0, i - w)], max: table[Math.min(table.length - 1, i + w)] };
}

const opponentPairKey = (aId, bId) => [aId, bId].sort().join(':');

// Forma os pares. O mais antigo escolhe primeiro o adversario de rank mais proximo (desempate: Elo).
// Dois jogadores casam se a diferenca de ranks cabe na janela de quem espera ha mais tempo.
// Cada entrada traz `rank` (indice do rank) e `elo`.
function pickPairs(entries, now = Date.now(), previousPairs = new Set(), recentPairs = new Map()) {
  const sorted = [...entries].sort((x, y) => x.joinedAt - y.joinedAt || x.userId.localeCompare(y.userId));
  const used = new Set();
  const pairs = [];
  for (const a of sorted) {
    if (used.has(a.userId)) continue;
    const candidates = [];
    for (const b of sorted) {
      if (b.userId === a.userId || used.has(b.userId)) continue;
      if (a.group && a.group === b.group) continue; // duas filas da mesma guilda nao se enfrentam
      const diff = Math.abs(a.rank - b.rank);
      const reach = Math.max(queueWindow(a.joinedAt, now), queueWindow(b.joinedAt, now));
      if (diff > reach) continue;
      const recentUntil = recentPairs.get(opponentPairKey(a.userId, b.userId)) ?? 0;
      if (recentUntil > now) continue;
      const gap = Math.abs(a.elo - b.elo);
      candidates.push({
        b,
        diff,
        gap,
        previous: previousPairs.has(opponentPairKey(a.userId, b.userId)),
      });
    }
    const closeCandidates = candidates.filter((candidate) => candidate.diff <= WINDOW_BASE);
    const prioritized = closeCandidates.length ? closeCandidates : candidates;
    const freshCandidates = prioritized.filter((candidate) => !candidate.previous);
    const eligible = freshCandidates.length ? freshCandidates : prioritized;
    const best = eligible.sort((x, y) => x.diff - y.diff || x.gap - y.gap || x.b.joinedAt - y.b.joinedAt)[0];
    if (best) {
      used.add(a.userId);
      used.add(best.b.userId);
      pairs.push([a, best.b]);
    }
  }
  return pairs;
}

// ---------- configuracao ----------

function setup(guildId, mode = 'solo') {
  const s = db.getGuild(guildId).settings;
  const roleIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];
  const isPvp = ['solo', 'duo'].includes(mode);
  const modeKey = mode === 'duo' ? 'duo' : 'solo';
  const categoryId = isPvp
    ? s.channels[`partida_${modeKey}_categoria`] ?? s.channels.partida_categoria
    : s.channels.glad_categoria ?? s.channels.partida_categoria;
  const archiveId = isPvp
    ? s.channels[`partida_${modeKey}_arquivo_categoria`] ?? s.channels.partida_arquivo_categoria
    : s.channels.glad_arquivo_categoria ?? s.channels.partida_arquivo_categoria;
  return {
    categoryId,
    archiveId,
    staffChannelId: s.channels.partida_staff,
    staffRoleId: s.roles.staff,
    rankManagerRoleId: s.roles.rank_manager,
    ticketViewerRoleIds: roleIds(s.roles.ticket_viewer),
    ticketDeleteRoleIds: roleIds(s.roles.ticket_delete),
    ticketResponderRoleIds: roleIds(s.roles.ticket_responder),
    ready: Boolean(categoryId && s.roles.staff),
  };
}

// ---------- utilidades do Discord ----------

async function fetchChannel(guild, id) {
  return id ? guild.channels.fetch(id).catch(() => null) : null;
}

async function resolveRole(guild, id) {
  if (!id) return null;
  if (guild.roles?.cache) {
    const cached = guild.roles.cache.get(id);
    if (cached) return cached;
  }
  if (guild.roles?.fetch) {
    try {
      return await guild.roles.fetch(id);
    } catch {
      return null;
    }
  }
  if (guild.roles?.resolve) return guild.roles.resolve(id);
  return null;
}

async function validRoleIds(guild, ids) {
  const roleIds = [];
  for (const id of new Set((ids ?? []).filter(Boolean))) {
    if (await resolveRole(guild, id)) roleIds.push(id);
  }
  return roleIds;
}

async function announceQueueStarted(client, guildId, mode) {
  const config = {
    solo: {
      channelKey: 'fila_solo',
      roleKey: 'fila_solo',
      label: '1v1',
      message: 'A fila 1v1 está aberta! Há um jogador aguardando adversário. Entre na fila para encontrar sua próxima partida.',
    },
    duo: {
      channelKey: 'fila_duo',
      roleKey: 'fila_duo',
      label: '2v2',
      message: 'A fila 2v2 está aberta! Há um representante aguardando adversários. Entre na fila para encontrar sua próxima partida.',
    },
  }[mode];
  if (!config) return false;

  const settings = db.peekGuild(guildId)?.settings;
  const channelId = settings?.channels?.[config.channelKey];
  const roleId = settings?.roles?.[config.roleKey];
  if (!channelId || !roleId) return false;

  try {
    const guild = await client.guilds.fetch(guildId);
    const channel = await fetchChannel(guild, channelId);
    if (!channel?.send) throw new Error(`Canal de avisos de fila ${config.label} indisponível: ${channelId}`);
    const previousMessageId = settings?.queue_alert_message_ids?.[config.channelKey];
    if (previousMessageId) {
      try {
        const previous = await channel.messages.fetch(previousMessageId);
        await previous.delete();
      } catch (err) {
        if (err?.code !== 10008) console.error(`[fila] não consegui apagar o aviso anterior ${config.label}:`, err);
      }
    }
    const sent = await channel.send({
      content: `<@&${roleId}> 🔔 **Fila ${config.label} ativa**\n${config.message}`,
      allowedMentions: { parse: [], roles: [roleId] },
    });
    const g = db.getGuild(guildId);
    g.settings.queue_alert_message_ids ??= {};
    g.settings.queue_alert_message_ids[config.channelKey] = sent.id;
    db.save();
    return true;
  } catch (err) {
    console.error(`[fila] não consegui avisar sobre a fila ${config.label} em ${guildId}:`, err);
    return false;
  }
}

function enterQueue(client, guildId, userId, mode = 'solo', joinedAt = Date.now()) {
  if (queuesPaused(guildId)) return { added: false, wasEmpty: false, paused: true };
  const result = elo.joinQueueAndCheckFirst(guildId, userId, mode, joinedAt);
  queueStatusPanel.refreshQueuePanel(client, guildId, mode).catch((err) =>
    console.error(`[fila] falha ao atualizar painel ${mode}:`, err),
  );
  if (result.wasEmpty) {
    announceQueueStarted(client, guildId, mode).catch((err) => {
      console.error(`[fila] falha inesperada ao avisar sobre a fila ${mode} em ${guildId}:`, err);
    });
  }
  return result;
}

async function nameOf(guild, id) {
  const m = await guild.members.fetch(id).catch(() => null);
  return m?.displayName ?? m?.user?.username ?? 'Jogador';
}
// nomes para os botoes da staff: jogadores, ou as guildas na guerra
const gangName = (id) => store.labelOf(id) ?? 'Guilda';
const namesOf = async (guild, match) =>
  isWar(match.mode)
    ? { a: gangName(match.aGang), b: gangName(match.bGang) }
    : { a: await nameOf(guild, match.aId), b: await nameOf(guild, match.bId) };

async function dm(client, userId, payload) {
  try {
    const user = await client.users.fetch(userId);
    return await user.send(payload);
  } catch {
    return null;
  }
}

async function refreshInviteMessages(client, match) {
  const participants = [
    { userId: match.aId, opponentId: match.bId, messageId: match.inviteMessageA },
    { userId: match.bId, opponentId: match.aId, messageId: match.inviteMessageB },
  ];
  for (const { userId, opponentId, messageId } of participants) {
    if (!messageId) continue;
    try {
      const user = await client.users.fetch(userId);
      const dmChannel = await user.createDM();
      const message = await dmChannel.messages.fetch(messageId);
      await message.edit({
        ...msg(foundPanel(match, match.guildId, opponentId, userId)),
        allowedMentions: noMentions,
      });
    } catch (err) {
      console.error(`[partida] não consegui atualizar o convite privado de ${userId} (${match.id}):`, err.message);
    }
  }
}

async function updateInviteMessages(client, match, outcome, actorId = null, penalty = 0) {
  const participants = [
    { userId: match.aId, opponentId: match.bId, messageId: match.inviteMessageA },
    { userId: match.bId, opponentId: match.aId, messageId: match.inviteMessageB },
  ];
  for (const { userId, opponentId, messageId } of participants) {
    if (!messageId) continue;
    try {
      const user = await client.users.fetch(userId);
      const dmChannel = await user.createDM();
      const message = await dmChannel.messages.fetch(messageId);
      const content =
        outcome === 'declined'
          ? inviteDmOutcomePanel(match, opponentId, userId === actorId ? 'declined' : 'opponent_declined', penalty)
          : inviteDmOutcomePanel(match, opponentId, outcome);
      await message.edit({ ...msg(content), allowedMentions: noMentions });
    } catch (err) {
      console.error(`[partida] não consegui atualizar o convite privado de ${userId} (${match.id}):`, err.message);
    }
  }
}

// Reescreve o painel da partida (ou reenvia, se a mensagem sumiu).
async function refreshPanel(guild, match) {
  const channel = await fetchChannel(guild, match.channelId);
  if (!channel) return null;
  const payload = {
    ...msg(matchPanel(match, await namesOf(guild, match), { allowDelete: match.status !== 'open' })),
    allowedMentions: noMentions,
  };
  if (match.panelMsgId) {
    const message = await channel.messages.fetch(match.panelMsgId).catch(() => null);
    if (message) {
      await message.edit(payload).catch((err) => console.error('[partida] editar painel:', err.message));
      return message;
    }
  }
  const sent = await channel.send(payload).catch(() => null);
  if (sent) elo.updateMatch(match.id, { panelMsgId: sent.id });
  return sent;
}

async function syncTicketResponderRole(guild, previousRoles, nextRoles, { canRespond = false } = {}) {
  const asIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];
  const previous = asIds(previousRoles);
  const next = asIds(nextRoles);
  const cfg = setup(guild.id);
  const protectedRoles = new Set([
    cfg.staffRoleId,
    cfg.rankManagerRoleId,
    ...cfg.ticketViewerRoleIds,
    ...cfg.ticketDeleteRoleIds,
    ...cfg.ticketResponderRoleIds,
  ].filter(Boolean));
  const result = { updated: 0, failed: [] };
  for (const match of elo.allOpenMatches().filter((entry) => entry.guildId === guild.id && entry.channelId)) {
    const channel = await fetchChannel(guild, match.channelId);
    if (!channel?.permissionOverwrites) continue;
    try {
      for (const roleId of previous) {
        if (!next.includes(roleId) && !protectedRoles.has(roleId) && channel.permissionOverwrites.cache.has(roleId)) {
          await channel.permissionOverwrites.delete(roleId, 'Cargo de atendimento de tickets substituído');
        }
      }
      for (const roleId of next) {
        await channel.permissionOverwrites.edit(roleId, canRespond
          ? {
              ViewChannel: true,
              SendMessages: true,
              ReadMessageHistory: true,
              AttachFiles: true,
              EmbedLinks: true,
            }
          : {
              ViewChannel: true,
              SendMessages: false,
              ReadMessageHistory: true,
              AttachFiles: false,
            });
      }
      result.updated += 1;
    } catch (err) {
      result.failed.push({ channelId: channel.id, error: err.rawError?.message ?? err.message });
    }
  }
  return result;
}

// representantes + jogadores escalados (nos modos de time)
function everyone(match) {
  if (match.mode === 'solo') return [match.aId, match.bId];
  const r = elo.roster(match.id);
  return [...new Set([match.aId, match.bId, ...r.a, ...r.b])];
}

function archiveUsers(match) {
  return [...new Set([...everyone(match), ...elo.matchChannelMembers(match.id)])];
}

// ---------- encerrar (arquivar, registrar, avisar) ----------

async function wrapUp(guild, match) {
  const cfg = setup(guild.id, match.mode);
  await refreshPanel(guild, match);

  // os jogadores perdem o canal: recebem o resultado no privado
  for (const id of everyone(match)) {
    await dm(guild.client, id, { ...msg(resultDmPanel(match)), allowedMentions: noMentions });
  }

  // arquiva: jogadores saem, staff e Rank Manager so leem, canal fica de registro
  const channel = await fetchChannel(guild, match.channelId);
  if (channel) {
    if (match.reminderMessageId) {
      try {
        const reminder = await channel.messages.fetch(match.reminderMessageId);
        if (reminder) await reminder.delete();
      } catch (err) {
        if (err?.code !== 10008) {
          console.error(`[partida] não consegui apagar o último lembrete (${match.id}):`, err.message);
        }
      }
    }
    if (match.reminderMessageId) elo.updateMatch(match.id, { reminderMessageId: null });
    const problems = await archiveChannel(channel, {
      userIds: archiveUsers(match),
      viewerRoleIds: [
        ...new Set(
          [cfg.staffRoleId, cfg.rankManagerRoleId, ...cfg.ticketViewerRoleIds, ...cfg.ticketDeleteRoleIds, ...cfg.ticketResponderRoleIds].filter(Boolean),
        ),
      ],
      name: `fim-${channel.name}`,
      categoryId: cfg.archiveId,
      reason: `Partida ${match.id} encerrada`,
    });
    if (problems.length) console.error('[partida] arquivamento incompleto:', problems);
  }

  // Glad: canal do vencedor (resumo para os jornalistas) ou fecha o pedido se foi anulada
  if (isWar(match.mode)) {
    await require('./gladService').afterResult(guild, match).catch((err) => console.error('[glad] pos-resultado:', err));
  }
}

// ---------- transicoes ----------

async function finalize(guild, match, {
  winnerId,
  loserId,
  scoreWinner = null,
  scoreLoser = null,
  decidedBy = null,
  awardedReporterId = null,
}) {
  let result;
  try {
    result =
      match.mode === 'solo'
        ? elo.applyResult({
            guildId: guild.id,
            winnerId,
            loserId,
            scoreWinner,
            scoreLoser,
            matchId: match.id,
            decidedBy,
          })
        : elo.applyTeamResult({
            matchId: match.id,
            winnerSide: winnerId === match.aId ? 'a' : 'b',
            scoreWinner,
            scoreLoser,
            decidedBy,
          });
  } catch (err) {
    if (err.message === 'ALREADY_CLOSED') return null; // clique duplo / prazo vencendo ao mesmo tempo
    throw err;
  }
  if (awardedReporterId) elo.updateMatch(match.id, { awardedReporterId });
  const fresh = elo.getMatch(match.id);
  if (['solo', 'duo'].includes(fresh.mode)) {
    try {
      await require('./competitiveHeadlineService').onCompetitiveWin(guild, fresh);
    } catch (err) {
      console.error(`[manchete] falha ao verificar o marco de vitórias da partida ${fresh.id}:`, err);
    }
  }
  await wrapUp(guild, fresh);
  return { match: fresh, result };
}

async function annul(guild, match, reason, byStaffId = null) {
  const fresh = elo.annulMatch(match.id, reason, byStaffId);
  if (!fresh) return null;
  await wrapUp(guild, fresh);
  return fresh;
}

const sideOf = (match, userId) => (match.aId === userId ? 'a' : match.bId === userId ? 'b' : null);

// Cada transicao le o estado ATUAL do banco logo no inicio (sem await no meio): se dois
// jogadores clicam ao mesmo tempo, o segundo ja enxerga o que o primeiro gravou.
const current = (match, phases) => {
  const m = elo.getMatch(match.id);
  return m && m.status === 'open' && (!phases || phases.includes(m.phase)) ? m : null;
};

async function confirmReady(guild, match, userId) {
  match = current(match, ['ready']);
  if (!match) return null;
  const side = sideOf(match, userId);
  const cfg = elo.getConfig(guild.id);
  const patch = { [`${side}Ready`]: true };
  const bothReady = side === 'a' ? match.bReady : match.aReady;
  if (bothReady) {
    if (match.mode === 'solo') {
      patch.phase = 'playing';
      patch.deadlineAt = Date.now() + REPORT_CONFIRMATION_MS;
    } else {
      patch.phase = 'roster';
      patch.deadlineAt = Date.now() + cfg.prazo_resposta * MIN;
    }
  }
  const fresh = elo.updateMatch(match.id, patch);
  await refreshPanel(guild, fresh);
  return fresh;
}

async function respondInvite(guild, match, userId, accepted) {
  if (!['solo', 'duo'].includes(match.mode)) return { outcome: 'unsupported' };
  const cfg = elo.getConfig(guild.id);
  const response = elo.respondMatchInvite(
    match.id,
    userId,
    accepted,
    Date.now() + cfg.prazo_resposta * MIN,
  );
  if (response.outcome === 'stale' || response.outcome === 'unauthorized' || response.outcome === 'already_responded') {
    return response;
  }
  if (response.outcome === 'refusal_limit') {
    return response;
  }

  if (response.outcome === 'declined') {
    await wrapUp(guild, response.match);
    const otherId = userId === response.match.aId ? response.match.bId : response.match.aId;
    if (!queuesPaused(guild.id) && !elo.openMatchesOf(guild.id, otherId, response.match.mode).length && !elo.queueEntry(guild.id, otherId)) {
      elo.joinQueue(guild.id, otherId, response.match.mode);
    }
    await updateInviteMessages(guild.client, response.match, 'declined', userId, response.penalty);
    if (!queuesPaused(guild.id)) await tryMatch(guild.client, guild.id, response.match.mode);
    return response;
  }

  await refreshPanel(guild, response.match);
  await refreshInviteMessages(guild.client, response.match);
  return response;
}

// O representante informa os jogadores do time. Quando os dois lados informaram, a partida e liberada.
// Devolve { outcome: 'stale' | 'error', code, userId } ou { outcome: 'saved' | 'started', match }.
async function submitRoster(guild, match, userId, playerIds) {
  match = current(match, ['roster']);
  if (!match) return { outcome: 'stale' };
  const side = sideOf(match, userId);
  const saved = elo.setRoster(match.id, side, playerIds);
  if (saved.error === 'STALE') return { outcome: 'stale' };
  if (saved.error) return { outcome: 'error', code: saved.error, userId: saved.userId };

  const both = saved.roster.a.length > 0 && saved.roster.b.length > 0;
  let fresh = elo.getMatch(match.id);
  if (both) {
    const cfg = elo.getConfig(guild.id);
    fresh = elo.updateMatch(match.id, { phase: 'playing', deadlineAt: Date.now() + REPORT_CONFIRMATION_MS });
    // os jogadores escalados passam a ver o canal (os representantes ja viam)
    const channel = await fetchChannel(guild, fresh.channelId);
    if (channel) {
      const perms = {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        AttachFiles: true,
        EmbedLinks: true,
      };
      for (const id of [...saved.roster.a, ...saved.roster.b].filter((u) => u !== fresh.aId && u !== fresh.bId)) {
        await channel.permissionOverwrites
          .edit(id, perms, { reason: `Escalado na partida ${fresh.id}` })
          .catch((err) => console.error('[partida] liberar jogador:', err.message));
      }
    }
  }
  await refreshPanel(guild, fresh);
  return { outcome: both ? 'started' : 'saved', match: fresh };
}

// Registra o placar de um lado. self = pontos de quem reporta; opp = pontos do adversario.
async function submitReport(guild, match, userId, self, opp) {
  match = current(match, ['playing', 'reporting']);
  if (!match) return { outcome: 'stale' };
  const side = sideOf(match, userId);
  const other = side === 'a' ? 'b' : 'a';
  const cfg = elo.getConfig(guild.id);
  const patch = { [`${side}RepSelf`]: self, [`${side}RepOpp`]: opp };

  const otherReported = (other === 'a' ? match.aRepSelf : match.bRepSelf) != null;
  if (!otherReported) {
    // O prazo serve apenas para lembretes; a partida continua aberta até o outro lado reportar.
    if (match.phase === 'playing') {
      patch.phase = 'reporting';
      patch.deadlineAt = Date.now() + REPORT_CONFIRMATION_MS;
    }
    const fresh = elo.updateMatch(match.id, patch);
    await refreshPanel(guild, fresh);
    return { outcome: 'waiting', match: fresh };
  }

  const fresh = elo.updateMatch(match.id, patch);
  const mine = { self, opp };
  const theirs = other === 'a' ? { self: fresh.aRepSelf, opp: fresh.aRepOpp } : { self: fresh.bRepSelf, opp: fresh.bRepOpp };
  const agree = mine.self === theirs.opp && mine.opp === theirs.self;

  if (agree) {
    const winnerId = self > opp ? userId : other === 'a' ? fresh.aId : fresh.bId;
    const loserId = winnerId === fresh.aId ? fresh.bId : fresh.aId;
    const scoreWinner = Math.max(self, opp);
    const scoreLoser = Math.min(self, opp);
    const done = await finalize(guild, fresh, { winnerId, loserId, scoreWinner, scoreLoser });
    return { outcome: 'confirmed', match: done?.match ?? fresh, result: done?.result };
  }

  // divergencia: clipes + staff
  const disputed = elo.updateMatch(match.id, {
    phase: 'dispute',
    disputeAt: Date.now(),
    deadlineAt: Date.now() + cfg.prazo_clipe * MIN,
  });
  await refreshPanel(guild, disputed);
  await notifyDispute(guild, disputed, 'abriu uma disputa: os placares divergem.');
  return { outcome: 'dispute', match: disputed };
}

async function notifyDispute(guild, match, what) {
  const cfg = setup(guild.id);
  const target = (await fetchChannel(guild, cfg.staffChannelId)) ?? (await fetchChannel(guild, match.channelId));
  if (!target) return;
  const roleIds = [...new Set([cfg.staffRoleId, cfg.rankManagerRoleId].filter(Boolean))];
  const ping = roleIds.map((id) => `<@&${id}>`).join(' ');
  await target
    .send({
      content: `${ping ? `${ping} ` : ''}⚠️ A partida <#${match.channelId}> (<@${match.aId}> vs <@${match.bId}>) ${what}`,
      allowedMentions: roleIds.length ? { roles: roleIds } : noMentions,
    })
    .catch(() => {});
}

async function submitClip(guild, match, userId, url) {
  match = current(match, ['dispute']);
  if (!match) return null;
  const side = sideOf(match, userId);
  const fresh = elo.updateMatch(match.id, { [`${side}Clip`]: url });
  await refreshPanel(guild, fresh);
  return fresh;
}

async function staffDecide(guild, match, staffId, winnerSide) {
  match = current(match);
  if (!match) return null;
  if (winnerSide !== 'a' && winnerSide !== 'b') return null;
  if (match.mode !== 'solo' && !isWar(match.mode)) {
    const roster = elo.roster(match.id);
    if (
      roster.a.length !== modeInfo(match.mode).size ||
      roster.b.length !== modeInfo(match.mode).size
    ) return null;
  }
  const winnerId = winnerSide === 'a' ? match.aId : match.bId;
  const loserId = winnerSide === 'a' ? match.bId : match.aId;
  return finalize(guild, match, { winnerId, loserId, decidedBy: staffId });
}

const staffAnnul = (guild, match, staffId) =>
  annul(guild, match, `anulada pela staff (<@${staffId}>)`, staffId);

async function staffRematch(guild, match, staffId) {
  const active = current(match);
  if (!active) return null;
  const closed = await annul(
    guild,
    active,
    `refeita pela staff (<@${staffId}>); histórico mantido sem alteração de Elo`,
    staffId,
  );
  if (!closed) return null;

  const participantIds = everyone(closed);
  const members = await Promise.all(participantIds.map((id) => guild.members.fetch(id).catch(() => null)));
  const missingId = participantIds.find((_, index) => !members[index]);
  if (missingId) throw new Error(`REMATCH_MEMBER_MISSING:${missingId}`);

  const cfg = setup(guild.id, closed.mode);
  const eloCfg = elo.getConfig(guild.id);
  const phase = elo.staffRematchPhase(closed, active.phase);
  const timeout =
    phase === 'ready' || phase === 'roster'
      ? eloCfg.prazo_resposta
      : phase === 'playing' || phase === 'reporting'
        ? REPORT_CONFIRMATION_MS / MIN
        : isWar(closed.mode)
          ? eloCfg.prazo_glad
          : null;
  let rematch = elo.createStaffRematch(closed, timeout == null ? null : Date.now() + timeout * MIN, active.phase);
  const view = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.EmbedLinks,
  ];
  const names = await Promise.all([nameOf(guild, closed.aId), nameOf(guild, closed.bId)]);
  const name = isWar(closed.mode)
    ? `refeita-${modeInfo(closed.mode).label}-${slug(gangName(closed.aGang), 10)}-vs-${slug(gangName(closed.bGang), 10)}`
    : `refeita-${modeInfo(closed.mode).label}-${slug(names[0], 10)}-vs-${slug(names[1], 10)}`;
  let channel;
  try {
    channel = await guild.channels.create({
      name,
      type: ChannelType.GuildText,
      parent: cfg.categoryId,
      topic: `Partida refeita ${modeInfo(closed.mode).label} ${rematch.id} · origem ${closed.id}`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, type: 0, deny: [PermissionFlagsBits.ViewChannel] },
        ...participantIds.map((id) => ({ id, type: 1, allow: view })),
        ...[...new Set([cfg.staffRoleId, cfg.rankManagerRoleId, ...cfg.ticketResponderRoleIds].filter(Boolean))].map((id) => ({ id, type: 0, allow: view })),
        ...[...new Set([...cfg.ticketViewerRoleIds, ...cfg.ticketDeleteRoleIds])]
          .filter((id) => ![cfg.staffRoleId, cfg.rankManagerRoleId, ...cfg.ticketResponderRoleIds].includes(id))
          .map((id) => ({
            id,
            type: 0,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
            deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles],
          })),
        {
          id: guild.members.me.id,
          type: 1,
          allow: [...view, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles],
        },
      ],
    });
  } catch (error) {
    elo.deleteOpenMatch(rematch.id);
    throw new Error(`REMATCH_CHANNEL_CREATE_FAILED:${error.message}`);
  }

  try {
    rematch = elo.updateMatch(rematch.id, { channelId: channel.id });
    const sent = await channel.send({
      ...msg([
        text(participantIds.map((id) => `<@${id}>`).join(' ')),
        matchPanel(rematch, await namesOf(guild, rematch)),
      ]),
      allowedMentions: { users: participantIds },
    });
    rematch = elo.updateMatch(rematch.id, { panelMsgId: sent.id });
  } catch (error) {
    await channel.delete('Falha ao publicar o painel da partida refeita').catch((deleteError) =>
      console.error('[partida] não consegui limpar o canal de rematch:', deleteError),
    );
    elo.deleteOpenMatch(rematch.id);
    throw new Error(`REMATCH_CHANNEL_SEND_FAILED:${error.message}`);
  }

  for (const id of participantIds) {
    await dm(guild.client, id, {
      ...msg(
        panel({
          title: '⚔️ A staff refez sua partida',
          description: `A nova partida já pode ser jogada em <#${channel.id}>. O registro anterior, ${closed.id}, foi mantido como anulado.`,
          color: COLORS.success,
          buttons: [btn({ label: 'Abrir a nova partida', emoji: '🥊', url: `https://discord.com/channels/${guild.id}/${channel.id}` })],
        }),
      ),
      allowedMentions: noMentions,
    });
  }
  return { closed, match: rematch };
}

// ---------- prazos vencidos ----------

async function expire(guild, match) {
  // so age se o prazo continua vencido (um jogador pode ter agido agora ha pouco)
  match = current(match);
  if (!match || !match.deadlineAt || match.deadlineAt > Date.now()) return null;
  const cfg = elo.getConfig(guild.id);

  switch (match.phase) {
    case 'ready': {
      const fresh = elo.updateMatch(match.id, { deadlineAt: null });
      await refreshPanel(guild, fresh);
      return fresh;
    }
    case 'invited': {
      const fresh = elo.updateMatch(match.id, { deadlineAt: null });
      await refreshPanel(guild, fresh);
      await refreshInviteMessages(guild.client, fresh);
      return fresh;
    }
    case 'roster': {
      const fresh = elo.updateMatch(match.id, { deadlineAt: null });
      await refreshPanel(guild, fresh);
      return fresh;
    }
    case 'playing':
    case 'reporting':
      return remindMissingReports(guild, match);
    case 'dispute': {
      const fresh = elo.updateMatch(match.id, { phase: 'staff', deadlineAt: null });
      await refreshPanel(guild, fresh);
      await notifyDispute(guild, fresh, 'terminou o prazo dos clipes e aguarda a decisão da staff.');
      return fresh;
    }
    default:
      return null;
  }
}

async function remindMissingReports(guild, match) {
  const missing = [
    match.aRepSelf == null ? match.aId : null,
    match.bRepSelf == null ? match.bId : null,
  ].filter(Boolean);
  if (!missing.length) return null;

  const fresh = elo.updateMatch(match.id, { deadlineAt: Date.now() + REPORT_CONFIRMATION_MS });
  await refreshPanel(guild, fresh);
  const channel = await fetchChannel(guild, match.channelId);
  if (!channel?.send) {
    console.error(`[partida] não consegui enviar lembrete de reporte: canal ${match.channelId} indisponível (${match.id}).`);
    return fresh;
  }
  const missingMentions = missing.map((id) => `<@${id}>`).join(' e ');
  const sent = await channel.send({
    ...msg(panel({
      title: '⏰ Falta reportar o resultado',
      description: `${missingMentions}, ainda falta seu reporte para confirmar o resultado desta partida. Ela continuará aberta; um novo lembrete será enviado em 5 minutos.`,
      color: COLORS.warning,
    })),
    allowedMentions: { parse: [], users: missing },
  }).catch((err) => {
    console.error(`[partida] não consegui enviar lembrete de reporte (${match.id}):`, err.message);
    return null;
  });
  if (!sent) return fresh;

  if (match.reminderMessageId) {
    try {
      const previous = await channel.messages.fetch(match.reminderMessageId);
      if (previous) await previous.delete();
    } catch (err) {
      if (err?.code !== 10008) {
        console.error(`[partida] não consegui apagar o lembrete anterior (${match.id}):`, err.message);
      }
    }
  }
  elo.updateMatch(match.id, { reminderMessageId: sent.id });
  return fresh;
}

// ---------- pareamento ----------

let lastSetupWarn = new Map();
const warnOnce = (guildId, text, reason = 'general') => {
  const key = `${guildId}:${reason}`;
  const prev = lastSetupWarn.get(key);
  if (prev && Date.now() - prev < 10 * MIN) return;
  lastSetupWarn.set(key, Date.now());
  console.error(`[partida] ${guildId}: ${text}`);
};

async function createMatch(guild, a, b, mode = 'solo') {
  const cfg = setup(guild.id, mode);
  const eloCfg = elo.getConfig(guild.id);

  let match;
  try {
    match = elo.createMatchFromQueue({
      guildId: guild.id,
      mode,
      aId: a.userId,
      bId: b.userId,
      deadlineAt: ['solo', 'duo'].includes(mode)
        ? null
        : Date.now() + eloCfg.prazo_resposta * MIN,
      aGang: a.gangId ?? null,
      bGang: b.gangId ?? null,
      phase: ['solo', 'duo'].includes(mode) ? 'invited' : 'ready',
    });
  } catch (err) {
    if (err.message === 'QUEUE_CHANGED') return false; // alguem saiu da fila agora
    throw err;
  }
  const back = { [a.userId]: a.joinedAt, [b.userId]: b.joinedAt };

  const [ma, mb] = await Promise.all([
    guild.members.fetch(a.userId).catch(() => null),
    guild.members.fetch(b.userId).catch(() => null),
  ]);
  if (!ma || !mb) {
    const missingIds = [!ma && a.userId, !mb && b.userId].filter(Boolean);
    warnOnce(guild.id, `não encontrei na guilda o(s) membro(s) ${missingIds.join(', ')}; removi da fila quem não está no servidor.`, `missing-member-${mode}`);
    // quem saiu do servidor nao volta para a fila
    elo.undoMatch(match, back);
    for (const [member, id] of [[ma, a.userId], [mb, b.userId]]) if (!member) elo.leaveQueue(guild.id, id);
    return false;
  }

  const view = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.EmbedLinks,
  ];
  const staffRoleIds = await validRoleIds(guild, [cfg.staffRoleId, cfg.rankManagerRoleId, ...cfg.ticketResponderRoleIds]);
  const viewerRoleIds = await validRoleIds(guild, [...cfg.ticketViewerRoleIds, ...cfg.ticketDeleteRoleIds]);
  const permissionOverwrites = [
    { id: guild.roles.everyone.id, type: 0, deny: [PermissionFlagsBits.ViewChannel] },
    { id: a.userId, type: 1, allow: view },
    { id: b.userId, type: 1, allow: view },
    ...staffRoleIds.map((id) => ({ id, type: 0, allow: view })),
    ...viewerRoleIds
      .filter((id) => !staffRoleIds.includes(id))
      .map((id) => ({
        id,
        type: 0,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
        deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles],
      })),
    {
      id: guild.members.me.id,
      type: 1,
      allow: [...view, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles],
    },
  ];
  let channel;
  try {
    channel = await guild.channels.create({
      name: isWar(mode)
        ? `guerra-${modeInfo(mode).size}v${modeInfo(mode).size}-${slug(gangName(a.gangId), 10)}-vs-${slug(gangName(b.gangId), 10)}`
        : `${modeInfo(mode).label}-${slug(ma.user?.username ?? a.userId, 12)}-vs-${slug(mb.user?.username ?? b.userId, 12)}`,
      type: ChannelType.GuildText,
      parent: cfg.categoryId,
      topic: isWar(mode)
        ? `Partida ${modeInfo(mode).label} ${match.id} · ${gangName(a.gangId)} (<@${a.userId}>) vs ${gangName(b.gangId)} (<@${b.userId}>)`
        : `Partida ${modeInfo(mode).label} ${match.id} · <@${a.userId}> vs <@${b.userId}>`,
      permissionOverwrites,
    });
  } catch (err) {
    const canRetryWithMinimalOverwrites = /cached|resolved|user or role|overwrite|target/i.test(`${err.message} ${err.rawError?.message ?? ''}`);
    if (canRetryWithMinimalOverwrites) {
      try {
        channel = await guild.channels.create({
          name: isWar(mode)
            ? `guerra-${modeInfo(mode).size}v${modeInfo(mode).size}-${slug(gangName(a.gangId), 10)}-vs-${slug(gangName(b.gangId), 10)}`
            : `${modeInfo(mode).label}-${slug(ma.user?.username ?? a.userId, 12)}-vs-${slug(mb.user?.username ?? b.userId, 12)}`,
          type: ChannelType.GuildText,
          parent: cfg.categoryId,
          topic: `Partida ${modeInfo(mode).label} ${match.id} · <@${a.userId}> vs <@${b.userId}>`,
          permissionOverwrites: [
            { id: guild.roles.everyone.id, type: 0, deny: [PermissionFlagsBits.ViewChannel] },
            { id: a.userId, type: 1, allow: view },
            { id: b.userId, type: 1, allow: view },
            { id: guild.members.me.id, type: 1, allow: [...view, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles] },
          ],
        });
      } catch (retryErr) {
        err = retryErr;
      }
    }
    if (!channel) {
      elo.undoMatch(match, back);
      warnOnce(
        guild.id,
        `não consegui criar o canal da partida (${mode}; overwrites=${permissionOverwrites.map(({ id, type }) => `${id}:${type}`).join(',')}): ${err.rawError?.message ?? err.message}`,
        `create-channel-${mode}`,
      );
      return false;
    }
  }

  try {
    match = elo.updateMatch(match.id, { channelId: channel.id });
    const sent = await channel.send({
      ...msg([text(`<@${a.userId}> <@${b.userId}>`), matchPanel(match, await namesOf(guild, match))]),
      allowedMentions: { users: [a.userId, b.userId] },
    });
    match = elo.updateMatch(match.id, { panelMsgId: sent.id });
  } catch (err) {
    elo.undoMatch(match, back);
    await channel.delete('Falha ao publicar o painel da partida').catch((deleteErr) => {
      console.error(`[partida] não consegui remover o canal incompleto ${channel.id}:`, deleteErr.message);
    });
    warnOnce(guild.id, `nao consegui publicar o painel da partida: ${err.rawError?.message ?? err.message}`);
    return false;
  }

  if (match.phase === 'invited') {
    const [inviteA, inviteB] = await Promise.all([
      dm(guild.client, a.userId, {
        ...msg(foundPanel(match, guild.id, b.userId, a.userId)),
        allowedMentions: noMentions,
      }),
      dm(guild.client, b.userId, {
        ...msg(foundPanel(match, guild.id, a.userId, b.userId)),
        allowedMentions: noMentions,
      }),
    ]);
    match = elo.updateMatch(match.id, {
      inviteMessageA: inviteA?.id ?? null,
      inviteMessageB: inviteB?.id ?? null,
    });
    if (!inviteA || !inviteB) {
      console.error(`[partida] não consegui enviar todos os convites privados da partida ${match.id}; os botões também estão no canal.`);
    }
  } else {
    await dm(guild.client, a.userId, { ...msg(foundPanel(match, guild.id, b.userId, a.userId)), allowedMentions: noMentions });
    await dm(guild.client, b.userId, { ...msg(foundPanel(match, guild.id, a.userId, b.userId)), allowedMentions: noMentions });
  }
  return true;
}

let matching = new Set();

// Tenta formar partidas com quem esta na fila deste servidor. Devolve quantas criou.
async function tryMatch(client, guildId, mode = 'solo') {
  if (queuesPaused(guildId)) return 0;
  const key = `${guildId}:${mode}`;
  if (matching.has(key)) return 0;
  matching.add(key);
  try {
    const cfg = setup(guildId, mode);
    if (!cfg.ready) {
      warnOnce(guildId, `pareamento ${mode} pausado: configure a categoria PvP e o cargo staff.`, `setup-${mode}`);
      return 0;
    }
    let guild;
    try {
      guild = await client.guilds.fetch(guildId);
    } catch (err) {
      warnOnce(guildId, `não consegui buscar o servidor para parear ${mode}: ${err.message}`, `guild-fetch-${mode}`);
      return 0;
    }
    if (!guild) {
      warnOnce(guildId, `servidor indisponível para parear ${mode}.`, `guild-missing-${mode}`);
      return 0;
    }

    const table = elo.getTable(guildId, mode);
    const entries = [];
    const queued = elo.queueEntries(guildId, mode);
    for (const e of queued) {
      if (isWar(mode)) {
        // guerra: entra a gangue (ou divisao) que o representante escolheu, pelo Elo dela
        const gang = (e.entityId && store.getGang(e.entityId)) || store.gangOfUser(guildId, e.userId);
        if (!gang || gang.status !== 'approved' || !elo.canRepresent(gang, e.userId)) {
          elo.leaveQueue(guildId, e.userId);
          continue;
        }
        if (elo.openWarOfGang(guildId, gang.id)) continue; // ja esta numa guerra: espera
        const rating = elo.createGangRating(guildId, gang.id);
        entries.push({ ...e, gangId: gang.id, group: store.rootId(gang), elo: rating.elo, rank: rankIndex(table, rating.elo) });
        continue;
      }
      const p = elo.getPlayer(guildId, e.userId, mode);
      if (!p) {
        elo.leaveQueue(guildId, e.userId);
        continue;
      }
      entries.push({ ...e, elo: p.elo, rank: rankIndex(table, p.elo) });
    }
    if (queued.length >= 2 && entries.length < 2) {
      warnOnce(
        guildId,
        `fila ${mode} contém ${queued.length} entrada(s), mas somente ${entries.length} jogador(es) válido(s) têm perfil nesse modo.`,
        `invalid-queue-${mode}`,
      );
    }

    let made = 0;
    const previousPairs = new Set(
      elo.confirmedOpponentPairs(guildId, mode).map(({ aId, bId }) => opponentPairKey(aId, bId)),
    );
    const now = Date.now();
    const recentPairs = new Map();
    for (const { aId, bId, createdAt } of elo.recentOpponentPairs(guildId, mode, now - REMATCH_COOLDOWN_MS)) {
      const key = opponentPairKey(aId, bId);
      recentPairs.set(key, Math.max(recentPairs.get(key) ?? 0, createdAt + REMATCH_COOLDOWN_MS));
    }
    const pairs = pickPairs(entries, now, previousPairs, recentPairs);
    if (entries.length >= 2 && !pairs.length) {
      const waiters = entries.map((entry) => `rank=${entry.rank}, espera=${Math.floor((now - entry.joinedAt) / 1000)}s`).join('; ');
      warnOnce(
        guildId,
        `nenhum par elegível no modo ${mode}; fila válida=${entries.length}; cooldowns recentes=${recentPairs.size}; ${waiters}`,
        `no-pair-${mode}`,
      );
    }
    for (const [a, b] of pairs) {
      if (queuesPaused(guildId)) break;
      if (await createMatch(guild, a, b, mode)) made += 1;
    }
    await queueStatusPanel.refreshQueuePanel(client, guildId, mode).catch((err) =>
      console.error(`[fila] falha ao atualizar painel ${mode}:`, err),
    );
    return made;
  } finally {
    matching.delete(key);
  }
}

// Uma rodada do relogio: prazos vencidos + pareamento.
async function tick(client) {
  for (const match of elo.dueMatches()) {
    try {
      const guild = await client.guilds.fetch(match.guildId).catch(() => null);
      if (guild) await expire(guild, match);
      else elo.annulMatch(match.id, 'servidor indisponível');
    } catch (err) {
      console.error('[partida] prazo:', err);
    }
  }
  for (const mode of QUEUE_MODES) {
    for (const guildId of elo.guildsWithQueue(mode)) {
      try {
        await tryMatch(client, guildId, mode);
      } catch (err) {
        console.error('[partida] pareamento:', err);
      }
    }
  }
}

module.exports = {
  WINDOW_BASE,
  queueWindow,
  queueRange,
  pickPairs,
  setup,
  refreshPanel,
  syncTicketResponderRole,
  confirmReady,
  respondInvite,
  submitRoster,
  submitReport,
  submitClip,
  staffDecide,
  staffAnnul,
  staffRematch,
  expire,
  tryMatch,
  tick,
  sideOf,
  REPORT_CONFIRMATION_MS,
  opponentPairKey,
  REMATCH_COOLDOWN_MS,
  enterQueue,
  queuesPaused,
  setQueuesPaused,
  announceQueueStarted,
  refreshQueuePanel: queueStatusPanel.refreshQueuePanel,
};
