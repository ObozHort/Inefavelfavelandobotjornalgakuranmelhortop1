const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { canManageConfiguredRole } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { seasonPanel } = require('../utils/competitiveAdminPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('duracao_temporada')
    .setDescription('Abre o painel para escolher a duração da temporada de Elo')
    .setDefaultMemberPermissions(null),

  async execute(interaction) {
    if (!canManageConfiguredRole(interaction.member, 'season_duration')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas Rank Manager, cargos acima ou administradores podem configurar a duração das temporadas.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(seasonPanel(interaction.guildId));
  },
};
