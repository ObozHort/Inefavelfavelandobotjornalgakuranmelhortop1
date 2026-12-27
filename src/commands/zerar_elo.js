const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { canManageConfiguredRole } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { resetPanel } = require('../utils/competitiveAdminPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('zerar_elo')
    .setDescription('Abre o painel para reiniciar os rankings 1v1 e 2v2')
    .setDefaultMemberPermissions(null),

  async execute(interaction) {
    if (!canManageConfiguredRole(interaction.member, 'elo_reset')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas Rank Manager, cargos acima ou administradores podem reiniciar os rankings.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(resetPanel(interaction.guildId));
  },
};
