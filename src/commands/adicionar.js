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
    .setName('adicionar')
    .setDescription('Adiciona um membro do servidor ao ticket atual'),

  async execute(interaction) {
    if (!canManageTicketMembers(interaction.member, interaction.guildId)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou os cargos configurados podem adicionar pessoas a tickets.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    const context = getTicketContext(interaction.guildId, interaction.channelId);
    if (!context) {
      return interaction.reply({
        embeds: [errorEmbed('Use `/adicionar` dentro de um ticket ou canal de partida válido.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(
      msg(
        panel({
          title: 'Adicionar membro ao ticket',
          description:
            `Pesquise e selecione uma pessoa deste servidor. ` +
            (context.open
              ? 'Ela poderá ver e conversar neste canal.'
              : 'Como o ticket já está fechado, ela terá somente acesso de leitura.'),
          rows: [
            new ActionRowBuilder().addComponents(
              new UserSelectMenuBuilder()
                .setCustomId('ticketmember:select')
                .setPlaceholder('Pesquisar membro do servidor')
                .setMinValues(1)
                .setMaxValues(1),
            ),
          ],
        }),
        { ephemeral: true, allowedMentions: { parse: [] } },
      ),
    );
  },
};
