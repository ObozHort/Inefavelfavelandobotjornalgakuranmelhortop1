const store = require('../store');
const { canManageGang } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { pendingGangImageUploads } = require('../utils/gangImageUploads');
const { stableDiscordAttachmentUrl } = require('../utils/discordImages');

const isImage = (attachment) =>
  attachment.contentType?.toLowerCase().startsWith('image/') ||
  /\.(png|jpe?g|gif|webp|avif)$/i.test(attachment.name || '');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    if (!message.guild || message.author.bot) return;
    const key = `${message.guild.id}:${message.author.id}`;
    const pending = pendingGangImageUploads.get(key);
    if (!pending || pending.channelId !== message.channelId) return;
    if (pending.expiresAt < Date.now()) {
      pendingGangImageUploads.delete(key);
      return;
    }
    const gang = store.getGang(pending.gangId);
    if (!gang || gang.guildId !== message.guild.id || gang.status !== 'approved') {
      pendingGangImageUploads.delete(key);
      await message.reply({ embeds: [errorEmbed('A gangue não está mais disponível para alteração.')] });
      return;
    }
    if (gang.ownerId !== message.author.id && !canManageGang(message.member)) {
      pendingGangImageUploads.delete(key);
      await message.reply({ embeds: [errorEmbed('Só o líder dessa gangue ou a staff pode alterar a imagem.')] });
      return;
    }
    const image = [...message.attachments.values()].find(isImage);
    if (!image) {
      if (!message.attachments.size) return;
      return message.reply({ embeds: [errorEmbed('Envie um arquivo de imagem ou GIF como anexo.')] });
    }
    store.updateGang(gang.id, { photoUrl: stableDiscordAttachmentUrl(image.url) });
    pendingGangImageUploads.delete(key);
    return message.reply({ embeds: [successEmbed(`Imagem da gangue **${gang.name}** atualizada.`)] });
  },
};
