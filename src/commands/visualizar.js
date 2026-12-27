const { ActionRowBuilder, MessageFlags, SlashCommandBuilder, UserSelectMenuBuilder } = require('discord.js');
const { isStaff } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { panel, msg } = require('../utils/ui');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('visualizar')
    .setDescription('Consulta o perfil completo de um membro do servidor'),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff pode visualizar o perfil completo de outro membro.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(msg(panel({
      title: '👁️ Visualizar perfil',
      description: 'Selecione a pessoa cujo hub completo deseja consultar. O resultado será privado.',
      rows: [
        new ActionRowBuilder().addComponents(
          new UserSelectMenuBuilder()
            .setCustomId('visualizar:select')
            .setPlaceholder('Pesquisar membro do servidor')
            .setMinValues(1)
            .setMaxValues(1),
        ),
      ],
    }), { ephemeral: true, allowedMentions: { parse: [] } }));
  },
};
