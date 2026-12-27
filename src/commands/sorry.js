const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const voiceService = require('../utils/voiceService');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('sorry')
    .setDescription('Faz o bot sair do canal de voz'),

  async execute(interaction) {
    try {
      const left = await voiceService.leave(interaction.guild);
      return interaction.reply({
        embeds: [left ? successEmbed('Saí do canal de voz.') : errorEmbed('Não estou em um canal de voz.')],
        flags: MessageFlags.Ephemeral,
      });
    } catch (error) {
      return interaction.reply({
        embeds: [errorEmbed(error.message || 'Não consegui sair do canal de voz.')],
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
