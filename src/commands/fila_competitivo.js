const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { canManageConfiguredRole } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { queuePanel } = require('../utils/competitiveAdminPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('fila_competitivo')
    .setDescription('Abre o painel para pausar ou liberar as filas 1v1 e 2v2')
    .setDefaultMemberPermissions(null),

  async execute(interaction) {
    if (!canManageConfiguredRole(interaction.member, 'queue_control')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas Rank Manager, cargos acima ou administradores podem controlar as filas.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(queuePanel(interaction.guildId));
  },
};
