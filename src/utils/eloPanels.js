// Telas do modo competitivo 1v1: perfil, ranks, regras do Elo, ranking, historico e partidas.
const { ActionRowBuilder, ButtonStyle } = require('discord.js');
const elo = require('../eloStore');
const { COLORS } = require('../config');
const { panel, btn } = require('./ui');
const { rankOf, nextRank, rankRange, rankIndex, progressBar, fmtDelta, fmt } = require('./ranks');
const { queueRange } = require('./matchService');
const { duration, PHASE_LABEL } = require('./matchPanels');

const RANK_PAGE = 10;
const HIST_PAGE = 8;

const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const code = (v) => `\`${v}\``;
const mention = (id) => `<@${id}>`;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const pagesOf = (total, size) => Math.max(1, Math.ceil(total / size));
const clampPage = (page, pages) => Math.min(Math.max(0, Number(page) || 0), pages - 1);

const BLUE = 0x5865f2;
const YELLOW = 0xfee75c;

const hubBack = () => btn({ id: 'hub:open', label: 'Voltar ao hub', emoji: '◀️' });
const rankLabel = (table, elo_) => `${rankOf(table, elo_).emoji} ${rankOf(table, elo_).name}`;

// "■■□□… faltam 10.000 Elo para 🥈 Prata I"  /  "rank máximo"
function progressLine(table, value) {
  const next = nextRank(table, value);
  const bar = progressBar(table, value);
  return next
    ? `${bar} faltam ${code(fmt(next.min - value))} Elo para ${next.emoji} **${next.name}**`
    : `${bar} você está no **rank máximo**`;
}

function streakText(streak) {
  if (!streak) return '—';
  return streak > 0 ? `${streak}V` : `${Math.abs(streak)}D`;
}

// uma partida encerrada, do ponto de vista de `userId`
function matchLine(m, userId) {
  const mine = m.aId === userId;
  const opp = mine ? m.bId : m.aId;
  const when = ts(m.finishedAt ?? m.createdAt);
  if (m.status === 'annulled') return `🚫 vs ${mention(opp)} · anulada · ${when}`;
  const won = m.winnerId === userId;
  const myScore = mine ? m.scoreA : m.scoreB;
  const theirScore = mine ? m.scoreB : m.scoreA;
  const score = myScore != null && theirScore != null ? ` · ${code(`${myScore}x${theirScore}`)}` : '';
  const delta = mine ? m.aDelta : m.bDelta;
  return `${won ? '✅' : '❌'} vs ${mention(opp)}${score} · ${code(`${fmtDelta(delta ?? 0)} Elo`)} · ${when}`;
}

// ---------- perfil ----------

function soloPanel(guild, user, player) {
  if (!player) return noProfilePanel();

  const table = elo.getTable(guild.id, 'solo');
  const total = elo.countPlayers(guild.id);
  const pos = elo.positionOf(guild.id, user.id);
  const games = player.wins + player.losses;
  const pct = games ? Math.round((player.wins / games) * 100) : 0;
  const recent = elo.historyOf(guild.id, user.id, 3);

  const stats = [
    `**${rankLabel(table, player.elo)}**`,
    `${code(fmt(player.elo))} Elo · **#${pos}** de ${total} jogadores`,
    `Vitória: ${code(fmtDelta(rankOf(table, player.elo).gain))} · Derrota: ${code(fmtDelta(-rankOf(table, player.elo).loss))} (no seu rank atual)`,
    `${code(`${player.wins}V`)} · ${code(`${player.losses}D`)} · **${pct}%** de aproveitamento`,
    `Sequência: ${code(streakText(player.streak))} · Pico: ${code(fmt(player.peak))} Elo`,
    progressLine(table, player.elo),
  ].join('\n');

  const entry = elo.queueEntry(guild.id, user.id);
  const openMatch = elo.openMatchesOf(guild.id, user.id)[0];
  const queued = Boolean(entry) && !openMatch;
  let queueText = '💤 Você não está na fila.';
  if (openMatch) {
    queueText = `🥊 Você está em uma partida${openMatch.channelId ? `: <#${openMatch.channelId}>` : ''} · ${PHASE_LABEL[openMatch.phase] ?? openMatch.phase}`;
  } else if (entry) {
    const r = queueRange(table, player.elo, entry.joinedAt);
    queueText =
      `🔎 Na fila há **${duration(Date.now() - entry.joinedAt)}** · procurando adversários de ${r.min.emoji} **${r.min.name}** até ${r.max.emoji} **${r.max.name}**.\n` +
      '-# A busca alarga sozinha conforme o tempo passa.';
  }

  return panel({
    title: '🥊 Modo 1v1',
    description: `Perfil de ${user.username ?? user.tag} · criado ${ts(player.createdAt)}`,
    color: BLUE,
    thumbnail: user.displayAvatarURL({ extension: 'png', size: 128 }),
    blocks: [
      stats,
      `**Fila**\n${queueText}`,
      `**Últimas partidas**\n${recent.length ? recent.map((m) => matchLine(m, user.id)).join('\n') : 'Nenhuma partida registrada ainda.'}`,
    ],
    rows: [
      row(
        queued
          ? btn({ id: 'elo:leave', label: 'Sair da fila', emoji: '🚪', style: ButtonStyle.Danger })
          : btn({ id: 'elo:join', label: openMatch ? 'Em partida' : 'Entrar na fila', emoji: '🔎', style: ButtonStyle.Success, disabled: Boolean(openMatch) }),
        btn({ id: 'elo:mine', label: 'Minhas partidas', emoji: '📜' }),
        btn({ id: 'elo:hist:0', label: 'Histórico', emoji: '📚' }),
      ),
    ],
    buttons: [btn({ id: 'elo:rank:0', label: 'Ranking 1v1', emoji: '🏆' }), hubBack()],
  });
}

