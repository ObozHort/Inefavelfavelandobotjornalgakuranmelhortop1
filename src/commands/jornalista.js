const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const { canManageJournalistCooldown } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { logAudit } = require('../utils/audit');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('jornalista')
    .setDescription('Gerencia acesso ao resgate de manchetes')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('liberar')
        .setDescription('Libera uma utilização do cooldown de manchetes para um jornalista')
        .addUserOption((option) => option.setName('jornalista').setDescription('Jornalista liberado').setRequired(true)),
    ),

  async execute(interaction) {
    if (!canManageJournalistCooldown(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Você não pode liberar cooldowns de manchetes. Um administrador deve configurar o acesso em `/select_cargo` → `journalist_cooldown_manager`.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (interaction.options.getSubcommand() !== 'liberar') return undefined;
    const journalist = interaction.options.getUser('jornalista');
    if (journalist.bot) {
      return interaction.reply({
        embeds: [errorEmbed('Selecione uma pessoa, não um bot.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    const uses = elo.releaseJournalismCooldown(interaction.guildId, journalist.id);
    await logAudit(interaction, 'jornalista_cooldown_liberado', {
      target: journalist.id,
      details: { liberacoes_disponiveis: uses },
    });
    return interaction.reply({
      embeds: [successEmbed(`Cooldown liberado para ${journalist}: pode resgatar **mais uma manchete** sem aguardar os dois resumos. Liberações disponíveis: ${uses}.`)],
      allowedMentions: { users: [journalist.id] },
      flags: MessageFlags.Ephemeral,
    });
  },
};
