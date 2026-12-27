const { MessageFlags } = require('discord.js');
const moderation = require('../utils/moderationStore');
const moderationService = require('../utils/moderationService');
const draftStore = require('../utils/moderationDrafts');
const { canManageModeration } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { logAudit } = require('../utils/audit');
const MAX_AUTOMOD_WORDS_PER_SUBMISSION = 500;
const {
  SEVERITY_LABELS,
  automodPanel,
  automodCategoryPanel,
  baseDurationPanel,
  durationModal,
  wordModal,
  tierPanel,
  warnPanel,
  warnRemovalPanel,
  warnPunishmentRemovalPanel,
  warnReasonModal,
  punishmentPanel,
  punishmentBonusPanel,
  punishmentRolePanel,
  punishmentDurationPanel,
  banPanel,
  banReasonModal,
  preferredDurationUnit,
} = require('../utils/moderationPanels');

const namespaceFor = (action) =>
  action.startsWith('warn_') ? 'warn'
    : action.startsWith('bantemp_') ? 'bantemp'
      : action.startsWith('ban_') ? 'ban'
        : action.startsWith('pn_') ? 'punishment'
          : 'automod';
const getDraft = (interaction, namespace = null) =>
  draftStore.get(interaction.guildId, interaction.user.id, namespace ?? namespaceFor(interaction.customId.split(':')[1]));
const setDraft = (interaction, value, namespace = null) =>
  draftStore.set(interaction.guildId, interaction.user.id, namespace ?? namespaceFor(interaction.customId.split(':')[1]), value);

function canManageAction(member, action) {
  if (action === 'warn_back') {
    return canManageModeration(member, 'moderation_warn') ||
      canManageModeration(member, 'moderation_automod');
  }
  if (action.startsWith('bantemp_')) return canManageModeration(member, 'moderation_ban_temp');
  if (action.startsWith('ban_')) return canManageModeration(member, 'moderation_ban');
  if (action.startsWith('warn_')) {
    const functionKey = ['warn_role', 'warn_duration'].includes(action)
      ? 'moderation_automod'
      : 'moderation_warn';
    return canManageModeration(member, functionKey);
  }
  return canManageModeration(member, 'moderation_automod');
}

function canConfigureAutomod(member) {
  return canManageModeration(member, 'moderation_automod');
}

function fail(interaction, text) {
  const payload = { embeds: [errorEmbed(text)], flags: MessageFlags.Ephemeral };
  return interaction.deferred || interaction.replied
    ? interaction.editReply(payload)
    : interaction.reply(payload);
}

function updateModalPanel(interaction, payload) {
  return interaction.message
    ? interaction.update(payload)
    : interaction.reply(payload);
}

