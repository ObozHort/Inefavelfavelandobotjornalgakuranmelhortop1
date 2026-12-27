const { Events } = require('discord.js');
const elo = require('../eloStore');
const gladService = require('../utils/gladService');
const { msg, panel } = require('../utils/ui');

const isImage = (attachment) =>
  attachment.contentType?.toLowerCase().startsWith('image/') ||
  /\.(png|jpe?g|gif|webp|avif)$/i.test(attachment.name || '');

module.exports = {
  name: Events.MessageCreate,

  async execute(message) {
    if (!message.guild || message.author.bot) return;
    const glad = elo.getGladByWinnerChannel(message.channelId);
    if (!glad || !glad.photoRequestedAt || glad.sumImage || glad.summaryClosedAt) return;
    if (!gladService.canSubmitSummary(glad, message.author.id, message.member)) return;

    const attachments = [...message.attachments.values()];
    const image = attachments.find(isImage);
    if (!image) {
      if (!attachments.length) return;
      return message.reply({
        ...msg(
          panel({
            title: '⚠️ Arquivo inválido',
            description: 'Envie a foto como anexo de imagem (PNG, JPG, GIF, WEBP ou AVIF).',
            color: 0xed4245,
          }),
        ),
        allowedMentions: { parse: [] },
      });
    }

    const result = await gladService.submitPhoto(message.guild, glad, image, message.author.id);
    if (result.error) {
      return message.reply({
        ...msg(panel({ title: '⚠️ Não foi possível concluir', description: result.error, color: 0xed4245 })),
        allowedMentions: { parse: [] },
      });
    }
    const description = result.problems?.length
      ? 'Foto adicionada ao histórico. O ticket foi encerrado, mas houve um problema ao aplicar todo o arquivamento; a staff foi avisada.'
      : 'Foto adicionada ao histórico e ticket encerrado.';
    return message.reply({
      ...msg(panel({ title: '✅ Foto recebida', description, color: 0x57f287 })),
      allowedMentions: { parse: [] },
    });
  },
};
