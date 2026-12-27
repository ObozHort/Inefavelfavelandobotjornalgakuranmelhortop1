// Hub principal: status do jogador e atalhos para cada area do bot.
const { ButtonStyle } = require('discord.js');
const store = require('../store');
const elo = require('../eloStore');
const { panel, btn } = require('./ui');
const { roleOf, ROLE_LABEL } = require('./gangPanels');
const { rankOf, fmt } = require('./ranks');

function hubPanel(guild, user) {
  const gang = store.gangOfUser(guild.id, user.id);
  const gangLine = gang
    ? `**Gangue** — \`${gang.name}\` · ${ROLE_LABEL[roleOf(gang, user.id)]}`
    : '**Gangue** — _sem gangue_';

  const player = elo.getPlayer(guild.id, user.id);
  const table = elo.getTable(guild.id, 'solo');
  const soloLine = player
    ? `**1v1** — ${rankOf(table, player.elo).emoji} ${rankOf(table, player.elo).name} · \`${fmt(player.elo)}\` Elo · **#${elo.positionOf(guild.id, user.id)}**`
    : '**1v1** — _sem perfil competitivo_';

  const modeLine = (mode, name) => {
    const p = elo.getPlayer(guild.id, user.id, mode);
    const t = elo.getTable(guild.id, mode);
    return p
      ? `**${name}** — ${rankOf(t, p.elo).emoji} ${rankOf(t, p.elo).name} · \`${fmt(p.elo)}\` Elo · **#${elo.positionOf(guild.id, user.id, mode)}**`
      : `**${name}** — _sem perfil_`;
  };
  const rating = gang ? elo.getGangRating(guild.id, gang.id) : null;
  const warLine = rating
    ? `\n**Glad** — ${rankOf(elo.getTable(guild.id, 'guild'), rating.elo).emoji} ${rankOf(elo.getTable(guild.id, 'guild'), rating.elo).name} · \`${fmt(rating.elo)}\` Elo`
    : '';
  const season = elo.currentSeason(guild.id);
  const queued = elo.queueSize(guild.id);
  const open = elo.countOpenMatches(guild.id);

  return panel({
    title: `🏯 ${guild.name.toUpperCase()}`,
    description: `-# Temporada ${season.number} · aberta <t:${Math.floor(season.startedAt / 1000)}:R>\n\n**Seu status**\n${soloLine}\n${modeLine('duo', '2v2')}\n${gangLine}${warLine}`,
    thumbnail: user.displayAvatarURL({ extension: 'png', size: 128 }),
    blocks: [`**Em atividade agora**\n🥊 \`${queued}\` jogador(es) na fila · 🕒 \`${open}\` partida(s) em aberto`],
    sections: [
      {
        text: '### 🥊 1v1\n-# Seu perfil competitivo, fila e histórico',
        button: btn({ id: 'elo:solo', label: 'Abrir', emoji: '🥊', style: ButtonStyle.Primary }),
      },
      {
        text: '### 🤝 2v2\n-# Elo individual, fila dos representantes e histórico',
        button: btn({ id: 'em:duo:home', label: 'Abrir', emoji: '🤝', style: ButtonStyle.Primary }),
      },
      {
        text: '### ⚔️ Glad\n-# O Elo da sua gangue, ranking e histórico das Glads',
        button: btn({ id: 'ew:home', label: 'Abrir', emoji: '⚔️', style: ButtonStyle.Primary }),
      },
      {
        text: '### 🏴 Gangue\n-# Sua gangue, o elenco e a afiliação de gangue nova',
        button: btn({ id: 'gm:mine', label: 'Abrir', emoji: '🏴' }),
      },
      {
        text: '### 🏆 Ranking\n-# Classificação do 1v1',
        button: btn({ id: 'elo:rank:0', label: 'Abrir', emoji: '🏆' }),
      },
      {
        text: '### 📜 Partidas\n-# Reportar resultado, consultar histórico e disputas',
        button: btn({ id: 'elo:mine', label: 'Abrir', emoji: '📜' }),
      },
    ],
    buttons: [
      btn({ id: 'elo:how', label: 'Como funciona o Elo', emoji: 'ℹ️' }),
      btn({ id: 'elo:ranks', label: 'Tabela de ranks', emoji: '🎖️' }),
      btn({ id: 'gm:list:0', label: 'Gangues afiliadas', emoji: '📋' }),
    ],
  });
}

module.exports = { hubPanel };
