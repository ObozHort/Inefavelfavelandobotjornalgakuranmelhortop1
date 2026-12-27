const crypto = require('crypto');
const { AttachmentBuilder, ButtonStyle, ChannelType, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { createCanvas } = require('@napi-rs/canvas');
const { loadDiscordImage } = require('./discordImages');
const eventStore = require('../eventStore');
const { panel, btn, text, msg } = require('./ui');
const { eventPanel } = require('./eventPanels');
const { successEmbed, errorEmbed } = require('./embeds');
const { slug } = require('./archive');
const db = require('../db');

const REGISTRATION_TIME_MS = 3 * 60_000;
const noMentions = { parse: [] };
const activeCollectors = new Map();
const avatarCache = new Map();
const roleIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];

async function existingRoleIds(guild, ids) {
  const found = [];
  for (const id of roleIds(ids)) {
    if (guild.roles?.cache?.has(id)) {
      found.push(id);
    } else if (guild.roles?.fetch) {
      if (await guild.roles.fetch(id).catch(() => null)) found.push(id);
    } else if (!guild.roles?.cache) {
      found.push(id);
    }
  }
  return found;
}

async function fetchChannelOrNull(guild, channelId) {
  if (!channelId) return null;
  try {
    return await guild.channels.fetch(channelId);
  } catch (err) {
    if (err?.code === 10003 || err?.status === 404) return null;
    throw err;
  }
}

function shuffled(values) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function findFreshPairs(userIds, played, maxSearchNodes = 30_000) {
  let visited = 0;
  const impossible = new Set();
  const search = (remaining) => {
    if (!remaining.length) return [];
    if (visited++ >= maxSearchNodes) return null;
    const key = [...remaining].sort().join(',');
    if (impossible.has(key)) return null;

    let playerA = null;
    let choices = null;
    for (const candidate of remaining) {
      const opponents = remaining.filter((other) => other !== candidate && !played.has([candidate, other].sort().join(':')));
      if (!opponents.length) {
        impossible.add(key);
        return null;
      }
      if (!choices || opponents.length < choices.length) {
        playerA = candidate;
        choices = opponents;
      }
    }

    for (const playerB of shuffled(choices)) {
      const rest = remaining.filter((userId) => userId !== playerA && userId !== playerB);
      const next = search(rest);
      if (next) return [{ playerA, playerB }, ...next];
    }
    impossible.add(key);
    return null;
  };
  return search(userIds);
}

function pairPlayers(eventId, players, additionalPlayedPairs = []) {
  const pairKey = (a, b) => [a, b].sort().join(':');
  const played = new Set([
    ...eventStore.playedPairs(eventId),
    ...additionalPlayedPairs,
  ].map(([a, b]) => pairKey(a, b)));
  const ids = players.map((player) => player.id ?? player.userId);
  const byes = new Map(players.map((player) => [player.id ?? player.userId, player.byes]));
  const byeCandidates = ids.length % 2
    ? shuffled(ids.filter((id) => (byes.get(id) ?? 0) === Math.min(...ids.map((userId) => byes.get(userId) ?? 0))))
    : [null];

  if (ids.length <= 16) {
    for (const bye of byeCandidates) {
      const remaining = bye ? ids.filter((id) => id !== bye) : ids;
      const freshPairs = findFreshPairs(remaining, played);
      if (freshPairs) {
        return [
          ...(bye ? [{ id: crypto.randomUUID(), playerA: bye, playerB: null }] : []),
          ...freshPairs.map(({ playerA, playerB }) => ({
            id: crypto.randomUUID(),
            playerA,
            playerB,
          })),
        ];
      }
    }
  }

  const bye = byeCandidates[0];
  const byePairing = bye ? [{ id: crypto.randomUUID(), playerA: bye, playerB: null }] : [];
  const remaining = shuffled(bye ? ids.filter((id) => id !== bye) : ids);
  let bestPairings = null;
  let fewestRematches = Infinity;
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const available = shuffled(remaining);
    const roundPairings = [];
    let rematches = 0;
    while (available.length) {
      const [playerA] = available.splice(Math.floor(Math.random() * available.length), 1);
      const freshOpponents = available.filter((playerB) => !played.has(pairKey(playerA, playerB)));
      const choices = freshOpponents.length ? freshOpponents : available;
      const opponent = choices[Math.floor(Math.random() * choices.length)];
      if (!freshOpponents.length) rematches += 1;
      available.splice(available.indexOf(opponent), 1);
      roundPairings.push({ id: crypto.randomUUID(), playerA, playerB: opponent });
    }
    if (rematches < fewestRematches) {
      bestPairings = roundPairings;
      fewestRematches = rematches;
      if (rematches === 0) break;
    }
  }

  return [...byePairing, ...(bestPairings ?? [])];
}

