const { Events, PermissionFlagsBits } = require('discord.js');
const db = require('../db');
const elo = require('../eloStore');
const headlineRequestService = require('../utils/headlineRequestService');
const { panel, msg } = require('../utils/ui');

const isImage = (attachment) =>
  attachment.contentType?.toLowerCase().startsWith('image/') ||
  /\.(png|jpe?g|gif|webp|avif)$/i.test(attachment.name || '');

async function notifyPrivately(user, title, description, color = 0x5865f2) {
  try {
    await user.send({
      ...msg(panel({ title, description, color }), { allowedMentions: { parse: [] } }),
    });
    return true;
  } catch (error) {
    console.error(`[jornal] não consegui enviar confirmação privada para ${user.id}:`, error);
    return false;
  }
}

async function deleteUpload(message) {
  try {
    await message.delete();
    return true;
  } catch (error) {
    console.error(`[jornal] não consegui apagar o anexo enviado por ${message.author.id}:`, error);
    return false;
  }
}

async function getCleanupContext(message) {
  let botMember = message.guild.members.me;
  if (!botMember) {
    try {
      botMember = await message.guild.members.fetchMe();
    } catch (error) {
      console.error('[jornal] não consegui verificar as permissões do bot no canal de fotos:', error);
      return { error: 'Não consegui verificar as permissões do bot. Avise a staff antes de reenviar a foto.' };
    }
  }

  const permissions = botMember.permissionsIn(message.channel);
  if (
    !permissions.has(PermissionFlagsBits.ManageMessages) ||
    !permissions.has(PermissionFlagsBits.ReadMessageHistory)
  ) {
    return {
      error: 'A foto não foi encaminhada. O bot precisa das permissões **Gerenciar mensagens** e **Ver histórico de mensagens** neste canal para remover o upload e limpar as mensagens de acompanhamento.',
    };
  }

  const panelRef = db.getGuild(message.guild.id).settings.panels?.gladHeadlineRequest;
  if (panelRef?.channelId !== message.channelId || !panelRef.messageId) {
    return {
      error: 'A foto não foi encaminhada porque não encontrei o painel permanente “Pedir manchete” neste canal. Peça à staff para configurar o canal novamente.',
    };
  }

  return { botUserId: botMember.id, panelMessageId: panelRef.messageId };
}

async function deleteOtherBotMessages(channel, botUserId, protectedMessageId) {
  let before;
  let deleted = 0;
  let failed = 0;

  while (true) {
    let messages;
    try {
      messages = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    } catch (error) {
      console.error(`[jornal] não consegui listar mensagens para limpar em ${channel.id}:`, error);
      return { deleted, failed: failed + 1 };
    }

    if (!messages.size) break;
    const page = [...messages.values()];
    for (const existing of page) {
      if (existing.id === protectedMessageId || existing.author?.id !== botUserId) continue;
      try {
        await existing.delete();
        deleted += 1;
      } catch (error) {
        failed += 1;
        console.error(`[jornal] não consegui apagar a mensagem de acompanhamento ${existing.id}:`, error);
      }
    }

    if (page.length < 100) break;
    const oldestId = page.reduce(
      (oldest, current) => BigInt(current.id) < BigInt(oldest) ? current.id : oldest,
      page[0].id,
    );
    if (oldestId === before) break;
    before = oldestId;
  }

  return { deleted, failed };
}

module.exports = {
  name: Events.MessageCreate,

  async execute(message) {
    if (!message.guild || message.author.bot) return;
    const story = elo.pendingJournalismStoryPhoto(
      message.guild.id,
      message.author.id,
      message.channelId,
    );
    if (!story) return;

    const attachments = [...message.attachments.values()];
    if (!attachments.length) return;
    const image = attachments.find(isImage);
    if (!image) {
      await deleteUpload(message);
      return notifyPrivately(
        message.author,
        '⚠️ Arquivo inválido',
        'Envie a foto como anexo de imagem (PNG, JPG, GIF, WEBP ou AVIF).',
        0xed4245,
      );
    }

    const cleanupContext = await getCleanupContext(message);
    if (cleanupContext.error) {
      return notifyPrivately(message.author, '⚠️ Não foi possível concluir', cleanupContext.error, 0xed4245);
    }

    const result = await headlineRequestService.submitPhoto(
      message.guild,
      story.id,
      message.author.id,
      message.channelId,
      image,
    );
    if (result.error) {
      return notifyPrivately(message.author, '⚠️ Não foi possível concluir', result.error, 0xed4245);
    }

    const deleted = await deleteUpload(message);
    const cleanup = await deleteOtherBotMessages(
      message.channel,
      cleanupContext.botUserId,
      cleanupContext.panelMessageId,
    );
    const description = deleted && cleanup.failed === 0
      ? 'Foto adicionada ao container dos jornalistas. O upload e as outras mensagens do bot foram apagados deste canal; o painel “Pedir manchete” foi mantido.'
      : `Foto adicionada ao container dos jornalistas. ${deleted ? 'O upload foi apagado.' : 'Não consegui apagar o upload; verifique se o bot ainda tem Gerenciar mensagens.'} ${cleanup.failed ? `Não consegui apagar ${cleanup.failed} outra(s) mensagem(ns) do bot; confira as permissões de histórico e exclusão no canal.` : 'As outras mensagens do bot foram apagadas e o painel “Pedir manchete” foi mantido.'}`;
    return notifyPrivately(message.author, '✅ Foto recebida', description, 0x57f287);
  },
};
