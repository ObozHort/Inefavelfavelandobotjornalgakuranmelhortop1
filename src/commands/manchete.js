const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { isStaff } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { CHANNEL_FUNCTIONS } = require('../config');
const db = require('../db');
const competitiveHeadlineService = require('../utils/competitiveHeadlineService');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('manchete')
    .setDescription('Configura os pedidos de manchete por vitórias competitivas')
    .setDefaultMemberPermissions(null)
    .addSubcommand((subcommand) =>
      subcommand
        .setName('comp1v12v2')
        .setDescription('Configura canal, ativação e mínimo de vitórias das manchetes 1v1 e 2v2'),
    ),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem configurar manchetes competitivas.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (interaction.options.getSubcommand() !== 'comp1v12v2') return undefined;

    const channelId = db.getGuild(interaction.guildId).settings.channels.manchete_comp1v12v2;
    if (!channelId) {
      return interaction.reply({
        embeds: [errorEmbed(`Configure primeiro \`/select_channel\` → **${CHANNEL_FUNCTIONS.manchete_comp1v12v2.label}**.`)],
        flags: MessageFlags.Ephemeral,
      });
    }
    const channel = await interaction.guild.channels.fetch(channelId).catch((error) => {
      console.error(`[manchete] não consegui buscar o canal de manchetes ${channelId}:`, error);
      return null;
    });
    if (!channel?.send || !channel.messages?.fetch) {
      return interaction.reply({
        embeds: [errorEmbed('O canal configurado para as manchetes não existe ou não está acessível ao bot.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    try {
      await competitiveHeadlineService.syncControlPanel(interaction.guild, channel);
    } catch (error) {
      console.error('[manchete] falha ao publicar o painel competitivo:', error);
      return interaction.reply({
        embeds: [errorEmbed('Não consegui publicar o painel. Confira as permissões do bot no canal selecionado.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply({
      embeds: [successEmbed(`Painel de manchetes competitivas publicado/atualizado em ${channel}.`)],
      allowedMentions: { parse: [] },
      flags: MessageFlags.Ephemeral,
    });
  },
};