async function panelPayload(event, guild) {
  const participants = eventStore.competitors(event.id);
  const isPlayoff = ['playoff', 'playoff_manual'].includes(event.status);
  const matches = ['active', 'playoff', 'playoff_manual'].includes(event.status)
    ? eventStore.matchesForRound(event.id, event.round, isPlayoff)
    : [];
  const manualCandidates = event.status === 'playoff_manual' ? playoffCandidates(event) : [];
  const eventWithDraft = {
    ...event,
    draftCount: eventStore.rosterDraft(event.id).length,
  };
  const files = [];
  if (guild) {
    const image = await renderEventImage(guild, event, participants);
    files.push(new AttachmentBuilder(image, { name: 'evento-placar.png' }));
  }
  const container = eventPanel(
    eventWithDraft,
    participants,
    matches,
    eventStore.tickets(event.id),
    files.length ? 'attachment://evento-placar.png' : undefined,
    manualCandidates,
  );
  return msg(container, { allowedMentions: noMentions, files, attachments: [] });
}

async function renderEventImage(guild, event, competitors) {
  const entries = competitors.flatMap((competitor) =>
    (competitor.members ?? []).map((member) => ({
      ...member,
      points: competitor.points,
      teamName: event.mode === 'teams' ? competitor.nickname : null,
    })),
  );
  const rows = entries.slice(0, 60);
  const width = 1100;
  const rowHeight = 112;
  const height = 150 + Math.max(rows.length, 1) * rowHeight + (entries.length > rows.length ? 45 : 0);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const background = ctx.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, '#111827');
  background.addColorStop(1, '#1e293b');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 42px sans-serif';
  ctx.fillText('PLACAR DO EVENTO', 42, 62);
  ctx.fillStyle = '#a5b4fc';
  ctx.font = '24px sans-serif';
  ctx.fillText(`${event.mode === 'teams' ? 'Equipes' : 'Solo'} · meta ${event.maxPoints} pontos · ${event.prize}`, 44, 104, width - 80);

  const avatarIds = [...new Set(rows.map((entry) => entry.userId))];
  const avatars = new Map();
  await Promise.all(avatarIds.map(async (userId) => {
    const member = guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch((error) => {
      if (error?.code !== 10007 && error?.status !== 404) {
        console.error(`[evento] não consegui carregar o participante ${userId} para o placar:`, error);
      }
      return null;
    });
    if (!member) return;
    try {
      const avatarUrl = member.displayAvatarURL({ extension: 'png', size: 96 });
      if (!avatarCache.has(avatarUrl)) {
        const avatarPromise = loadDiscordImage(avatarUrl).catch((error) => {
          avatarCache.delete(avatarUrl);
          throw error;
        });
        avatarCache.set(avatarUrl, avatarPromise);
        if (avatarCache.size > 500) avatarCache.delete(avatarCache.keys().next().value);
      }
      avatars.set(userId, await avatarCache.get(avatarUrl));
    } catch (error) {
      console.error(`[evento] não consegui carregar o avatar ${userId} para o placar:`, error);
    }
  }));

  rows.forEach((entry, index) => {
    const y = 132 + index * rowHeight;
    ctx.fillStyle = index % 2 ? '#202c41' : '#263449';
    ctx.beginPath();
    ctx.roundRect(32, y, width - 64, rowHeight - 12, 16);
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(`#${index + 1}`, 52, y + 44);
    const avatar = avatars.get(entry.userId);
    if (avatar) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(160, y + 45, 24, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(avatar, 136, y + 21, 48, 48);
      ctx.restore();
    } else {
      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.arc(160, y + 45, 24, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 25px sans-serif';
    ctx.fillText(entry.nickname.slice(0, 48), 220, y + 38, 570);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '21px sans-serif';
    ctx.fillText(
      `${entry.wins ?? 0} Wins  ·  ${entry.losses ?? 0} Losses${entry.teamName ? `  ·  ${entry.teamName.slice(0, 32)}` : ''}`,
      222,
      y + 73,
      610,
    );
    ctx.fillStyle = '#a5b4fc';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`${entry.points} / ${event.maxPoints} pts`, width - 58, y + 54);
    ctx.textAlign = 'left';
  });
  if (entries.length > rows.length) {
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '20px sans-serif';
    ctx.fillText(`+ ${entries.length - rows.length} participantes`, 42, height - 14);
  }
  return canvas.toBuffer('image/png');
}

