const path = require('node:path');
const { AttachmentBuilder, ButtonStyle } = require('discord.js');
const db = require('../db');
const elo = require('../eloStore');
const { panel, btn, text, msg } = require('./ui');

const noMentions = { parse: [] };
const functionKey = 'glad_manchete_avulsa';
const destinationKey = 'glad_manchete_avulsa_destino';

const claimButton = (issueId) =>
  btn({
    id: `journal:claim:${issueId}`,
    label: 'Resgatar manchete',
    emoji: '📰',
    style: ButtonStyle.Success,
  });

function requestPanel({ showPhoto = false } = {}) {
  return panel({
    title: '📰 Relatar resultado da Glad',
    description:
      'Use este painel para relatar uma Glad. Preencha o resultado e envie o resumo aos jornalistas; a opção de enviar foto aparece depois do relato.',
    blocks: [
      '**Este relato não cria uma partida nem altera o Elo.** Ele encaminha apenas o resumo para os jornalistas.',
      '**Informações necessárias**\nGangue vencedora e adversária, placar, observação, farpa e MVPs.',
    ],
    buttons: [
      btn({
        id: 'headline:request',
        label: 'Relatar resultado',
        emoji: '📰',
        style: ButtonStyle.Primary,
      }),
      ...(showPhoto
        ? [btn({
            id: 'headline:photo',
            label: 'Enviar foto',
            emoji: '📸',
          })]
        : []),
    ],
  });
}

function issuePanel(issue, { winner, opponent, score, notes, taunt, mvps, requesterId }) {
  return panel({
    title: `📰 Glad · ${winner} vs ${opponent}`,
    description: `🏆 **Vencedora:** ${winner} · placar **${score}**\nPedido enviado por <@${requesterId}>.`,
    blocks: [
      `**Observação**\n${notes}`,
      `**Farpa**\n${taunt}`,
      `**MVPs**\n${mvps}`,
      '-# Pedido avulso: a partida não foi registrada nem teve o Elo alterado pelo bot.',
    ],
    thumbnail: issue.thumbnailUrl ?? undefined,
    images: issue.images ?? [],
    buttons: [claimButton(issue.id)],
  });
}

function storyPanel(issue) {
  const claimed = Boolean(issue.claimedBy);
  if (issue.issueType !== 'manual_glad') {
    return panel({
      title: issue.title,
      color: claimed ? 0x95a5a6 : undefined,
      description: `${issue.description}${claimed ? `\n\n✅ **Manchete resgatada por:** <@${issue.claimedBy}>` : ''}`,
      thumbnail: issue.thumbnailUrl ?? undefined,
      images: issue.images,
      buttons: claimed ? [] : [claimButton(issue.id)],
    });
  }

  const lines = issue.description.split('\n\n');
  const value = (line, label) => line?.replace(new RegExp(`^${label}:\\s*`, 'i'), '') ?? '';
  return panel({
    title: issue.title,
    color: claimed ? 0x95a5a6 : undefined,
    description:
      `${lines[0] ?? ''}\n${value(lines[4], 'Pedido enviado por')}` +
      (claimed ? `\n\n✅ **Manchete resgatada por:** <@${issue.claimedBy}>` : ''),
    blocks: [
      `**Observação**\n${value(lines[1], 'Observação')}`,
      `**Farpa**\n${value(lines[2], 'Farpa')}`,
      `**MVPs**\n${value(lines[3], 'MVPs')}`,
      '-# Pedido avulso: a partida não foi registrada nem teve o Elo alterado pelo bot.',
    ],
    thumbnail: issue.thumbnailUrl ?? undefined,
    images: issue.images,
    buttons: claimed ? [] : [claimButton(issue.id)],
  });
}

async function syncRequestPanel(guild, channel) {
  const settings = db.getGuild(guild.id).settings;
  const panels = settings.panels ?? {};
  const previous = panels.gladHeadlineRequest;
  const payload = msg(
    requestPanel({ showPhoto: elo.hasManualHeadlineRequests(guild.id) }),
    { allowedMentions: noMentions },
  );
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
        console.error('[jornal] não consegui remover o painel antigo de manchetes:', error);
      }
    }
  }

  settings.panels = {
    ...panels,
    gladHeadlineRequest: { channelId: channel.id, messageId: sent.id },
  };
  db.save();
  return sent;
}

