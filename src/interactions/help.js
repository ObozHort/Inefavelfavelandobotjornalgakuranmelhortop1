const { helpPayload } = require('../utils/help');
const { canUseConfiguredCommand } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { MessageFlags } = require('discord.js');

module.exports = {
  prefix: 'help',

  async handle(interaction) {
    if (!interaction.isButton()) return undefined;
    const [, action, requestedPage] = interaction.customId.split(':');
    if (action !== 'page') return undefined;
    if (!interaction.inGuild() || !canUseConfiguredCommand(interaction.member, 'command_help', {
      publicWhenUnconfigured: true,
    })) {
      return interaction.reply({
        embeds: [errorEmbed('Você não tem um cargo autorizado a usar `/help`.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.update(helpPayload(
      interaction.client.commands.values(),
      Number(requestedPage),
    ));
  },
};