async function refreshPanel(guild, eventId) {
  const event = eventStore.getEvent(eventId);
  if (!event?.panelMessageId) return false;
  const channel = await fetchChannelOrNull(guild, event.channelId);
  let message = null;
  if (channel?.messages) {
    try {
      message = await channel.messages.fetch(event.panelMessageId);
    } catch (err) {
      if (err?.code !== 10008 && err?.status !== 404) throw err;
    }
  }
  if (!message) return false;
  await message.edit(await panelPayload(event, guild));
  return true;
}

function parseRosterMessage(content) {
  const invalid = [];
  const players = [];
  for (const rawLine of content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
    const mentions = [...rawLine.matchAll(/<@!?(\d+)>/g)];
    const nickname = rawLine.replace(/<@!?\d+>/g, '').replace(/^[\s|,:-]+/, '').trim();
    if (mentions.length !== 1 || !nickname || nickname.length > 64) {
      invalid.push(rawLine.slice(0, 100));
      continue;
    }
    players.push({ userId: mentions[0][1], nickname });
  }
  return { players, invalid };
}

async function beginRosterInput(channel, event, userId, promptMessage) {
  if (!channel?.createMessageCollector) throw new Error('Canal sem suporte para receber mensagens.');
  if (activeCollectors.has(event.id)) return { error: 'A lista deste evento já está recebendo mensagens.' };
  if (!['collecting', 'ready'].includes(event.status)) return { error: 'As inscrições deste evento já foram encerradas.' };

  const updatedEvent = eventStore.setRegistrationStatus(event.id, 'collecting');
  if (updatedEvent.status !== 'collecting') return { error: 'As inscrições deste evento já foram encerradas.' };
  const collector = channel.createMessageCollector({
    filter: (message) => message.author.id === userId && !message.author.bot,
    time: REGISTRATION_TIME_MS,
  });
  activeCollectors.set(event.id, collector);
  let processing = Promise.resolve();

  collector.on('collect', (message) => {
    processing = processing
      .then(async () => {
        const { players, invalid } = parseRosterMessage(message.content);
        const changes = [];
        for (const player of players) {
          let member = channel.guild.members.cache.get(player.userId);
          if (!member) {
            try {
              member = await channel.guild.members.fetch(player.userId);
            } catch (err) {
              if (err?.code !== 10007 && err?.status !== 404) throw err;
            }
          }
          if (!member || member.user.bot) {
            invalid.push(`<@${player.userId}> — usuário não encontrado ou é um bot`);
            continue;
          }
          const result = eventStore.toggleParticipant(event.id, player.userId, player.nickname);
          if (result.added) changes.push(`adicionado: **${player.nickname}**`);
          else if (result.removed) changes.push(`removido: **${player.nickname}**`);
          else invalid.push(`<@${player.userId}> — não foi possível atualizar`);
        }
        await refreshPanel(channel.guild, event.id);
        if (promptMessage) {
          const count = eventStore.participantCount(event.id);
          const resultText = [
            changes.length ? `${changes.length} alteração(ões):\n${changes.slice(0, 10).join('\n')}` : 'Nenhum participante atualizado.',
            invalid.length ? `\n**Formato inválido/erro:**\n${invalid.slice(0, 6).join('\n')}` : '',
            changes.length > 10 || invalid.length > 6 ? '\n-# Parte do detalhe foi omitida.' : '',
            `\nTotal atual: **${count}** participante(s).`,
          ].join('');
          await promptMessage.edit({ embeds: [invalid.length ? errorEmbed(resultText) : successEmbed(resultText)] });
        }
      })
      .catch((err) => console.error('[evento] falha ao processar lista de participantes:', err));
  });

  collector.on('end', async () => {
    try {
      await processing;
      activeCollectors.delete(event.id);
      const updated = eventStore.setRegistrationStatus(event.id, 'ready');
      await refreshPanel(channel.guild, event.id);
      if (promptMessage) {
        await promptMessage.edit({
          embeds: [successEmbed(`Inscrições encerradas. **${eventStore.participantCount(event.id)}** participante(s) cadastrados.`)],
        });
      }
      return updated;
    } catch (err) {
      console.error('[evento] falha ao encerrar cadastro de participantes:', err);
    }
  });
  await refreshPanel(channel.guild, event.id);
  return { collector };
}

function stopRosterInput(eventId) {
  const collector = activeCollectors.get(eventId);
  if (collector) collector.stop('cancelled');
}

function isRosterInputActive(eventId) {
  return activeCollectors.has(eventId);
}

