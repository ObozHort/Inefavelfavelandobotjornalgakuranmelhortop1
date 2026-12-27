const {
  ActionRowBuilder,
  MessageFlags,
  SlashCommandBuilder,
  UserSelectMenuBuilder,
} = require('discord.js');
const { canManageTicketMembers } = require('../utils/ticketPermissions');
const { errorEmbed } = require('../utils/embeds');
const { msg, panel } = require('../utils/ui');
const { getTicketContext } = require('../utils/ticketContext');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('remover')
    .setDescription('Remove um membro adicionado do ticket atual'),

  async execute(interaction) {
    if (!canManageTicketMembers(interaction.member, interaction.guildId)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou os cargos configurados podem remover pessoas de tickets.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    const context = getTicketContext(interaction.guildId, interaction.channelId);
    if (!context) {
      return interaction.reply({
        embeds: [errorEmbed('Use `/remover` dentro de um ticket ou canal de partida válido.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(msg(panel({
      title: 'Remover membro do ticket',
      description: 'Selecione alguém adicionado manualmente a este ticket. O titular e os participantes originais não podem ser removidos.',
      rows: [
        new ActionRowBuilder().addComponents(
          new UserSelectMenuBuilder()
            .setCustomId('ticketmember:remove')
            .setPlaceholder('Pesquisar membro do servidor')
            .setMinValues(1)
            .setMaxValues(1),
        ),
      ],
    }), { ephemeral: true, allowedMentions: { parse: [] } }));
  },
};
