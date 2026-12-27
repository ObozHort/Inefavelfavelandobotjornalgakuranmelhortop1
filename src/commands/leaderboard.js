const { SlashCommandBuilder } = require('discord.js');
const { buildLeaderboardMessage } = require('../utils/leaderboard');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Mostra a imagem do leaderboard de um modo competitivo')
    .addStringOption((o) =>
      o
        .setName('modo')
        .setDescription('Qual modo (padrão: 1v1)')
        .addChoices(
          { name: '🥊 1v1', value: 'solo' },
          { name: '🤝 2v2', value: 'duo' },
          { name: '🏴 Glad', value: 'guild' },
        ),
    ),

  async execute(interaction) {
    await interaction.deferReply();
    const message = await buildLeaderboardMessage(interaction.guild, interaction.options.getString('modo') ?? 'solo');
    return interaction.editReply(message);
  },
};
