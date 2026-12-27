const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const { canManageModeration } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { punishmentPanel } = require('../utils/moderationPanels');
const drafts = require('../utils/moderationDrafts');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('crg')
    .setDescription('Configura cargos e punições da moderação')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('pn')
        .setDescription('Abre o painel de cargos e punições do AutoMod'),
    ),

  async execute(interaction) {
    if (!canManageModeration(interaction.member, 'moderation_automod')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem configurar punições.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    drafts.reset(interaction.guildId, interaction.user.id, 'punishment');
    return interaction.reply(punishmentPanel(interaction.guildId));
  },
};
