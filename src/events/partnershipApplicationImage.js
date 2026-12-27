const path = require('node:path');
const applications = require('../utils/partnershipApplications');
const { msg } = require('../utils/ui');

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_NAME = /\.(png|jpe?g|gif|webp|avif)$/i;

function isImage(attachment) {
  return attachment.contentType?.toLowerCase().startsWith('image/') || IMAGE_NAME.test(attachment.name || '');
}

function safeFilename(attachment) {
  let name = path.basename(String(attachment.name || 'server-image.png'))
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 100);
  if (!IMAGE_NAME.test(name)) {
    const extension = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/gif': '.gif',
      'image/webp': '.webp',
      'image/avif': '.avif',
    }[attachment.contentType?.toLowerCase()] ?? '.png';
    name = `server-image${extension}`;
  }
  return name;
}

async function downloadImage(attachment) {
  const url = new URL(attachment.url);
  if (!['cdn.discordapp.com', 'attachments.discordapp.net', 'media.discordapp.net'].includes(url.hostname)) {
    throw new Error('A imagem precisa ser um anexo hospedado pelo Discord.');
  }
  if (attachment.size > MAX_IMAGE_BYTES) throw new Error('A imagem deve ter no máximo 8 MB.');
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error('Não consegui baixar a imagem anexada.');
  const length = Number(response.headers.get('content-length') || 0);
  if (length > MAX_IMAGE_BYTES) throw new Error('A imagem deve ter no máximo 8 MB.');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) throw new Error('A imagem está vazia ou excede 8 MB.');
  return buffer;
}

async function notifyApplicant(user, message) {
  try {
    await user.send(message);
  } catch {
    // O fluxo continua disponível pelo prompt no canal, mesmo se as DMs estiverem fechadas.
  }
}

async function removeUploadPrompt(message, application, settings) {
  const promptId = application.upload_prompt_message_id;
  if (!promptId || promptId === settings?.panelMessageId) return;
  try {
    const prompt = await message.channel.messages.fetch(promptId);
    if (prompt?.author?.id === message.client?.user?.id) await prompt.delete();
  } catch (error) {
    console.warn(`[partnership] não consegui limpar o prompt ${promptId}:`, error.message);
  }
}

function attachmentValues(message) {
  return [...(message?.attachments?.values?.() ?? [])];
}

function findCopiedImage(message, filename) {
  const attachments = attachmentValues(message);
  const named = attachments.find((file) => file.name?.toLowerCase() === filename.toLowerCase());
  if (named?.url) return named;
  return attachments.length === 1 && attachments[0].url ? attachments[0] : null;
}

async function removeCreatedMessage(createdMessage) {
  if (!createdMessage?.delete) return;
  try {
    await createdMessage.delete();
  } catch (error) {
    console.error(`[partnership] não consegui remover a mensagem incompleta ${createdMessage.id}:`, error);
  }
}

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    if (!message.guild || message.author.bot) return;
    const application = applications.getWaitingApplication(
      message.guild.id,
      message.author.id,
      message.channelId,
    );
    if (!application) return;

    const attachment = [...message.attachments.values()].find(isImage);
    if (!attachment) return;
    if (message.deletable === false) {
      console.error(`[partnership] não posso processar a imagem ${message.id}: falta Gerenciar mensagens em ${message.channelId}.`);
      await notifyApplicant(
        message.author,
        'Não consigo encaminhar sua imagem com segurança porque o bot não pode apagá-la deste canal. Peça à administração para habilitar **Gerenciar mensagens** e tente novamente.',
      );
      return;
    }

    let started = false;
    let forwarded = false;
    let reviewMessage = null;
    let copiedImageMessage = null;
    try {
      const buffer = await downloadImage(attachment);
      const reviewChannel = await message.guild.channels.fetch(application.review_channel_id);
      if (!reviewChannel?.send) throw new Error('O canal de revisão configurado não está disponível.');
      if (!applications.beginImageFinalization(application.id, attachment.url)) return;
      started = true;

      const filename = safeFilename(attachment);
      const roleIds = applications.getStaffRoleIds(message.guild);
      const staffPing = roleIds.map((id) => `<@&${id}>`).join(' ');
      copiedImageMessage = await reviewChannel.send({
        content: `Imagem do servidor · aplicação ${application.id}`,
        files: [applications.makeImageAttachment(buffer, filename)],
        allowedMentions: { parse: [] },
      });
      let copiedImage = findCopiedImage(copiedImageMessage, filename);
      if (!copiedImage && reviewChannel.messages?.fetch) {
        const refreshedMessage = await reviewChannel.messages.fetch(copiedImageMessage.id);
        copiedImage = findCopiedImage(refreshedMessage, filename);
        if (copiedImage) copiedImageMessage = refreshedMessage;
      }
      if (!copiedImage?.url) {
        throw new Error(
          `O Discord não confirmou o anexo copiado para a equipe (anexos detectados: ${attachmentValues(copiedImageMessage).length}).`,
        );
      }
      reviewMessage = await reviewChannel.send(msg(
        applications.buildReviewPanel(application, {
          image: copiedImage.url,
          staffPing,
          disabled: true,
        }),
        { allowedMentions: { parse: [], roles: roleIds } },
      ));
      const saved = applications.setReviewMessage(
        application.id,
        reviewChannel.id,
        reviewMessage.id,
        copiedImage.url,
      );
      if (!saved) throw new Error('A imagem foi copiada, mas a aplicação não pôde ser registrada.');
      const persistedApplication = applications.getApplication(application.id);

      await reviewMessage.edit(msg(
        applications.buildReviewPanel(persistedApplication, { staffPing }),
        { allowedMentions: { parse: [], roles: roleIds } },
      ));
      await message.channel.send(msg(
        applications.buildPublicationFormatPanel(persistedApplication),
        { allowedMentions: { users: [] } },
      ));
      forwarded = true;
      await message.delete();
      await removeUploadPrompt(message, application, applications.getPanelSettings(message.guild.id));
    } catch (error) {
      if (started && !forwarded) {
        applications.restoreImageWait(application.id);
        await removeCreatedMessage(reviewMessage);
        await removeCreatedMessage(copiedImageMessage);
      }
      if (forwarded) {
        console.error(`[partnership] aplicação ${application.id} foi encaminhada, mas a imagem enviada pelo usuário não foi apagada:`, error);
        await notifyApplicant(
          message.author,
          'Sua aplicação e imagem foram encaminhadas para a equipe, mas não consegui apagar a foto deste canal. Peça à administração para dar ao bot a permissão **Gerenciar mensagens** no canal do formulário.',
        );
        return;
      }
      console.error(`[partnership] falha ao encaminhar a imagem da aplicação ${application.id}:`, error);
      await notifyApplicant(
        message.author,
        `Não consegui finalizar sua aplicação: ${error.message}. O arquivo não foi apagado; verifique o canal e tente novamente.`,
      );
    }
  },
  attachmentValues,
  findCopiedImage,
};