async function refreshRequestPanel(guild) {
  const settings = db.getGuild(guild.id).settings;
  const panelRef = settings.panels?.gladHeadlineRequest;
  if (!panelRef) return false;
  const channel = await guild.channels.fetch(panelRef.channelId);
  if (!channel?.messages?.fetch) throw new Error('Canal do painel de manchetes não é acessível.');
  const message = await channel.messages.fetch(panelRef.messageId);
  await message.edit({
    ...msg(
      requestPanel({ showPhoto: elo.hasManualHeadlineRequests(guild.id) }),
      { allowedMentions: noMentions },
    ),
  });
  return true;
}

async function publishRequest(guild, member, request) {
  const channels = db.getGuild(guild.id).settings.channels;
  const channelId = channels[destinationKey];
  if (!channelId) return { error: 'O canal de destino das manchetes avulsas não foi configurado. Avise um administrador.' };

  const channel = await guild.channels.fetch(channelId).catch((error) => {
    console.error(`[jornal] não consegui buscar o canal de destino das manchetes ${channelId}:`, error);
    return null;
  });
  if (!channel?.send) return { error: 'O canal de pedidos avulsos não existe ou não está acessível.' };

  const sourceId = require('node:crypto').randomUUID();
  const story = elo.registerJournalismStory(guild.id, 'manual_glad', sourceId, {
    title: `Glad · ${request.winner} vs ${request.opponent}`,
    description: [
      `Vencedora: ${request.winner} · adversária: ${request.opponent} · placar ${request.score}`,
      `Observação: ${request.notes}`,
      `Farpa: ${request.taunt}`,
      `MVPs: ${request.mvps}`,
      `Pedido enviado por ${member.displayName ?? member.user?.username ?? 'membro'} (<@${member.id}>).`,
    ].join('\n\n'),
    thumbnailUrl: member.displayAvatarURL?.({ extension: 'png', size: 128 }) ?? null,
    requesterId: member.id,
  });

  const configuredJournalists = db.getGuild(guild.id).settings.roles.jornalista;
  const journalistRoleIds = [...new Set(
    (Array.isArray(configuredJournalists) ? configuredJournalists : [configuredJournalists])
      .filter(Boolean),
  )];
  const journalistNotice = journalistRoleIds.length
    ? [text(`${journalistRoleIds.map((id) => `<@&${id}>`).join(' ')} 📰 Novo pedido avulso de manchete.`), issuePanel(story, { ...request, requesterId: member.id })]
    : [issuePanel(story, { ...request, requesterId: member.id })];

  let sent;
  try {
    sent = await channel.send({
      ...msg(journalistNotice, {
        allowedMentions: journalistRoleIds.length ? { roles: journalistRoleIds } : noMentions,
      }),
    });
  } catch (error) {
    elo.removeUnclaimedJournalismStory(guild.id, 'manual_glad', sourceId);
    console.error('[jornal] falha ao enviar pedido avulso para os jornalistas:', error);
    return { error: 'Não consegui encaminhar a manchete. Confira as permissões do bot no canal selecionado.' };
  }

  elo.updateJournalismStoryMessage(story.id, channel.id, sent.id);
  try {
    await refreshRequestPanel(guild);
  } catch (error) {
    console.error('[jornal] não consegui atualizar o botão de foto no painel:', error);
  }
  return { message: sent, issueId: story.id, channelId: channel.id };
}

async function requestPhoto(guild, issueId, userId) {
  const sourceChannelId = db.getGuild(guild.id).settings.channels[functionKey];
  if (!sourceChannelId) return { error: 'O canal do painel de pedidos não está mais configurado.' };
  const channel = await guild.channels.fetch(sourceChannelId).catch((error) => {
    console.error(`[jornal] não consegui buscar o canal do painel ${sourceChannelId}:`, error);
    return null;
  });
  if (!channel) return { error: 'O canal do painel de pedidos não existe ou não está acessível.' };

  const storyId = issueId
    ? Number(issueId)
    : elo.latestUnpicturedJournalismStory(guild.id, userId)?.id;
  if (!storyId) return { error: 'Envie primeiro um pedido de manchete para poder anexar a foto.' };

  const requested = elo.requestJournalismStoryPhoto(storyId, userId, channel.id);
  if (requested.error) {
    return {
      error: requested.error === 'PHOTO_PENDING'
        ? 'Você já tem um pedido de foto aguardando envio.'
        : 'A foto não está disponível para este pedido ou já foi enviada.',
    };
  }

  return { ok: true, channelId: channel.id };
}

