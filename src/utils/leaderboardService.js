const db = require('../db');
const elo = require('../eloStore');
const opponentPairKey = (aId, bId) => [aId, bId].sort().join(':');

const DAY = 24 * 60 * 60_000;
const DEFAULT_DELAY_MS = 7 * DAY;
const warned = new Map();

function getLeaderTicketDelay(guildId) {
  const days = db.peekGuild(guildId)?.settings?.leader_ticket_delay_days;
  return Number.isInteger(days) && days >= 1 && days <= 365 ? days * DAY : DEFAULT_DELAY_MS;
}

function warnOnce(key, error) {
  const last = warned.get(key) ?? 0;
  if (Date.now() - last < 30 * 60_000) return;
  warned.set(key, Date.now());
  console.error(`[leaderboard] ${key}:`, error);
}

async function notifyJournalists(guild, mode, leaders, channel) {
  const settings = db.peekGuild(guild.id)?.settings;
  const targetId = settings?.channels?.glad_jornalistas;
  const target = targetId ? await guild.channels.fetch(targetId).catch(() => null) : null;
  if (!target?.send) {
    console.error(`[leaderboard] ticket ${channel.id} criado, mas canal de aviso aos jornalistas não está configurado ou acessível.`);
    return;
  }
  const journalistRoleIds = [
    ...new Set(
      (Array.isArray(settings?.roles?.jornalista)
        ? settings.roles.jornalista
        : settings?.roles?.jornalista ? [settings.roles.jornalista] : [])
        .filter(Boolean),
    ),
  ];
  const mentions = leaders.map((id) => `<@${id}>`).join(' e ');
  const modeName = mode === 'solo' ? '1v1' : '2v2';
  await target.send({
    content: `${journalistRoleIds.map((id) => `<@&${id}>`).join(' ')}${journalistRoleIds.length ? ' ' : ''}📰 Ticket de entrevista do Top 1 ${modeName} criado: ${channel} · ${mentions}`,
    allowedMentions: {
      parse: [],
      roles: journalistRoleIds,
      users: leaders,
    },
  });
}

async function processMode(guild, mode, now) {
  const top = elo.rankingPage(guild.id, 0, 1, mode)[0];
  if (!top) {
    elo.clearLeaderboardInterview(guild.id, mode);
    return;
  }

  let partnerId = null;
  if (mode === 'duo') {
    partnerId = elo.mostPlayedTeammate(guild.id, top.userId, mode)?.userId ?? null;
    if (!partnerId) {
      elo.clearLeaderboardInterview(guild.id, mode);
      return;
    }
  }
  const leaderIds = partnerId ? [top.userId, partnerId] : [top.userId];
  const leaderKey = partnerId ? opponentPairKey(top.userId, partnerId) : top.userId;
  const tracking = elo.trackLeaderboardInterview({
    guildId: guild.id,
    mode,
    leaderKey,
    leaderUserId: top.userId,
    partnerUserId: partnerId,
    now,
  });
  if (now - tracking.since_at < getLeaderTicketDelay(guild.id) || tracking.ticket_channel_id) return;
  if (!elo.claimLeaderboardInterviewTicket(guild.id, mode, leaderKey, now)) return;

  try {
    const tickets = require('../interactions/tickets');
    const created = await tickets.createLeaderInterviewTicket(guild, { mode, leaderIds });
    if (created.error) throw new Error(created.error);
    if (!elo.setLeaderboardInterviewTicket(guild.id, mode, leaderKey, created.channel.id)) {
      await created.channel.delete('Liderança mudou antes de registrar o ticket');
      const guildData = db.getGuild(guild.id);
      delete guildData.tickets[created.channel.id];
      db.save();
      return;
    }
    try {
      await notifyJournalists(guild, mode, leaderIds, created.channel);
    } catch (error) {
      console.error(`[leaderboard] ticket ${created.channel.id} criado, mas falhou o aviso aos jornalistas:`, error);
    }
  } catch (error) {
    elo.releaseLeaderboardInterviewTicket(guild.id, mode, leaderKey);
    warnOnce(`${guild.id}:${mode}`, error);
  }
}

async function tick(client, now = Date.now()) {
  for (const guildId of db.guildIds()) {
    const guild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
    if (!guild) continue;
    for (const mode of ['solo', 'duo']) {
      try {
        await processMode(guild, mode, now);
      } catch (error) {
        warnOnce(`${guildId}:${mode}`, error);
      }
    }
  }
}

module.exports = { DEFAULT_DELAY_MS, getLeaderTicketDelay, processMode, tick };
