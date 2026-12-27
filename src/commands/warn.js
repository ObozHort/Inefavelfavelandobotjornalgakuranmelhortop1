const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { canManageModeration } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { warnPanel } = require('../utils/moderationPanels');
const drafts = require('../utils/moderationDrafts');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Abre o painel para advertir um membro'),

  async execute(interaction) {
    if (!canManageModeration(interaction.member, 'moderation_warn')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem advertir membros.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    drafts.reset(interaction.guildId, interaction.user.id, 'warn');
    return interaction.reply(warnPanel(interaction.guildId, {}, null, {
      canConfigure: canManageModeration(interaction.member, 'moderation_automod'),
    }));
  },
};
