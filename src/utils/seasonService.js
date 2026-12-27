// Redução de temporada: aviso e aplicação no fim do ciclo configurado (horário de Brasília).
// Redução, aviso e duração podem ser configurados pela staff.
const elo = require('../eloStore');
const db = require('../db');
const { COLORS } = require('../config');
const { baseEmbed } = require('./embeds');

const TZ = 'America/Sao_Paulo';
const OFFSET_H = 3; // Brasilia = UTC-3 (sem horario de verao)
const DAY_MS = 24 * 60 * 60 * 1000;

// { y, m, d } de um instante, no horario de Brasilia
function partsOf(ms) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const [y, m, d] = f.split('-').map(Number);
  return { y, m, d };
}
const monthKey = (ms) => {
  const { y, m } = partsOf(ms);
  return `${y}-${String(m).padStart(2, '0')}`;
};
const monthIndex = (key) => {
  const [year, month] = key.split('-').map(Number);
  return year * 12 + month - 1;
};
const monthFromIndex = (index) => `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
const addMonthsToKey = (key, months) => monthFromIndex(monthIndex(key) + months);
// Instante do início do mês em Brasília, quando a temporada termina.
function monthStart(key) {
  const index = monthIndex(key);
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return Date.UTC(year, month - 1, 1, OFFSET_H, 0, 0);
}
function monthEnd(ms) {
  return monthStart(addMonthsToKey(monthKey(ms), 1));
}
function nextSeasonEnd(guildId, now = Date.now()) {
  const config = elo.getConfig(guildId);
  const interval = Math.max(1, Math.min(24, Number.isInteger(config.temporada_meses)
    ? config.temporada_meses
    : 1));
  const last = elo.getMeta(`reducao_mes:${guildId}`);
  return monthStart(addMonthsToKey(last || monthKey(now), interval));
}
// dias que faltam contando hoje (ultimo dia do mes = 1)
function daysLeft(ms) {
  const { y, m, d } = partsOf(ms);
  return new Date(Date.UTC(y, m, 0)).getUTCDate() - d + 1;
}

const warnText = (cfg, endMs) =>
  `⚠️ **Fim da temporada de Elo.** Em <t:${Math.floor(endMs / 1000)}:F> (<t:${Math.floor(endMs / 1000)}:R>) o Elo de todos os jogadores e guildas ` +
  `do competitivo será **reajustado para baixo em ${cfg.reducao_pct}%** (sem passar do mínimo de ${cfg.piso}). ` +
  'Jogue até lá para recuperar posições. Seu rank pode mudar com o reajuste.';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function seasonLogIds(guildId) {
  const channels = db.getGuild(guildId).settings.channels;
  return channels.partida_logs ? [channels.partida_logs] : [];
}

async function sendSeasonLog(guild, payload) {
  let sent = 0;
  for (const channelId of seasonLogIds(guild.id)) {
    const channel = await guild.channels.fetch(channelId).catch((err) => {
      console.error(`[temporada] canal de log ${channelId} indisponível:`, err);
      return null;
    });
    if (!channel?.send) continue;
    try {
      await channel.send(payload);
      sent += 1;
    } catch (err) {
      console.error(`[temporada] não consegui registrar no canal ${channelId}:`, err);
    }
  }
  return sent;
}

// Manda o aviso no canal de registro (se houver) e no privado de cada jogador (devagar, para nao tomar rate limit).
async function sendWarning(client, guild, endMs = nextSeasonEnd(guild.id)) {
  const cfg = elo.getConfig(guild.id);
  const text = warnText(cfg, endMs);
  const logsSent = await sendSeasonLog(guild, {
    embeds: [baseEmbed({ title: '📉 Aviso de fim de temporada', description: text, color: COLORS.warning })],
  });
  const users = elo.warnRecipients(guild.id);
  let sent = 0;
  for (const id of users) {
    try {
      const u = await client.users.fetch(id);
      await u.send({ embeds: [baseEmbed({ title: '📉 Redução de temporada do Elo', description: text, color: COLORS.warning })] });
      sent += 1;
    } catch {
      /* privado fechado */
    }
    await sleep(1200);
  }
  return { users: users.length, sent, channel: logsSent > 0 };
}

// Aplica agora e registra. `month` identifica a temporada no histórico.
function applyNow(guildId, month = monthKey(Date.now()), by = null) {
  const cfg = elo.getConfig(guildId);
  const r = elo.applyReduction(guildId, cfg.reducao_pct, month, by);
  return { ...r, pct: cfg.reducao_pct };
}

// Um passo do relogio (chamado a cada 10 s). Barato: so mexe no banco quando algo vence.
async function tick(client, now = Date.now()) {
  const month = monthKey(now);
  for (const guildId of elo.guildsWithElo()) {
    const cfg = elo.getConfig(guildId);
    const kApplied = `reducao_mes:${guildId}`;
    const last = elo.getMeta(kApplied);
    if (!last) {
      elo.setMeta(kApplied, month); // primeira vez: so marca o mes, nao reduz de surpresa
      elo.currentSeason(guildId);
      continue;
    }
    const interval = Math.max(1, Math.min(24, Number.isInteger(cfg.temporada_meses) ? cfg.temporada_meses : 1));
    const dueMonth = addMonthsToKey(last, interval);
    if (monthIndex(month) >= monthIndex(dueMonth)) {
      elo.setMeta(kApplied, month); // marca antes: se der erro, nao reduz duas vezes
      if (cfg.reducao_ativa && cfg.reducao_pct > 0) {
        const r = applyNow(guildId, last);
        console.log(`[temporada] ${guildId}: reducao de ${r.pct}% aplicada (${r.players} jogadores, ${r.gangs} guildas, ${r.removed} Elo).`);
        const guild = await client.guilds.fetch(guildId).catch(() => null);
        if (guild) {
          await sendSeasonLog(guild, {
            embeds: [baseEmbed({
              title: '📉 Redução de temporada aplicada',
              color: COLORS.main,
              description: `${r.pct}% do Elo saiu de **${r.players}** jogador(es) e **${r.gangs}** guilda(s) (${r.removed.toLocaleString('pt-BR')} de Elo no total).`,
            })],
          });
        }
      }
      elo.rotateSeason(guildId, monthStart(month));
      continue;
    }
    const kWarn = `reducao_aviso:${guildId}`;
    const daysToEnd = Math.ceil((monthStart(dueMonth) - now) / DAY_MS);
    if (cfg.reducao_ativa && cfg.reducao_pct > 0 && cfg.aviso_dias > 0 && daysToEnd > 0 && daysToEnd <= cfg.aviso_dias && elo.getMeta(kWarn) !== dueMonth) {
      elo.setMeta(kWarn, dueMonth);
      const guild = await client.guilds.fetch(guildId).catch(() => null);
      if (guild) sendWarning(client, guild, monthStart(dueMonth)).catch((err) => console.error('[temporada] aviso:', err));
    }
  }
}

module.exports = {
  monthKey,
  monthEnd,
  monthStart,
  addMonthsToKey,
  nextSeasonEnd,
  daysLeft,
  sendWarning,
  applyNow,
  tick,
  warnText,
  seasonLogIds,
};
