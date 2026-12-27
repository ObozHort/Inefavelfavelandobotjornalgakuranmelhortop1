const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { errorEmbed } = require('../utils/embeds');
const { isAdmin } = require('../utils/permissions');
const { msg } = require('../utils/ui');
const { createDraft, setupPanel } = require('../utils/reactionRoleComposer');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('reaction_role')
    .setDescription('Abre o painel para criar uma mensagem de autoatribuição de cargo'),

  async execute(interaction) {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas administradores podem criar painéis de autoatribuição de cargo.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (!interaction.channel?.send) {
      return interaction.reply({
        embeds: [errorEmbed('Não consigo publicar um painel de cargo neste canal.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const draft = createDraft(interaction.user.id, interaction.guildId, interaction.channelId);
    return interaction.reply(msg(setupPanel(draft), {
      ephemeral: true,
      allowedMentions: { parse: [] },
    }));
  },
};