async function createEventFlow(interaction, organizerId, winnersCount, prize) {
  let event;
  try {
    event = eventStore.createEvent({
      id: crypto.randomUUID(),
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      organizerId,
      winnersCount,
      prize,
    });
  } catch (err) {
    if (err.message === 'EVENT_EXISTS') return { error: 'Outro evento foi criado enquanto você configurava este.' };
    throw err;
  }

  let panelMessage;
  try {
    await interaction.reply(await panelPayload(event, interaction.guild));
    panelMessage = await interaction.fetchReply();
  } catch (err) {
    eventStore.updateEvent(event.id, { status: 'cancelled' });
    throw err;
  }
  eventStore.setPanelMessage(event.id, panelMessage.id);
  if (interaction.message) {
    try {
      await interaction.message.edit(
        msg(
          panel({
            title: '✅ Evento criado',
            description: `[Abrir painel do evento](${panelMessage.url})`,
          }),
          { allowedMentions: noMentions },
        ),
      );
    } catch (err) {
      console.error('[evento] não consegui atualizar o painel de configuração:', err);
    }
  }
  return { event };
}

function startEvent(event) {
  const players = eventStore.competitors(event.id);
  if (players.length < 2) return { error: 'Cadastre pelo menos dois participantes ou equipes antes de iniciar.' };
  const pairings = pairPlayers(event.id, players);
  eventStore.createRound(event.id, 1, pairings);
  return { event: eventStore.getEvent(event.id) };
}

function configureAndStart(event, options) {
  const { mode, maxPoints, teamSize } = options;
  const players = eventStore.participants(event.id);
  if (players.length < 2) return { error: 'Cadastre pelo menos dois participantes antes de iniciar.' };
  if (!['solo', 'teams'].includes(mode)) return { error: 'Escolha o modo solo ou equipes.' };
  if (!Number.isInteger(maxPoints) || maxPoints < 1 || maxPoints > 1000) return { error: 'A meta deve ser um número entre 1 e 1000 pontos.' };
  if (!Number.isInteger(teamSize) || teamSize < 2 || teamSize > 25) return { error: 'O tamanho da equipe deve ser de 2 a 25 participantes.' };

  if (mode === 'teams') {
    if (players.length % teamSize !== 0) {
      return { error: `Com ${players.length} participantes, o tamanho das equipes precisa dividir a lista sem sobras.` };
    }
    const shuffledPlayers = shuffled(players);
    const teams = [];
    for (let index = 0; index < shuffledPlayers.length; index += teamSize) {
      teams.push({
        id: crypto.randomUUID(),
        memberIds: shuffledPlayers.slice(index, index + teamSize).map((player) => player.userId),
      });
    }
    if (teams.length < 2) return { error: 'Cadastre jogadores suficientes para formar pelo menos duas equipes.' };
    eventStore.setOptions(event.id, { mode, maxPoints, teamSize });
    eventStore.setTeams(event.id, teams);
  } else {
    eventStore.setOptions(event.id, { mode, maxPoints, teamSize });
    eventStore.setTeams(event.id, []);
  }
  return startEvent(eventStore.getEvent(event.id));
}

function startNextRound(event) {
  const current = eventStore.matchesForRound(event.id, event.round);
  if (current.some((match) => match.status === 'pending')) {
    return { error: 'Registre todos os resultados da rodada atual antes de sortear outra.' };
  }
  const pairings = pairPlayers(event.id, eventStore.competitors(event.id));
  eventStore.createRound(event.id, event.round + 1, pairings);
  return { event: eventStore.getEvent(event.id) };
}

function randomizeUnfinishedMatches(event) {
  if (event.status !== 'active') return { error: 'Só é possível sortear novamente durante uma rodada regular.' };
  const unfinished = eventStore.matchesForRound(event.id, event.round)
    .filter((match) => ['pending', 'skipped'].includes(match.status));
  if (!unfinished.length) return { error: 'Não há confrontos pendentes ou pulados para sortear novamente.' };

  const participantIds = new Set(unfinished.flatMap((match) => [match.playerA, match.playerB].filter(Boolean)));
  const participants = eventStore.competitors(event.id)
    .filter((participant) => participantIds.has(participant.id));
  if (participants.length < 2) return { error: 'Não há participantes suficientes para sortear novamente.' };

  const avoidedPairs = unfinished
    .filter((match) => match.playerB)
    .map((match) => [match.playerA, match.playerB]);
  const pairings = pairPlayers(event.id, participants, avoidedPairs);
  const result = eventStore.rescheduleUnfinishedMatches(event.id, event.round, pairings);
  return result.error ? result : { event: result.event, pairings };
}

