const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { errorEmbed } = require('../utils/embeds');
const { canUseConfiguredCommand } = require('../utils/permissions');
const { helpPayload } = require('../utils/help');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('Mostra os comandos do bot e como usá-los, em páginas'),

  async execute(interaction) {
    if (!canUseConfiguredCommand(interaction.member, 'command_help', {
      publicWhenUnconfigured: true,
    })) {
      return interaction.reply({
        embeds: [errorEmbed('Você não tem um cargo autorizado a usar `/help`.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(helpPayload(interaction.client.commands.values(), 0, {
      ephemeral: true,
    }));
  },
};
