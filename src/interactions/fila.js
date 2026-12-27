const { MessageFlags } = require('discord.js');
const { msg } = require('../utils/ui');
const { listPanel } = require('../utils/queueStatusPanel');

module.exports = {
  prefix: 'fila',
  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, mode, page] = interaction.customId.split(':');
    if (action !== 'open' || !['solo', 'duo'].includes(mode)) return undefined;
    const content = await listPanel(interaction.guild, mode, page);
    const payload = msg(content, { allowedMentions: { parse: [] } });
    if (interaction.message?.flags?.has(MessageFlags.Ephemeral)) return interaction.update(payload);
    return interaction.reply({ ...payload, flags: payload.flags | MessageFlags.Ephemeral });
  },
};
