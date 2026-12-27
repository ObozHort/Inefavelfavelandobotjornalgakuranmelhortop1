// Telas dos modos de time (2v2): perfil individual, fila dos representantes, ranks, ranking e historico.
// Cada modo tem Elo proprio. customId: em:<modo>:<acao>[:<arg>]
const { ActionRowBuilder, ButtonStyle } = require('discord.js');
const elo = require('../eloStore');
const { COLORS } = require('../config');
const { panel, btn } = require('./ui');
const { MODES, rankOf, nextRank, rankRange, rankIndex, progressBar, fmtDelta, fmt } = require('./ranks');
const { queueRange } = require('./matchService');
const { duration, PHASE_LABEL } = require('./matchPanels');

const RANK_PAGE = 10;
const HIST_PAGE = 8;
const BLUE = 0x5865f2;
const YELLOW = 0xfee75c;

const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const code = (v) => `\`${v}\``;
const mention = (id) => `<@${id}>`;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const pagesOf = (total, size) => Math.max(1, Math.ceil(total / size));
const clampPage = (page, pages) => Math.min(Math.max(0, Number(page) || 0), pages - 1);
const hubBack = () => btn({ id: 'hub:open', label: 'Voltar ao hub', emoji: '◀️' });
const id = (mode, action, arg) => `em:${mode}:${action}${arg === undefined ? '' : `:${arg}`}`;
const label = (mode) => `${MODES[mode].emoji} ${MODES[mode].label}`;
const rankLabel = (table, value) => `${rankOf(table, value).emoji} ${rankOf(table, value).name}`;

function progressLine(table, value) {
  const next = nextRank(table, value);
  const bar = progressBar(table, value);
  return next
    ? `${bar} faltam ${code(fmt(next.min - value))} Elo para ${next.emoji} **${next.name}**`
    : `${bar} você está no **rank máximo**`;
}

const streakText = (s) => (!s ? '—' : s > 0 ? `${s}V` : `${Math.abs(s)}D`);

// uma partida de time encerrada, do ponto de vista de `userId`
function matchLine(m, userId) {
  const when = ts(m.finishedAt ?? m.createdAt);
  const me = elo.roster(m.id).rows.find((r) => r.userId === userId);
  const side = me?.side ?? (m.aId === userId ? 'a' : 'b');
  const opp = side === 'a' ? m.bId : m.aId;
  if (m.status === 'annulled') return `🚫 vs time de ${mention(opp)} · anulada · ${when}`;
  const won = m.winnerId === (side === 'a' ? m.aId : m.bId);
  const mine = side === 'a' ? m.scoreA : m.scoreB;
  const theirs = side === 'a' ? m.scoreB : m.scoreA;
  const score = mine != null && theirs != null ? ` · ${code(`${mine}x${theirs}`)}` : '';
  const delta = me ? ` · ${code(`${fmtDelta(me.delta ?? 0)} Elo`)}` : ' · _só representou_';
  return `${won ? '✅' : '❌'} vs time de ${mention(opp)}${score}${delta} · ${when}`;
}

function noProfilePanel(mode) {
  return panel({
    title: `${label(mode)} · Competitivo`,
    description:
      `Você ainda não tem perfil de ${MODES[mode].label}. O Elo é individual e separado dos outros modos. ` +
      'Quem for escalado numa partida ganha o perfil automaticamente, mas só **representantes** entram na fila.',
    color: BLUE,
    buttons: [
      btn({ id: id(mode, 'create'), label: `Criar perfil ${MODES[mode].label}`, emoji: MODES[mode].emoji, style: ButtonStyle.Success }),
      btn({ id: id(mode, 'ranks'), label: 'Ver os ranks', emoji: '🎖️' }),
      hubBack(),
    ],
  });
}

