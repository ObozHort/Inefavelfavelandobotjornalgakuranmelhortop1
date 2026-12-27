const { Events } = require('discord.js');
const tickets = require('../interactions/tickets');
const db = require('../db');
const elo = require('../eloStore');
const eventStore = require('../eventStore');

const TIME_ZONE = 'America/Sao_Paulo';
const RETRY_DELAY_MS = 5 * 60_000;
const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function brasiliaDateKey(now = Date.now()) {
  const parts = Object.fromEntries(
    formatter
      .formatToParts(new Date(now))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function msUntilNextMidnight(now = Date.now()) {
  const parts = Object.fromEntries(
    formatter
      .formatToParts(new Date(now))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  const localNowAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const roundedNow = Math.floor(now / 1000) * 1000;
  const offset = localNowAsUtc - roundedNow;
  const nextDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
  const nextMidnightAsUtc = Date.UTC(
    nextDate.getUTCFullYear(),
    nextDate.getUTCMonth(),
    nextDate.getUTCDate(),
  );
  return Math.max(1000, nextMidnightAsUtc - offset - now);
}

function isUnknownChannel(err) {
  return Number(err?.code) === 10003;
}

async function deleteChannel(guild, channelId, onDeleted) {
  let channel;
  try {
    channel = await guild.channels.fetch(channelId);
  } catch (err) {
    if (!isUnknownChannel(err)) throw err;
  }

  if (channel) {
    try {
      await channel.delete('Exclusão automática diária de ticket fechado (horário de Brasília)');
    } catch (err) {
      if (!isUnknownChannel(err)) throw err;
    }
  }

  if (onDeleted) onDeleted();
}

async function cleanupGuild(guild, dateKey) {
  const g = db.getGuild(guild.id);
  if (g.settings.ticket_cleanup_date === dateKey) return true;

  const jobs = new Map();
  for (const [channelId, ticket] of Object.entries(g.tickets)) {
    if (ticket.deletedAt || (ticket.open !== false && !ticket.closedAt)) continue;
    jobs.set(channelId, {
      onDeleted: () => {
        ticket.open = false;
        ticket.deletedBy = 'system';
        ticket.deletedAt = Date.now();
        db.save();
      },
    });
  }

  for (const channelId of elo.closedTicketChannelIds(guild.id)) {
    if (!jobs.has(channelId)) jobs.set(channelId, {});
  }

  for (const ticket of eventStore.closedTicketsForGuild(guild.id)) {
    jobs.set(ticket.channelId, {
      onDeleted: () => {
        eventStore.markTicketDeleted(ticket.eventId, ticket.userId, ticket.channelId, 'system');
      },
    });
  }

  let failed = false;
  for (const [channelId, job] of jobs) {
    try {
      await deleteChannel(guild, channelId, job.onDeleted);
    } catch (err) {
      failed = true;
      console.error(`[ticketAutoClose] falha ao apagar ticket fechado ${channelId} em ${guild.id}:`, err);
    }
  }

  if (failed) return false;
  g.settings.ticket_cleanup_date = dateKey;
  db.save();
  console.log(`[ticketAutoClose] ${jobs.size} ticket(s) fechado(s) apagado(s) em ${guild.name}.`);
  return true;
}

async function runCleanup(client, dateKey = brasiliaDateKey()) {
  let complete = true;
  for (const guild of client.guilds.cache.values()) {
    if (!(await cleanupGuild(guild, dateKey))) complete = false;
  }
  return complete;
}

async function runDailyMaintenance(client, dateKey = brasiliaDateKey(), { closeOpenTickets = false } = {}) {
  const cleanupComplete = await runCleanup(client, dateKey);
  const closureComplete = closeOpenTickets
    ? await tickets.closeAllOpenTickets(client)
    : true;
  return cleanupComplete && closureComplete;
}

function register(client) {
  client.once(Events.ClientReady, async () => {
    let running = false;
    const schedule = (delay, closeOpenTickets) => {
      const timer = setTimeout(() => run(closeOpenTickets), delay);
      timer.unref?.();
    };

    const run = async (closeOpenTickets = false) => {
      if (running) return;
      running = true;
      let complete = false;
      const dateKey = brasiliaDateKey();
      try {
        complete = await runDailyMaintenance(client, dateKey, { closeOpenTickets });
      } catch (err) {
        console.error('[ticketAutoClose] falha na manutenção diária dos tickets:', err);
      } finally {
        running = false;
        const sameDate = brasiliaDateKey() === dateKey;
        const nextRunClosesTickets = complete && sameDate ? true : closeOpenTickets || !sameDate;
        schedule(complete && sameDate ? msUntilNextMidnight() : RETRY_DELAY_MS, nextRunClosesTickets);
      }
    };

    await run(false);
  });
}

module.exports = { register, msUntilNextMidnight, brasiliaDateKey, runCleanup, runDailyMaintenance };
