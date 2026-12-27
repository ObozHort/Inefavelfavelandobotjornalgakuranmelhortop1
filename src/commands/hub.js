const { SlashCommandBuilder } = require('discord.js');
const elo = require('../eloStore');
const { msg } = require('../utils/ui');
const { hubPanel } = require('../utils/hubPanel');
const soloPanels = require('../utils/eloPanels');
const teamPanels = require('../utils/teamPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('hub')
    .setDescription('Abre o hub ou vai direto para o modo 1v1 ou 2v2')
    .addStringOption((option) =>
      option
        .setName('modo')
        .setDescription('Modo competitivo que deseja abrir')
        .addChoices(
          { name: '1v1', value: 'solo' },
          { name: '2v2', value: 'duo' },
        ),
    ),

  async execute(interaction) {
    const mode = interaction.options.getString('modo');
    let panel;

    if (mode === 'solo') {
      panel = soloPanels.soloPanel(
        interaction.guild,
        interaction.user,
        elo.getPlayer(interaction.guildId, interaction.user.id),
      );
    } else if (mode === 'duo') {
      panel = teamPanels.homePanel(
        interaction.guild,
        interaction.user,
        mode,
        elo.getPlayer(interaction.guildId, interaction.user.id, mode),
      );
    } else {
      panel = hubPanel(interaction.guild, interaction.user);
    }

    return interaction.reply(
      msg(panel, { ephemeral: true, allowedMentions: { parse: [] } }),
    );
  },
};
