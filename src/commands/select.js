const {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');
const db = require('../db');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { logAudit } = require('../utils/audit');
const { isAdmin } = require('../utils/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('select')
    .setDescription('Configura destinos específicos dos modos PvP')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((subcommand) =>
      subcommand
        .setName('modepvp')
        .setDescription('Seleciona as categorias das partidas e do arquivo')
        .addStringOption((option) =>
          option
            .setName('modo')
            .setDescription('Modo que deseja configurar')
            .setRequired(true)
            .addChoices(
              { name: '1v1', value: 'solo' },
              { name: '2v2', value: 'duo' },
              { name: '1v1 e 2v2', value: 'both' },
            ),
        )
        .addChannelOption((option) =>
          option
            .setName('categoria')
            .setDescription('Categoria onde serão criados os canais das partidas')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildCategory),
        )
        .addChannelOption((option) =>
          option
            .setName('historico')
            .setDescription('Categoria para onde as partidas serão movidas quando encerrarem')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildCategory),
        ),
    ),

  async execute(interaction) {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas administradores podem configurar os modos PvP.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const mode = interaction.options.getString('modo');
    if (!['solo', 'duo', 'both'].includes(mode)) {
      return interaction.reply({
        embeds: [errorEmbed('Selecione um modo PvP válido.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const category = interaction.options.getChannel('categoria');
    const archive = interaction.options.getChannel('historico');
    const modes = mode === 'both' ? ['solo', 'duo'] : [mode];
    const g = db.getGuild(interaction.guildId);
    for (const selectedMode of modes) {
      g.settings.channels[`partida_${selectedMode}_categoria`] = category.id;
      g.settings.channels[`partida_${selectedMode}_arquivo_categoria`] = archive.id;
    }
    db.save();

    await logAudit(interaction, 'configuracao_modo_pvp', {
      target: category.id,
      details: {
        modes,
        category: category.id,
        historyCategory: archive.id,
      },
    });

    const label = mode === 'both' ? '1v1 e 2v2' : mode === 'solo' ? '1v1' : '2v2';
    return interaction.reply({
      embeds: [successEmbed(
        `Configuração do **${label}** salva.\n**Categoria das partidas:** ${category}\n**Categoria após finalizar:** ${archive}.\nO painel permanece no canal arquivado com o botão para a staff apagar depois.`,
      )],
      flags: MessageFlags.Ephemeral,
    });
  },
};
