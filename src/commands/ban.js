const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { canManageModeration } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { banPanel } = require('../utils/moderationPanels');
const drafts = require('../utils/moderationDrafts');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Abre o painel para banir um membro do servidor'),

  async execute(interaction) {
    if (!canManageModeration(interaction.member, 'moderation_ban')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem banir membros.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    drafts.reset(interaction.guildId, interaction.user.id, 'ban');
    return interaction.reply(banPanel());
  },
};
