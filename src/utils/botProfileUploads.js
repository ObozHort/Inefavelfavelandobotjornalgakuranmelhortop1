const { isAdmin } = require('./permissions');
const { errorEmbed } = require('./embeds');
const { panel, msg } = require('./ui');

const pendingBotProfileUploads = new Map();
const UPLOAD_TIMEOUT_MS = 2 * 60 * 1000;

const uploadKey = (guildId, userId) => `${guildId}:${userId}`;

function startBotProfileUpload(interaction, kind) {
  if (!interaction.inGuild()) {
    return interaction.reply({ embeds: [errorEmbed('Use este comando dentro de um servidor.')], ephemeral: true });
  }
  if (!isAdmin(interaction.member)) {
    return interaction.reply({ embeds: [errorEmbed('Apenas administradores podem alterar o perfil do bot.')], ephemeral: true });
  }

  const key = uploadKey(interaction.guildId, interaction.user.id);
  const expiresAt = Date.now() + UPLOAD_TIMEOUT_MS;
  pendingBotProfileUploads.set(key, {
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    kind,
    expiresAt,
  });
  setTimeout(() => {
    if (pendingBotProfileUploads.get(key)?.expiresAt === expiresAt) {
      pendingBotProfileUploads.delete(key);
    }
  }, UPLOAD_TIMEOUT_MS).unref?.();

  const isBanner = kind === 'banner';
  return interaction.reply({
    ...msg(
      panel({
        title: isBanner ? '🌄 Banner do bot neste servidor' : '🖼️ Foto do bot neste servidor',
        description: 'Envie uma imagem PNG, JPG ou GIF como anexo neste canal nos próximos 2 minutos. Tamanho máximo: 8 MB. A alteração vale somente para este servidor.',
      }),
      { ephemeral: true },
    ),
  });
}

module.exports = {
  pendingBotProfileUploads,
  uploadKey,
  startBotProfileUpload,
};
