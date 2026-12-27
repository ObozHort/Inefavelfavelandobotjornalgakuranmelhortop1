const { SlashCommandBuilder } = require('discord.js');
const elo = require('../eloStore');
const { msg } = require('../utils/ui');
const { homePanel } = require('../utils/teamPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('2v2')
    .setDescription('Abre diretamente o seu hub do 2v2'),

  async execute(interaction) {
    const mode = 'duo';
    const panel = homePanel(
      interaction.guild,
      interaction.user,
      mode,
      elo.getPlayer(interaction.guildId, interaction.user.id, mode),
    );
    return interaction.reply(msg(panel, { ephemeral: true, allowedMentions: { parse: [] } }));
  },
};
