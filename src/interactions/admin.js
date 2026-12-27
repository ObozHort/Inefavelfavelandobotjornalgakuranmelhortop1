const { MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const { canManageConfiguredRole } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const match = require('../utils/matchService');
const panels = require('../utils/competitiveAdminPanels');
const { msg } = require('../utils/ui');
const { logAudit } = require('../utils/audit');

const fail = (interaction, description) =>
  interaction.reply({ embeds: [errorEmbed(description)], flags: MessageFlags.Ephemeral });

module.exports = {
  prefix: 'admin',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, option] = interaction.customId.split(':');
    const functionKey = action === 'reset'
      ? 'elo_reset'
      : action === 'queue'
        ? 'queue_control'
        : action === 'season'
          ? 'season_duration'
          : null;
    if (!functionKey) return undefined;
    if (!canManageConfiguredRole(interaction.member, functionKey)) {
      return fail(interaction, 'Você não tem um dos cargos configurados para controlar este painel.');
    }

    if (action === 'reset' && option === 'cancel') {
      return interaction.update(msg(panels.resetPanel(
        interaction.guildId,
        'Reset cancelado. Nenhuma alteração foi feita.',
        true,
      )));
    }

    if (action === 'reset' && option === 'confirm') {
      await interaction.deferUpdate();
      const result = elo.resetPlayerLeaderboards(interaction.guildId);
      if (result.blocked) {
        const reasons = [];
        if (result.activeMatches) reasons.push(`${result.activeMatches} partida(s) 1v1/2v2 aberta(s)`);
        if (result.queuedPlayers) reasons.push(`${result.queuedPlayers} pessoa(s) na fila`);
        return interaction.editReply(panels.resetPanel(
          interaction.guildId,
          `Não foi feito o reset: encerre ${reasons.join(' e ')} antes.`,
        ));
      }

      await logAudit(interaction, 'elo_rankings_1v1_2v2_resetados', {
        target: interaction.guildId,
        details: { perfis: result.players, elo_inicial: result.initialElo },
      });
      return interaction.editReply(panels.resetPanel(
        interaction.guildId,
        `Reset concluído: **${result.players}** perfil(is) voltou(aram) a ${result.initialElo} Elo. Vitórias, derrotas e partidas antigas foram mantidas.`,
        true,
      ));
    }

    if (action === 'queue' && ['pause', 'resume'].includes(option)) {
      const paused = option === 'pause';
      await interaction.update(panels.queuePanel(
        interaction.guildId,
        paused ? 'Pausando as filas…' : 'Liberando as filas…',
      ));
      match.setQueuesPaused(interaction.guildId, paused);
      await logAudit(interaction, `filas_competitivo_${paused ? 'pausadas' : 'liberadas'}`, {
        target: interaction.guildId,
        details: { modo: ['solo', 'duo'] },
      });
      if (!paused) {
        await Promise.all(['solo', 'duo'].map((mode) => match.tryMatch(interaction.client, interaction.guildId, mode)));
      }
      await Promise.all(['solo', 'duo'].map((mode) =>
        match.refreshQueuePanel(interaction.client, interaction.guildId, mode),
      ));
      return interaction.editReply(panels.queuePanel(
        interaction.guildId,
        paused
          ? 'Filas 1v1 e 2v2 pausadas. Nenhum jogador foi removido.'
          : 'Filas 1v1 e 2v2 liberadas.',
      ));
    }

    if (action === 'season' && option === 'set' && interaction.isStringSelectMenu()) {
      const months = Number(interaction.values[0]);
      if (!Number.isInteger(months) || months < 1 || months > 24) {
        return fail(interaction, 'Selecione uma duração válida entre 1 e 24 meses.');
      }
      const previous = elo.getConfig(interaction.guildId).temporada_meses ?? 1;
      elo.setConfig(interaction.guildId, 'temporada_meses', months);
      await logAudit(interaction, 'duracao_temporada_elo_alterada', {
        target: interaction.guildId,
        details: { meses_antes: previous, meses_depois: months },
      });
      return interaction.update(panels.seasonPanel(
        interaction.guildId,
        `Duração atualizada: **${months} mês${months === 1 ? '' : 'es'}**.`,
      ));
    }

    return undefined;
  },
};
