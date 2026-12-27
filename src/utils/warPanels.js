// Telas da Glad: perfil da guilda (Elo da gangue), ranks, ranking e historico.
// O Elo e da GUILDA (gangue), nao do jogador. customId: ew:<acao>[:<arg>]
const { ActionRowBuilder, ButtonStyle } = require('discord.js');
const elo = require('../eloStore');
const store = require('../store');
const { COLORS } = require('../config');
const { panel, btn } = require('./ui');
const { rankOf, nextRank, rankRange, rankIndex, progressBar, fmtDelta, fmt } = require('./ranks');
const { duration, PHASE_LABEL } = require('./matchPanels');
const { roleOf, ROLE_LABEL } = require('./gangPanels');

const RANK_PAGE = 10;
const HIST_PAGE = 8;
const RED = 0xed4245;
const YELLOW = 0xfee75c;

const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const code = (v) => `\`${v}\``;
const mention = (id) => `<@${id}>`;
const row = (...c) => new ActionRowBuilder().addComponents(...c);
const pagesOf = (total, size) => Math.max(1, Math.ceil(total / size));
const clampPage = (page, pages) => Math.min(Math.max(0, Number(page) || 0), pages - 1);
const hubBack = () => btn({ id: 'hub:open', label: 'Voltar ao hub', emoji: '◀️' });
const id = (action, arg) => `ew:${action}${arg === undefined ? '' : `:${arg}`}`;
const rankLabel = (table, value) => `${rankOf(table, value).emoji} ${rankOf(table, value).name}`;
const streakText = (s) => (!s ? '—' : s > 0 ? `${s}V` : `${Math.abs(s)}D`);

function progressLine(table, value) {
  const next = nextRank(table, value);
  const bar = progressBar(table, value);
  return next
    ? `${bar} faltam ${code(fmt(next.min - value))} Elo para ${next.emoji} **${next.name}**`
    : `${bar} a guilda está no **rank máximo**`;
}

// uma guerra encerrada, do ponto de vista da guilda `gangId`
function matchLine(m, gangId) {
  const when = ts(m.finishedAt ?? m.createdAt);
  const side = m.aGang === gangId ? 'a' : 'b';
  const oppGang = store.getGang(side === 'a' ? m.bGang : m.aGang);
  const opp = `**${oppGang?.name ?? 'outra guilda'}**`;
  if (m.status === 'annulled') return `🚫 vs ${opp} · anulada · ${when}`;
  const won = m.winnerId === (side === 'a' ? m.aId : m.bId);
  const mine = side === 'a' ? m.scoreA : m.scoreB;
  const theirs = side === 'a' ? m.scoreB : m.scoreA;
  const score = mine != null && theirs != null ? ` · ${code(`${mine}x${theirs}`)}` : '';
  const delta = side === 'a' ? m.aDelta : m.bDelta;
  return `${won ? '✅' : '❌'} vs ${opp}${score} · ${code(`${fmtDelta(delta ?? 0)} Elo`)} · ${when}`;
}

function noGangPanel() {
  return panel({
    title: '⚔️ Glad',
    description:
      'A Glad é jogada por **gangues afiliadas**. Você ainda não está em nenhuma. ' +
      'Entre em uma gangue (ou afilie a sua) para a sua guilda disputar o ranking de Glad.',
    color: RED,
    buttons: [btn({ id: id('ranks'), label: 'Ver os ranks', emoji: '🎖️' }), btn({ id: id('rank', 0), label: 'Ranking de guildas', emoji: '🏆' }), hubBack()],
  });
}

