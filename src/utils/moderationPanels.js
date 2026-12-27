const {
  ActionRowBuilder,
  ButtonStyle,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} = require('discord.js');
const db = require('../db');
const moderation = require('./moderationStore');
const { btn, msg, panel } = require('./ui');

const ACTION_LABELS = {
  role: 'Aplicar cargo',
  timeout: 'Timeout',
  kick: 'Expulsar',
  ban: 'Banir',
};
const UNIT_LABELS = {
  seconds: 'Segundos',
  minutes: 'Minutos',
  hours: 'Horas',
  days: 'Dias',
  permanent: 'Permanente / sem expiração',
};
const UNIT_OPTIONS = Object.entries(UNIT_LABELS).map(([value, label]) => ({ value, label }));
const DEFAULT_MESSAGE = 'Você recebeu uma punição automática.';
const SEVERITY_LABELS = {
  light: 'Leve',
  medium: 'Média',
  high: 'Alta',
  tempban: 'Ban temp permanente',
};

function automodPanel(guildId, state = {}, notice = null) {
  const config = moderation.settings(guildId);
  const settings = db.getGuild(guildId).settings;
  const logChannelId = settings.channels.automod_deleted;
  const rows = [
    new ActionRowBuilder().addComponents(
      btn({
      id: 'mod:toggle',
      label: config.enabled ? 'Desativar' : 'Ativar',
      emoji: config.enabled ? '⏸️' : '▶️',
      style: config.enabled ? ButtonStyle.Danger : ButtonStyle.Success,
      }),
    ),
    new ActionRowBuilder().addComponents(
      ...['light', 'medium', 'high'].map((severity) => btn({
        id: `mod:category:${severity}`,
        label: `Categoria ${SEVERITY_LABELS[severity]}`,
        emoji: severity === 'light' ? '🟢' : severity === 'medium' ? '🟡' : '🔴',
        style: ButtonStyle.Primary,
      })),
    ),
  ];

  return msg(panel({
    title: '🛡️ Configuração do AutoMod',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Estado: **${config.enabled ? 'ATIVADO' : 'DESATIVADO'}**\n` +
      `Palavras cadastradas: **${moderation.words(guildId).length}** · Configuração de cargos e durações: /crg pn\n` +
      `Logs de mensagens apagadas: ${logChannelId ? `<#${logChannelId}>` : 'não configurado; use /select_channel → AutoMod'}\n` +
      'Escolha uma categoria para cadastrar, editar ou remover as palavras por gravidade.',
    rows,
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function automodCategoryPanel(guildId, severity, state = {}, notice = null) {
  const words = moderation.words(guildId, severity);
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(words.length / pageSize));
  const page = Math.max(0, Math.min(Number(state.page) || 0, pageCount - 1));
  const pageWords = words.slice(page * pageSize, (page + 1) * pageSize);
  const selected = words.find((word) => word.id === Number(state.wordId));
  const rows = [];
  if (pageWords.length) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`mod:word_select:${severity}:${page}`)
        .setPlaceholder('Selecione uma palavra para editar ou remover')
        .addOptions(pageWords.map((word) => ({
          label: word.word.slice(0, 100),
          value: String(word.id),
          default: word.id === selected?.id,
        }))),
    ));
  }
  if (pageCount > 1) {
    rows.push(new ActionRowBuilder().addComponents(
      btn({ id: `mod:words_page:${severity}:${page - 1}`, label: 'Palavras anteriores', emoji: '⬅️', disabled: page <= 0 }),
      btn({ id: `mod:words_page:${severity}:${page + 1}`, label: 'Mais palavras', emoji: '➡️', disabled: page >= pageCount - 1 }),
    ));
  }
  rows.push(new ActionRowBuilder().addComponents(
    btn({ id: `mod:word_add:${severity}`, label: 'Adicionar palavra', emoji: '➕', style: ButtonStyle.Success }),
    btn({ id: 'mod:word_edit', label: 'Editar palavra', emoji: '✏️', disabled: !selected }),
    btn({ id: 'mod:word_remove', label: 'Remover palavra', emoji: '🗑️', style: ButtonStyle.Danger, disabled: !selected }),
    btn({ id: 'mod:main', label: 'Voltar', emoji: '◀️' }),
  ));
  const configuredRoles = moderation.punishmentRoles(guildId)
    .filter((rule) => rule.severity === severity)
    .map((rule) => `<@&${rule.role_id}>`);
  return msg(panel({
    title: `🛡️ AutoMod · Categoria ${SEVERITY_LABELS[severity]}`,
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Gravidade: **${SEVERITY_LABELS[severity]}** · Palavras: **${words.length}** · página ${page + 1}/${pageCount}\n` +
      `Cargos de punição configurados: ${configuredRoles.join(', ') || 'nenhum'}\n` +
      `Palavra selecionada: ${selected ? `**${selected.word}**` : 'nenhuma'}\n` +
      (words.length
        ? 'Selecione uma palavra na lista para habilitar as ações de editar e remover.'
        : 'Adicione uma palavra primeiro; depois poderá selecioná-la para editar ou remover.'),
    rows,
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function formatDuration(ms) {
  if (!ms) return 'sem expiração';
  if (ms % 86_400_000 === 0) return `${ms / 86_400_000} dia(s)`;
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000} hora(s)`;
  if (ms % 60_000 === 0) return `${ms / 60_000} minuto(s)`;
  return `${Math.floor(ms / 1000)} segundo(s)`;
}

function preferredDurationUnit(ms, allowPermanent) {
  if (!ms) return allowPermanent ? 'permanent' : 'minutes';
  return ['days', 'hours', 'minutes', 'seconds']
    .find((unit) => ms % moderation.TIME_UNITS[unit] === 0) || 'seconds';
}

function wordModal(wordId = null, word = '') {
  const isEdit = wordId != null;
  const input = new TextInputBuilder()
    .setCustomId('word')
    .setLabel(isEdit ? 'Palavra ou frase' : 'Palavras separadas por vírgula')
    .setStyle(isEdit ? TextInputStyle.Short : TextInputStyle.Paragraph)
    .setRequired(true)
    .setMinLength(1)
    .setMaxLength(isEdit ? 100 : 4000);
  if (!isEdit) input.setPlaceholder('Até 500 palavras ou frases separadas por vírgula');
  if (word) input.setValue(word);
  return new ModalBuilder()
    .setCustomId(wordId ? `mod:word_save:${wordId}` : 'mod:word_create')
    .setTitle(wordId ? 'Editar palavra do AutoMod' : 'Adicionar palavras ao AutoMod')
    .addComponents(new ActionRowBuilder().addComponents(input));
}

function baseDurationPanel(guildId, state = {}, notice = null) {
  const config = moderation.settings(guildId);
  const unit = state.baseUnit || 'days';
  const unitSelect = new StringSelectMenuBuilder()
    .setCustomId('mod:base_unit')
    .setPlaceholder(`Unidade atual: ${UNIT_LABELS[unit]}`)
    .addOptions(UNIT_OPTIONS.map((option) => ({ ...option, default: option.value === unit })));
  return msg(panel({
    title: '⏱️ Duração do cargo do AutoMod',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Cargos: ${moderation.triggerRoles(guildId).map((roleId) => `<@&${roleId}>`).join(', ') || 'não configurados'}\n` +
      `Duração atual: ${formatDuration(config.trigger_duration_ms)}. Escolha uma unidade e defina a quantidade. ` +
      'Selecione “Permanente” para não remover automaticamente.',
    rows: [
      new ActionRowBuilder().addComponents(unitSelect),
      new ActionRowBuilder().addComponents(
        btn({ id: 'mod:base_duration_edit', label: 'Definir duração', emoji: '✏️', style: ButtonStyle.Primary }),
        btn({ id: 'mod:main', label: 'Voltar', emoji: '◀️' }),
      ),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function durationModal(kind, currentValue = 1) {
  return new ModalBuilder()
    .setCustomId(`mod:${kind}_duration_save`)
    .setTitle('Definir duração')
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('value')
        .setLabel(kind === 'pn_timeout' ? 'Quantidade (0 desativa timeout)' : 'Quantidade (0 para permanente)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(8)
        .setValue(String(currentValue)),
    ));
}

function tierPanel(guildId, state = {}, notice = null) {
  const tiers = moderation.tiers(guildId);
  const selected = tiers.find((tier) => tier.id === Number(state.tierId)) ?? tiers[0] ?? null;
  const tierSelect = tiers.length
    ? new StringSelectMenuBuilder()
      .setCustomId('mod:tier_select')
      .setPlaceholder('Selecione um nível de punição')
      .addOptions(tiers.slice(0, 25).map((tier) => ({
        label: `A partir de ${tier.threshold} infração(ões) · ${ACTION_LABELS[tier.action]}`,
        value: String(tier.id),
        default: tier.id === selected?.id,
      })))
    : null;
  const rows = [];
  if (tierSelect) rows.push(new ActionRowBuilder().addComponents(tierSelect));
  rows.push(new ActionRowBuilder().addComponents(
    btn({ id: 'mod:tier_add', label: 'Adicionar nível', emoji: '➕', style: ButtonStyle.Success, disabled: tiers.length >= 25 }),
    btn({ id: 'mod:tier_edit', label: 'Editar nível', emoji: '✏️', disabled: !selected }),
    btn({ id: 'mod:tier_remove', label: 'Remover nível', emoji: '🗑️', style: ButtonStyle.Danger, disabled: !selected }),
    btn({ id: 'mod:main', label: 'Voltar', emoji: '◀️' }),
  ));
  if (selected) {
    const roleSelect = new RoleSelectMenuBuilder()
      .setCustomId('mod:tier_role')
      .setPlaceholder('Cargo a aplicar neste nível (obrigatório para cargo)')
      .setMinValues(1)
      .setMaxValues(1);
    const actionSelect = new StringSelectMenuBuilder()
      .setCustomId('mod:tier_action')
      .setPlaceholder(`Punição: ${ACTION_LABELS[selected.action]}`)
      .addOptions(Object.entries(ACTION_LABELS).map(([value, label]) => ({
        label,
        value,
        default: selected.action === value,
      })));
    const unitSelect = new StringSelectMenuBuilder()
      .setCustomId('mod:tier_unit')
      .setPlaceholder(`Duração: ${UNIT_LABELS[selected.duration_unit]}`)
      .addOptions(UNIT_OPTIONS.map((option) => ({
        ...option,
        default: selected.duration_unit === option.value,
      })));
    rows.push(new ActionRowBuilder().addComponents(roleSelect));
    rows.push(new ActionRowBuilder().addComponents(actionSelect));
    rows.push(new ActionRowBuilder().addComponents(unitSelect));
  }

  const description = selected
    ? `Nível: **${selected.threshold}** infração(ões) · Ação: **${ACTION_LABELS[selected.action]}** · ` +
      `Cargo: ${selected.role_id ? `<@&${selected.role_id}>` : 'não selecionado'} · ` +
      `Duração: **${formatDuration(selected.duration_ms)}**\nMensagem enviada ao usuário: ${selected.message}\n\n` +
      'O nível aplicado é o mais alto cujo limite já foi atingido. Configure a quantidade, duração e mensagem em “Editar nível”.'
    : 'Nenhum nível cadastrado. Adicione um nível para definir a punição automática e a usada pelo `/warn`.';

  return msg(panel({
    title: '⚖️ Níveis de punição',
    description: `${notice ? `${notice}\n\n` : ''}${description}`,
    rows,
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function tierModal(tier) {
  const input = (id, label, value, maxLength) => new ActionRowBuilder().addComponents(
    new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMinLength(1)
      .setMaxLength(maxLength)
      .setValue(String(value)),
  );
  return new ModalBuilder()
    .setCustomId(`mod:tier_save:${tier.id}`)
    .setTitle('Editar nível de punição')
    .addComponents(
      input('threshold', 'A partir de quantas infrações', tier.threshold, 7),
      input('duration', `Duração (${UNIT_LABELS[tier.duration_unit]}) · 0 permanente`, tier.duration_value, 8),
      input('message', 'Mensagem privada ao usuário', tier.message || DEFAULT_MESSAGE, 400),
    );
}

function warnPanel(guildId, state = {}, notice = null, { canConfigure = true } = {}) {
  const targetId = state.targetId ?? null;
  const count = targetId ? moderation.countInfractions(guildId, targetId) : null;
  const nextCount = count == null ? null : count + 1;
  const nextSeverity = nextCount == null
    ? null
    : nextCount >= 4 ? 'tempban' : ['light', 'medium', 'high'][nextCount - 1];
  const defaultWarnLevel = targetId ? moderation.nextManualWarningLevel(guildId, targetId) : 1;
  const selectedWarnLevel = ['1', '2', '3'].includes(String(state.warnLevel))
    ? Number(state.warnLevel)
    : defaultWarnLevel;
  const warnLevelSelect = new StringSelectMenuBuilder()
    .setCustomId('mod:warn_level')
    .setPlaceholder(`Warn selecionada: ${selectedWarnLevel}ª`)
    .addOptions([
      { label: '1ª warn · Leve', value: '1', default: selectedWarnLevel === 1 },
      { label: '2ª warn · Média', value: '2', default: selectedWarnLevel === 2 },
      { label: '3ª warn · Alta', value: '3', default: selectedWarnLevel === 3 },
    ]);
  const rules = moderation.punishmentRoles(guildId);
  const severityButtons = ['light', 'medium', 'high'].map((severity, index) => {
    const roleIds = rules.filter((rule) => rule.severity === severity).map((rule) => `<@&${rule.role_id}>`);
    return btn({
      id: `mod:warn_role:${index + 1}`,
      label: `${SEVERITY_LABELS[severity]}${roleIds.length ? ` · ${roleIds.length} cargo(s)` : ''}`,
      emoji: '🎭',
      disabled: false,
    });
  });
  return msg(panel({
    title: '⚠️ Aplicar advertência',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Jogador: ${targetId ? `<@${targetId}>` : 'selecione uma pessoa'}\n` +
      `Infrações atuais: ${count ?? '—'}${nextCount == null ? '' : ` · após aplicar: ${nextCount}`}\n` +
      `Warn que será aplicada: **${selectedWarnLevel}ª · ${SEVERITY_LABELS[['light', 'medium', 'high'][selectedWarnLevel - 1]]}**\n` +
      `Próxima gravidade: ${nextSeverity ? `**${SEVERITY_LABELS[nextSeverity]}**` : '—'}\n` +
      `Cargos configurados: ${['light', 'medium', 'high'].map((severity) => {
        const roleIds = rules.filter((rule) => rule.severity === severity).map((rule) => `<@&${rule.role_id}>`);
        return `${SEVERITY_LABELS[severity]}: ${roleIds.join(', ') || 'não configurado'}`;
      }).join(' · ')}\n` +
      'A advertência usa os cargos e tempos configurados em `/crg pn`. Repetir gravidade dobra o timeout sem duplicar cargos; a quarta infração aplica o cargo permanente de ban temp.',
    rows: [
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId('mod:warn_user')
          .setPlaceholder('Selecione o jogador')
          .setMinValues(1)
          .setMaxValues(1),
      ),
      new ActionRowBuilder().addComponents(
        warnLevelSelect,
      ),
      new ActionRowBuilder().addComponents(
        btn({ id: 'mod:warn_apply', label: 'Aplicar advertência', emoji: '⚠️', style: ButtonStyle.Danger, disabled: !targetId }),
        btn({ id: 'mod:warn_remove_open', label: 'Remover warn', emoji: '🗑️', style: ButtonStyle.Secondary, disabled: !targetId }),
        btn({ id: 'mod:warn_punishment_open', label: 'Remover punição', emoji: '🧹', style: ButtonStyle.Secondary, disabled: !targetId }),
        btn({ id: 'mod:warn_reason', label: 'Motivo/provas', emoji: '📝' }),
      ),
      ...(canConfigure ? [new ActionRowBuilder().addComponents(
          ...severityButtons,
          btn({ id: 'mod:warn_duration', label: 'Duração/punição', emoji: '⏱️', style: ButtonStyle.Primary }),
      )] : []),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function warnRemovalPanel(guildId, state, warnings, notice = null) {
  const selectedId = Number(state.warningId);
  const selected = warnings.find((warning) => warning.id === selectedId);
  const rows = [];
  if (warnings.length) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('mod:warn_remove_select')
        .setPlaceholder('Escolha qual warn remover')
        .addOptions(warnings.map((warning) => {
          const date = new Date(warning.created_at).toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
          });
          const reason = String(warning.reason || SEVERITY_LABELS[warning.severity])
            .replace(/\s+/g, ' ')
            .trim();
          return {
            label: `Warn ${warning.level} · ${reason}`.slice(0, 100),
            value: String(warning.id),
            description: `Aplicada por ${warning.staff_id} · ${date}`.slice(0, 100),
            default: warning.id === selected?.id,
          };
        })),
    ));
  }
  rows.push(new ActionRowBuilder().addComponents(
    btn({
      id: 'mod:warn_remove_confirm',
      label: 'Remover warn selecionada',
      emoji: '🗑️',
      style: ButtonStyle.Danger,
      disabled: !selected,
    }),
    btn({ id: 'mod:warn_remove_back', label: 'Voltar', emoji: '◀️' }),
  ));
  return msg(panel({
    title: '🗑️ Remover warn manual',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Jogador: ${state.targetId ? `<@${state.targetId}>` : 'não selecionado'}\n` +
      `Warn selecionada: ${selected ? `**${selected.level}ª** · ${selected.reason || 'sem motivo'}` : 'nenhuma'}\n` +
      (warnings.length
        ? 'Remover a warn reduz a contagem de infrações e o contador da gravidade. Isso não remove cargos nem timeouts; use “Remover punição” separadamente.'
        : 'Nenhuma warn manual registrada para este jogador. Warns aplicadas antes desta atualização não podem ser identificadas individualmente.'),
    rows,
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function warnPunishmentRemovalPanel(guildId, state, member, notice = null) {
  const roleIds = moderation.activeRolePunishments(guildId, member.id)
    .filter((roleId) => member.roles.cache.has(roleId));
  const selectedRoleId = roleIds.includes(state.punishmentRoleId)
    ? state.punishmentRoleId
    : null;
  const hasTimeout = Number(member.communicationDisabledUntilTimestamp) > Date.now();
  const rows = [];
  if (roleIds.length) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('mod:warn_punishment_role_select')
        .setPlaceholder('Escolha o cargo de punição')
        .addOptions(roleIds.slice(0, 25).map((roleId) => ({
          label: (member.guild.roles.cache.get(roleId)?.name ?? `Cargo ${roleId}`).slice(0, 100),
          value: roleId,
          default: roleId === selectedRoleId,
        }))),
    ));
  }
  rows.push(new ActionRowBuilder().addComponents(
    btn({
      id: 'mod:warn_punishment_role_remove',
      label: 'Remover cargo selecionado',
      emoji: '🧹',
      style: ButtonStyle.Danger,
      disabled: !selectedRoleId,
    }),
    btn({
      id: 'mod:warn_punishment_timeout_remove',
      label: 'Remover timeout',
      emoji: '⏱️',
      style: ButtonStyle.Secondary,
      disabled: !hasTimeout,
    }),
    btn({ id: 'mod:warn_punishment_back', label: 'Voltar', emoji: '◀️' }),
  ));
  return msg(panel({
    title: '🧹 Remover punição manualmente',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Jogador: <@${member.id}>\n` +
      `Cargos de punição ativos: ${roleIds.map((roleId) => `<@&${roleId}>`).join(', ') || 'nenhum'}\n` +
      `Timeout ativo: **${hasTimeout ? 'sim' : 'não'}**\n` +
      'Remover a punição não apaga a warn nem reduz a contagem de infrações.',
    rows,
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function warnReasonModal(state = {}) {
  const reason = new TextInputBuilder()
    .setCustomId('reason')
    .setLabel('Motivo da advertência (opcional)')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(1000);
  const proof = new TextInputBuilder()
    .setCustomId('proof')
    .setLabel('Provas/links (opcional)')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(1000);
  if (state.reason) reason.setValue(state.reason);
  if (state.proof) proof.setValue(state.proof);
  return new ModalBuilder()
    .setCustomId('mod:warn_reason_save')
    .setTitle('Motivo e provas da advertência')
    .addComponents(
      new ActionRowBuilder().addComponents(reason),
      new ActionRowBuilder().addComponents(proof),
    );
}

function warnRolePanel(guildId, slot, tier, notice = null) {
  return msg(panel({
    title: `🎭 Cargo do ${slot}º nível de punição`,
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Limite: ${tier.threshold} infração(ões) · Cargo atual: ${tier.role_id ? `<@&${tier.role_id}>` : 'não selecionado'}\n` +
      'Selecione o cargo que será aplicado quando este nível for atingido. O cargo será removido ao terminar a duração configurada.',
    rows: [
      new ActionRowBuilder().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId(`mod:warn_role_select:${tier.id}`)
          .setPlaceholder('Selecione o cargo da punição')
          .setMinValues(1)
          .setMaxValues(1),
      ),
      new ActionRowBuilder().addComponents(
        btn({ id: 'mod:warn_back', label: 'Voltar ao /warn', emoji: '◀️' }),
      ),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function punishmentPanel(guildId, state = {}, notice = null) {
  const config = moderation.punishmentSettings(guildId);
  const rules = moderation.punishmentRoles(guildId);
  const selected = rules.find((rule) => rule.role_id === state.roleId) ?? null;
  const rows = [];
  if (rules.length) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('mod:pn_role_select')
        .setPlaceholder('Selecione um cargo de punição')
        .addOptions(rules.slice(0, 25).map((rule) => ({
          label: `${SEVERITY_LABELS[rule.severity]} · ${rule.role_id}`.slice(0, 100),
          value: rule.role_id,
          default: rule.role_id === selected?.role_id,
        }))),
    ));
  }
  rows.push(new ActionRowBuilder().addComponents(
    btn({ id: 'mod:pn_role_config', label: 'Configurar cargo', emoji: '⚙️', disabled: !selected }),
    btn({ id: 'mod:pn_role_remove', label: 'Remover cargo', emoji: '🗑️', style: ButtonStyle.Danger, disabled: !selected }),
    btn({
      id: 'mod:pn_toggle',
      label: config.enabled ? 'Desativar punições' : 'Ativar punições',
      emoji: config.enabled ? '⏸️' : '▶️',
      style: config.enabled ? ButtonStyle.Danger : ButtonStyle.Success,
    }),
  ));
  rows.push(new ActionRowBuilder().addComponents(
    new RoleSelectMenuBuilder()
      .setCustomId('mod:pn_role_add')
      .setPlaceholder(`Adicionar/configurar cargo (${rules.length}/25)`)
      .setMinValues(1)
      .setMaxValues(1)
      .setDisabled(rules.length >= 25),
  ));
  rows.push(new ActionRowBuilder().addComponents(
    btn({
      id: 'mod:pn_bonus_open',
      label: config.bonus_role_id ? 'Alterar cargo bônus' : 'Configurar cargo bônus',
      emoji: '🎁',
      style: ButtonStyle.Primary,
    }),
  ));
  return msg(panel({
    title: '⚖️ Cargos e punições · /crg pn',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Painel de punições: **${config.enabled ? 'ATIVADO' : 'DESATIVADO'}** · Cargos configurados: **${rules.length}/25**\n` +
      `Cargo bônus após 3 cargos de punição: ${config.bonus_role_id ? `<@&${config.bonus_role_id}>` : 'não configurado'}\n` +
      `${selected ? `Selecionado: <@&${selected.role_id}> · Gravidade: **${SEVERITY_LABELS[selected.severity]}**` : 'Selecione um cargo existente ou use o seletor para adicionar um.'}\n` +
      'Cada regra define o cargo, a gravidade, o tempo do cargo e a duração do timeout. O cargo de ban temp é sempre permanente.',
    rows,
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function punishmentBonusPanel(guildId, state = {}, notice = null) {
  const config = moderation.punishmentSettings(guildId);
  const unit = state.bonusDurationUnit || preferredDurationUnit(config.bonus_role_duration_ms, true);
  const durationUnitSelect = new StringSelectMenuBuilder()
    .setCustomId('mod:pn_bonus_unit')
    .setPlaceholder(`Unidade atual: ${UNIT_LABELS[unit] || 'Permanente / sem expiração'}`)
    .addOptions(UNIT_OPTIONS.map((option) => ({ ...option, default: option.value === unit })));
  return msg(panel({
    title: '🎁 Cargo bônus de punição',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Cargo atual: ${config.bonus_role_id ? `<@&${config.bonus_role_id}>` : 'não configurado'}\n` +
      `Duração: **${formatDuration(config.bonus_role_duration_ms)}** · ` +
      'o cargo será removido automaticamente ao fim do prazo. Duração permanente mantém o cargo até remoção manual.\n' +
      'Esse cargo é concedido quando o membro acumula pelo menos três cargos de punição diferentes. A duração vale para as próximas concessões.',
    rows: [
      new ActionRowBuilder().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId('mod:pn_bonus_role')
          .setPlaceholder(config.bonus_role_id ? 'Selecione para alterar o cargo bônus' : 'Selecione o cargo bônus')
          .setMinValues(1)
          .setMaxValues(1),
      ),
      new ActionRowBuilder().addComponents(durationUnitSelect),
      new ActionRowBuilder().addComponents(
        btn({ id: 'mod:pn_bonus_set_duration', label: 'Definir duração', emoji: '⏱️', style: ButtonStyle.Primary }),
        btn({ id: 'mod:pn_bonus_clear', label: 'Remover cargo bônus', emoji: '🧹', disabled: !config.bonus_role_id }),
        btn({ id: 'mod:pn_back', label: 'Voltar ao /crg pn', emoji: '◀️' }),
      ),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function punishmentRolePanel(guildId, state = {}, notice = null) {
  const rule = state.roleId ? moderation.getPunishmentRole(guildId, state.roleId) : null;
  if (!rule) return punishmentPanel(guildId, state, notice || 'Selecione ou adicione um cargo de punição.');
  const severitySelect = new StringSelectMenuBuilder()
    .setCustomId('mod:pn_severity')
    .setPlaceholder(`Gravidade atual: ${SEVERITY_LABELS[rule.severity]}`)
    .addOptions(moderation.SEVERITIES.map((severity) => ({
      label: SEVERITY_LABELS[severity],
      value: severity,
      default: rule.severity === severity,
    })));
  const isPermanent = rule.severity === 'tempban';
  return msg(panel({
    title: '🎭 Configuração do cargo de punição',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Cargo: <@&${rule.role_id}>\n` +
      `Gravidade: **${SEVERITY_LABELS[rule.severity]}**\n` +
      `Duração do cargo: ${isPermanent ? 'permanente' : formatDuration(rule.role_duration_ms)}\n` +
      `Timeout configurado: ${isPermanent ? 'não se aplica ao ban temp' : rule.timeout_duration_ms ? formatDuration(rule.timeout_duration_ms) : 'não configurado'}` +
      '\nA cada advertência repetida, o tempo do cargo e do timeout dobra; o timeout é limitado a 28 dias.',
    rows: [
      new ActionRowBuilder().addComponents(severitySelect),
      new ActionRowBuilder().addComponents(
        btn({ id: 'mod:pn_duration_role', label: 'Duração do cargo', emoji: '⏱️', disabled: isPermanent }),
        btn({ id: 'mod:pn_duration_timeout', label: 'Duração do timeout', emoji: '🔇', disabled: isPermanent }),
        btn({ id: 'mod:pn_role_remove', label: 'Remover', emoji: '🗑️', style: ButtonStyle.Danger }),
        btn({ id: 'mod:pn_back', label: 'Voltar', emoji: '◀️' }),
      ),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function punishmentDurationPanel(guildId, state = {}, notice = null) {
  const rule = state.roleId ? moderation.getPunishmentRole(guildId, state.roleId) : null;
  if (!rule) return punishmentPanel(guildId, state, 'Selecione um cargo de punição.');
  const kind = state.durationKind === 'timeout' ? 'timeout' : 'role';
  const currentMs = kind === 'timeout' ? rule.timeout_duration_ms : rule.role_duration_ms;
  const unit = state.durationUnit || preferredDurationUnit(currentMs, kind === 'role');
  const validUnits = kind === 'timeout' ? UNIT_OPTIONS.filter(({ value }) => value !== 'permanent') : UNIT_OPTIONS;
  const unitSelect = new StringSelectMenuBuilder()
    .setCustomId(`mod:pn_${kind}_unit`)
    .setPlaceholder(`Unidade atual: ${UNIT_LABELS[unit] || 'Dias'}`)
    .addOptions(validUnits.map((option) => ({ ...option, default: option.value === unit })));
  const currentValue = unit === 'permanent' ? 0 : Math.floor(currentMs / moderation.TIME_UNITS[unit]);
  return msg(panel({
    title: kind === 'timeout' ? '🔇 Duração do timeout' : '⏱️ Duração do cargo',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Cargo: <@&${rule.role_id}>\nDuração atual: **${formatDuration(currentMs)}**\n` +
      (kind === 'role'
        ? 'Defina 0 para deixar o cargo permanente.'
        : 'Defina 0 para não aplicar timeout. O timeout pode durar no máximo 28 dias.'),
    rows: [
      new ActionRowBuilder().addComponents(unitSelect),
      new ActionRowBuilder().addComponents(
        btn({ id: `mod:pn_${kind}_set_duration`, label: 'Definir duração', emoji: '✏️', style: ButtonStyle.Primary }),
        btn({ id: 'mod:pn_back_role', label: 'Voltar', emoji: '◀️' }),
      ),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function banPanel(state = {}, notice = null, { temp = false } = {}) {
  const targetId = state.targetId ?? null;
  const prefix = temp ? 'bantemp' : 'ban';
  return msg(panel({
    title: temp ? '🔇 Aplicar ban temp' : '🔨 Banir membro',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Alvo: ${targetId ? `<@${targetId}>` : 'selecione uma pessoa'}\n` +
      `Motivo: ${state.reason?.trim() || 'não informado'}\n` +
      (temp
        ? 'Aplica todos os cargos permanentes de ban temp configurados em `/crg pn`; o membro permanece no servidor e a staff remove os cargos manualmente quando necessário.'
        : 'O Discord não disponibiliza banimento por IP para bots; este comando aplica o banimento normal da conta neste servidor.'),
    rows: [
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId(`mod:${prefix}_user`)
          .setPlaceholder(temp ? 'Selecione o membro para ban temp' : 'Selecione o membro para banir')
          .setMinValues(1)
          .setMaxValues(1),
      ),
      new ActionRowBuilder().addComponents(
        btn({ id: `mod:${prefix}_reason`, label: 'Adicionar motivo (opcional)', emoji: '📝' }),
        btn({
          id: `mod:${prefix}_apply`,
          label: temp ? 'Confirmar ban temp' : 'Confirmar banimento',
          emoji: temp ? '🔇' : '🔨',
          style: ButtonStyle.Danger,
          disabled: !targetId,
        }),
      ),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function banReasonModal(reason = '', { temp = false, proof = '' } = {}) {
  const reasonInput = new TextInputBuilder()
    .setCustomId('reason')
    .setLabel('Motivo (opcional)')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(1000);
  const proofInput = new TextInputBuilder()
    .setCustomId('proof')
    .setLabel('Provas/links (opcional)')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(1000);
  if (reason) reasonInput.setValue(reason);
  if (proof) proofInput.setValue(proof);
  return new ModalBuilder()
    .setCustomId(temp ? 'mod:bantemp_reason_save' : 'mod:ban_reason_save')
    .setTitle(temp ? 'Motivo do ban temp' : 'Motivo do banimento')
    .addComponents(
      new ActionRowBuilder().addComponents(reasonInput),
      new ActionRowBuilder().addComponents(proofInput),
    );
}

module.exports = {
  ACTION_LABELS,
  UNIT_LABELS,
  SEVERITY_LABELS,
  automodPanel,
  automodCategoryPanel,
  baseDurationPanel,
  durationModal,
  wordModal,
  tierPanel,
  tierModal,
  warnPanel,
  warnRemovalPanel,
  warnPunishmentRemovalPanel,
  warnReasonModal,
  warnRolePanel,
  punishmentPanel,
  punishmentBonusPanel,
  punishmentRolePanel,
  punishmentDurationPanel,
  banPanel,
  banReasonModal,
  formatDuration,
  preferredDurationUnit,
};