function noProfilePanel() {
  return panel({
    title: '🥊 Modo 1v1',
    description:
      'Você ainda não criou o seu perfil 1v1. Ele é independente de gangue: seu Elo, sua fila e seu histórico ficam nele.',
    color: BLUE,
    buttons: [
      btn({ id: 'elo:create', label: 'Criar perfil 1v1', emoji: '🥊', style: ButtonStyle.Success }),
      btn({ id: 'elo:ranks', label: 'Ver os ranks', emoji: '🎖️' }),
      hubBack(),
    ],
  });
}

function createdPanel(player) {
  const table = elo.getTable(player.guildId, 'solo');
  return panel({
    title: '✅ Perfil 1v1 criado',
    description: `Você começa com ${code(fmt(player.elo))} Elo em ${rankLabel(table, player.elo)}.\n-# Esse perfil é independente de gangue.`,
    color: COLORS.success,
    buttons: [btn({ id: 'elo:solo', label: 'Abrir meu perfil', emoji: '◀️' })],
  });
}

// ---------- ranks ----------

function ranksPanel(guild, player) {
  const table = elo.getTable(guild.id, 'solo');
  const mine = player ? rankIndex(table, player.elo) : -1;
  const lines = table.map(
    (r, i) => `${i === mine ? '🥊 ' : ''}${r.emoji} **${r.name}** — ${code(rankRange(table, i))} · ${code(fmtDelta(r.gain))} / ${code(fmtDelta(-r.loss))}`,
  );
  lines.push(player ? '-# 🥊 marca onde você está · cada linha mostra o ganho / a perda por partida' : '-# cada linha mostra o ganho / a perda por partida');

  const you = player
    ? `**🥊 Seu 1v1**\n${rankLabel(table, player.elo)} · ${code(fmt(player.elo))} Elo\n${progressLine(table, player.elo)}`
    : '**🥊 Seu 1v1**\nVocê ainda não criou perfil 1v1.';

  const buttons = [];
  if (!player) buttons.push(btn({ id: 'elo:create', label: 'Criar perfil 1v1', emoji: '🥊', style: ButtonStyle.Success }));
  buttons.push(hubBack());

  return panel({
    title: `🎖️ Ranks 1v1 do ${guild.name}`,
    color: YELLOW,
    blocks: [lines.join('\n'), you],
    buttons,
  });
}

// ---------- regras do Elo ----------

function howPanel(cfg) {
  return panel({
    title: 'ℹ️ Como funciona o Elo',
    description: '-# Os valores valendo agora podem ser alterados pela administração.',
    color: YELLOW,
    blocks: [
      [
        '**Ganhos e perdas dependem do seu rank**',
        'Cada rank tem um ganho (vitória) e uma perda (derrota) fixos. Quanto mais alto o rank, maiores os dois valores.',
        'Ao mudar de rank, passam a valer os valores do rank novo. Veja os valores de cada rank em **Tabela de ranks**.',
      ].join('\n'),
      [
        '**O adversário e o placar não mudam o Elo**',
        'Ganhar de lavada ou no detalhe rende o mesmo, e não importa o rank de quem você enfrentou. Só vale o **seu** rank na hora da partida.',
      ].join('\n'),
      [
        '**Só contam partidas oficiais**',
        'Valem apenas as partidas jogadas pelo bot, no modo certo (1v1, 2v2 ou Glad). Todas são registradas e validadas pela staff.',
      ].join('\n'),
      [
        '**Outras regras**',
        `Elo inicial: **${fmt(cfg.elo_inicial)}** · piso: **${fmt(cfg.piso)}** (você nunca fica abaixo disso)`,
        `Depois do pareamento, os dois têm **${cfg.prazo_resposta} min** para aceitar/recusar pelo privado e, após ambos aceitarem, confirmar presença no canal.`,
        'Confirmação de resultado: os dois lados reportam o placar. Se só um reportar, ele tem 5 minutos para ser contestado; depois, o Elo é aplicado pelo resultado reportado. Sem nenhum reporte, a partida continua aberta.',
        `Se os placares divergirem, cada um envia o **clipe da partida completa** em até **${cfg.prazo_clipe} min** e a staff decide.`,
      ].join('\n'),
    ],
    buttons: [btn({ id: 'elo:ranks', label: 'Tabela de ranks', emoji: '🎖️' }), hubBack()],
  });
}

