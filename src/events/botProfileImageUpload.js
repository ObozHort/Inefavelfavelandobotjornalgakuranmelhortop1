const { pendingBotProfileUploads, uploadKey } = require('../utils/botProfileUploads');
const { isAdmin } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');

const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
const IMAGE_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);

const isImage = (attachment) =>
  attachment.contentType?.toLowerCase().startsWith('image/') ||
  /\.(png|jpe?g|gif)$/i.test(attachment.name || '');

async function downloadImage(attachment) {
  if (Number.isFinite(attachment.size) && attachment.size > MAX_IMAGE_SIZE) {
    throw new Error('IMAGE_TOO_LARGE');
  }

  const url = new URL(attachment.url);
  if (url.protocol !== 'https:' || !IMAGE_HOSTS.has(url.hostname)) {
    throw new Error('INVALID_IMAGE_URL');
  }

  const response = await fetch(url);
  if (!response.ok) throw new Error('IMAGE_DOWNLOAD_FAILED');

  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_SIZE) {
    throw new Error('IMAGE_TOO_LARGE');
  }
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('image/')) {
    throw new Error('UNSUPPORTED_IMAGE');
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > MAX_IMAGE_SIZE) {
    throw new Error(buffer.length ? 'IMAGE_TOO_LARGE' : 'UNSUPPORTED_IMAGE');
  }
  return buffer;
}

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    if (!message.guild || message.author.bot) return;
    const key = uploadKey(message.guild.id, message.author.id);
    const pending = pendingBotProfileUploads.get(key);
    if (!pending || pending.channelId !== message.channelId) return;
    if (pending.expiresAt < Date.now()) {
      pendingBotProfileUploads.delete(key);
      return;
    }
    if (!isAdmin(message.member)) {
      pendingBotProfileUploads.delete(key);
      await message.reply({ embeds: [errorEmbed('Apenas administradores podem enviar a imagem do perfil do bot.')] });
      return;
    }

    const image = [...message.attachments.values()].find(isImage);
    if (!image) {
      await message.reply({ embeds: [errorEmbed('Envie um arquivo PNG, JPG ou GIF como anexo.')] });
      return;
    }

    try {
      const buffer = await downloadImage(image);
      await message.guild.members.editMe({
        [pending.kind]: buffer,
        reason: `Perfil do bot atualizado por ${message.author.id}`,
      });
      pendingBotProfileUploads.delete(key);
      await message.reply({
        embeds: [successEmbed(pending.kind === 'banner'
          ? 'Banner do bot atualizado somente neste servidor.'
          : 'Foto do bot atualizada somente neste servidor.')],
      });
    } catch (error) {
      if (!['IMAGE_TOO_LARGE', 'INVALID_IMAGE_URL', 'IMAGE_DOWNLOAD_FAILED', 'UNSUPPORTED_IMAGE'].includes(error.message)) {
        console.error(`[bot-profile] falha ao atualizar ${pending.kind} no servidor ${message.guild.id}:`, error);
      }
      const description = error.message === 'IMAGE_TOO_LARGE'
        ? 'A imagem excede o limite de 8 MB.'
        : error.message === 'UNSUPPORTED_IMAGE'
          ? 'Não consegui ler essa imagem. Envie um PNG, JPG ou GIF válido.'
          : 'Não consegui atualizar o perfil do bot. Tente outra imagem ou verifique a resposta do Discord.';
      await message.reply({ embeds: [errorEmbed(description)] });
    }
  },
};
