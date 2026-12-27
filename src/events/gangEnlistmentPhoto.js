const { ButtonStyle, Events } = require('discord.js');
const store = require('../store');
const { msg, panel, btn } = require('../utils/ui');
const { pendingGangEnlistmentPhotos } = require('../utils/gangEnlistmentUploads');
const { submitDraftToApproval } = require('../interactions/gangs');
const { stableDiscordAttachmentUrl } = require('../utils/discordImages');

const isImage = (attachment) =>
  attachment.contentType?.toLowerCase().startsWith('image/') ||
  /\.(png|jpe?g|gif|webp|avif)$/i.test(attachment.name || '');

async function updatePrompt(message, messageId, container) {
  try {
    const prompt = await message.channel.messages.fetch(messageId);
    await prompt.edit(msg(container, { allowedMentions: { parse: [] } }));
    return true;
  } catch (error) {
    console.error(`[gangs] não consegui atualizar o pedido de foto ${messageId}:`, error);
    return false;
  }
}

module.exports = {
  name: Events.MessageCreate,

  async execute(message) {
    if (message.guild || message.author.bot) return;
    const pending = pendingGangEnlistmentPhotos.get(message.author.id);
    if (!pending) return;
    if (pending.expiresAt <= Date.now()) {
      pendingGangEnlistmentPhotos.delete(message.author.id);
      return message.reply({
        ...msg(panel({
          title: '⏳ Pedido de foto expirado',
          description: 'O rascunho do alistamento expirou. Inicie o alistamento novamente pelo servidor.',
          color: 0xfee75c,
        })),
        allowedMentions: { parse: [] },
      });
    }

    const attachments = [...message.attachments.values()];
    const image = attachments.find(isImage);
    if (!image) {
      if (!attachments.length) return;
      return message.reply({
        ...msg(panel({
          title: '⚠️ Arquivo inválido',
          description: 'Anexe uma imagem ou GIF (PNG, JPG, WEBP ou AVIF) para continuar.',
          color: 0xed4245,
        })),
        allowedMentions: { parse: [] },
      });
    }

    const draft = store.getDraft(message.author.id, pending.guildId);
    if (!draft) {
      pendingGangEnlistmentPhotos.delete(message.author.id);
      return message.reply({
        ...msg(panel({
          title: '⏳ Alistamento expirado',
          description: 'O rascunho expirou. Inicie o alistamento novamente pelo servidor.',
          color: 0xfee75c,
        })),
        allowedMentions: { parse: [] },
      });
    }

    const imageUrl = stableDiscordAttachmentUrl(image.url);
    draft.gang.photoUrl = imageUrl;
    store.saveDraft(message.author.id, pending.guildId, draft);
    const result = await submitDraftToApproval(
      message.client,
      message.author,
      pending.guildId,
      draft,
    );
    if (result.busy) return;
    if (result.error) {
      pendingGangEnlistmentPhotos.delete(message.author.id);
      const retryPanel = panel({
        title: '📷 Foto recebida; falta enviar a solicitação',
        description: `${result.error}\n\nA foto ficou salva no rascunho. Tente enviar novamente ou cancele o alistamento.`,
        color: 0xfee75c,
        image: imageUrl,
        buttons: [
          btn({ id: `gang:send:${pending.guildId}`, label: 'Tentar enviar solicitação', emoji: '📨', style: ButtonStyle.Success }),
          btn({ id: `gang:draftcancel:${pending.guildId}`, label: 'Cancelar', emoji: '✖️', style: ButtonStyle.Danger }),
        ],
      });
      if (!(await updatePrompt(message, pending.promptMessageId, retryPanel))) {
        return message.reply({
          ...msg(retryPanel, { allowedMentions: { parse: [] } }),
          allowedMentions: { parse: [] },
        });
      }
      return;
    }

    pendingGangEnlistmentPhotos.delete(message.author.id);
    const completedPanel = panel({
      title: '✅ Alistamento enviado',
      description:
        `A foto da gangue **${result.gang.name}** foi recebida e a solicitação completa foi enviada para a administração.`,
      color: 0x57f287,
      image: imageUrl,
    });
    if (!(await updatePrompt(message, pending.promptMessageId, completedPanel))) {
      return message.reply({
        ...msg(completedPanel, { allowedMentions: { parse: [] } }),
        allowedMentions: { parse: [] },
      });
    }
  },
};
