const { SlashCommandBuilder } = require('discord.js');
const { isStaff } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const { getPresenceSettings } = require('../utils/botPresence');
const { settingsPanel } = require('../interactions/streamingPresence');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('edit_bot')
    .setDescription('Abre o painel para editar a atividade Transmitindo do bot'),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff pode editar a atividade do bot.')],
        ephemeral: true,
      });
    }

    return interaction.reply(msg(settingsPanel(getPresenceSettings()), {
      ephemeral: true,
      allowedMentions: { parse: [] },
    }));
  },
};
