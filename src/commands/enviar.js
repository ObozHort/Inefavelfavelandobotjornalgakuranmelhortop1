const { ChannelType, MessageFlags, SlashCommandBuilder } = require('discord.js');
const db = require('../db');
const { isStaff } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { publishQueuePanel } = require('../utils/queueStatusPanel');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('enviar')
    .setDescription('Envia painéis do bot em canais configurados')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('msgfila')
        .setDescription('Envia ou atualiza o painel da fila 1v1 ou 2v2')
        .addStringOption((option) =>
          option
            .setName('modo')
            .setDescription('Modo da fila')
            .setRequired(true)
            .addChoices(
              { name: '1v1', value: 'solo' },
              { name: '2v2', value: 'duo' },
            ),
        ),
    ),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff pode enviar o painel da fila.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (interaction.options.getSubcommand() !== 'msgfila') return undefined;
    const mode = interaction.options.getString('modo');
    const settings = db.getGuild(interaction.guildId).settings;
    const channelId = settings.channels[mode === 'solo' ? 'fila_solo' : 'fila_duo'];
    const channel = channelId ? await interaction.guild.channels.fetch(channelId).catch(() => null) : null;
    if (!channel || channel.type !== ChannelType.GuildText) {
      return interaction.reply({
        embeds: [errorEmbed('Configure um canal de texto em `/select_channel` para este modo de fila.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await publishQueuePanel(interaction.guild, mode);
    if (result.error) {
      return interaction.editReply({ embeds: [errorEmbed(result.error)] });
    }
    return interaction.editReply({ embeds: [successEmbed(`${result.updated ? 'Painel da fila atualizado' : 'Painel da fila enviado'} em ${channel}.`)] });
  },
};
