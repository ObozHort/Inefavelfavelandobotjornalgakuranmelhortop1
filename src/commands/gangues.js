const { SlashCommandBuilder } = require('discord.js');
const store = require('../store');
const { msg } = require('../utils/ui');
const { listPanel } = require('../utils/gangPanels');

module.exports = {
  data: new SlashCommandBuilder().setName('gangues').setDescription('Lista as gangues afiliadas ao servidor'),

  async execute(interaction) {
    return interaction.reply(
      msg(listPanel(store.listApproved(interaction.guildId), 0), { ephemeral: true, allowedMentions: { parse: [] } }),
    );
  },
};
