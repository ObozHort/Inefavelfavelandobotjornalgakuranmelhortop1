const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const store = require('../store');
const { canManageGang } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { gangAlliancePanel } = require('../utils/gangPanels');
const { msg } = require('../utils/ui');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('alianca')
    .setDescription('Abre a gestão da aliança oficial da sua gangue'),

  async execute(interaction) {
    const gang = store.gangOfUser(interaction.guildId, interaction.user.id);
    if (!gang) {
      return interaction.reply({
        embeds: [errorEmbed('Você precisa fazer parte de uma gangue aprovada para gerenciar alianças.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (
      gang.ownerId !== interaction.user.id &&
      gang.viceId !== interaction.user.id &&
      !canManageGang(interaction.member)
    ) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas o líder, o vice-líder ou a staff podem gerenciar a aliança da gangue.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (gang.parentId) {
      return interaction.reply({
        embeds: [errorEmbed('Somente gangues principais podem formar uma aliança entre gangues.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(msg(gangAlliancePanel(gang), {
      ephemeral: true,
      allowedMentions: { parse: [] },
    }));
  },
};
