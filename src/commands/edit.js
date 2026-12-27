const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { isStaff } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const { editForcedPositionsPanel } = require('../utils/forcedPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('edit')
    .setDescription('Edita configurações do bot')
    .addSubcommand((subcommand) =>
      subcommand.setName('forced').setDescription('Altera manualmente as posições do Top Forced'),
    ),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff pode editar as posições do Top Forced.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply({
      ...msg(editForcedPositionsPanel(interaction.guildId), { ephemeral: true }),
    });
  },
};
