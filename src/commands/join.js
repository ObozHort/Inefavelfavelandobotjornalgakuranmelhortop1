const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const voiceService = require('../utils/voiceService');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('join')
    .setDescription('Faz o bot entrar no seu canal de voz'),

  async execute(interaction) {
    const voiceChannel = interaction.member?.voice?.channel;
    if (!voiceChannel) {
      return interaction.reply({
        embeds: [errorEmbed('Entre em um canal de voz antes de usar `/join`.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      await voiceService.join(interaction.guild, voiceChannel);
      return interaction.editReply({
        embeds: [successEmbed(`Entrei em **${voiceChannel.name}**.`)],
      });
    } catch (error) {
      return interaction.editReply({
        embeds: [errorEmbed(error.message || 'Não consegui entrar no canal de voz.')],
      });
    }
  },
};
