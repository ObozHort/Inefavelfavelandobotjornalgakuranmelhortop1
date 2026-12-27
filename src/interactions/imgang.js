const { MessageFlags } = require('discord.js');
const store = require('../store');
const { isStaff, canManageGang } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { panel, msg } = require('../utils/ui');
const { pendingGangImageUploads } = require('../utils/gangImageUploads');

module.exports = {
  prefix: 'imgang',
  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, gangId] = interaction.customId.split(':');
    if (action !== 'upload') return undefined;
    const gang = store.getGang(gangId);
    if (!gang || gang.guildId !== interaction.guildId || gang.status !== 'approved') {
      return interaction.reply({
        embeds: [errorEmbed('Essa gangue não está mais disponível.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (gang.ownerId !== interaction.user.id && !canManageGang(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Só o líder dessa gangue ou a staff pode alterar a imagem.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    const key = `${interaction.guildId}:${interaction.user.id}`;
    const pending = {
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      gangId,
      expiresAt: Date.now() + 2 * 60_000,
    };
    pendingGangImageUploads.set(key, pending);
    setTimeout(() => {
      if (pendingGangImageUploads.get(key) === pending) pendingGangImageUploads.delete(key);
    }, 2 * 60_000).unref?.();
    return interaction.reply({
      ...msg(panel({
        title: '📤 Envie a imagem da gangue',
        description: `Envie no chat deste canal um anexo PNG, JPG, WEBP ou GIF para **${gang.name}**. O link será salvo como imagem da gangue.`,
      }), { ephemeral: true, allowedMentions: { parse: [] } }),
    });
  },
};
