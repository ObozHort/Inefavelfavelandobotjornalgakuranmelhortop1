const { ActionRowBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const elo = require('../eloStore');
const match = require('./matchService');
const { panel, btn, msg } = require('./ui');
const { fmt } = require('./ranks');

function resetPanel(guildId, notice = null, complete = false) {
  const solo = elo.countPlayers(guildId, 'solo');
  const duo = elo.countPlayers(guildId, 'duo');
  const activeMatches = elo.countOpenPlayerMatches(guildId);
  const queued = elo.queueSize(guildId, 'solo') + elo.queueSize(guildId, 'duo');
  const buttons = complete
    ? []
    : [
      btn({
        id: 'admin:reset:confirm',
        label: 'Confirmar reset de 1v1 e 2v2',
        emoji: '⚠️',
        style: ButtonStyle.Danger,
        disabled: activeMatches > 0 || queued > 0,
      }),
      btn({ id: 'admin:reset:cancel', label: 'Cancelar', emoji: '✖️' }),
    ];
  return msg(panel({
    title: '♻️ Reiniciar Elo dos modos',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Esta ação define o Elo e o pico dos perfis para **${fmt(Math.max(elo.getConfig(guildId).elo_inicial, elo.getConfig(guildId).piso))}** e zera a sequência de vitórias.\n` +
      'Vitórias, derrotas e histórico de partidas serão preservados.',
    fields: [
      { name: '1v1', value: `${solo} perfil(is)` },
      { name: '2v2', value: `${duo} perfil(is)` },
      { name: 'Proteção contra reset durante atividade', value: `${activeMatches} partida(s) aberta(s) · ${queued} pessoa(s) na fila` },
    ],
    buttons,
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function queuePanel(guildId, notice = null) {
  const paused = match.queuesPaused(guildId);
  const solo = elo.queueSize(guildId, 'solo');
  const duo = elo.queueSize(guildId, 'duo');
  return msg(panel({
    title: '⏯️ Controle das filas competitivas',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Estado: **${paused ? 'PAUSADAS' : 'LIBERADAS'}**\n` +
      `${paused
        ? 'Novas entradas e pareamentos automáticos estão bloqueados. Quem já está na fila permanece nela e poderá ser pareado quando as filas forem liberadas.'
        : 'Os jogadores podem entrar nas filas 1v1 e 2v2 normalmente.'}`,
    fields: [
      { name: '1v1', value: `${solo} pessoa(s) aguardando` },
      { name: '2v2', value: `${duo} pessoa(s) aguardando` },
    ],
    buttons: [
      btn({ id: 'admin:queue:pause', label: 'Pausar filas', emoji: '⏸️', style: ButtonStyle.Danger, disabled: paused }),
      btn({ id: 'admin:queue:resume', label: 'Liberar filas', emoji: '▶️', style: ButtonStyle.Success, disabled: !paused }),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function seasonPanel(guildId, notice = null) {
  const months = elo.getConfig(guildId).temporada_meses ?? 1;
  const options = Array.from({ length: 24 }, (_, index) => {
    const value = index + 1;
    return { label: `${value} mês${value === 1 ? '' : 'es'}`, value: String(value), default: value === months };
  });
  const select = new StringSelectMenuBuilder()
    .setCustomId('admin:season:set')
    .setPlaceholder('Selecione a duração da temporada')
    .addOptions(options);
  return msg(panel({
    title: '🗓️ Duração das temporadas de Elo',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Duração configurada: **${months} mês${months === 1 ? '' : 'es'}**.\n` +
      'Ao fim de cada temporada, o bot aplica a redução de Elo já configurada (se estiver ativa) e inicia uma nova temporada. O histórico das partidas é mantido.',
    rows: [new ActionRowBuilder().addComponents(select)],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

module.exports = { resetPanel, queuePanel, seasonPanel };
