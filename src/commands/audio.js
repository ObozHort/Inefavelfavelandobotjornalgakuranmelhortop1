const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { errorEmbed } = require('../utils/embeds');
const { isStaff } = require('../utils/permissions');
const audioService = require('../utils/audioService');
const { buildAudioPanel } = require('../utils/audioPanel');
const { msg } = require('../utils/ui');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('audio')
    .setDescription('Envia um MP3 e abre o painel privado de reprodução')
    .addAttachmentOption((option) => option
      .setName('mp3')
      .setDescription('Arquivo MP3 de até 20 MB para este servidor')
      .setRequired(false)),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff pode configurar e controlar o áudio do servidor.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const attachment = interaction.options.getAttachment('mp3');
    if (attachment) {
      try {
        audioService.stop(interaction.guildId);
        await audioService.saveUpload(interaction.guildId, attachment);
      } catch (error) {
        return interaction.editReply({ embeds: [errorEmbed(error.message)] });
      }
    }
    return interaction.editReply(msg(
      await buildAudioPanel(interaction.guildId, interaction.user.id),
      { allowedMentions: { parse: [] } },
    ));
  },
};
