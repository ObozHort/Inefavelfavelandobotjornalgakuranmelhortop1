const { Events } = require('discord.js');
const gladService = require('../utils/gladService');

module.exports = {
  name: Events.ClientReady,
  once: true,

  async execute(client) {
    for (const guild of client.guilds.cache.values()) {
      await gladService.refreshPendingSummaryPanels(guild);
    }
  },
};
