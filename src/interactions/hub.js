const { MessageFlags } = require('discord.js');
const { warnEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const { hubPanel } = require('../utils/hubPanel');

const isEphemeral = (interaction) => interaction.message?.flags?.has(MessageFlags.Ephemeral);

module.exports = {
  prefix: 'hub',

  async handle(interaction) {
    const [, action, arg] = interaction.customId.split(':');
    if (!interaction.inGuild()) return undefined;

    // hub:open navega dentro de uma mensagem so sua; hub:new (painel publico) abre uma nova
    if (action === 'open' || action === 'new') {
      const payload = msg(hubPanel(interaction.guild, interaction.user), { allowedMentions: { parse: [] } });
      if (action === 'open' && isEphemeral(interaction)) return interaction.update(payload);
      return interaction.reply(msg(hubPanel(interaction.guild, interaction.user), { ephemeral: true }));
    }

    if (action === 'soon') {
      const names = { '1v1': 'O modo 1v1', ranking: 'O ranking', partidas: 'As partidas' };
      return interaction.reply({
        embeds: [warnEmbed(`${names[arg] ?? 'Essa area'} ainda esta em construcao e chega nas proximas etapas.`)],
        flags: MessageFlags.Ephemeral,
      });
    }
    return undefined;
  },
};