async function downloadImage(attachment) {
  const url = new URL(attachment.url);
  if (url.protocol !== 'https:' || !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname)) {
    throw new Error('A URL do anexo não é de um CDN permitido do Discord.');
  }

  const maxBytes = 25 * 1024 * 1024;
  if (attachment.size > maxBytes) throw new Error('A imagem excede o limite de 25 MB.');
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`O CDN do Discord respondeu com HTTP ${response.status}.`);
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error('A imagem excede o limite de 25 MB.');
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes) throw new Error('A imagem excede o limite de 25 MB.');
  return buffer;
}

function imageFilename(attachment, issueId, prefix = 'manual-glad') {
  const requestedExtension = path.extname(attachment.name ?? '').toLowerCase();
  const mimeExtension = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/avif': '.avif',
  }[attachment.contentType?.toLowerCase()];
  const extension = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif'].includes(requestedExtension)
    ? requestedExtension
    : mimeExtension ?? '.png';
  return `${prefix}-${issueId}${extension}`;
}

async function submitPhoto(guild, issueId, userId, channelId, attachment) {
  if (!attachment?.url) return { error: 'Não encontrei o arquivo de imagem enviado.' };
  const pending = elo.pendingJournalismStoryPhoto(guild.id, userId, channelId);
  if (!pending || pending.id !== Number(issueId)) return { error: 'Este envio de foto não corresponde a um pedido pendente.' };
  let buffer;
  try {
    buffer = await downloadImage(attachment);
  } catch (error) {
    console.error(`[jornal] não consegui baixar a imagem da manchete ${issueId}:`, error);
    return { error: 'Não consegui carregar essa imagem do Discord. Confira o arquivo e tente enviá-lo novamente.' };
  }
  const channel = await guild.channels.fetch(pending.messageChannelId).catch((error) => {
    console.error(`[jornal] não consegui buscar o canal da manchete ${issueId}:`, error);
    return null;
  });
  if (!channel?.messages?.fetch || !pending.messageId) {
    return { error: 'Não consegui encontrar a mensagem dos jornalistas para anexar a foto.' };
  }
  const message = await channel.messages.fetch(pending.messageId).catch((error) => {
    console.error(`[jornal] não consegui buscar a mensagem da manchete ${issueId}:`, error);
    return null;
  });
  if (!message) return { error: 'A mensagem dos jornalistas não está mais disponível para atualizar.' };

  const filename = imageFilename(attachment, issueId);
  const imageUrl = `attachment://${filename}`;
  const story = elo.saveJournalismStoryPhoto(issueId, userId, imageUrl);
  if (!story) return { error: 'A foto não está mais aguardando ou já foi enviada.' };

  try {
    await message.edit({
      ...msg(storyPanel(story), { allowedMentions: noMentions }),
      files: [new AttachmentBuilder(buffer, { name: filename })],
      attachments: [],
    });
  } catch (error) {
    elo.restoreJournalismStoryPhotoRequest(issueId, userId, channelId, attachment.url);
    console.error(`[jornal] não consegui atualizar a foto da manchete ${issueId}:`, error);
    return { error: 'Não consegui atualizar a mensagem dos jornalistas. A foto continua aguardando; tente enviá-la novamente.' };
  }
  try {
    await refreshRequestPanel(guild);
  } catch (error) {
    console.error('[jornal] não consegui atualizar o botão de foto após o envio:', error);
  }
  return { story, updated: true };
}

module.exports = {
  requestPanel,
  syncRequestPanel,
  refreshRequestPanel,
  publishRequest,
  requestPhoto,
  submitPhoto,
  issuePanel,
  storyPanel,
  downloadImage,
  imageFilename,
};
