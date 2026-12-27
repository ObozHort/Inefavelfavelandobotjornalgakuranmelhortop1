const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { isStaff } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const { createDraft, embedPanel } = require('../utils/embedComposer');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('embed')
    .setDescription('Abre o painel para criar e publicar uma embed personalizada'),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff pode publicar embeds.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (!interaction.channel?.send) {
      return interaction.reply({
        embeds: [errorEmbed('Não consigo publicar uma embed neste canal.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const draft = createDraft(interaction.user.id, interaction.guildId, interaction.channelId);
    return interaction.reply({
      ...msg(embedPanel(draft), { ephemeral: true, allowedMentions: { parse: [] } }),
    });
  },
};
