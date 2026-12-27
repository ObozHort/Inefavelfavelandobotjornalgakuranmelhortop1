const { buildLeaderboardMessage, isLbMode } = require('../utils/leaderboard');

// lb:refresh:<modo> (botao Atualizar). lb:refresh sem modo = 1v1.
module.exports = {
  prefix: 'lb',

  async handle(interaction) {
    const [, action, modeArg, pageArg] = interaction.customId.split(':');
    if (action === 'mode') {
      return interaction.reply({
        content: 'A troca de modo pelo leaderboard foi removida. Use /leaderboard para criar um ranking em outro modo.',
        ephemeral: true,
      });
    }
    if (action !== 'refresh' && action !== 'page') return undefined;

    let mode = modeArg;
    if (!isLbMode(mode)) mode = 'solo';
    const page = Number.parseInt(pageArg, 10);

    await interaction.deferUpdate();
    const message = await buildLeaderboardMessage(interaction.guild, mode, Number.isNaN(page) ? 0 : page);
    // attachments: [] remove a imagem antiga antes de anexar a nova
    return interaction.editReply({ ...message, attachments: [] });
  },
};
