// Navegacao da Glad: perfil da guilda (Elo da gangue), ranks, ranking e historico.
// A Glad nao tem fila: o pedido e o aceite ficam em gl:* (src/interactions/gl.js). customId: ew:<acao>[:<arg>]
const { MessageFlags } = require('discord.js');
const { msg } = require('../utils/ui');
const P = require('../utils/warPanels');

const noMentions = { parse: [] };
const isEphemeral = (interaction) => interaction.message?.flags?.has(MessageFlags.Ephemeral);

function show(interaction, container) {
  if (isEphemeral(interaction)) return interaction.update(msg(container, { allowedMentions: noMentions }));
  return interaction.reply(msg(container, { ephemeral: true, allowedMentions: noMentions }));
}

module.exports = {
  prefix: 'ew',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const { guild, user } = interaction;
    const [, action, arg, detail] = interaction.customId.split(':');

    switch (action) {
      case 'home':
        return show(interaction, P.homePanel(guild, user, arg));
      case 'ranks':
        return show(interaction, P.ranksPanel(guild, user));
      case 'rank':
        return show(interaction, P.rankingPanel(guild, user, arg));
      case 'hist':
        return show(interaction, P.historyPanel(guild, user, detail ?? arg, detail ? arg : undefined));
      default:
        return undefined;
    }
  },
};
