const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const db = require('../db');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const { leaderboardPanel } = require('../utils/forcedPanels');
const { isStaff } = require('../utils/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('forced')
    .setDescription('Publica e administra o painel de disputa pelo Top da Glad')
    .addSubcommand((subcommand) =>
      subcommand.setName('painel').setDescription('Publica o Top 10 e as disputas pelo ranking neste canal'),
    ),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem publicar esse painel.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (!interaction.channel?.send) {
      return interaction.reply({
        embeds: [errorEmbed('Não consigo publicar o painel neste canal.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const message = await interaction.channel.send(
      msg(leaderboardPanel(interaction.guild, interaction.user), { allowedMentions: { parse: [] } }),
    );
    const settings = db.getGuild(interaction.guildId).settings;
    settings.forced_leaderboard = {
      channelId: interaction.channelId,
      messageId: message.id,
    };
    db.save();
    return interaction.reply({
      embeds: [successEmbed(`Painel de disputa pelo Top publicado em ${interaction.channel}.`)],
      flags: MessageFlags.Ephemeral,
    });
  },
};
