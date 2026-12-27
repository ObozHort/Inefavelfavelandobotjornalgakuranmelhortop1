const { Events } = require('discord.js');
const tickets = require('../interactions/tickets');
const eventService = require('../utils/eventService');
const matchService = require('../utils/matchService');
const elo = require('../eloStore');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    for (const guild of client.guilds.cache.values()) {
      try {
        await tickets.refreshOpenTicketPanels(guild);
        await eventService.refreshPrizeTicketPanels(guild);
        for (const match of elo.allOpenMatches().filter((entry) => entry.guildId === guild.id && entry.channelId)) {
          await matchService.refreshPanel(guild, match);
        }
      } catch (err) {
        console.error(`[tickets] falha ao atualizar painéis abertos em ${guild.id}:`, err);
      }
    }
  },
};