function isRoundComplete(event, isPlayoff = false) {
  const matches = eventStore.matchesForRound(event.id, event.round, isPlayoff);
  return matches.length > 0 && matches.every((match) => match.status !== 'pending');
}

function decideFinalists(standings, winnersCount) {
  const limit = Math.min(winnersCount, standings.length);
  if (!limit) return { error: 'O evento não tem participantes.' };
  const idOf = (player) => player.id ?? player.userId;
  const cutoff = standings[limit - 1].points;
  const fixed = standings.filter((player) => player.points > cutoff).map(idOf);
  const tied = standings.filter((player) => player.points === cutoff).map(idOf);
  const slots = limit - fixed.length;
  if (tied.length > slots) return { fixed, tied, slots };
  return { winners: standings.slice(0, limit).map(idOf) };
}

function targetReached(event) {
  const competitors = eventStore.competitors(event.id);
  const requiredWinners = Math.min(event.winnersCount, competitors.length);
  return requiredWinners > 0 &&
    competitors.filter((competitor) => competitor.points >= event.maxPoints).length >= requiredWinners;
}

function playoffCandidates(event) {
  return eventStore.matchesForRound(event.id, event.round, true)
    .map((match) => match.winnerId)
    .filter(Boolean);
}

async function createPrizeTicket(guild, event, winnerId) {
  const existing = eventStore.tickets(event.id).find((ticket) => ticket.userId === winnerId);
  if (existing) {
    if (await fetchChannelOrNull(guild, existing.channelId)) return existing;
    eventStore.removeTicket(event.id, winnerId, existing.channelId);
  }

  const [winner, organizer] = await Promise.all([
    guild.members.fetch(winnerId),
    guild.members.fetch(event.organizerId),
  ]);
  if (!winner || !organizer) throw new Error('O vencedor ou organizador não está mais no servidor.');
  const sourceChannel = await fetchChannelOrNull(guild, event.channelId);
  const configuredCategoryId = db.getGuild(guild.id).settings.channels.evento_premios_categoria;
  const configuredCategory = configuredCategoryId
    ? await fetchChannelOrNull(guild, configuredCategoryId)
    : null;
  if (configuredCategoryId && configuredCategory?.type !== ChannelType.GuildCategory) {
    throw new Error('A categoria configurada para os tickets de premiação não existe ou não é uma categoria.');
  }
  const parentCategory = configuredCategory?.id ??
    (sourceChannel?.parent?.type === ChannelType.GuildCategory ? sourceChannel.parentId : null);
  const ticketRoles = db.getGuild(guild.id).settings.roles;
  const responderRoles = await existingRoleIds(guild, ticketRoles.ticket_responder);
  const staffRoles = await existingRoleIds(guild, ticketRoles.staff);
  const botId = guild.members.me?.id ?? guild.client?.user?.id;
  if (!botId) throw new Error('Não consegui identificar o bot para configurar as permissões do ticket.');
  const fullRoleIds = new Set([winnerId, event.organizerId, botId, ...responderRoles, ...staffRoles]);
  const viewerRoles = (await existingRoleIds(guild, [...roleIds(ticketRoles.ticket_viewer), ...roleIds(ticketRoles.ticket_delete)]))
    .filter((id) => !fullRoleIds.has(id));
  const memberPermissions = new Map([
    ...new Set([winnerId, event.organizerId]),
  ].map((id) => [
    id,
    {
      id,
      type: 1,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
      ],
    },
  ]));
  memberPermissions.set(botId, {
    id: botId,
    type: 1,
    allow: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.AttachFiles,
      PermissionFlagsBits.EmbedLinks,
      PermissionFlagsBits.ManageChannels,
    ],
  });
  const overwrites = [
    { id: guild.roles.everyone.id, type: 0, deny: [PermissionFlagsBits.ViewChannel] },
    ...memberPermissions.values(),
    ...[...new Set([...responderRoles, ...staffRoles])].map((id) => ({
      id,
      type: 0,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
      ],
    })),
    ...viewerRoles.map((id) => ({
      id,
      type: 0,
      allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
      deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles],
    })),
  ];
  const channel = await guild.channels.create({
    name: `premio-${slug(winner.displayName, 18)}-${event.id}`,
    type: ChannelType.GuildText,
    ...(parentCategory ? { parent: parentCategory } : {}),
    topic: `Premiação do evento ${event.id} • vencedor ${winnerId} • organizador ${event.organizerId}`,
    permissionOverwrites: overwrites,
  });
  try {
    const sent = await channel.send({
      ...msg([
        text(`<@${winnerId}> <@${event.organizerId}>`),
        panel({
          title: '🎁 Ticket de premiação',
          description:
            `Este canal privado é para conversar com o organizador do evento sobre a sua premiação.\n` +
            `**Prêmio:** ${event.prize}`,
          buttons: [
            btn({
              id: `evento:reivindicar_ticket:${event.id}`,
              label: 'Reivindicar ticket',
              emoji: '🙋',
              style: ButtonStyle.Success,
            }),
            btn({
              id: `evento:fechar_ticket:${event.id}`,
              label: 'Fechar ticket',
              emoji: '🔒',
              style: ButtonStyle.Danger,
            }),
          ],
        }),
      ]),
      allowedMentions: { users: [winnerId, event.organizerId] },
    });
    eventStore.addTicket(event.id, winnerId, channel.id, sent.id);
  } catch (err) {
    await channel.delete('Falha ao criar ticket de premiação').catch((deleteErr) => {
      console.error('[evento] falha ao limpar canal de premiação incompleto:', deleteErr);
    });
    throw err;
  }
  return eventStore.tickets(event.id).find((ticket) => ticket.userId === winnerId);
}

