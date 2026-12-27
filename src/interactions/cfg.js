const { MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const {
  isStaff,
  isRankManager,
  canManageConfiguredRole,
} = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { logAudit } = require('../utils/audit');
const gangStore = require('../store');
const {
  PAGE_SIZE,
  approvedGangs,
  gangRootPanel,
  gangFieldPanel,
  gangOperationModal,
  gangResetPanel,
} = require('../utils/gangEloAdminPanel');
const {
  rootPanel,
  fieldPanel,
  operationModal,
  resetPanel,
} = require('../utils/eloAdminPanel');

const drafts = new Map();
const fail = (interaction, description) =>
  interaction.reply({ embeds: [errorEmbed(description)], flags: MessageFlags.Ephemeral });
const keyOf = (interaction) => `${interaction.guildId}:${interaction.user.id}`;

module.exports = {
  prefix: 'cfg',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const isGangConfig = interaction.customId.startsWith('cfg:gang');
    const canConfigure = isGangConfig
      ? canManageConfiguredRole(interaction.member, 'gang_elo_manager')
      : isStaff(interaction.member) || isRankManager(interaction.member);
    if (!canConfigure) {
      return fail(interaction, isGangConfig
        ? 'Você não tem um cargo autorizado para configurar Elo de gangues.'
        : 'Apenas a staff ou o Rank Manager podem configurar Elo, W e L.');
    }

    const [, action, field, operation] = interaction.customId.split(':');
    const key = keyOf(interaction);
    const draft = drafts.get(key) ?? {
      mode: 'solo',
      targetId: null,
      gangMode: 'glad',
      gangId: null,
      gangPage: 0,
    };

    if (action === 'back') {
      return interaction.update(rootPanel(interaction.guildId, draft.mode, draft.targetId));
    }

    if (action === 'gangback') {
      delete draft.gangField;
      drafts.set(key, draft);
      return interaction.update(gangRootPanel(
        interaction.guildId,
        draft.gangMode,
        draft.gangId,
        draft.gangPage,
      ));
    }

    if (action === 'gangmode' && interaction.isStringSelectMenu()) {
      draft.gangMode = interaction.values[0] === 'forced' ? 'forced' : 'glad';
      drafts.set(key, draft);
      return interaction.update(gangRootPanel(
        interaction.guildId,
        draft.gangMode,
        draft.gangId,
        draft.gangPage,
      ));
    }

    if (action === 'gangselect' && interaction.isStringSelectMenu()) {
      const selected = approvedGangs(interaction.guildId).find((gang) => gang.id === interaction.values[0]);
      if (!selected) return fail(interaction, 'Selecione uma gangue afiliada e aprovada.');
      draft.gangId = selected.id;
      draft.gangPage = Math.floor(approvedGangs(interaction.guildId).findIndex((gang) => gang.id === selected.id) / PAGE_SIZE);
      drafts.set(key, draft);
      return interaction.update(gangRootPanel(
        interaction.guildId,
        draft.gangMode,
        draft.gangId,
        draft.gangPage,
      ));
    }

    if (action === 'gangpage') {
      draft.gangPage = Math.max(0, Number(field) || 0);
      drafts.set(key, draft);
      return interaction.update(gangRootPanel(
        interaction.guildId,
        draft.gangMode,
        draft.gangId,
        draft.gangPage,
      ));
    }

    if (action === 'gangfield') {
      if (!draft.gangId) return fail(interaction, 'Selecione uma gangue antes de escolher o registro.');
      if (!['elo', 'wins', 'losses'].includes(field)) return fail(interaction, 'Campo de Elo inválido.');
      draft.gangField = field;
      drafts.set(key, draft);
      return interaction.update(gangFieldPanel(
        interaction.guildId,
        draft.gangMode,
        draft.gangId,
        field,
      ));
    }

    if (action === 'gangoperation') {
      if (!draft.gangId || draft.gangField !== field || !['set', 'add', 'remove'].includes(operation)) {
        return fail(interaction, 'O painel expirou. Selecione a gangue e o registro novamente.');
      }
      return interaction.showModal(gangOperationModal(field, operation));
    }

    if (action === 'gangmodal' && interaction.isModalSubmit()) {
      if (!draft.gangId || draft.gangField !== field || !['set', 'add', 'remove'].includes(operation)) {
        return fail(interaction, 'O painel expirou. Selecione a gangue e o registro novamente.');
      }
      const gang = gangStore.getGang(draft.gangId);
      if (!gang || gang.guildId !== interaction.guildId || gang.status !== 'approved' || gang.parentId) {
        return fail(interaction, 'Esta gangue não está mais disponível para configuração.');
      }
      const raw = interaction.fields.getTextInputValue('amount').trim();
      if (!/^\d+$/.test(raw)) return fail(interaction, 'Informe apenas um número inteiro maior ou igual a zero.');
      const amount = Number(raw);
      if (!Number.isSafeInteger(amount) || amount < 0 || amount > 10_000_000) {
        return fail(interaction, 'Informe um valor inteiro entre 0 e 10.000.000.');
      }

      const before = elo.getGangRatingForMode(interaction.guildId, draft.gangId, draft.gangMode);
      const after = field === 'elo'
        ? elo.adjustGangRatingElo(interaction.guildId, draft.gangId, draft.gangMode, operation, amount)
        : elo.adjustGangRatingRecord(interaction.guildId, draft.gangId, draft.gangMode, field, operation, amount);
      await logAudit(interaction, field === 'elo' ? 'elo_gangue_ajustado_painel' : 'registro_gangue_ajustado_painel', {
        target: gang.id,
        details: {
          nome: gang.name,
          modo: draft.gangMode,
          campo: field,
          operacao: operation,
          antes: before?.[field] ?? 0,
          depois: after[field],
        },
      });
      return interaction.update(gangFieldPanel(
        interaction.guildId,
        draft.gangMode,
        draft.gangId,
        field,
        'Alteração aplicada com sucesso.',
      ));
    }

    if (action === 'gangreset') {
      if (!draft.gangId) return fail(interaction, 'Selecione uma gangue antes de resetar.');
      return interaction.update(gangResetPanel(interaction.guildId, draft.gangId));
    }

    if (action === 'gangresetconfirm') {
      if (!draft.gangId) return fail(interaction, 'O painel expirou. Selecione a gangue novamente.');
      await interaction.deferUpdate();
      const result = elo.resetSelectedGangRatings(interaction.guildId, draft.gangId);
      if (result.blocked) {
        const reasons = [];
        if (result.activeGladMatches) reasons.push(`${result.activeGladMatches} Glad(s) aberta(s)`);
        if (result.activeForcedChallenges) reasons.push(`${result.activeForcedChallenges} disputa(s) Forced ativa(s)`);
        return interaction.editReply(gangResetPanel(
          interaction.guildId,
          draft.gangId,
          `Não foi feito o reset: encerre ${reasons.join(' e ')} antes.`,
        ));
      }
      await logAudit(interaction, 'elo_gangue_reset_painel', {
        target: draft.gangId,
        details: { nome: gangStore.getGang(draft.gangId)?.name, elo_inicial: result.initialElo },
      });
      return interaction.editReply(gangResetPanel(
        interaction.guildId,
        draft.gangId,
        result.missing
          ? 'Esta gangue ainda não possui Elo registrado.'
          : `Reset concluído: Elo Glad e Forced voltaram a ${result.initialElo}; W/L foram zerados. O histórico foi preservado.`,
        true,
      ));
    }

    if (action === 'rootmode' && interaction.isStringSelectMenu()) {
      draft.mode = interaction.values[0] === 'duo' ? 'duo' : 'solo';
      drafts.set(key, draft);
      return interaction.update(rootPanel(interaction.guildId, draft.mode, draft.targetId));
    }

    if (action === 'rootuser' && interaction.isUserSelectMenu()) {
      draft.targetId = interaction.values[0];
      drafts.set(key, draft);
      return interaction.update(rootPanel(interaction.guildId, draft.mode, draft.targetId));
    }

    if (action === 'field') {
      if (!draft.targetId) return fail(interaction, 'Selecione um jogador no painel antes de escolher o registro.');
      draft.field = field;
      drafts.set(key, draft);
      return interaction.update(fieldPanel(interaction.guildId, interaction.guild, field, draft.mode, draft.targetId));
    }

    if (action === 'operation') {
      if (!draft.targetId || draft.field !== field) {
        return fail(interaction, 'O painel expirou. Selecione o jogador e o registro novamente.');
      }
      return interaction.showModal(operationModal(field, operation));
    }

    if (action === 'modal' && interaction.isModalSubmit()) {
      if (!draft.targetId || draft.field !== field) {
        return fail(interaction, 'O painel expirou. Selecione o jogador e o registro novamente.');
      }
      const raw = interaction.fields.getTextInputValue('amount').trim();
      if (!/^\d+$/.test(raw)) return fail(interaction, 'Informe apenas um número inteiro maior ou igual a zero.');
      const amount = Number(raw);
      if (!Number.isSafeInteger(amount) || amount < 0 || amount > 10_000_000) {
        return fail(interaction, 'Informe um valor inteiro entre 0 e 10.000.000.');
      }

      if (field === 'elo') {
        const before = elo.getPlayer(interaction.guildId, draft.targetId, draft.mode);
        const after = elo.adjustPlayerElo(interaction.guildId, draft.targetId, draft.mode, operation, amount);
        await logAudit(interaction, 'elo_jogador_ajustado_painel', {
          target: draft.targetId,
          details: { modo: draft.mode, operacao: operation, antes: before?.elo ?? null, depois: after.elo },
        });
      } else {
        const before = elo.getPlayer(interaction.guildId, draft.targetId, draft.mode);
        const after = elo.adjustPlayerRecord(interaction.guildId, draft.targetId, draft.mode, field, operation, amount);
        await logAudit(interaction, 'elo_registro_ajustado_painel', {
          target: draft.targetId,
          details: { modo: draft.mode, campo: field, operacao: operation, antes: before?.[field] ?? 0, depois: after[field] },
        });
      }

      return interaction.update(
        fieldPanel(interaction.guildId, interaction.guild, field, draft.mode, draft.targetId, 'Alteração aplicada com sucesso.'),
      );
    }

    if (action === 'reset') {
      if (!draft.targetId) return fail(interaction, 'Selecione um jogador no painel antes de resetar.');
      return interaction.update(resetPanel(interaction.guildId, draft.targetId));
    }

    if (action === 'resetconfirm') {
      if (!draft.targetId) return fail(interaction, 'O painel expirou. Selecione o jogador novamente.');
      await interaction.deferUpdate();
      const result = elo.resetSelectedPlayerLeaderboards(interaction.guildId, draft.targetId);
      if (result.blocked) {
        const reasons = [];
        if (result.activeMatches) reasons.push(`${result.activeMatches} partida(s) aberta(s)`);
        if (result.queued) reasons.push('jogador na fila');
        return interaction.editReply(resetPanel(
          interaction.guildId,
          draft.targetId,
          `Não foi feito o reset: encerre ${reasons.join(' e ')} antes.`,
        ));
      }
      await logAudit(interaction, 'elo_jogador_reset_painel', {
        target: draft.targetId,
        details: { perfis: result.players, elo_inicial: result.initialElo },
      });
      return interaction.editReply(resetPanel(
        interaction.guildId,
        draft.targetId,
        result.missing
          ? 'Este jogador ainda não possui perfil competitivo para resetar.'
          : `Reset concluído para <@${draft.targetId}>: ${result.players} perfil(is) voltou(aram) a ${result.initialElo} Elo; W, L, pico e streak foram zerados.`,
        true,
      ));
    }

    return undefined;
  },
};
