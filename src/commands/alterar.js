const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const db = require('../db');
const { isStaff } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { logAudit } = require('../utils/audit');
const { getLeaderTicketDelay } = require('../utils/leaderboardService');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('alterar')
    .setDescription('Altera configurações administrativas do bot')
    .addSubcommandGroup((group) =>
      group
        .setName('tempo')
        .setDescription('Altera prazos automáticos')
        .addSubcommand((subcommand) =>
          subcommand
            .setName('leader')
            .setDescription('Define quantos dias alguém deve permanecer Top 1 para abrir ticket')
            .addIntegerOption((option) =>
              option
                .setName('dias')
                .setDescription('Prazo de permanência no Top 1 (1 a 365 dias)')
                .setMinValue(1)
                .setMaxValue(365)
                .setRequired(true),
            ),
        ),
    ),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff pode alterar esse prazo.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (interaction.options.getSubcommandGroup() !== 'tempo' || interaction.options.getSubcommand() !== 'leader') {
      return undefined;
    }

    const days = interaction.options.getInteger('dias');
    db.getGuild(interaction.guildId).settings.leader_ticket_delay_days = days;
    db.save();
    await logAudit(interaction, 'prazo_ticket_top1_alterado', { details: { dias: days } });
    return interaction.reply({
      embeds: [successEmbed(`Tickets de entrevista do Top 1 serão abertos após **${days} dia(s)** de permanência contínua. Prazo atual: ${Math.ceil(getLeaderTicketDelay(interaction.guildId) / 86_400_000)} dia(s).`)],
      flags: MessageFlags.Ephemeral,
    });
  },
};