async function syncTicketResponderRole(guild, previousRoles, nextRoles, { canRespond = false } = {}) {
  const asIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];
  const previous = asIds(previousRoles);
  const next = asIds(nextRoles);
  const configured = db.getGuild(guild.id).settings.roles;
  const protectedRoles = new Set([
    ...asIds(configured.staff),
    ...asIds(configured.ticket_viewer),
    ...asIds(configured.ticket_delete),
    ...asIds(configured.ticket_responder),
  ]);
  const result = { updated: 0, failed: [] };
  for (const ticket of eventStore.ticketsForGuild(guild.id).filter((entry) => !entry.closedAt)) {
    const channel = await fetchChannelOrNull(guild, ticket.channelId);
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

async function refreshPrizeTicketPanels(guild) {
  const result = { updated: 0, failed: [] };
  const botId = guild.client.user.id;
  for (const ticket of eventStore.ticketsForGuild(guild.id).filter((entry) => !entry.closedAt)) {
    try {
      const event = eventStore.getEvent(ticket.eventId);
      const channel = await fetchChannelOrNull(guild, ticket.channelId);
      if (!event || !channel) continue;
      let panelMessageId = ticket.panelMessageId;
      let message = panelMessageId ? await channel.messages.fetch(panelMessageId).catch(() => null) : null;
      if (!message) {
        const messages = await channel.messages.fetch({ limit: 50 });
        message = messages.find((candidate) =>
          candidate.author.id === botId &&
          JSON.stringify(candidate.components).includes(`evento:fechar_ticket:${event.id}`),
        );
        if (!message) continue;
        panelMessageId = message.id;
        eventStore.updateTicketPanelMessage(event.id, ticket.userId, ticket.channelId, panelMessageId);
      }
      await message.edit(msg(panel({
        title: '🎁 Ticket de premiação',
        description:
          `Este canal privado é para conversar com o organizador do evento sobre a sua premiação.\n` +
          `**Prêmio:** ${event.prize}${ticket.claimedBy ? `\n🙋 Atendimento assumido por <@${ticket.claimedBy}>.` : ''}`,
        buttons: [
          btn({
            id: `evento:reivindicar_ticket:${event.id}`,
            label: ticket.claimedBy ? 'Reivindicado' : 'Reivindicar ticket',
            emoji: '🙋',
            style: ticket.claimedBy ? ButtonStyle.Secondary : ButtonStyle.Success,
            disabled: Boolean(ticket.claimedBy),
          }),
          btn({
            id: `evento:fechar_ticket:${event.id}`,
            label: 'Fechar ticket',
            emoji: '🔒',
            style: ButtonStyle.Danger,
          }),
        ],
      }), { allowedMentions: noMentions }));
      result.updated += 1;
    } catch (err) {
      result.failed.push({ channelId: ticket.channelId, error: err.message });
      console.error(`[evento] falha ao atualizar ticket de premiação ${ticket.channelId}:`, err);
    }
  }
  return result;
}

async function notifyWinner(guild, event, winnerId, ticket) {
  if (ticket.dmSent) return null;
  try {
    const user = await guild.client.users.fetch(winnerId);
    await user.send(
      msg(
        panel({
          title: '🏆 Você ganhou um evento!',
          description:
            `Você foi premiado no evento organizado por <@${event.organizerId}>.\n` +
            `**Prêmio:** ${event.prize}\n` +
            'Use o botão para falar diretamente com o organizador em seu ticket privado.',
          buttons: [
            btn({
              label: 'Abrir ticket de premiação',
              emoji: '🎁',
              url: `https://discord.com/channels/${guild.id}/${ticket.channelId}`,
            }),
          ],
        }),
        { allowedMentions: noMentions },
      ),
    );
    eventStore.markTicketDmSent(event.id, winnerId);
    return null;
  } catch (err) {
    console.error(`[evento] não consegui enviar DM ao vencedor ${winnerId}:`, err);
    return winnerId;
  }
}

async function announceWinners(guild, event, winnerPlacements) {
  const winnerIds = [...new Set(winnerPlacements.flatMap((placement) => placement.userIds))];
  const channel = await fetchChannelOrNull(guild, event.channelId);
  if (!channel?.isTextBased()) {
    console.error(`[evento] não consegui anunciar vencedores: canal do evento ${event.channelId} ausente.`);
    return 'O evento foi concluído, mas o canal de anúncio não está disponível.';
  }
  const winners = [];
  for (const placement of winnerPlacements) {
    for (const userId of placement.userIds) {
      let member = guild.members.cache.get(userId);
      if (!member) {
        try {
          member = await guild.members.fetch(userId);
        } catch (error) {
          if (error?.code !== 10007 && error?.status !== 404) throw error;
        }
      }
      winners.push({
        place: placement.place,
        userId,
        name: member?.displayName ?? userId,
        avatar: member?.displayAvatarURL({ extension: 'png', size: 128 }),
      });
    }
  }

  const canvas = createCanvas(1100, 170 + winners.length * 150);
  const ctx = canvas.getContext('2d');
  const background = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  background.addColorStop(0, '#111827');
  background.addColorStop(1, '#422006');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fef3c7';
  ctx.font = 'bold 48px sans-serif';
  ctx.fillText('VENCEDORES DO EVENTO', 48, 74);

  for (const [index, winner] of winners.entries()) {
    const y = 110 + index * 150;
    ctx.fillStyle = '#292524';
    ctx.beginPath();
    ctx.roundRect(35, y, 1030, 125, 18);
    ctx.fill();
    ctx.fillStyle = winner.place === 0 ? '#fbbf24' : winner.place === 1 ? '#cbd5e1' : '#c08457';
    ctx.font = 'bold 38px sans-serif';
    ctx.fillText(winner.place === 0 ? '👑 1º' : winner.place === 1 ? '🥈 2º' : '🥉 3º', 62, y + 74);
    if (winner.avatar) {
      try {
        const avatar = await loadDiscordImage(winner.avatar);
        ctx.save();
        ctx.beginPath();
        ctx.arc(350, y + 62, 42, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(avatar, 308, y + 20, 84, 84);
        ctx.restore();
      } catch (error) {
        console.error(`[evento] não consegui carregar o avatar do vencedor ${winner.userId}:`, error);
      }
    }
    ctx.fillStyle = '#fff7ed';
    ctx.font = 'bold 32px sans-serif';
    ctx.fillText(winner.name.slice(0, 42), 425, y + 72, 590);
  }

  try {
    await channel.send({
      ...msg(panel({
        title: '🏆 Evento finalizado!',
        description:
          `${winnerPlacements.map((placement) =>
            `${placement.place === 0 ? '🥇' : placement.place === 1 ? '🥈' : '🥉'} ` +
            placement.userIds.map((id) => `<@${id}>`).join(' + '),
          ).join('\n')}\n` +
          `**Premiação:** ${event.prize}`,
        image: 'attachment://evento-vencedores.png',
        color: 0xf1c40f,
      }), { allowedMentions: { users: winnerIds } }),
      files: [new AttachmentBuilder(canvas.toBuffer('image/png'), { name: 'evento-vencedores.png' })],
    });
    return null;
  } catch (error) {
    console.error(`[evento] não consegui publicar o anúncio de vencedores do evento ${event.id}:`, error);
    return 'O evento foi concluído, mas não consegui publicar o anúncio dos vencedores.';
  }
}

async function finishWithWinners(guild, event, winnerIds) {
  const failures = [];
  const dmFailures = [];
  const competitors = eventStore.competitors(event.id);
  const winnerPlacements = winnerIds.map((id, place) => ({
    place,
    userIds: competitors.find((competitor) => competitor.id === id)?.memberIds ?? [id],
  }));
  const winnerUserIds = [...new Set(winnerPlacements.flatMap((placement) => placement.userIds))];
  for (const winnerId of winnerUserIds) {
    let ticket;
    try {
      ticket = await createPrizeTicket(guild, event, winnerId);
    } catch (err) {
      console.error(`[evento] falha ao criar ticket do vencedor ${winnerId}:`, err);
      failures.push(winnerId);
      continue;
    }
    const dmFailure = await notifyWinner(guild, event, winnerId, ticket);
    if (dmFailure) dmFailures.push(dmFailure);
  }
  if (failures.length) return { error: 'Não consegui criar todos os tickets de premiação.', failures, dmFailures };
  eventStore.updateEvent(event.id, { status: 'finished', finishedAt: Date.now() });
  let announcementFailure;
  try {
    announcementFailure = await announceWinners(guild, event, winnerPlacements);
  } catch (error) {
    console.error(`[evento] erro inesperado ao anunciar vencedores do evento ${event.id}:`, error);
    announcementFailure = 'O evento foi concluído, mas não consegui publicar o anúncio dos vencedores.';
  }
  return { winners: winnerUserIds, dmFailures, announcementFailure };
}

async function finalizeEvent(guild, event) {
  if (!['active', 'playoff'].includes(event.status)) return { error: 'Este evento não pode ser finalizado agora.' };
  if (event.status === 'playoff' && !isRoundComplete(event, true)) {
    return { error: 'Registre os resultados pendentes antes de finalizar o evento.' };
  }

  if (event.status === 'playoff') {
    const survivors = playoffCandidates(event);
    if (survivors.length > event.playoffSlots) {
      if (eventStore.playoffRoundCount(event.id) >= 2) {
        const updated = eventStore.updateEvent(event.id, { status: 'playoff_manual' });
        return { event: updated, manualDecisionRequired: true };
      }
      const pairings = pairPlayers(event.id, survivors.map((userId) => ({ userId, byes: 0 })));
      eventStore.createRound(event.id, event.round + 1, pairings, true);
      return { event: eventStore.getEvent(event.id), playoff: true };
    }
    const result = await finishWithWinners(guild, event, [...event.playoffFixed, ...survivors]);
    return { ...result, event: eventStore.getEvent(event.id) };
  }

  if (!targetReached(event)) {
    return { error: `O evento precisa ter ${Math.min(event.winnersCount, eventStore.competitors(event.id).length)} participante(s) alcançando a meta de ${event.maxPoints} pontos.` };
  }
  const standings = eventStore.competitors(event.id).filter((competitor) => competitor.points >= event.maxPoints);
  const decision = decideFinalists(standings, event.winnersCount);
  if (decision.error) return decision;
  if (decision.tied) {
    eventStore.updateEvent(event.id, { playoffSlots: decision.slots, playoffFixed: decision.fixed });
    const pairings = pairPlayers(event.id, decision.tied.map((userId) => ({ userId, byes: 0 })));
    eventStore.createRound(event.id, event.round + 1, pairings, true);
    return { event: eventStore.getEvent(event.id), playoff: true };
  }

  const result = await finishWithWinners(guild, event, decision.winners);
  return { ...result, event: eventStore.getEvent(event.id) };
}

async function finalizeManualWinners(guild, event, selectedIds) {
  if (event.status !== 'playoff_manual') return { error: 'O evento não está aguardando uma decisão manual.' };
  const candidates = new Set(playoffCandidates(event));
  const selected = new Set();
  for (const userId of [...new Set(selectedIds)]) {
    const competitorId = event.mode === 'teams' ? eventStore.teamForMember(event.id, userId) : userId;
    if (!competitorId || !candidates.has(competitorId)) {
      return { error: 'Escolha apenas participantes que venceram a segunda repescagem.' };
    }
    selected.add(competitorId);
  }
  if (selected.size !== event.playoffSlots) {
    return { error: `Selecione exatamente ${event.playoffSlots} vencedor(es) para as vagas restantes.` };
  }
  const result = await finishWithWinners(guild, event, [...event.playoffFixed, ...selected]);
  return { ...result, event: eventStore.getEvent(event.id) };
}

module.exports = {
  panelPayload,
  refreshPanel,
  beginRosterInput,
  stopRosterInput,
  isRosterInputActive,
  createEventFlow,
  startEvent,
  configureAndStart,
  startNextRound,
  randomizeUnfinishedMatches,
  isRoundComplete,
  targetReached,
  finalizeEvent,
  finalizeManualWinners,
  playoffCandidates,
  syncTicketResponderRole,
  refreshPrizeTicketPanels,
  pairPlayers,
  findFreshPairs,
  parseRosterMessage,
  decideFinalists,
};