function homePanel(guild, user, entityId) {
  const gang = entityId ? store.getGang(entityId) : store.gangOfUser(guild.id, user.id);
  if (!gang || gang.guildId !== guild.id || gang.status !== 'approved') return noGangPanel();

  const table = elo.getTable(guild.id, 'guild');
  const cfg = elo.getConfig(guild.id);
  const rating = elo.getGangRating(guild.id, gang.id);
  const value = rating?.elo ?? Math.max(cfg.elo_inicial, cfg.piso);
  const r = rankOf(table, value);
  const wins = rating?.wins ?? 0;
  const losses = rating?.losses ?? 0;
  const games = wins + losses;
  const pos = rating ? elo.gangPositionOf(guild.id, gang.id) : null;
  const kind = gang.parentId ? 'division' : 'gang';
  const total = elo.countGangRatings(guild.id, kind);
  const role = gang.parentId
    ? gang.ownerId === user.id ? 'Líder da divisão' : gang.viceId === user.id ? 'Vice da divisão' : 'Membro'
    : ROLE_LABEL[roleOf(gang, user.id)];
  const rep = elo.canRepresent(gang, user.id);

  const stats = [
    `**${rankLabel(table, value)}**`,
    `${code(fmt(value))} Elo${pos ? ` · **#${pos}** de ${total} guilda(s)` : ' · ainda sem partidas'}`,
    `Vitória: ${code(fmtDelta(r.gain))} · Derrota: ${code(fmtDelta(-r.loss))} (no rank atual da guilda)`,
    `${code(`${wins}V`)} · ${code(`${losses}D`)} · **${games ? Math.round((wins / games) * 100) : 0}%** de aproveitamento`,
    `Sequência: ${code(streakText(rating?.streak ?? 0))} · Pico: ${code(fmt(rating?.peak ?? value))} Elo`,
    progressLine(table, value),
  ].join('\n');

  const open = elo.openWarOfGang(guild.id, gang.id);
  const pending = elo.openGladOfGang(guild.id, gang.id);
  let queueText = '💤 Sua guilda não tem Glad marcada.';
  if (open) {
    queueText = `⚔️ A guilda está em uma Glad${open.channelId ? `: <#${open.channelId}>` : ''} · ${PHASE_LABEL[open.phase] ?? open.phase}`;
  } else if (pending) {
    queueText = `📣 Pedido de Glad aberto${pending.requestChannelId ? `: <#${pending.requestChannelId}>` : ''}. Aguardando outra gangue aceitar.`;
  } else if (gang.parentId && !gang.gladEnabled) {
    queueText = '🔒 Esta divisão ainda não foi habilitada pela liderança da gangue para chamar Glad.';
  } else if (!rep) {
    queueText = '💤 Sua guilda não tem Glad marcada. Só o **líder** e o **vice** chamam e aceitam Glad.';
  } else {
    queueText = '💤 Sua guilda não tem Glad marcada. Use **Chamar Glad** no canal da Glad.';
  }

  const recent = elo.gangHistoryOf(guild.id, gang.id, 3);
  const actionRow = [btn({ id: `ew:hist:${gang.id}:0`, label: 'Histórico', emoji: '📚' })];

  return panel({
    title: '⚔️ Glad',
    description:
      `**${gang.name}**${gang.parentId ? ' · divisão' : ''} · você é **${role}**\n` +
      `-# O Elo é de ${gang.parentId ? 'cada divisão' : 'cada gangue'}. ${rep ? 'Você pode chamar a Glad por esta entidade.' : gang.parentId && !gang.gladEnabled ? 'A liderança da gangue precisa habilitar esta divisão para chamar Glad.' : 'Só o líder ou o vice chama Glad.'}`,
    color: gang.color ?? RED,
    blocks: [
      stats,
      `**Glad**\n${queueText}`,
      `**Últimas Glads**\n${recent.length ? recent.map((m) => matchLine(m, gang.id)).join('\n') : 'Nenhuma Glad registrada ainda.'}`,
    ],
    rows: [row(...actionRow)],
    buttons: [
      ...(rep ? [btn({ id: `gl:call:${gang.id}`, label: 'Chamar Glad', emoji: '⚔️' })] : []),
      btn({ id: id('rank', 0), label: 'Ranking de guildas', emoji: '🏆' }),
      btn({ id: id('ranks'), label: 'Ranks', emoji: '🎖️' }),
      hubBack(),
    ],
  });
}

