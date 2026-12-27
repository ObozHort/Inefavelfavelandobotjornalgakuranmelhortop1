const { MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const audioService = require('../utils/audioService');
const voiceService = require('../utils/voiceService');
const { isStaff } = require('../utils/permissions');
const { buildAudioPanel } = require('../utils/audioPanel');
const { msg } = require('../utils/ui');

async function handle(interaction) {
  if (!interaction.inGuild() || !isStaff(interaction.member)) {
    return interaction.reply({
      embeds: [errorEmbed('Apenas a staff pode controlar o áudio do servidor.')],
      flags: MessageFlags.Ephemeral,
    });
  }

  const [, action, ownerId] = interaction.customId.split(':');
  if (ownerId !== interaction.user.id) {
    return interaction.reply({
      embeds: [errorEmbed('Somente quem abriu o painel pode usar estes controles.')],
      flags: MessageFlags.Ephemeral,
    });
  }

  if (action === 'autoplay') {
    const enabled = !audioService.autoPlayEnabled(interaction.guildId);
    if (enabled && !(await audioService.hasAudio(interaction.guildId))) {
      return interaction.reply({
        embeds: [errorEmbed('Envie um MP3 pelo comando `/audio` antes de ativar a reprodução automática.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    audioService.setAutoPlay(interaction.guildId, enabled);
    return interaction.update(msg(
      await buildAudioPanel(interaction.guildId, ownerId, `Reprodução automática ${enabled ? 'ativada' : 'desativada'}.`),
      { allowedMentions: { parse: [] } },
    ));
  }

  if (action === 'play') {
    const voiceChannel = interaction.member.voice?.channel;
    if (!voiceChannel) {
      return interaction.reply({
        embeds: [errorEmbed('Entre em um canal de voz antes de tocar o MP3.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const connection = await voiceService.join(interaction.guild, voiceChannel, {
        autoPlay: false,
        requireSpeak: true,
      });
      await audioService.play(interaction.guildId, connection);
      return interaction.editReply({ embeds: [successEmbed(`Tocando **${audioService.getSettings(interaction.guildId).fileName}** em **${voiceChannel.name}**.`)] });
    } catch (error) {
      return interaction.editReply({ embeds: [errorEmbed(error.message || 'Não consegui tocar o MP3.') ] });
    }
  }

  if (action === 'stop') {
    audioService.stop(interaction.guildId);
    return interaction.update(msg(
      await buildAudioPanel(interaction.guildId, ownerId, 'Reprodução parada. O bot continua conectado à call.'),
      { allowedMentions: { parse: [] } },
    ));
  }

  if (action === 'delete') {
    audioService.stop(interaction.guildId);
    await audioService.deleteAudio(interaction.guildId);
    return interaction.update(msg(
      await buildAudioPanel(interaction.guildId, ownerId, 'MP3 removido e reprodução automática desativada.'),
      { allowedMentions: { parse: [] } },
    ));
  }

  return undefined;
}

module.exports = { prefix: 'audio', handle };
