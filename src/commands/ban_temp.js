const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { canManageModeration } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { banPanel } = require('../utils/moderationPanels');
const drafts = require('../utils/moderationDrafts');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ban_temp')
    .setDescription('Aplica o cargo permanente de ban temp a um membro'),

  async execute(interaction) {
    if (!canManageModeration(interaction.member, 'moderation_ban_temp')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem aplicar ban temp.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    drafts.reset(interaction.guildId, interaction.user.id, 'bantemp');
    return interaction.reply(banPanel({}, null, { temp: true }));
  },
};
