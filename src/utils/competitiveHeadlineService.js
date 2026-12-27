const { AttachmentBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const elo = require('../eloStore');
const { btn, msg, panel, text } = require('./ui');
const { downloadImage, imageFilename, storyPanel } = require('./headlineRequestService');

const MODE_LABELS = { solo: '1v1', duo: '2v2' };
const noMentions = { parse: [] };

function settingsFor(guildId) {
  const settings = db.getGuild(guildId).settings;
  settings.competitiveHeadlines ??= {
    enabled: false,
    minimumWins: { solo: 10, duo: 10 },
  };
  settings.competitiveHeadlines.minimumWins ??= { solo: 10, duo: 10 };
  settings.competitiveHeadlines.minimumWins.solo ??= 10;
  settings.competitiveHeadlines.minimumWins.duo ??= 10;
  return settings.competitiveHeadlines;
}

function controlPanel(guildId) {
  const config = settingsFor(guildId);
  const channelId = db.getGuild(guildId).settings.channels.manchete_comp1v12v2;
  return panel({
    title: '📰 Manchetes competitivas · 1v1 e 2v2',
    description: [
      `**Status:** ${config.enabled ? '🟢 ativado' : '🔴 desativado'}`,
      `**Mínimo para manchete:** 1v1: ${config.minimumWins.solo} vitória(s) · 2v2: ${config.minimumWins.duo} vitória(s)`,
      `**Destino:** ${channelId ? `<#${channelId}>` : 'não configurado'}`,
    ].join('\n'),
    blocks: [
      'Ao atingir cada múltiplo do mínimo no respectivo modo, cada vencedor recebe uma mensagem privada. A pessoa envia um resumo de como conseguiu as vitórias, descreve o estilo usado e anexa uma foto do personagem; o pedido completo é publicado no canal de destino.',
      'Os totais e pedidos são separados por servidor e por modo. Vitórias anteriores ao próximo marco não geram pedidos retroativos.',
    ],
    buttons: [
      btn({
        id: 'compheadline:toggle',
        label: config.enabled ? 'Desativar' : 'Ativar',
        emoji: config.enabled ? '⏸️' : '▶️',
        style: config.enabled ? ButtonStyle.Danger : ButtonStyle.Success,
      }),
      btn({ id: 'compheadline:threshold:solo', label: 'Mínimo 1v1', emoji: '🥊' }),
      btn({ id: 'compheadline:threshold:duo', label: 'Mínimo 2v2', emoji: '🤝' }),
    ],
  });
}

async function syncControlPanel(guild, channel) {
  const guildSettings = db.getGuild(guild.id).settings;
  const panels = guildSettings.panels ?? {};
  const previous = panels.competitiveHeadlines;
  const payload = msg(controlPanel(guild.id), { allowedMentions: noMentions });
  let sent;

  if (previous?.channelId === channel.id && previous.messageId) {
    try {
      const current = await channel.messages.fetch(previous.messageId);
      sent = await current.edit(payload);
    } catch (error) {
      if (error.code !== 10008) throw error;
    }
  }
  if (!sent) sent = await channel.send(payload);

  if (previous?.messageId && previous.channelId !== channel.id) {
    try {
      const oldChannel = await guild.channels.fetch(previous.channelId);
      const oldMessage = await oldChannel.messages.fetch(previous.messageId);
      await oldMessage.delete();
    } catch (error) {
      if (![10003, 10008].includes(error.code)) {
        console.error('[manchete] não consegui remover o painel competitivo antigo:', error);
      }
    }
  }

  guildSettings.panels = {
    ...panels,
    competitiveHeadlines: { channelId: channel.id, messageId: sent.id },
  };
  db.save();
  return sent;
}

async function refreshControlPanel(guild) {
  const reference = db.getGuild(guild.id).settings.panels?.competitiveHeadlines;
  if (!reference) return false;
  const channel = await guild.channels.fetch(reference.channelId);
  if (!channel?.messages?.fetch) throw new Error('Canal do painel competitivo não está acessível.');
  const message = await channel.messages.fetch(reference.messageId);
  await message.edit(msg(controlPanel(guild.id), { allowedMentions: noMentions }));
  return true;
}

async function onCompetitiveWin(guild, match) {
  if (!match || match.status !== 'confirmed' || !['solo', 'duo'].includes(match.mode)) return [];
  const config = settingsFor(guild.id);
  if (!config.enabled) return [];

  const threshold = Number(config.minimumWins[match.mode]);
  if (!Number.isInteger(threshold) || threshold < 1) {
    throw new Error(`Mínimo de vitórias inválido para ${match.mode} no servidor ${guild.id}.`);
  }

  let winners;
  if (match.mode === 'solo') {
    winners = [match.winnerId];
  } else {
    const winnerSide = match.winnerId === match.aId ? 'a' : 'b';
    winners = elo.roster(match.id)[winnerSide];
  }

  const requests = [];
  for (const userId of [...new Set(winners.filter(Boolean))]) {
    const player = elo.getPlayer(guild.id, userId, match.mode);
    if (!player || player.wins < 1 || player.wins % threshold !== 0) continue;

    const request = elo.createCompetitiveHeadlineRequest({
      guildId: guild.id,
      userId,
      mode: match.mode,
      wins: player.wins,
    });
    if (!request) continue;

    try {
      const user = await guild.client.users.fetch(userId);
      await user.send(msg(panel({
        title: `📰 Sua manchete de ${MODE_LABELS[match.mode]}`,
        description: `Você alcançou **${player.wins} vitórias** no ${MODE_LABELS[match.mode]} em **${guild.name}**. Conte como conseguiu essas vitórias e mostre o personagem usado.`,
        blocks: [
          'Clique em **Enviar resumo** para descrever as vitórias e o estilo que usou. Depois, responda à mensagem do bot com uma foto anexada do personagem.',
        ],
        buttons: [
          btn({
            id: `compheadline:summary:${request.id}`,
            label: 'Enviar resumo',
            emoji: '📝',
            style: ButtonStyle.Primary,
          }),
        ],
      }), { allowedMentions: noMentions }));
      requests.push(request);
    } catch (error) {
      elo.failCompetitiveHeadlineDelivery(request.id, userId);
      console.error(`[manchete] não consegui enviar DM de ${MODE_LABELS[match.mode]} para ${userId} no servidor ${guild.id}:`, error);
    }
  }
  return requests;
}

async function submitCompetitivePhoto(message) {
  const userRequests = elo.competitiveHeadlineRequestsForUser(message.author.id);
  if (!userRequests.length) return null;
  const attachments = [...message.attachments.values()];
  if (!attachments.length) return null;

  const image = attachments.find((attachment) =>
    attachment.contentType?.toLowerCase().startsWith('image/') ||
    /\.(png|jpe?g|gif|webp|avif)$/i.test(attachment.name || ''),
  );
  if (!image) return { error: 'Anexe uma imagem PNG, JPG, GIF, WEBP ou AVIF ao responder à mensagem do pedido.' };

  const replyTo = message.reference?.messageId;
  const request = replyTo
    ? userRequests.find((entry) => entry.photoPromptMessageId === replyTo)
    : userRequests.length === 1 ? userRequests[0] : null;
  if (!request) {
    return {
      error: 'Há mais de um pedido de manchete aguardando foto. Responda à mensagem específica do bot com o anexo para indicar a qual servidor e modo a foto pertence.',
    };
  }

  let buffer;
  try {
    buffer = await downloadImage(image);
  } catch (error) {
    console.error(`[manchete] não consegui baixar a foto do pedido ${request.id}:`, error);
    return { error: 'Não consegui carregar essa imagem do Discord. Confira o arquivo e tente novamente.' };
  }

  const guild = await message.client.guilds.fetch(request.guildId).catch((error) => {
    console.error(`[manchete] não consegui buscar o servidor ${request.guildId} do pedido ${request.id}:`, error);
    return null;
  });
  if (!guild) return { error: 'Não encontrei mais o servidor deste pedido. Avise a staff.' };
  const channelId = db.getGuild(request.guildId).settings.channels.manchete_comp1v12v2;
  if (!channelId) return { error: 'O canal de manchetes não está mais configurado. Avise a staff.' };
  const channel = await guild.channels.fetch(channelId).catch((error) => {
    console.error(`[manchete] não consegui buscar o canal ${channelId} do pedido ${request.id}:`, error);
    return null;
  });
  if (!channel?.send) return { error: 'O canal de manchetes não existe ou não está acessível ao bot.' };

  const publishing = elo.beginCompetitiveHeadlinePhoto(request.id, message.author.id);
  if (!publishing) return { error: 'Este pedido já foi concluído ou não está mais aguardando foto.' };

  const filename = imageFilename(image, request.id, 'competitive-headline');
  const story = elo.registerJournalismStory(request.guildId, 'competitive_match', request.id, {
    title: `Manchete ${MODE_LABELS[request.mode]} · ${request.wins} vitórias`,
    description: [
      `🏆 ${MODE_LABELS[request.mode]} · **${request.wins} vitórias** em **${guild.name}**.`,
      `**Resumo das vitórias**\n${request.summary}`,
      `**Estilo usado**\n${request.style}`,
      `**Jogador:** <@${request.userId}>`,
    ].join('\n\n'),
    thumbnailUrl: message.author.displayAvatarURL({ extension: 'png', size: 128 }),
    images: [`attachment://${filename}`],
    requesterId: request.userId,
  });
  const configuredJournalists = db.getGuild(request.guildId).settings.roles.jornalista;
  const journalistRoleIds = [...new Set(
    (Array.isArray(configuredJournalists) ? configuredJournalists : [configuredJournalists])
      .filter(Boolean),
  )];

  try {
    const sent = await channel.send({
      ...msg([
        ...(journalistRoleIds.length
          ? [text(`${journalistRoleIds.map((id) => `<@&${id}>`).join(' ')} 📰 Nova manchete competitiva.`)]
          : []),
        storyPanel(story),
      ], {
        allowedMentions: journalistRoleIds.length ? { roles: journalistRoleIds } : noMentions,
      }),
      files: [new AttachmentBuilder(buffer, { name: filename })],
    });
    elo.updateJournalismStoryMessage(story.id, channel.id, sent.id);
    if (!elo.finishCompetitiveHeadlineRequest(request.id, message.author.id)) {
      console.error(`[manchete] a notícia ${story.id} foi publicada, mas o pedido ${request.id} não pôde ser marcado como concluído.`);
    }
    return { story, channelId };
  } catch (error) {
    elo.removeUnclaimedJournalismStory(request.guildId, 'competitive_match', request.id);
    elo.retryCompetitiveHeadlinePhoto(request.id, message.author.id);
    console.error(`[manchete] não consegui publicar o pedido ${request.id} no canal ${channel.id}:`, error);
    return { error: 'Não consegui publicar a manchete no canal configurado. A foto continua aguardando; tente responder novamente.' };
  }
}

module.exports = {
  settingsFor,
  controlPanel,
  syncControlPanel,
  refreshControlPanel,
  onCompetitiveWin,
  submitCompetitivePhoto,
};
