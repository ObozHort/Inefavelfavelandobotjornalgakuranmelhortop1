const db = require('../db');
const eventStore = require('../eventStore');
const elo = require('../eloStore');

function getTicketContext(guildId, channelId) {
  const supportTicket = db.peekGuild(guildId)?.tickets?.[channelId];
  if (supportTicket) return { kind: 'support', ticket: supportTicket, open: Boolean(supportTicket.open) };

  const prizeTicket = eventStore.getTicket(channelId);
  if (prizeTicket) {
    const event = eventStore.getEvent(prizeTicket.eventId);
    if (event?.guildId === guildId) {
      return { kind: 'prize', ticket: prizeTicket, event, open: !prizeTicket.closedAt };
    }
  }

  const match = elo.getMatchByChannel(channelId);
  if (match?.guildId === guildId) return { kind: 'match', match, open: match.status === 'open' };
  return null;
}

module.exports = { getTicketContext };