function homePanel(guild, user, mode, player) {
  if (!player) return noProfilePanel(mode);
  const table = elo.getTable(guild.id, mode);
  const r = rankOf(table, player.elo);
  const total = elo.countPlayers(guild.id, mode);
  const pos = elo.positionOf(guild.id, user.id, mode);
  const games = player.wins + player.losses;
  const pct = games ? Math.round((player.wins / games) * 100) : 0;
  const recent = elo.teamHistoryOf(guild.id, mode, user.id, 3);

  const stats = [
    `**${rankLabel(table, player.elo)}**`,
    `${code(fmt(player.elo))} Elo · **#${pos}** de ${total} jogadores`,
    `Vitória: ${code(fmtDelta(r.gain))} · Derrota: ${code(fmtDelta(-r.loss))} (no seu rank atual)`,
    `${code(`${player.wins}V`)} · ${code(`${player.losses}D`)} · **${pct}%** de aproveitamento`,
    `Sequência: ${code(streakText(player.streak))} · Pico: ${code(fmt(player.peak))} Elo`,
    progressLine(table, player.elo),
  ].join('\n');

  const entry = elo.queueEntry(guild.id, user.id);
  const queuedHere = entry && entry.mode === mode;
  const open = elo.openMatchesOf(guild.id, user.id, mode)[0];
  let queueText = '💤 Você não está na fila.';
  if (open) {
    queueText = `🥊 Você está em uma partida${open.channelId ? `: <#${open.channelId}>` : ''} · ${PHASE_LABEL[open.phase] ?? open.phase}`;
  } else if (queuedHere) {
    const q = queueRange(table, player.elo, entry.joinedAt);
    queueText =
      `🔎 Na fila há **${duration(Date.now() - entry.joinedAt)}** como **representante** · procurando times de ${q.min.emoji} **${q.min.name}** até ${q.max.emoji} **${q.max.name}**.\n` +
      '-# A busca alarga sozinha. Quando achar, vocês informam os jogadores no canal da partida.';
  } else if (entry) {
    queueText = '🔎 Você está na fila de outro modo.';
  }

  return panel({
    title: `${label(mode)} · Competitivo`,
    description: `Perfil de ${user.username ?? user.tag} · criado ${ts(player.createdAt)}\n-# Elo individual deste modo. Um representante marca a partida e informa os jogadores.`,
    color: BLUE,
    thumbnail: user.displayAvatarURL({ extension: 'png', size: 128 }),
    blocks: [
      stats,
      `**Fila (representante)**\n${queueText}`,
      `**Últimas partidas**\n${recent.length ? recent.map((m) => matchLine(m, user.id)).join('\n') : 'Nenhuma partida registrada ainda.'}`,
    ],
    rows: [
      row(
        queuedHere && !open
          ? btn({ id: id(mode, 'leave'), label: 'Sair da fila', emoji: '🚪', style: ButtonStyle.Danger })
          : btn({ id: id(mode, 'join'), label: open ? 'Em partida' : 'Entrar na fila como representante', emoji: '🔎', style: ButtonStyle.Success, disabled: Boolean(open) }),
        btn({ id: id(mode, 'hist', 0), label: 'Histórico', emoji: '📚' }),
      ),
    ],
    buttons: [btn({ id: id(mode, 'rank', 0), label: `Ranking ${MODES[mode].label}`, emoji: '🏆' }), btn({ id: id(mode, 'ranks'), label: 'Ranks', emoji: '🎖️' }), hubBack()],
  });
}

function createdPanel(mode, player) {
  const table = elo.getTable(player.guildId, mode);
  return panel({
    title: `✅ Perfil ${MODES[mode].label} criado`,
    description: `Você começa com ${code(fmt(player.elo))} Elo em ${rankLabel(table, player.elo)}.\n-# Esse Elo é só do ${MODES[mode].label}.`,
    color: COLORS.success,
    buttons: [btn({ id: id(mode, 'home'), label: 'Abrir meu perfil', emoji: '◀️' })],
  });
}

