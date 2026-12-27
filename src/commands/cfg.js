const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const {
  isStaff,
  isRankManager,
  canManageConfiguredRole,
} = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { rootPanel } = require('../utils/eloAdminPanel');
const { gangRootPanel } = require('../utils/gangEloAdminPanel');
const { streakPanel } = require('../utils/streakAdminPanel');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('cfg')
    .setDescription('Abre os painéis de configuração')
    .addSubcommandGroup((group) =>
      group
        .setName('elo')
        .setDescription('Configura Elo de jogadores ou gangues')
        .addSubcommand((sub) =>
          sub.setName('jogador').setDescription('Edita Elo, vitórias e derrotas de jogadores'),
        )
        .addSubcommand((sub) =>
          sub.setName('gang').setDescription('Edita Elo, vitórias e derrotas de gangues em Glad e Forced'),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('streak').setDescription('Configura o bônus de sequência de vitórias'),
    ),

  async execute(interaction) {
    const subcommandGroup = interaction.options.getSubcommandGroup?.();
    const subcommand = interaction.options.getSubcommand();
    if (subcommandGroup === 'elo' && subcommand === 'gang') {
      if (!canManageConfiguredRole(interaction.member, 'gang_elo_manager')) {
        return interaction.reply({
          embeds: [errorEmbed('Apenas os cargos autorizados em `/select_cargo` → **configurar Elo de gangues** podem usar este painel.')],
          flags: MessageFlags.Ephemeral,
        });
      }
      return interaction.reply(gangRootPanel(interaction.guildId));
    }

    if (!isStaff(interaction.member) && !isRankManager(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou o Rank Manager podem configurar Elo, W e L.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (subcommandGroup === 'elo' && subcommand === 'jogador') {
      return interaction.reply(rootPanel(interaction.guildId));
    }
    if (subcommand === 'streak') return interaction.reply(streakPanel(interaction.guildId));
    return undefined;
  },
};
