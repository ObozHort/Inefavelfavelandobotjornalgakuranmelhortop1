const { ChannelType, MessageFlags, SlashCommandBuilder } = require('discord.js');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { isStaff } = require('../utils/permissions');
const audioService = require('../utils/audioService');
const voiceService = require('../utils/voiceService');

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function orderedVoiceChannels(guild, targetChannel) {
  const channels = new Map([...guild.channels.cache.values()].map((channel) => [channel.id, channel]));
  channels.set(targetChannel.id, targetChannel);
  const categoryPosition = (channel) =>
    guild.channels.cache.get(channel.parentId)?.position ?? channel.parent?.position ?? -1;
  return [...channels.values()]
    .filter((channel) => channel.type === ChannelType.GuildVoice)
    .sort((left, right) =>
      categoryPosition(left) - categoryPosition(right) ||
      left.position - right.position ||
      left.id.localeCompare(right.id),
    );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('elevador')
    .setDescription('Leva o bot de call em call até sua call e toca o MP3 salvo'),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff pode mover o bot entre canais de voz.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    const targetChannel = interaction.member.voice?.channel;
    if (!targetChannel || targetChannel.type !== ChannelType.GuildVoice) {
      return interaction.reply({
        embeds: [errorEmbed('Entre em um canal de voz comum antes de usar `/elevador`.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (!(await audioService.hasAudio(interaction.guildId))) {
      return interaction.reply({
        embeds: [errorEmbed('Envie primeiro um MP3 pelo comando `/audio`.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const channels = orderedVoiceChannels(interaction.guild, targetChannel);
    const targetIndex = channels.findIndex((channel) => channel.id === targetChannel.id);
    if (targetIndex < 0) {
      return interaction.reply({
        embeds: [errorEmbed('Não consegui localizar sua call na lista de canais de voz.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const skipped = [];
    for (const [index, channel] of channels.slice(0, targetIndex + 1).entries()) {
      let connection;
      try {
        connection = await voiceService.join(interaction.guild, channel, {
          autoPlay: false,
          requireSpeak: channel.id === targetChannel.id,
        });
      } catch (error) {
        if (channel.id === targetChannel.id) {
          return interaction.editReply({
            embeds: [errorEmbed(`Não consegui chegar à sua call: ${error.message}`)],
          });
        }
        skipped.push(channel.name);
        continue;
      }

      if (channel.id === targetChannel.id) {
        try {
          await audioService.play(interaction.guildId, connection);
        } catch (error) {
          return interaction.editReply({ embeds: [errorEmbed(error.message || 'Cheguei à sua call, mas não consegui tocar o MP3.')] });
        }
      } else if (index < targetIndex) {
        await pause(600);
      }
    }

    const skippedNote = skipped.length
      ? ` Pulei ${skipped.length} call(s) sem acesso do bot: ${skipped.join(', ')}.`
      : '';
    return interaction.editReply({
      embeds: [successEmbed(`Elevador concluído: cheguei à sua call **${targetChannel.name}** e comecei a tocar o MP3.${skippedNote}`)],
    });
  },
};
