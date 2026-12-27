const db = require('../db');
const { pendingWelcomeUploads, uploadKey } = require('../utils/welcomeUploads');
const { isAdmin } = require('../utils/permissions');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { getWelcomeSettings } = require('../commands/mensagem');
const { saveImage } = require('../utils/welcomeAssets');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    if (!message.guild || message.author.bot) return;
    const key = uploadKey(message.guild.id, message.author.id);
    const pending = pendingWelcomeUploads.get(key);
    if (!pending) return;
    if (pending.channelId !== message.channelId) return;
    if (pending.expiresAt < Date.now()) {
      pendingWelcomeUploads.delete(key);
      return;
    }
    if (!isAdmin(message.member)) {
      pendingWelcomeUploads.delete(key);
      await message.reply({ embeds: [errorEmbed('Somente um administrador pode enviar a imagem de entrada.')] });
      return;
    }
    const image = message.attachments.find((attachment) =>
      attachment.contentType?.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif)$/i.test(attachment.name || ''),
    );
    if (!image) {
      await message.reply({ embeds: [errorEmbed('Não encontrei uma imagem anexada. Envie um arquivo de imagem neste canal.')] });
      return;
    }
    const kind = pending.kind === 'banner' ? 'banner' : 'image';
    try {
      const asset = await saveImage(message.guild.id, kind, image.url);
      const settings = getWelcomeSettings(message.guild.id);
      if (kind === 'banner') {
        settings.bannerUrl = image.url;
        settings.bannerAsset = asset;
      } else {
        settings.imageUrl = image.url;
        settings.imageAsset = asset;
      }
      pendingWelcomeUploads.delete(key);
      db.save();
      await message.reply({
        embeds: [successEmbed(kind === 'banner'
          ? 'Banner salvo abaixo do avatar para as próximas mensagens de entrada.'
          : 'Imagem salva para as mensagens de entrada.')],
      });
    } catch (error) {
      console.error(`[entrada] não consegui salvar a imagem ${kind} para ${message.guild.id}:`, error);
      await message.reply({
        embeds: [errorEmbed(`Não consegui salvar a imagem. ${error.message}`)],
      });
    }
  },
};