function integer(raw, min, max) {
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

function unitToMs(value, unit) {
  if (unit === 'permanent') return 0;
  return value * moderation.TIME_UNITS[unit];
}

async function applyWarning(interaction, userId) {
  const member = await interaction.guild.members.fetch(userId).catch((error) => {
    console.error(`[warn] não consegui buscar ${userId} no servidor:`, error);
    return null;
  });
  if (!member) return fail(interaction, 'Não encontrei esse membro no servidor.');
  await interaction.deferUpdate();
  const stateBeforeApply = getDraft(interaction, 'warn');
  const selectedWarnLevel = [1, 2, 3].includes(Number(stateBeforeApply.warnLevel))
    ? Number(stateBeforeApply.warnLevel)
    : moderation.nextManualWarningLevel(interaction.guildId, userId);
  const count = moderation.incrementInfractions(interaction.guildId, userId);
  const severity = count >= 4 ? 'tempban' : ['light', 'medium', 'high'][selectedWarnLevel - 1];
  const reason = stateBeforeApply.reason?.trim() ||
    `Warn ${selectedWarnLevel} aplicada por ${interaction.user.tag ?? interaction.user.id}; infração ${count}`;
  let punishmentResult = null;
  const severityCountBefore = severity === 'tempban'
    ? 0
    : moderation.severityCount(interaction.guildId, userId, severity);
  let severityCounted = false;
  let notice = `Advertência registrada. Total de infrações: **${count}**.`;
  if (moderation.punishmentSettings(interaction.guildId).enabled) {
    try {
      punishmentResult = await moderationService.applyConfiguredPunishment(
        interaction.guild,
        member,
        severity,
        reason,
        { totalCount: count, proof: stateBeforeApply.proof ?? '' },
      );
      severityCounted = punishmentResult.severityCounted ??
        (severity !== 'tempban' && moderation.severityCount(interaction.guildId, userId, severity) > severityCountBefore);
      if (punishmentResult.error) {
        notice += ` A infração foi registrada, mas a punição não foi aplicada: ${punishmentResult.error}`;
      } else if (!punishmentResult.applied) {
        notice += punishmentResult.errors?.length
          ? ` A infração foi registrada, mas o Discord recusou a punição: ${punishmentResult.errors.join('; ').slice(0, 900)}`
          : ' A infração foi registrada, mas não houve uma ação de punição configurada.';
      } else {
        notice += ` Punição aplicada: **${SEVERITY_LABELS[severity]}**.`;
        if (punishmentResult.errors?.length) {
          notice += ` Algumas ações falharam: ${punishmentResult.errors.join('; ').slice(0, 900)}`;
        }
      }
    } catch (error) {
      console.error(`[warn] falha ao punir ${userId} no servidor ${interaction.guildId}:`, error);
      severityCounted = severity !== 'tempban' &&
        moderation.severityCount(interaction.guildId, userId, severity) > severityCountBefore;
      notice += ' A infração foi registrada, mas a punição falhou; confira a hierarquia/permissões do bot.';
    }
  } else {
    notice += ' O sistema de punições está desativado em `/crg pn`; nenhuma punição foi aplicada.';
  }
  moderation.recordManualWarning(interaction.guildId, userId, {
    level: selectedWarnLevel,
    severity,
    reason,
    proof: stateBeforeApply.proof ?? '',
    staffId: interaction.user.id,
    severityCounted,
  });
  await moderationService.sendPunishmentReport(interaction.guild, {
    member,
    actor: interaction.user.tag ?? interaction.user.id,
    kind: 'Warn manual',
    severity,
    count,
    reason,
    proof: stateBeforeApply.proof ?? '',
    roles: punishmentResult?.roles ?? [],
    durationMs: Math.max(punishmentResult?.roleDurationMs ?? 0, punishmentResult?.timeoutDurationMs ?? 0),
    errors: punishmentResult?.errors ?? (punishmentResult?.error ? [punishmentResult.error] : []),
  });
  await logAudit(interaction, 'advertencia_aplicada', {
    target: userId,
    details: { infracoes: count, gravidade: severity },
  });
  const state = {
    ...getDraft(interaction, 'warn'),
    targetId: userId,
    warnLevel: moderation.nextManualWarningLevel(interaction.guildId, userId),
    warningId: null,
  };
  setDraft(interaction, state, 'warn');
  return interaction.editReply(warnPanel(interaction.guildId, state, notice, {
    canConfigure: canConfigureAutomod(interaction.member),
  }));
}

module.exports = {
  prefix: 'mod',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, argument, extra] = interaction.customId.split(':');
    if (!canManageAction(interaction.member, action)) {
      return fail(interaction, 'Seu cargo não tem permissão para usar esta função de moderação. Configure-a em `/select_cargo`.');
    }
    const namespace = namespaceFor(action);
    const state = getDraft(interaction, namespace);

    if (action === 'main') {
      return interaction.update(automodPanel(interaction.guildId, state));
    }
    if (action === 'category') {
      state.severity = argument;
      state.page = 0;
      state.wordId = null;
      setDraft(interaction, state, 'automod');
      return interaction.update(automodCategoryPanel(interaction.guildId, argument, state));
    }
    if (action === 'words_page') {
      const severity = argument;
      const words = moderation.words(interaction.guildId, severity);
      state.severity = severity;
      state.page = Math.max(0, Math.min(Number(extra) || 0, Math.ceil(words.length / 25) - 1));
      state.wordId = null;
      setDraft(interaction, state, 'automod');
      return interaction.update(automodCategoryPanel(interaction.guildId, severity, state));
    }
    if (action === 'word_select' && interaction.isStringSelectMenu()) {
      state.severity = argument;
      state.page = Number(extra) || 0;
      state.wordId = Number(interaction.values[0]);
      setDraft(interaction, state, 'automod');
      return interaction.update(automodCategoryPanel(interaction.guildId, argument, state));
    }
    if (action === 'word_add' && interaction.isButton()) {
      state.severity = argument;
      setDraft(interaction, state, 'automod');
      return interaction.showModal(wordModal());
    }
    if (action === 'word_edit' && interaction.isButton()) {
      const word = moderation.getWord(interaction.guildId, state.wordId);
      if (!word) return fail(interaction, 'Selecione uma palavra existente antes de editar.');
      state.severity = word.severity;
      setDraft(interaction, state, 'automod');
      return interaction.showModal(wordModal(word.id, word.word));
    }
    if (action === 'word_remove' && interaction.isButton()) {
      if (!state.wordId || !moderation.removeWord(interaction.guildId, state.wordId)) {
        return fail(interaction, 'Selecione uma palavra existente antes de remover.');
      }
      state.wordId = null;
      setDraft(interaction, state, 'automod');
      return interaction.update(automodCategoryPanel(
        interaction.guildId,
        state.severity || 'medium',
        state,
        'Palavra removida.',
      ));
    }
    if (action === 'toggle' && interaction.isButton()) {
      const active = moderation.settings(interaction.guildId).enabled === 0;
      moderation.setSetting(interaction.guildId, 'enabled', active);
      await logAudit(interaction, 'automod_estado_alterado', {
        target: interaction.guildId,
        details: { ativo: active },
      });
      return interaction.update(automodPanel(interaction.guildId, state, `AutoMod ${active ? 'ativado' : 'desativado'}.`));
    }

    if (action === 'pn_role_select' && interaction.isStringSelectMenu()) {
      state.roleId = interaction.values[0];
      setDraft(interaction, state, 'punishment');
      return interaction.update(punishmentRolePanel(interaction.guildId, state));
    }
    if (action === 'pn_role_add' && interaction.isRoleSelectMenu()) {
      const roleId = interaction.values[0];
      const existing = moderation.getPunishmentRole(interaction.guildId, roleId);
      if (!existing && moderation.punishmentRoles(interaction.guildId).length >= 25) {
        return fail(interaction, 'O painel aceita até 25 cargos de punição.');
      }
      const punishmentConfig = moderation.punishmentSettings(interaction.guildId);
      if (punishmentConfig.bonus_role_id === roleId) {
        return fail(interaction, 'O cargo bônus não pode ser usado também como cargo de punição.');
      }
      moderation.savePunishmentRole(interaction.guildId, roleId);
      state.roleId = roleId;
      setDraft(interaction, state, 'punishment');
      return interaction.update(punishmentRolePanel(interaction.guildId, state, 'Cargo adicionado. Configure a gravidade e as durações.'));
    }
    if (action === 'pn_role_config' && interaction.isButton()) {
      if (!state.roleId) return fail(interaction, 'Selecione um cargo de punição primeiro.');
      return interaction.update(punishmentRolePanel(interaction.guildId, state));
    }
    if (action === 'pn_back' && interaction.isButton()) {
      return interaction.update(punishmentPanel(interaction.guildId, state));
    }
    if (action === 'pn_back_role' && interaction.isButton()) {
      return interaction.update(punishmentRolePanel(interaction.guildId, state));
    }
    if (action === 'pn_role_remove' && interaction.isButton()) {
      if (!state.roleId || !moderation.removePunishmentRole(interaction.guildId, state.roleId)) {
        return fail(interaction, 'Selecione um cargo de punição para remover.');
      }
      state.roleId = null;
      setDraft(interaction, state, 'punishment');
      return interaction.update(punishmentPanel(interaction.guildId, state, 'Cargo removido.'));
    }
    if (action === 'pn_severity' && interaction.isStringSelectMenu()) {
      const rule = state.roleId && moderation.getPunishmentRole(interaction.guildId, state.roleId);
      if (!rule) return fail(interaction, 'Selecione um cargo de punição primeiro.');
      const severity = interaction.values[0];
      if (!moderation.SEVERITIES.includes(severity)) return fail(interaction, 'Gravidade inválida.');
      const fields = { severity };
      if (severity === 'tempban') {
        fields.roleDurationMs = 0;
        fields.timeoutDurationMs = 0;
      } else if (rule.severity === 'tempban') {
        fields.roleDurationMs = moderation.TIME_UNITS.days;
        fields.timeoutDurationMs = 0;
      }
      moderation.savePunishmentRole(interaction.guildId, rule.role_id, fields);
      return interaction.update(punishmentRolePanel(
        interaction.guildId,
        state,
        `Gravidade definida como ${SEVERITY_LABELS[severity]}.`,
      ));
    }
    if (action === 'pn_toggle' && interaction.isButton()) {
      const enabled = !moderation.punishmentSettings(interaction.guildId).enabled;
      moderation.setPunishmentEnabled(interaction.guildId, enabled);
      return interaction.update(punishmentPanel(
        interaction.guildId,
        state,
        `Sistema de punições ${enabled ? 'ativado' : 'desativado'}.`,
      ));
    }
    if (action === 'pn_bonus_open' && interaction.isButton()) {
      return interaction.update(punishmentBonusPanel(interaction.guildId, state));
    }
    if (action === 'pn_bonus_role' && interaction.isRoleSelectMenu()) {
      const roleId = interaction.values[0];
      if (moderation.getPunishmentRole(interaction.guildId, roleId)) {
        return fail(interaction, 'O cargo bônus deve ser diferente dos cargos de punição.');
      }
      moderation.setBonusRole(interaction.guildId, roleId);
      return interaction.update(punishmentBonusPanel(interaction.guildId, state, 'Cargo bônus configurado.'));
    }
    if (action === 'pn_bonus_clear' && interaction.isButton()) {
      moderation.setBonusRole(interaction.guildId, null);
      return interaction.update(punishmentBonusPanel(interaction.guildId, state, 'Cargo bônus removido.'));
    }
    if (action === 'pn_bonus_unit' && interaction.isStringSelectMenu()) {
      const unit = interaction.values[0];
      if (unit !== 'permanent' && !moderation.TIME_UNITS[unit]) {
        return fail(interaction, 'Unidade de duração inválida.');
      }
      state.bonusDurationUnit = unit;
      setDraft(interaction, state, 'punishment');
      return interaction.update(punishmentBonusPanel(interaction.guildId, state));
    }
    if (action === 'pn_bonus_set_duration' && interaction.isButton()) {
      const config = moderation.punishmentSettings(interaction.guildId);
      const unit = state.bonusDurationUnit || preferredDurationUnit(config.bonus_role_duration_ms, true);
      const currentValue = unit === 'permanent'
        ? 0
        : Math.floor(config.bonus_role_duration_ms / moderation.TIME_UNITS[unit]);
      return interaction.showModal(durationModal('pn_bonus', currentValue));
    }
    if (action === 'pn_bonus_duration_save') {
      const value = integer(interaction.fields.getTextInputValue('value').trim(), 0, 1_000_000);
      if (value == null) return fail(interaction, 'Informe uma duração inteira entre 0 e 1.000.000.');
      const config = moderation.punishmentSettings(interaction.guildId);
      const unit = state.bonusDurationUnit || preferredDurationUnit(config.bonus_role_duration_ms, true);
      moderation.setBonusRoleDuration(interaction.guildId, unitToMs(value, unit));
      return interaction.update(punishmentBonusPanel(
        interaction.guildId,
        state,
        'Duração do cargo bônus atualizada.',
      ));
    }
    if (action === 'pn_duration_role' || action === 'pn_duration_timeout') {
      const rule = state.roleId && moderation.getPunishmentRole(interaction.guildId, state.roleId);
      if (!rule) {
        return fail(interaction, 'Selecione um cargo de punição primeiro.');
      }
      state.durationKind = action === 'pn_duration_timeout' ? 'timeout' : 'role';
      state.durationUnit = preferredDurationUnit(
        state.durationKind === 'timeout' ? rule.timeout_duration_ms : rule.role_duration_ms,
        state.durationKind === 'role',
      );
      setDraft(interaction, state, 'punishment');
      return interaction.update(punishmentDurationPanel(interaction.guildId, state));
    }
    if ((action === 'pn_role_unit' || action === 'pn_timeout_unit') && interaction.isStringSelectMenu()) {
      state.durationKind = action === 'pn_timeout_unit' ? 'timeout' : 'role';
      state.durationUnit = interaction.values[0];
      if (state.durationKind === 'timeout' && state.durationUnit === 'permanent') {
        return fail(interaction, 'Timeout não pode ser permanente; use 0 para não aplicar timeout.');
      }
      setDraft(interaction, state, 'punishment');
      return interaction.update(punishmentDurationPanel(interaction.guildId, state));
    }
    if (action === 'pn_role_set_duration' || action === 'pn_timeout_set_duration') {
      const rule = state.roleId && moderation.getPunishmentRole(interaction.guildId, state.roleId);
      if (!rule) return fail(interaction, 'Selecione um cargo de punição primeiro.');
      const kind = action === 'pn_timeout_set_duration' ? 'timeout' : 'role';
      const unit = state.durationUnit || 'days';
      const currentMs = kind === 'timeout' ? rule.timeout_duration_ms : rule.role_duration_ms;
      const currentValue = unit === 'permanent' ? 0 : Math.floor(currentMs / moderation.TIME_UNITS[unit]);
      return interaction.showModal(durationModal(`pn_${kind}`, currentValue));
    }
    if (action === 'pn_role_duration_save' || action === 'pn_timeout_duration_save') {
      const rule = state.roleId && moderation.getPunishmentRole(interaction.guildId, state.roleId);
      if (!rule) return fail(interaction, 'Esse cargo de punição não existe mais.');
      const kind = action === 'pn_timeout_duration_save' ? 'timeout' : 'role';
      const value = integer(interaction.fields.getTextInputValue('value').trim(), 0, 1_000_000);
      if (value == null) return fail(interaction, 'Informe uma duração inteira entre 0 e 1.000.000.');
      const unit = state.durationUnit || 'days';
      const durationMs = unitToMs(value, unit);
      if (kind === 'timeout' && durationMs > moderationService.MAX_TIMEOUT_MS) {
        return fail(interaction, 'O timeout não pode ultrapassar 28 dias.');
      }
      moderation.savePunishmentRole(interaction.guildId, rule.role_id, {
        [kind === 'timeout' ? 'timeoutDurationMs' : 'roleDurationMs']: durationMs,
      });
      return interaction.update(punishmentDurationPanel(
        interaction.guildId,
        state,
        `Duração ${kind === 'timeout' ? 'do timeout' : 'do cargo'} atualizada.`,
      ));
    }

    if (action === 'warn_user' && interaction.isUserSelectMenu()) {
      state.targetId = interaction.values[0];
      state.warnLevel = null;
      state.warningId = null;
      state.punishmentRoleId = null;
      setDraft(interaction, state);
      return interaction.update(warnPanel(interaction.guildId, state, null, {
        canConfigure: canConfigureAutomod(interaction.member),
      }));
    }
    if (action === 'warn_level' && interaction.isStringSelectMenu()) {
      const level = integer(interaction.values[0], 1, 3);
      if (level == null) return fail(interaction, 'Escolha uma warn entre a 1ª e a 3ª.');
      state.warnLevel = level;
      setDraft(interaction, state);
      return interaction.update(warnPanel(interaction.guildId, state, null, {
        canConfigure: canConfigureAutomod(interaction.member),
      }));
    }
    if (action === 'warn_role' && interaction.isButton()) {
      const slot = integer(argument, 1, 3);
      if (slot == null) return fail(interaction, 'Nível de cargo inválido.');
      const severity = ['light', 'medium', 'high'][slot - 1];
      const punishmentState = draftStore.get(interaction.guildId, interaction.user.id, 'punishment');
      const rule = moderation.punishmentRoles(interaction.guildId).find((item) => item.severity === severity);
      punishmentState.roleId = rule?.role_id ?? null;
      draftStore.set(interaction.guildId, interaction.user.id, 'punishment', punishmentState);
      return interaction.update(rule
        ? punishmentRolePanel(interaction.guildId, punishmentState)
        : punishmentPanel(interaction.guildId, punishmentState, `Nenhum cargo de gravidade ${SEVERITY_LABELS[severity]} foi configurado.`));
    }
    if (action === 'warn_back' && interaction.isButton()) {
      return interaction.update(warnPanel(interaction.guildId, state, null, {
        canConfigure: canConfigureAutomod(interaction.member),
      }));
    }
    if (action === 'warn_duration' && interaction.isButton()) {
      const punishmentState = draftStore.get(interaction.guildId, interaction.user.id, 'punishment');
      return interaction.update(punishmentPanel(interaction.guildId, punishmentState));
    }
    if (action === 'warn_apply' && interaction.isButton()) {
      if (!state.targetId) return fail(interaction, 'Selecione um jogador antes de aplicar a advertência.');
      return applyWarning(interaction, state.targetId);
    }
    if (action === 'warn_remove_open' && interaction.isButton()) {
      if (!state.targetId) return fail(interaction, 'Selecione um jogador antes de remover uma warn.');
      state.warningId = null;
      setDraft(interaction, state);
      return interaction.update(warnRemovalPanel(
        interaction.guildId,
        state,
        moderation.manualWarnings(interaction.guildId, state.targetId),
      ));
    }
    if (action === 'warn_remove_select' && interaction.isStringSelectMenu()) {
      const warningId = integer(interaction.values[0], 1, Number.MAX_SAFE_INTEGER);
      if (warningId == null) return fail(interaction, 'Warn selecionada inválida.');
      state.warningId = warningId;
      setDraft(interaction, state);
      return interaction.update(warnRemovalPanel(
        interaction.guildId,
        state,
        moderation.manualWarnings(interaction.guildId, state.targetId),
      ));
    }
    if (action === 'warn_remove_confirm' && interaction.isButton()) {
      if (!state.targetId || !state.warningId) return fail(interaction, 'Selecione qual warn deseja remover.');
      await interaction.deferUpdate();
      const warning = moderation.removeManualWarning(
        interaction.guildId,
        state.targetId,
        Number(state.warningId),
      );
      if (!warning) return fail(interaction, 'Essa warn já foi removida ou não pertence ao jogador selecionado.');
      await logAudit(interaction, 'advertencia_manual_removida', {
        target: state.targetId,
        details: {
          warningId: warning.id,
          level: warning.level,
          severity: warning.severity,
        },
      });
      state.warningId = null;
      state.warnLevel = null;
      setDraft(interaction, state);
      return interaction.editReply(warnPanel(
        interaction.guildId,
        state,
        `Warn ${warning.level} removida. Infrações restantes: **${moderation.countInfractions(interaction.guildId, state.targetId)}**. Cargos/timeouts existentes não foram alterados.`,
        { canConfigure: canConfigureAutomod(interaction.member) },
      ));
    }
    if (action === 'warn_remove_back' && interaction.isButton()) {
      state.warningId = null;
      setDraft(interaction, state);
      return interaction.update(warnPanel(interaction.guildId, state, null, {
        canConfigure: canConfigureAutomod(interaction.member),
      }));
    }
    if (action === 'warn_punishment_open' && interaction.isButton()) {
      if (!state.targetId) return fail(interaction, 'Selecione um jogador antes de remover uma punição.');
      await interaction.deferUpdate();
      const member = await interaction.guild.members.fetch(state.targetId).catch((error) => {
        console.error(`[warn] não consegui buscar ${state.targetId} para remover punição:`, error);
        return null;
      });
      if (!member) return fail(interaction, 'Não encontrei esse membro no servidor.');
      state.punishmentRoleId = null;
      setDraft(interaction, state);
      return interaction.editReply(warnPunishmentRemovalPanel(interaction.guildId, state, member));
    }
    if (action === 'warn_punishment_role_select' && interaction.isStringSelectMenu()) {
      state.punishmentRoleId = interaction.values[0];
      setDraft(interaction, state);
      await interaction.deferUpdate();
      const member = await interaction.guild.members.fetch(state.targetId).catch((error) => {
        console.error(`[warn] não consegui buscar ${state.targetId} para remover cargo:`, error);
        return null;
      });
      if (!member) return fail(interaction, 'Não encontrei esse membro no servidor.');
      return interaction.editReply(warnPunishmentRemovalPanel(interaction.guildId, state, member));
    }
    if (action === 'warn_punishment_role_remove' && interaction.isButton()) {
      if (!state.targetId || !state.punishmentRoleId) return fail(interaction, 'Selecione um cargo de punição para remover.');
      const roleId = state.punishmentRoleId;
      await interaction.deferUpdate();
      const member = await interaction.guild.members.fetch(state.targetId).catch((error) => {
        console.error(`[warn] não consegui buscar ${state.targetId} para remover cargo:`, error);
        return null;
      });
      if (!member) return fail(interaction, 'Não encontrei esse membro no servidor.');
      if (!moderation.activeRolePunishments(interaction.guildId, state.targetId).includes(roleId) ||
        !member.roles.cache.has(roleId)) {
        return fail(interaction, 'Esse cargo não está mais ativo como punição para o jogador.');
      }
      try {
        await member.roles.remove(roleId, `Punição removida por ${interaction.user.tag ?? interaction.user.id}`);
      } catch (error) {
        console.error(`[warn] não consegui remover cargo ${roleId} de ${state.targetId}:`, error);
        return fail(interaction, `Não consegui remover o cargo: ${error.message}`);
      }
      moderation.removeRolePunishments(interaction.guildId, state.targetId, roleId);
      await logAudit(interaction, 'punicao_cargo_removida', {
        target: state.targetId,
        details: { roleId },
      });
      state.punishmentRoleId = null;
      setDraft(interaction, state);
      return interaction.editReply(warnPanel(interaction.guildId, state, 'Cargo de punição removido; a warn continua registrada.', {
        canConfigure: canConfigureAutomod(interaction.member),
      }));
    }
    if (action === 'warn_punishment_timeout_remove' && interaction.isButton()) {
      if (!state.targetId) return fail(interaction, 'Selecione um jogador antes de remover o timeout.');
      await interaction.deferUpdate();
      const member = await interaction.guild.members.fetch(state.targetId).catch((error) => {
        console.error(`[warn] não consegui buscar ${state.targetId} para remover timeout:`, error);
        return null;
      });
      if (!member) return fail(interaction, 'Não encontrei esse membro no servidor.');
      if (Number(member.communicationDisabledUntilTimestamp) <= Date.now()) {
        return fail(interaction, 'Esse jogador não tem um timeout ativo.');
      }
      try {
        await member.timeout(null, `Timeout removido por ${interaction.user.tag ?? interaction.user.id}`);
      } catch (error) {
        console.error(`[warn] não consegui remover timeout de ${state.targetId}:`, error);
        return fail(interaction, `Não consegui remover o timeout: ${error.message}`);
      }
      await logAudit(interaction, 'punicao_timeout_removida', { target: state.targetId });
      return interaction.editReply(warnPanel(interaction.guildId, state, 'Timeout removido; a warn continua registrada.', {
        canConfigure: canConfigureAutomod(interaction.member),
      }));
    }
    if (action === 'warn_punishment_back' && interaction.isButton()) {
      state.punishmentRoleId = null;
      setDraft(interaction, state);
      return interaction.update(warnPanel(interaction.guildId, state, null, {
        canConfigure: canConfigureAutomod(interaction.member),
      }));
    }
    if (action === 'warn_reason' && interaction.isButton()) {
      return interaction.showModal(warnReasonModal(state));
    }

    if (action === 'ban_user' && interaction.isUserSelectMenu()) {
      state.targetId = interaction.values[0];
      setDraft(interaction, state);
      return interaction.update(banPanel(state));
    }
    if (action === 'ban_reason') {
      return interaction.showModal(banReasonModal(state.reason ?? '', { proof: state.proof ?? '' }));
    }
    if (action === 'ban_apply' && interaction.isButton()) {
      if (!state.targetId) return fail(interaction, 'Selecione um membro antes de confirmar o banimento.');
      if (state.targetId === interaction.guild.ownerId || state.targetId === interaction.user.id) {
        return fail(interaction, 'Não é possível banir o dono do servidor ou a si mesmo.');
      }
      await interaction.deferUpdate();
      const reason = state.reason?.trim() || `Banimento aplicado por ${interaction.user.tag ?? interaction.user.id}`;
      const targetUser = await interaction.client.users.fetch(state.targetId).catch((error) => {
        console.error(`[ban] falha ao buscar usuário ${state.targetId} para o relatório:`, error);
        return null;
      });
      try {
        await interaction.guild.members.ban(state.targetId, { reason });
      } catch (error) {
        console.error(`[ban] falha ao banir ${state.targetId} em ${interaction.guildId}:`, error);
        return interaction.editReply({
          embeds: [errorEmbed('Não consegui aplicar o banimento. Verifique a hierarquia e a permissão Banir membros do bot.')],
          flags: MessageFlags.Ephemeral,
        });
      }
      moderation.scheduleExpiration({
        guildId: interaction.guildId,
        userId: state.targetId,
        kind: 'ban',
        expiresAt: null,
      });
      await logAudit(interaction, 'membro_banido_painel', {
        target: state.targetId,
        details: { motivo: reason },
      });
      await moderationService.sendPunishmentReport(interaction.guild, {
        user: targetUser ?? { id: state.targetId },
        actor: interaction.user.tag ?? interaction.user.id,
        kind: 'Ban manual',
        reason,
        proof: state.proof ?? '',
      });
      state.targetId = null;
      state.reason = '';
      state.proof = '';
      setDraft(interaction, state);
      return interaction.editReply(banPanel(state, 'Banimento aplicado com sucesso.'));
    }

    if (action === 'bantemp_user' && interaction.isUserSelectMenu()) {
      state.targetId = interaction.values[0];
      setDraft(interaction, state, 'bantemp');
      return interaction.update(banPanel(state, null, { temp: true }));
    }
    if (action === 'bantemp_reason') {
      return interaction.showModal(banReasonModal(state.reason ?? '', { temp: true, proof: state.proof ?? '' }));
    }
    if (action === 'bantemp_apply' && interaction.isButton()) {
      if (!state.targetId) return fail(interaction, 'Selecione um membro antes de confirmar o ban temp.');
      if (state.targetId === interaction.guild.ownerId || state.targetId === interaction.user.id) {
        return fail(interaction, 'Não é possível aplicar ban temp ao dono do servidor ou a si mesmo.');
      }
      await interaction.deferUpdate();
      const member = await interaction.guild.members.fetch(state.targetId).catch((error) => {
        console.error(`[ban_temp] falha ao buscar ${state.targetId}:`, error);
        return null;
      });
      if (!member) return interaction.editReply(banPanel(state, 'Não encontrei esse membro no servidor.', { temp: true }));
      const reason = state.reason?.trim() || `Ban temp aplicado por ${interaction.user.tag ?? interaction.user.id}`;
      let punishmentResult;
      try {
        punishmentResult = await moderationService.applyPermanentTempbanRole(interaction.guild, member, reason);
        if (punishmentResult.error) return interaction.editReply(banPanel(state, punishmentResult.error, { temp: true }));
      } catch (error) {
        console.error(`[ban_temp] falha ao aplicar cargo em ${state.targetId}:`, error);
        return interaction.editReply(banPanel(
          state,
          `Não consegui aplicar o cargo: ${error.message}`,
          { temp: true },
        ));
      }
      await logAudit(interaction, 'membro_ban_temp_aplicado', {
        target: state.targetId,
        details: {
          motivo: reason,
          cargos: punishmentResult.roles,
          erros: punishmentResult.errors,
        },
      });
      await moderationService.sendPunishmentReport(interaction.guild, {
        member,
        actor: interaction.user.tag ?? interaction.user.id,
        kind: 'Ban temp manual',
        severity: 'tempban',
        reason,
        proof: state.proof ?? '',
        roles: punishmentResult.roles,
        errors: punishmentResult.errors,
      });
      state.targetId = null;
      state.reason = '';
      state.proof = '';
      setDraft(interaction, state, 'bantemp');
      const notice = punishmentResult.errors.length
        ? `Ban temp aplicado parcialmente. Cargos aplicados: ${punishmentResult.roles.map((roleId) => `<@&${roleId}>`).join(', ')}. Falhas: ${punishmentResult.errors.join('; ')}`
        : `Ban temp aplicado. Cargos permanentes: ${punishmentResult.roles.map((roleId) => `<@&${roleId}>`).join(', ')}.`;
      return interaction.editReply(banPanel(state, notice, { temp: true }));
    }

    if (action === 'word_create' && interaction.isModalSubmit()) {
      const input = interaction.fields.getTextInputValue('word');
      const requestedWords = input.split(',').map((word) => word.trim()).filter(Boolean);
      if (!requestedWords.length) return fail(interaction, 'Informe ao menos uma palavra ou frase.');
      if (requestedWords.length > MAX_AUTOMOD_WORDS_PER_SUBMISSION) {
        return fail(interaction, `Adicione no máximo ${MAX_AUTOMOD_WORDS_PER_SUBMISSION} palavras por formulário.`);
      }
      if (requestedWords.some((word) => word.length > 100)) {
        return fail(interaction, 'Cada palavra ou frase pode ter no máximo 100 caracteres.');
      }
      const severity = state.severity || 'medium';
      try {
        const result = moderation.addWords(interaction.guildId, requestedWords, severity);
        const lastAdded = result.added[result.added.length - 1] ?? null;
        state.wordId = lastAdded?.id ?? null;
        if (lastAdded) {
          const index = moderation.words(interaction.guildId, severity)
            .findIndex((entry) => entry.id === lastAdded.id);
          state.page = Math.floor(index / 25);
        }
        setDraft(interaction, state, 'automod');
        const notice = result.added.length
          ? `${result.added.length} palavra(s) adicionada(s).${result.skipped ? ` ${result.skipped} já cadastrada(s) foi/foram ignorada(s).` : ''}`
          : 'Nenhuma palavra nova foi adicionada; todas já estavam cadastradas.';
        return updateModalPanel(interaction, automodCategoryPanel(interaction.guildId, severity, state, notice));
      } catch (error) {
        if (error.message === 'AUTOMOD_WORD_TOO_LONG') {
          return fail(interaction, 'Cada palavra ou frase pode ter no máximo 100 caracteres.');
        }
        throw error;
      }
    }
    if (action === 'word_save' && interaction.isModalSubmit()) {
      const word = interaction.fields.getTextInputValue('word').trim();
      if (!word) return fail(interaction, 'A palavra não pode ficar vazia.');
      const severity = state.severity || 'medium';
      try {
        const updated = moderation.updateWord(interaction.guildId, Number(argument), word, severity);
        if (!updated) return fail(interaction, 'Essa palavra não existe mais.');
        state.wordId = updated.id;
        state.page = Math.floor(moderation.words(interaction.guildId, severity).findIndex((entry) => entry.id === updated.id) / 25);
        setDraft(interaction, state, 'automod');
        return updateModalPanel(
          interaction,
          automodCategoryPanel(interaction.guildId, severity, state, 'Palavra atualizada.'),
        );
      } catch (error) {
        if (String(error.message).includes('UNIQUE')) return fail(interaction, 'Essa palavra já está cadastrada.');
        throw error;
      }
    }
    if (action === 'base_duration_save' && interaction.isModalSubmit()) {
      const value = integer(interaction.fields.getTextInputValue('value').trim(), 0, 1_000_000);
      if (value == null) return fail(interaction, 'Informe uma duração inteira entre 0 e 1.000.000.');
      const unit = state.baseUnit || 'days';
      moderation.setSetting(interaction.guildId, 'triggerDurationMs', unitToMs(value, unit));
      return interaction.update(baseDurationPanel(interaction.guildId, state, 'Duração do cargo atualizada.'));
    }
    if (action === 'tier_save' && interaction.isModalSubmit()) {
      const tier = moderation.getTier(interaction.guildId, Number(argument));
      if (!tier) return fail(interaction, 'Esse nível não existe mais.');
      const threshold = integer(interaction.fields.getTextInputValue('threshold').trim(), 1, 1_000_000);
      const durationValue = integer(interaction.fields.getTextInputValue('duration').trim(), 0, 1_000_000);
      const message = interaction.fields.getTextInputValue('message').trim();
      if (threshold == null) return fail(interaction, 'A quantidade de infrações precisa ser um número entre 1 e 1.000.000.');
      if (durationValue == null) return fail(interaction, 'A duração precisa ser um número entre 0 e 1.000.000.');
      if (!message) return fail(interaction, 'A mensagem da punição não pode ficar vazia.');
      const durationMs = unitToMs(durationValue, tier.duration_unit);
      if (tier.action === 'timeout' && (!durationMs || durationMs > moderationService.MAX_TIMEOUT_MS)) {
        return fail(interaction, 'Timeout precisa ter duração de 1 segundo a 28 dias.');
      }
      try {
        moderation.updateTier(interaction.guildId, tier.id, { threshold, durationValue, message });
      } catch (error) {
        if (String(error.message).includes('UNIQUE')) return fail(interaction, 'Já existe um nível com essa quantidade de infrações.');
        throw error;
      }
      state.tierId = tier.id;
      setDraft(interaction, state);
      return interaction.update(tierPanel(interaction.guildId, state, 'Nível atualizado.'));
    }
    if (action === 'ban_reason_save' && interaction.isModalSubmit()) {
      state.reason = interaction.fields.getTextInputValue('reason').trim();
      state.proof = interaction.fields.getTextInputValue('proof').trim();
      setDraft(interaction, state);
      return interaction.update(banPanel(state, 'Motivo salvo.'));
    }
    if (action === 'bantemp_reason_save' && interaction.isModalSubmit()) {
      state.reason = interaction.fields.getTextInputValue('reason').trim();
      state.proof = interaction.fields.getTextInputValue('proof').trim();
      setDraft(interaction, state, 'bantemp');
      return interaction.update(banPanel(state, 'Motivo salvo.', { temp: true }));
    }
    if (action === 'warn_reason_save' && interaction.isModalSubmit()) {
      state.reason = interaction.fields.getTextInputValue('reason').trim();
      state.proof = interaction.fields.getTextInputValue('proof').trim();
      setDraft(interaction, state, 'warn');
      const payload = warnPanel(interaction.guildId, state, 'Motivo e provas salvos.', {
        canConfigure: canConfigureAutomod(interaction.member),
      });
      return interaction.message
        ? interaction.update(payload)
        : interaction.reply(payload);
    }
    return undefined;
  },
};