function ranksPanel(guild, mode, player) {
  const table = elo.getTable(guild.id, mode);
  const mine = player ? rankIndex(table, player.elo) : -1;
  const lines = table.map(
    (r, i) => `${i === mine ? `${MODES[mode].emoji} ` : ''}${r.emoji} **${r.name}** — ${code(rankRange(table, i))} · ${code(fmtDelta(r.gain))} / ${code(fmtDelta(-r.loss))}`,
  );
  lines.push(`-# ${player ? `${MODES[mode].emoji} marca onde você está · ` : ''}cada linha mostra o ganho / a perda por partida`);
  const you = player
    ? `**Seu ${MODES[mode].label}**\n${rankLabel(table, player.elo)} · ${code(fmt(player.elo))} Elo\n${progressLine(table, player.elo)}`
    : `**Seu ${MODES[mode].label}**\nVocê ainda não tem perfil neste modo.`;
  const buttons = [];
  if (!player) buttons.push(btn({ id: id(mode, 'create'), label: `Criar perfil ${MODES[mode].label}`, emoji: MODES[mode].emoji, style: ButtonStyle.Success }));
  buttons.push(hubBack());
  return panel({ title: `🎖️ Ranks ${label(mode)} do ${guild.name}`, color: YELLOW, blocks: [lines.join('\n'), you], buttons });
}

function rankingPanel(guild, viewerId, mode, page) {
  const ranked = elo.countRanked(guild.id, mode);
  const pages = pagesOf(ranked, RANK_PAGE);
  const p = clampPage(page, pages);
  const rows = elo.rankingPage(guild.id, p, RANK_PAGE, mode);
  const table = elo.getTable(guild.id, mode);
  const season = elo.currentSeason(guild.id);
  const medals = ['🥇', '🥈', '🥉'];
  const lines = rows.map((r) => {
    const mark = r.pos <= 3 ? medals[r.pos - 1] : code(`#${String(r.pos).padStart(2, '0')}`);
    return `${mark} ${mention(r.userId)} — ${rankOf(table, r.elo).emoji} **${rankOf(table, r.elo).name}** · ${code(`${fmt(r.elo)} Elo`)} · ${code(`${r.wins}V`)} / ${code(`${r.losses}D`)}`;
  });
  const me = elo.getPlayer(guild.id, viewerId, mode);
  const youLine = me
    ? `Você está em **#${elo.positionOf(guild.id, viewerId, mode)}** com ${code(fmt(me.elo))} Elo.`
    : `Você ainda não tem perfil ${MODES[mode].label}.`;
  return panel({
    title: `🏆 Ranking — ${label(mode)}`,
    description: `Temporada ${season.number} · ${ranked} jogador(es) classificado(s) · página ${p + 1} de ${pages}`,
    color: BLUE,
    blocks: [lines.length ? lines.join('\n') : 'Ninguém foi classificado ainda. O ranking começa na primeira partida.', `> ${youLine}`],
    buttons: [
      btn({ id: id(mode, 'rank', p - 1), label: 'Anterior', emoji: '⬅️', disabled: p <= 0 }),
      btn({ id: id(mode, 'rank', p + 1), label: 'Próxima', emoji: '➡️', disabled: p >= pages - 1 }),
      btn({ id: id(mode, 'ranks'), label: 'Ranks', emoji: '🎖️' }),
      hubBack(),
    ],
  });
}

function historyPanel(guild, userId, mode, page) {
  const total = elo.countTeamHistory(guild.id, mode, userId);
  const pages = pagesOf(total, HIST_PAGE);
  const p = clampPage(page, pages);
  const rows = elo.teamHistoryOf(guild.id, mode, userId, HIST_PAGE, p * HIST_PAGE);
  return panel({
    title: `📚 Histórico ${label(mode)}`,
    description: `${total} partida(s) · página ${p + 1} de ${pages}`,
    color: BLUE,
    blocks: [rows.length ? rows.map((m) => matchLine(m, userId)).join('\n') : 'Nada por aqui ainda.'],
    buttons: [
      btn({ id: id(mode, 'hist', p - 1), label: 'Anterior', emoji: '⬅️', disabled: p <= 0 }),
      btn({ id: id(mode, 'hist', p + 1), label: 'Próxima', emoji: '➡️', disabled: p >= pages - 1 }),
      btn({ id: id(mode, 'home'), label: 'Voltar', emoji: '◀️' }),
    ],
  });
}

module.exports = { homePanel, noProfilePanel, createdPanel, ranksPanel, rankingPanel, historyPanel, label };