function ranksPanel(guild, user) {
  const table = elo.getTable(guild.id, 'guild');
  const gang = user ? store.gangOfUser(guild.id, user.id) : null;
  const rating = gang ? elo.getGangRating(guild.id, gang.id) : null;
  const value = rating?.elo ?? null;
  const mine = value != null ? rankIndex(table, value) : -1;
  const lines = table.map(
    (r, i) => `${i === mine ? '⚔️ ' : ''}${r.emoji} **${r.name}** — ${code(rankRange(table, i))} · ${code(fmtDelta(r.gain))} / ${code(fmtDelta(-r.loss))}`,
  );
  lines.push(`-# ${mine >= 0 ? '⚔️ marca o rank da sua guilda · ' : ''}cada linha mostra o ganho / a perda por Glad`);
  const you = gang
    ? `**${gang.name}**\n${value != null ? `${rankLabel(table, value)} · ${code(fmt(value))} Elo\n${progressLine(table, value)}` : 'Ainda sem Glads: começa no Elo inicial.'}`
    : '**Sua guilda**\nVocê não está em uma gangue.';
  return panel({ title: `🎖️ Ranks de Glad do ${guild.name}`, color: YELLOW, blocks: [lines.join('\n'), you], buttons: [hubBack()] });
}

function rankingPanel(guild, viewer, page) {
  const ranked = elo.countGangRanked(guild.id);
  const pages = pagesOf(ranked, RANK_PAGE);
  const p = clampPage(page, pages);
  const rows = elo.gangRankingPage(guild.id, p, RANK_PAGE);
  const table = elo.getTable(guild.id, 'guild');
  const season = elo.currentSeason(guild.id);
  const medals = ['🥇', '🥈', '🥉'];
  const lines = rows.map((r) => {
    const mark = r.pos <= 3 ? medals[r.pos - 1] : code(`#${String(r.pos).padStart(2, '0')}`);
    return `${mark} **${r.name}** — ${rankOf(table, r.elo).emoji} **${rankOf(table, r.elo).name}** · ${code(`${fmt(r.elo)} Elo`)} · ${code(`${r.wins}V`)} / ${code(`${r.losses}D`)}`;
  });
  const gang = viewer ? store.gangOfUser(guild.id, viewer.id) : null;
  const mine = gang ? elo.getGangRating(guild.id, gang.id) : null;
  const youLine = !gang
    ? 'Você não está em uma gangue.'
    : mine
      ? `Sua guilda **${gang.name}** está em **#${elo.gangPositionOf(guild.id, gang.id)}** com ${code(fmt(mine.elo))} Elo.`
      : `Sua guilda **${gang.name}** ainda não jogou nenhuma Glad.`;
  return panel({
    title: '🏆 Ranking — ⚔️ Glad',
    description: `Temporada ${season.number} · ${ranked} guilda(s) classificada(s) · página ${p + 1} de ${pages}`,
    color: RED,
    blocks: [lines.length ? lines.join('\n') : 'Nenhuma guilda foi classificada ainda. O ranking começa na primeira Glad.', `> ${youLine}`],
    buttons: [
      btn({ id: id('rank', p - 1), label: 'Anterior', emoji: '⬅️', disabled: p <= 0 }),
      btn({ id: id('rank', p + 1), label: 'Próxima', emoji: '➡️', disabled: p >= pages - 1 }),
      btn({ id: id('ranks'), label: 'Ranks', emoji: '🎖️' }),
      hubBack(),
    ],
  });
}

function historyPanel(guild, user, page, entityId) {
  const gang = entityId ? store.getGang(entityId) : store.gangOfUser(guild.id, user.id);
  if (!gang || gang.guildId !== guild.id || gang.status !== 'approved') return noGangPanel();
  const total = elo.countGangHistory(guild.id, gang.id);
  const pages = pagesOf(total, HIST_PAGE);
  const p = clampPage(page, pages);
  const rows = elo.gangHistoryOf(guild.id, gang.id, HIST_PAGE, p * HIST_PAGE);
  return panel({
    title: `📚 Histórico de Glads · ${gang.name}`,
    description: `${total} Glad(s) · página ${p + 1} de ${pages}`,
    color: RED,
    blocks: [rows.length ? rows.map((m) => matchLine(m, gang.id)).join('\n') : 'Nada por aqui ainda.'],
    buttons: [
      btn({ id: `ew:hist:${gang.id}:${p - 1}`, label: 'Anterior', emoji: '⬅️', disabled: p <= 0 }),
      btn({ id: `ew:hist:${gang.id}:${p + 1}`, label: 'Próxima', emoji: '➡️', disabled: p >= pages - 1 }),
      btn({ id: id('home', gang.id), label: 'Voltar', emoji: '◀️' }),
    ],
  });
}

module.exports = { homePanel, noGangPanel, ranksPanel, rankingPanel, historyPanel };
