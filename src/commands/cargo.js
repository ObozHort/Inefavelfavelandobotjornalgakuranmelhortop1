const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const db = require('../db');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { isAdmin } = require('../utils/permissions');
const { logAudit } = require('../utils/audit');
const gangService = require('../utils/gangService');

const data = new SlashCommandBuilder()
  .setName('cargo')
  .setDescription('Configura a posição dos cargos de gangue')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((subcommand) => {
    subcommand
      .setName('h')
      .setDescription('Fixe até 10 cargos acima ou abaixo dos cargos de gangue')
      .addStringOption((option) =>
        option
          .setName('direcao')
          .setDescription('Onde manter os cargos selecionados em relação aos cargos de gangue')
          .setRequired(true)
          .addChoices(
            { name: 'Acima dos cargos de gangue', value: 'above' },
            { name: 'Abaixo dos cargos de gangue', value: 'below' },
          ),
      )
      .addRoleOption((option) =>
        option.setName('cargo').setDescription('Primeiro cargo fixado').setRequired(true),
      );
    for (let number = 2; number <= 10; number += 1) {
      subcommand.addRoleOption((option) =>
        option
          .setName(`cargo_${number}`)
          .setDescription(`${number}º cargo fixado`)
          .setRequired(false),
      );
    }
    return subcommand;
  });

module.exports = {
  data,

  async execute(interaction) {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas administradores podem configurar a hierarquia de cargos.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const direction = interaction.options.getString('direcao');
    const roles = [...new Map(
      Array.from({ length: 10 }, (_, index) =>
        interaction.options.getRole(index === 0 ? 'cargo' : `cargo_${index + 1}`),
      )
        .filter((role) => role && role.id !== interaction.guildId)
        .map((role) => [role.id, role]),
    ).values()];
    if (!roles.length) {
      return interaction.reply({
        embeds: [errorEmbed('Selecione pelo menos um cargo válido.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guildConfig = db.getGuild(interaction.guildId);
    guildConfig.settings.cargo_hierarchy = roles.map((role) => ({
      roleId: role.id,
      direction,
    }));
    db.save();
    await logAudit(interaction, 'hierarquia_cargos_gangue_alterada', {
      target: roles[0].id,
      details: { direction, roles: roles.map((role) => ({ id: role.id, name: role.name })) },
    });

    const result = await gangService.syncGangRoleHierarchy(interaction.guild);
    const directionText = direction === 'above' ? 'acima' : 'abaixo';
    const roleList = roles.map((role) => `<@&${role.id}>`).join(', ');
    const description =
      `${roles.length} cargo(s) fixado(s) ${directionText} dos cargos de gangue.\n` +
      `Aplicado a ${result.updated} gangue(s)/divisão(ões) existente(s); a regra também será usada nas próximas.`;
    if (result.failed.length) {
      return interaction.editReply({
        embeds: [
          successEmbed(description),
          errorEmbed(
            `Não consegui atualizar ${result.failed.length} gangue(s)/divisão(ões). Confira se o cargo do bot está acima dos cargos que precisa mover e veja os erros no console.`,
          ),
        ],
        allowedMentions: { parse: [] },
      });
    }
    return interaction.editReply({
      embeds: [successEmbed(description)],
      content: `Cargos: ${roleList}`,
      allowedMentions: { parse: [] },
    });
  },
};
