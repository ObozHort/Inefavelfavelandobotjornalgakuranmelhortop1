const { MessageFlags } = require('discord.js');
const { CHANNEL_FUNCTIONS } = require('../config');
const command = require('../commands/select_channel');
const { errorEmbed } = require('../utils/embeds');
const { canUseConfiguredCommand } = require('../utils/permissions');
const { msg } = require('../utils/ui');

async function handle(interaction) {
  if (!interaction.inGuild() || !canUseConfiguredCommand(interaction.member, 'command_select_channel')) {
    return interaction.reply({
      embeds: [errorEmbed('Apenas administradores ou cargos autorizados em `/select_cargo` podem configurar canais do bot.')],
      flags: MessageFlags.Ephemeral,
    });
  }

  const [, action, argument] = interaction.customId.split(':');
  if (action === 'search' && interaction.isButton()) {
    return interaction.showModal(command.searchModal());
  }

  if (action === 'search' && interaction.isModalSubmit()) {
    const query = interaction.fields.getTextInputValue('query').trim();
    if (!query) {
      return interaction.reply({
        embeds: [errorEmbed('Digite um nome ou trecho para pesquisar.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.update(msg(command.buildPanel(0, null, interaction.guildId, query)));
  }

  if (action === 'page') {
    const page = Number.parseInt(argument, 10);
    if (!Number.isInteger(page) || page < 0) return undefined;
    return interaction.update(msg(command.buildPanel(page, null, interaction.guildId)));
  }

  if (action === 'function') {
    const page = Number.parseInt(argument, 10);
    const functionKey = interaction.values?.[0];
    if (!Number.isInteger(page) || page < 0 || !CHANNEL_FUNCTIONS[functionKey]) return undefined;
    return interaction.update(msg(command.buildPanel(page, functionKey, interaction.guildId)));
  }

  if (action === 'target') {
    const functionKey = argument;
    if (!CHANNEL_FUNCTIONS[functionKey] || !interaction.values?.[0]) return undefined;
    const channel = interaction.guild.channels.cache.get(interaction.values[0]) ||
      await interaction.guild.channels.fetch(interaction.values[0]);
    if (!channel) {
      return interaction.reply({
        embeds: [errorEmbed('Não encontrei esse canal. Abra o painel e tente novamente.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return command.execute(interaction, { funcao: functionKey, canal: channel });
  }

  return undefined;
}

module.exports = { prefix: 'select_channel', handle };
