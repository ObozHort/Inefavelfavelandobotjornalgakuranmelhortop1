const { SlashCommandBuilder } = require('discord.js');
const elo = require('../eloStore');
const { msg } = require('../utils/ui');
const { soloPanel } = require('../utils/eloPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('1v1')
    .setDescription('Abre diretamente o seu hub do 1v1'),

  async execute(interaction) {
    const panel = soloPanel(
      interaction.guild,
      interaction.user,
      elo.getPlayer(interaction.guildId, interaction.user.id),
    );
    return interaction.reply(msg(panel, { ephemeral: true, allowedMentions: { parse: [] } }));
  },
};
