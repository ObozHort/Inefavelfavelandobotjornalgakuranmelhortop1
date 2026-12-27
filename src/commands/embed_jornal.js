const {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { isJournalist } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');

function journalModal() {
  const input = (id, label, placeholder, maxLength) =>
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId(id)
        .setLabel(label)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder(placeholder)
        .setRequired(true)
        .setMaxLength(maxLength),
    );

  return new ModalBuilder()
    .setCustomId('jornal:modal')
    .setTitle('Nova materia do jornal')
    .addComponents(
      input('manchete', 'URL da manchete (link direto da imagem)', 'https://site.com/manchete.png', 500),
      input('gangue_a', 'Nome da gangue 1', 'Ex: Vagos', 50),
      input('gangue_b', 'Nome da gangue 2', 'Ex: Ballas', 50),
      input('placar', 'Placar (gangue 1 x gangue 2)', 'Ex: 3x1', 20),
    );
}

module.exports = {
  // Visivel para todos, mas so jornalistas/staff/admin conseguem usar (checado abaixo).
  data: new SlashCommandBuilder()
    .setName('embed_jornal')
    .setDescription('Publica uma materia no jornal (manchete, gangues e placar)')
    .setDefaultMemberPermissions(null),

  async execute(interaction) {
    if (!isJournalist(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas jornalistas podem usar este comando.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.showModal(journalModal());
  },
};
