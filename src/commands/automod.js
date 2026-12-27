const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { canManageModeration } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { automodPanel } = require('../utils/moderationPanels');
const drafts = require('../utils/moderationDrafts');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('automod')
    .setDescription('Abre o painel de configuração do AutoMod'),

  async execute(interaction) {
    if (!canManageModeration(interaction.member, 'moderation_automod')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem configurar o AutoMod.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    drafts.reset(interaction.guildId, interaction.user.id, 'automod');
    return interaction.reply(automodPanel(interaction.guildId));
  },
};
