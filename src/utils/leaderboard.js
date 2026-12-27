const { ButtonStyle, AttachmentBuilder } = require('discord.js');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { loadDiscordImage } = require('./discordImages');
const elo = require('../eloStore');
const store = require('../store');
const { MODES, rankOf, fmt } = require('./ranks');
const { panel, btn, msg } = require('./ui');

const FILE_NAME = 'leaderboard.png';

function roundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return t + '…';
}

// Modos que tem leaderboard: o 1v1, 2v2 e a Glad (Elo da guilda).
const LB_MODES = ['solo', 'duo', 'guild'];
const MODE_TITLE = { solo: '1V1', duo: '2V2', guild: 'GLAD' };
const isLbMode = (m) => LB_MODES.includes(m);

// entries: [{ name, elo, rank, avatarUrl }]  (ja ordenado do 1o para o ultimo)
async function renderLeaderboardImage(entries, guildName, title = 'LEADERBOARD', startPosition = 1, emphasize = false) {
  const W = 900;
  const showPartners = entries.some((entry) => entry.partnerName);
  const rowH = showPartners ? (emphasize ? 110 : 98) : (emphasize ? 90 : 78);
  const headerH = emphasize ? 150 : 140;
  const bottomPad = 36;
  const rows = Math.max(entries.length, 1);
  const H = headerH + rows * rowH + bottomPad;

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // fundo
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#1d1f33');
  bg.addColorStop(1, '#0d0e18');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // cabecalho
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 48px sans-serif';
  let size = 48; // encolhe o titulo ate caber (ex.: um titulo longo)
  ctx.font = `bold ${size}px sans-serif`;
  while (size > 28 && ctx.measureText(title).width > W - 88) {
    size -= 2;
    ctx.font = `bold ${size}px sans-serif`;
  }
  ctx.fillText(title, 44, 70);
  ctx.fillStyle = '#9aa0c0';
  ctx.font = '26px sans-serif';
  ctx.fillText(fitText(ctx, guildName, W - 88), 44, 110);

  const medal = ['#f5c542', '#c0c6d4', '#cd8b4a'];

  if (entries.length === 0) {
    ctx.fillStyle = '#9aa0c0';
    ctx.font = '28px sans-serif';
    ctx.fillText('Ninguem jogou ainda. O ranking comeca na primeira partida.', 44, headerH + 50);
    return canvas.toBuffer('image/png');
  }

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const y = headerH + i * rowH;

    ctx.fillStyle = i < 3 ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.05)';
    roundedRect(ctx, 32, y, W - 64, rowH - 12, 16);
    ctx.fill();

    // posicao
    ctx.fillStyle = medal[i] || '#9aa0c0';
    const positionFontSize = emphasize ? 40 : 34;
    ctx.font = `bold ${positionFontSize}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(`${startPosition + i}`, 76, y + (rowH - 12) / 2 + positionFontSize / 3);
    ctx.textAlign = 'left';

    // avatar
    const size = emphasize ? 64 : 52;
    const ax = 116;
    const ay = y + (rowH - 12 - size) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.arc(ax + size / 2, ay + size / 2, size / 2, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    try {
      const avatarUrl = new URL(e.avatarUrl);
      const img = ['cdn.discordapp.com', 'media.discordapp.net'].includes(avatarUrl.hostname)
        ? await loadDiscordImage(e.avatarUrl)
        : await loadImage(e.avatarUrl);
      ctx.drawImage(img, ax, ay, size, size);
    } catch {
      ctx.fillStyle = '#3a3d5c';
      ctx.fillRect(ax, ay, size, size);
    }
    ctx.restore();

    // nome
    ctx.fillStyle = '#ffffff';
    const nameFontSize = emphasize ? 36 : 30;
    ctx.font = `bold ${nameFontSize}px sans-serif`;
    const nameX = emphasize ? 198 : 188;
    ctx.fillText(fitText(ctx, e.name, 430), nameX, y + (showPartners ? 29 : e.rank ? (emphasize ? 39 : 33) : (emphasize ? 53 : 46)));
    if (e.rank) {
      ctx.fillStyle = '#9aa0c0';
      ctx.font = `${emphasize ? 26 : 22}px sans-serif`;
      ctx.fillText(fitText(ctx, e.rank, 430), nameX, y + (showPartners ? 53 : (emphasize ? 69 : 59)));
    }
    if (e.partnerName) {
      ctx.fillStyle = '#b7bdd7';
      ctx.font = `${emphasize ? 20 : 18}px sans-serif`;
      ctx.fillText(fitText(ctx, `Dupla: ${e.partnerName}`, 430), nameX, y + 75);
    }

    // Elo
    ctx.fillStyle = medal[i] || '#ffffff';
    const eloFontSize = emphasize ? 36 : 32;
    ctx.font = `bold ${eloFontSize}px sans-serif`;
    ctx.textAlign = 'right';
    const centerY = y + (rowH - 12) / 2;
    ctx.fillText(`${fmt(e.elo)} Elo`, W - 60, centerY - (e.wins == null ? 0 : 2));
    if (e.wins != null && e.losses != null) {
      ctx.fillStyle = '#b7bdd7';
      ctx.font = `${emphasize ? 22 : 20}px sans-serif`;
      ctx.fillText(`${e.wins}V · ${e.losses}D`, W - 60, centerY + eloFontSize);
    }
    ctx.textAlign = 'left';
  }

  return canvas.toBuffer('image/png');
}

const AVATAR_FALLBACK = 'https://cdn.discordapp.com/embed/avatars/0.png';

// linhas do ranking do modo (so quem ja jogou), com nome, rank e Elo
async function entriesFor(guild, mode, page, limit) {
  const table = elo.getTable(guild.id, mode);
  const out = [];
  if (mode === 'guild') {
    for (const r of elo.gangRankingPage(guild.id, page, limit)) {
      const gang = store.getGang(r.gangId);
      out.push({
        name: gang?.name ?? r.name,
        elo: r.elo,
        rank: rankOf(table, r.elo).name,
        avatarUrl: gang?.photoUrl || AVATAR_FALLBACK,
      });
    }
    return out;
  }
  for (const r of elo.rankingPage(guild.id, page, limit, mode)) {
    const member = await guild.members.fetch(r.userId).catch(() => null);
    const teammate = mode === 'duo' ? elo.mostPlayedTeammate(guild.id, r.userId, mode) : null;
    const teammateMember = teammate
      ? await guild.members.fetch(teammate.userId).catch(() => null)
      : null;
    out.push({
      name: member ? member.displayName : 'Usuario que saiu',
      elo: r.elo,
      rank: rankOf(table, r.elo).name,
      wins: r.wins,
      losses: r.losses,
      partnerName: teammate ? (teammateMember?.displayName ?? 'Dupla que saiu') : null,
      avatarUrl: member ? member.displayAvatarURL({ extension: 'png', size: 128 }) : AVATAR_FALLBACK,
    });
  }
  return out;
}

// Monta a mensagem completa (painel + imagem + botao) do leaderboard de um modo.
async function buildLeaderboardMessage(guild, mode = 'solo', page = 0, limit = 10) {
  if (!isLbMode(mode)) mode = 'solo';
  const total = mode === 'guild' ? elo.countGangRanked(guild.id) : elo.countRanked(guild.id, mode);
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.max(0, Math.min(Math.floor(page) || 0, pageCount - 1));
  const entries = await entriesFor(guild, mode, currentPage, limit);
  const buffer = await renderLeaderboardImage(
    entries,
    guild.name,
    `LEADERBOARD ${MODE_TITLE[mode]}`,
    currentPage * limit + 1,
    mode === 'guild',
  );
  const file = new AttachmentBuilder(buffer, { name: FILE_NAME });

  const container = panel({
    title: `🏆 Leaderboard · ${MODES[mode].emoji} ${mode === 'guild' ? 'Glad' : MODES[mode].label}`,
    description: `${total} classificado(s) · página ${currentPage + 1} de ${pageCount}`,
    image: `attachment://${FILE_NAME}`,
    buttons: [
      btn({
        id: `lb:page:${mode}:${currentPage - 1}`,
        label: 'Anterior',
        emoji: '⬅️',
        disabled: currentPage <= 0,
      }),
      btn({
        id: `lb:page:${mode}:${currentPage + 1}`,
        label: 'Próxima',
        emoji: '➡️',
        disabled: currentPage >= pageCount - 1,
      }),
      btn({
        id: `lb:refresh:${mode}:${currentPage}`,
        label: 'Atualizar',
        emoji: '🔄',
        style: ButtonStyle.Secondary,
      }),
    ],
  });

  return msg(container, { files: [file] });
}

module.exports = { buildLeaderboardMessage, renderLeaderboardImage, LB_MODES, isLbMode };
