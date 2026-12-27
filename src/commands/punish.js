const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { canManageModeration } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { reportPanel } = require('../utils/punishmentReportPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('punish')
    .setDescription('Configura os relatórios de punições')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('msg')
        .setDescription('Escolhe o canal e edita o modelo do relatório de punição'),
    ),

  async execute(interaction) {
    if (!canManageModeration(interaction.member, 'moderation_automod')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff autorizada ou administradores podem configurar os relatórios.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(reportPanel(interaction.guildId));
  },
};
