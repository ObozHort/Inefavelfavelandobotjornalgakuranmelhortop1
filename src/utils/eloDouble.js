const db = require('../db');
const { COLORS } = require('../config');
const { canConfigureEloEvent } = require('./permissions');
const { panel, msg } = require('./ui');

const UNIT_LABELS = { hours: 'horas', days: 'dias', weeks: 'semanas', months: 'meses' };

function addInterval(timestamp, amount, unit) {
  if (!Number.isSafeInteger(amount) || amount < 1 || !UNIT_LABELS[unit]) {
    throw new RangeError('INVALID_EVENT_INTERVAL');
  }
  const date = new Date(timestamp);
  if (unit === 'hours') date.setUTCHours(date.getUTCHours() + amount);
  else if (unit === 'days') date.setUTCDate(date.getUTCDate() + amount);
  else if (unit === 'weeks') date.setUTCDate(date.getUTCDate() + amount * 7);
  else {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + amount);
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, lastDay));
  }
  return date.getTime();
}

function scheduledOccurrence(plan, anchorAt, occurrence) {
  if (!Number.isInteger(plan.dayOfMonth) && !Number.isInteger(plan.monthOfYear)) {
    return addInterval(anchorAt, plan.intervalValue * occurrence, plan.intervalUnit);
  }

  const local = new Date(anchorAt - 3 * 60 * 60 * 1000);
  let year = local.getUTCFullYear();
  let month = local.getUTCMonth() + 1;
  if (Number.isInteger(plan.monthOfYear)) {
    year += occurrence;
    month = plan.monthOfYear;
  } else {
    const target = new Date(Date.UTC(year, month - 1 + occurrence, 1));
    year = target.getUTCFullYear();
    month = target.getUTCMonth() + 1;
  }

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(plan.dayOfMonth ?? local.getUTCDate(), lastDay);
  return Date.UTC(
    year,
    month - 1,
    day,
    local.getUTCHours() + 3,
    local.getUTCMinutes(),
  );
}

function getPlan(guildId) {
  return db.peekGuild(guildId)?.settings?.elo_2x ?? null;
}

function savePlan(guildId, plan) {
  db.getGuild(guildId).settings.elo_2x = plan;
  db.save();
}

function isActive(guildId, now = Date.now()) {
  const plan = getPlan(guildId);
  return Boolean(plan?.enabled && Number.isFinite(plan.activeUntil) && plan.activeUntil > now);
}

function getMultiplier(guildId, now = Date.now()) {
  const plan = getPlan(guildId);
  return isActive(guildId, now) && Number.isInteger(plan.multiplier) ? plan.multiplier : isActive(guildId, now) ? 2 : 1;
}

async function processGuild(client, guildId, now = Date.now()) {
  const plan = getPlan(guildId);
  if (!plan?.enabled || !Number.isFinite(plan.nextStartAt) || plan.nextStartAt > now) return false;

  const guild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) {
    console.error(`[evento Elo] servidor ${guildId} não está acessível.`);
    return false;
  }
  const channels = db.peekGuild(guildId)?.settings?.channels;
  const channelId = channels?.evento_elo ?? channels?.evento_2x;
  const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
  if (!channel?.isTextBased()) {
    console.error(`[evento Elo] canal de avisos ausente ou inválido no servidor ${guildId}.`);
    return false;
  }

  const activeUntil = addInterval(now, plan.durationValue, plan.durationUnit);
  const hasAnchor = Number.isFinite(plan.anchorAt);
  const anchorAt = hasAnchor ? plan.anchorAt : plan.nextStartAt;
  let occurrence = Number.isSafeInteger(plan.occurrence) ? plan.occurrence : hasAnchor ? 1 : 0;
  let nextStartAt = plan.nextStartAt;
  for (let skipped = 0; nextStartAt <= now && skipped < 10000; skipped += 1) {
    occurrence += 1;
    nextStartAt = scheduledOccurrence(plan, anchorAt, occurrence);
  }
  if (nextStartAt <= now) throw new Error(`EVENT_SCHEDULE_TOO_OLD:${guildId}`);

  await channel.send({
    ...msg(
      panel({
        title: `⚔️ Evento de ${plan.multiplier ?? 2}x Elo começou!`,
        description:
          `Vitórias em **1v1, 2v2 e Glad** concedem **${plan.multiplier ?? 2}x Elo**. As derrotas não são multiplicadas.`,
        color: COLORS.success,
        blocks: [`Disponível até <t:${Math.floor(activeUntil / 1000)}:F> (<t:${Math.floor(activeUntil / 1000)}:R>).`],
      }),
    ),
    allowedMentions: { parse: [] },
  });
  savePlan(guildId, { ...plan, activeUntil, nextStartAt, anchorAt, occurrence, lastStartedAt: now });
  return true;
}

async function tick(client, now = Date.now()) {
  for (const guildId of db.guildIds()) {
    try {
      await processGuild(client, guildId, now);
    } catch (error) {
      console.error(`[evento Elo] não consegui iniciar o evento no servidor ${guildId}:`, error);
    }
  }
}

const configureCommand = (interaction) => canConfigureEloEvent(interaction.member);

function unitLabel(unit) {
  return UNIT_LABELS[unit];
}

module.exports = {
  addInterval,
  scheduledOccurrence,
  getPlan,
  savePlan,
  isActive,
  getMultiplier,
  processGuild,
  tick,
  configureCommand,
  unitLabel,
  UNIT_LABELS,
};