// ---------- ranking ----------

function rankingPanel(guild, viewerId, page) {
  const ranked = elo.countRanked(guild.id);
  const pages = pagesOf(ranked, RANK_PAGE);
  const p = clampPage(page, pages);
  const rows = elo.rankingPage(guild.id, p, RANK_PAGE);
  const season = elo.currentSeason(guild.id);
  const table = elo.getTable(guild.id, 'solo');
  const medals = ['🥇', '🥈', '🥉'];

  const lines = rows.map((r) => {
    const mark = r.pos <= 3 ? medals[r.pos - 1] : code(`#${String(r.pos).padStart(2, '0')}`);
    return `${mark} ${mention(r.userId)} — ${rankOf(table, r.elo).emoji} **${rankOf(table, r.elo).name}** · ${code(`${fmt(r.elo)} Elo`)} · ${code(`${r.wins}V`)} / ${code(`${r.losses}D`)}`;
  });

  const me = elo.getPlayer(guild.id, viewerId);
  const youLine = me
    ? `Você está em **#${elo.positionOf(guild.id, viewerId)}** com ${code(fmt(me.elo))} Elo.`
    : 'Você ainda não tem perfil 1v1.';

  return panel({
    title: '🏆 Ranking — 🥊 1v1',
    description: `Temporada ${season.number} · ${ranked} jogador(es) classificado(s) · página ${p + 1} de ${pages}`,
    color: BLUE,
    blocks: [lines.length ? lines.join('\n') : 'Ninguém foi classificado ainda. O ranking começa na primeira partida.', `> ${youLine}`],
    buttons: [
      btn({ id: `elo:rank:${p - 1}`, label: 'Anterior', emoji: '⬅️', disabled: p <= 0 }),
      btn({ id: `elo:rank:${p + 1}`, label: 'Próxima', emoji: '➡️', disabled: p >= pages - 1 }),
      btn({ id: 'elo:ranks', label: 'Ranks', emoji: '🎖️' }),
      hubBack(),
    ],
  });
}

// ---------- historico e partidas ----------

function historyPanel(guild, userId, page) {
  const total = elo.countHistory(guild.id, userId);
  const pages = pagesOf(total, HIST_PAGE);
  const p = clampPage(page, pages);
  const rows = elo.historyOf(guild.id, userId, HIST_PAGE, p * HIST_PAGE);

  return panel({
    title: '📚 Histórico 1v1',
    description: `${total} partida(s) · página ${p + 1} de ${pages}`,
    color: BLUE,
    blocks: [rows.length ? rows.map((m) => matchLine(m, userId)).join('\n') : 'Nada por aqui ainda.'],
    buttons: [
      btn({ id: `elo:hist:${p - 1}`, label: 'Anterior', emoji: '⬅️', disabled: p <= 0 }),
      btn({ id: `elo:hist:${p + 1}`, label: 'Próxima', emoji: '➡️', disabled: p >= pages - 1 }),
      btn({ id: 'elo:solo', label: 'Voltar', emoji: '◀️' }),
    ],
  });
}

function minePanel(guild, userId) {
  const open = elo.openMatchesOf(guild.id, userId);
  const lines = open.map((m) => {
    const opp = m.aId === userId ? m.bId : m.aId;
    return `⏳ vs ${mention(opp)}${m.channelId ? ` · <#${m.channelId}>` : ''} · ${PHASE_LABEL[m.phase] ?? 'em aberto'} · ${ts(m.createdAt)}`;
  });
  return panel({
    title: '📜 Minhas partidas',
    description: `${open.length} em aberto · reportando o placar o Elo é aplicado automaticamente quando os dois lados baterem.`,
    color: BLUE,
    blocks: [lines.length ? lines.join('\n') : '✅ Nenhuma partida em aberto.'],
    buttons: [btn({ id: 'elo:hist:0', label: 'Histórico 1v1', emoji: '🥊' }), btn({ id: 'elo:solo', label: 'Voltar', emoji: '◀️' })],
  });
}

module.exports = {
  soloPanel,
  noProfilePanel,
  createdPanel,
  ranksPanel,
  howPanel,
  rankingPanel,
  historyPanel,
  minePanel,
  rankLabel,
  progressLine,
};
