const {
  ActionRowBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { COLORS } = require('../config');
const { addInterval, getPlan, savePlan, unitLabel, UNIT_LABELS } = require('./eloDouble');
const { panel, btn } = require('./ui');

const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DEFAULT_PLAN = {
  enabled: false,
  intervalValue: 1,
  intervalUnit: 'days',
  durationValue: 3,
  durationUnit: 'hours',
  multiplier: 2,
  activeUntil: null,
  hour: null,
  dayOfMonth: null,
  monthOfYear: null,
  weekday: null,
};

function brasiliaParts(timestamp) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const result = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(result.weekday);
  return {
    year: Number(result.year),
    month: Number(result.month),
    day: Number(result.day),
    hour: Number(result.hour),
    minute: Number(result.minute),
    weekday,
  };
}

function fromBrasilia({ year, month, day, hour, minute = 0 }) {
  return Date.UTC(year, month - 1, day, hour + 3, minute);
}

function intervalForPlan(plan) {
  if (Number.isInteger(plan.monthOfYear)) return { intervalValue: 12, intervalUnit: 'months' };
  if (Number.isInteger(plan.dayOfMonth)) return { intervalValue: 1, intervalUnit: 'months' };
  if (Number.isInteger(plan.weekday)) return { intervalValue: 1, intervalUnit: 'weeks' };
  if (Number.isInteger(plan.hour) && !plan.frequencySet) return { intervalValue: 1, intervalUnit: 'days' };
  return {
    intervalValue: plan.intervalValue ?? 1,
    intervalUnit: plan.intervalUnit ?? 'days',
  };
}

function computeNextStartAt(plan, now = Date.now()) {
  const local = brasiliaParts(now);
  const hour = Number.isInteger(plan.hour) ? plan.hour : local.hour;
  const minute = Number.isInteger(plan.hour) ? 0 : local.minute;
  const interval = intervalForPlan(plan);
  let year = local.year;
  let month = local.month;
  let day = local.day;

  if (Number.isInteger(plan.monthOfYear)) {
    month = plan.monthOfYear;
    day = Math.min(plan.dayOfMonth ?? 1, new Date(Date.UTC(year, month, 0)).getUTCDate());
    let candidate = fromBrasilia({ year, month, day, hour, minute });
    if (candidate <= now) {
      year += 1;
      candidate = fromBrasilia({ year, month, day, hour, minute });
    }
    return { nextStartAt: candidate, ...interval };
  }

  if (Number.isInteger(plan.dayOfMonth)) {
    day = Math.min(plan.dayOfMonth, new Date(Date.UTC(year, month, 0)).getUTCDate());
    let candidate = fromBrasilia({ year, month, day, hour, minute });
    if (candidate <= now) {
      month += 1;
      if (month > 12) { month = 1; year += 1; }
      day = Math.min(plan.dayOfMonth, new Date(Date.UTC(year, month, 0)).getUTCDate());
      candidate = fromBrasilia({ year, month, day, hour, minute });
    }
    return { nextStartAt: candidate, ...interval };
  }

  if (Number.isInteger(plan.weekday)) {
    const daysUntil = (plan.weekday - local.weekday + 7) % 7;
    day += daysUntil;
    let candidate = fromBrasilia({ year, month, day, hour, minute });
    if (candidate <= now) candidate = addInterval(candidate, 1, 'weeks');
    return { nextStartAt: candidate, ...interval };
  }

  if (Number.isInteger(plan.hour)) {
    let candidate = fromBrasilia({ year, month, day, hour, minute: 0 });
    if (candidate <= now) {
      const nextDay = new Date(Date.UTC(year, month - 1, day + 1));
      candidate = fromBrasilia({
        year: nextDay.getUTCFullYear(),
        month: nextDay.getUTCMonth() + 1,
        day: nextDay.getUTCDate(),
        hour,
      });
    }
    return { nextStartAt: candidate, ...interval };
  }

  return { nextStartAt: now + 60_000, ...interval };
}

function selectionRows(plan) {
  const select = (key, placeholder, options, selected) =>
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`evento:elo_set:${key}`)
        .setPlaceholder(placeholder)
        .addOptions(options.map(([label, value]) => ({ label, value, default: String(value) === String(selected) }))),
    );
  const durationOptions = [
    ['1 hora', '1:hours'], ['3 horas', '3:hours'], ['6 horas', '6:hours'], ['12 horas', '12:hours'],
    ['1 dia', '1:days'], ['3 dias', '3:days'], ['1 semana', '1:weeks'], ['1 mês', '1:months'],
  ];
  const multipliers = [2, 3, 4, 5, 10, 20].map((value) => [`${value}x`, String(value)]);
  const hourOptions = [['Sem horário fixo', 'none'], ...Array.from({ length: 24 }, (_, hour) => [
    `${String(hour).padStart(2, '0')}:00 (Brasília)`, String(hour),
  ])];
  const frequencyOptions = [
    ['Diariamente', 'days'],
    ['Semanalmente', 'weeks'],
    ['Mensalmente', 'months'],
    ['A cada hora', 'hours'],
  ];
  return [
    select('hour', 'Horário opcional', hourOptions, plan.hour ?? 'none'),
    select('frequency', 'Repetição do evento', frequencyOptions, plan.intervalUnit ?? 'days'),
    select('duration', 'Duração do bônus', durationOptions, `${plan.durationValue}:${plan.durationUnit}`),
    select('multiplier', 'Multiplicador de Elo', multipliers, plan.multiplier),
  ];
}

function eloEventPanel(guildId) {
  const saved = getPlan(guildId);
  const plan = saved ? { ...DEFAULT_PLAN, ...saved } : null;
  const active = Boolean(plan?.enabled && plan.activeUntil > Date.now());
  const status = !plan ? 'Configure as opções abaixo' : !plan.enabled ? 'Desativado' : active ? 'Evento ativo' : 'Agendado';
  const next = plan?.nextStartAt
    ? `\n**Próximo início:** <t:${Math.floor(plan.nextStartAt / 1000)}:F> (<t:${Math.floor(plan.nextStartAt / 1000)}:R>)`
    : '';
  const end = active ? `\n**Evento atual termina:** <t:${Math.floor(plan.activeUntil / 1000)}:F>` : '';
  const description =
    `**Estado:** ${status}\n` +
    `**Horário:** ${Number.isInteger(plan?.hour) ? `${String(plan.hour).padStart(2, '0')}:00 (Brasília)` : 'não definido'}\n` +
    `**Repetição:** ${plan ? `a cada ${plan.intervalValue} ${unitLabel(plan.intervalUnit)}` : 'diária quando só o horário for escolhido'}\n` +
    `**Duração:** ${plan ? `${plan.durationValue} ${unitLabel(plan.durationUnit)}` : '3 horas (padrão)'} · **Multiplicador:** ${plan?.multiplier ?? 2}x` +
    next + end +
    '\n\nEscolha as opções nos menus. **Só definir um horário repete diariamente nesse horário.** Use Calendário para escolher dia e mês; tudo é opcional.';
  const rows = selectionRows(plan ?? DEFAULT_PLAN);
  rows.push(new ActionRowBuilder().addComponents(
    btn({ id: 'evento:elo_calendar', label: 'Calendário (dia/mês)', emoji: '📅' }),
    btn({
      id: `evento:elo_toggle:${plan?.enabled ? 'off' : 'on'}`,
      label: plan?.enabled ? 'Desativar' : 'Ativar',
      emoji: plan?.enabled ? '⏹️' : '▶️',
      style: plan?.enabled ? ButtonStyle.Danger : ButtonStyle.Success,
      disabled: !plan,
    }),
  ));
  return panel({
    title: '⚙️ Evento de Elo · Configuração',
    color: active ? COLORS.success : COLORS.main,
    description,
    rows,
  });
}

function eloCalendarPanel(guildId) {
  const plan = { ...DEFAULT_PLAN, ...(getPlan(guildId) ?? {}) };
  const options = (values, selected) => values.map(([label, value]) => ({
    label,
    value,
    default: String(value) === String(selected),
  }));
  const dayOneTo24 = Array.from({ length: 24 }, (_, index) => [String(index + 1), String(index + 1)]);
  const day25To31 = Array.from({ length: 7 }, (_, index) => [String(index + 25), String(index + 25)]);
  const monthOptions = MONTH_NAMES.map((name, index) => [name, String(index + 1)]);
  const select = (key, placeholder, values, selected) =>
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`evento:elo_set:${key}`)
        .setPlaceholder(placeholder)
        .addOptions(options(values, selected)),
    );
  return panel({
    title: '📅 Calendário do evento de Elo',
    description:
      `Selecione o **dia do mês** e/ou o **mês**. Dia sem mês repete mensalmente; mês com dia repete anualmente.\n` +
      `Data atual: ${plan.dayOfMonth ?? 'sem dia'} / ${plan.monthOfYear ? MONTH_NAMES[plan.monthOfYear - 1] : 'sem mês'}.\n` +
      `Um horário definido na tela anterior será usado. Sem calendário, só escolher a hora agenda diariamente.`,
    rows: [
      select('dayOfMonth', 'Dia do mês (1 a 24)', dayOneTo24, plan.dayOfMonth && plan.dayOfMonth <= 24 ? plan.dayOfMonth : ''),
      select('dayOfMonth25', 'Dia do mês (25 a 31)', day25To31, plan.dayOfMonth && plan.dayOfMonth >= 25 ? plan.dayOfMonth : ''),
      select('monthOfYear', 'Mês (opcional)', monthOptions, plan.monthOfYear ?? ''),
      new ActionRowBuilder().addComponents(
        btn({ id: 'evento:elo_calendar_clear', label: 'Limpar dia e mês', emoji: '🧹' }),
        btn({ id: 'evento:elo_back', label: 'Voltar às opções', emoji: '◀️' }),
      ),
    ],
  });
}

function updatePlanSelection(guildId, key, value, userId) {
  const previous = getPlan(guildId);
  const plan = { ...DEFAULT_PLAN, ...(previous ?? {}) };
  if (key === 'hour') {
    plan.hour = value === 'none' ? null : Number(value);
    if (!plan.frequencySet && Number.isInteger(plan.hour)) {
      plan.intervalValue = 1;
      plan.intervalUnit = 'days';
    }
  } else if (key === 'frequency') {
    if (!['hours', 'days', 'weeks', 'months'].includes(value)) return { error: 'Repetição inválida.' };
    plan.intervalUnit = value;
    plan.intervalValue = 1;
    plan.frequencySet = true;
    plan.dayOfMonth = null;
    plan.monthOfYear = null;
  } else if (key === 'duration') {
    const [durationValue, durationUnit] = value.split(':');
    const parsedValue = Number(durationValue);
    if (!Number.isInteger(parsedValue) || !UNIT_LABELS[durationUnit]) return { error: 'Duração inválida.' };
    plan.durationValue = parsedValue;
    plan.durationUnit = durationUnit;
  } else if (key === 'multiplier') {
    const multiplier = Number(value);
    if (![2, 3, 4, 5, 10, 20].includes(multiplier)) return { error: 'Multiplicador inválido.' };
    plan.multiplier = multiplier;
  } else if (key === 'dayOfMonth' || key === 'dayOfMonth25') {
    const day = Number(value);
    if (!Number.isInteger(day) || day < 1 || day > 31) return { error: 'Dia do mês inválido.' };
    plan.dayOfMonth = day;
    plan.intervalValue = plan.monthOfYear ? 12 : 1;
    plan.intervalUnit = 'months';
  } else if (key === 'monthOfYear') {
    const month = Number(value);
    if (!Number.isInteger(month) || month < 1 || month > 12) return { error: 'Mês inválido.' };
    plan.monthOfYear = month;
    plan.intervalValue = 12;
    plan.intervalUnit = 'months';
  } else {
    return { error: 'Opção de configuração desconhecida.' };
  }

  const schedule = computeNextStartAt(plan);
  Object.assign(plan, schedule, {
    anchorAt: schedule.nextStartAt,
    occurrence: 0,
    configuredBy: userId,
    configuredAt: Date.now(),
    activeUntil: previous?.activeUntil > Date.now() ? previous.activeUntil : null,
    ...(previous?.lastStartedAt ? { lastStartedAt: previous.lastStartedAt } : {}),
  });
  savePlan(guildId, plan);
  return { plan };
}

function clearPlanCalendar(guildId, userId) {
  const previous = getPlan(guildId);
  const plan = { ...DEFAULT_PLAN, ...(previous ?? {}), dayOfMonth: null, monthOfYear: null };
  if (!plan.frequencySet) {
    plan.intervalValue = 1;
    plan.intervalUnit = 'days';
  }
  const schedule = computeNextStartAt(plan);
  Object.assign(plan, schedule, {
    anchorAt: schedule.nextStartAt,
    occurrence: 0,
    configuredBy: userId,
    configuredAt: Date.now(),
    activeUntil: previous?.activeUntil > Date.now() ? previous.activeUntil : null,
    ...(previous?.lastStartedAt ? { lastStartedAt: previous.lastStartedAt } : {}),
  });
  savePlan(guildId, plan);
  return plan;
}

function eloEventModal(guildId) {
  const plan = getPlan(guildId);
  const localStart = plan?.nextStartAt
    ? new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(plan.nextStartAt)).replace(' ', 'T')
    : '';
  const field = (id, label, value, placeholder, max = 32) => {
    const input = new TextInputBuilder()
        .setCustomId(id)
        .setLabel(label)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder(placeholder)
        .setRequired(true)
        .setMaxLength(max);
    if (value) input.setValue(value);
    return new ActionRowBuilder().addComponents(input);
  };
  return new ModalBuilder()
    .setCustomId('evento:elo_save')
    .setTitle('Configurar evento de Elo')
    .addComponents(
      field('start', 'Início local (Brasília), AAAA-MM-DD HH:mm', localStart, '2026-12-01 20:30', 16),
      field(
        'frequency',
        'Repetir a cada quanto tempo?',
        plan ? `${plan.intervalValue} ${unitLabel(plan.intervalUnit ?? 'days')}` : '1 dia',
        'ex.: 2 horas, 1 dia, 1 semana, 1 mês',
        32,
      ),
      field(
        'duration',
        'Por quanto tempo o bônus fica ativo?',
        plan ? `${plan.durationValue} ${unitLabel(plan.durationUnit ?? 'hours')}` : '3 horas',
        'ex.: 6 horas, 1 dia, 1 semana',
        32,
      ),
      field('multiplier', 'Multiplicador de Elo (2 a 1000)', String(plan?.multiplier ?? 2), '2'),
    );
}

function parseAmountAndUnit(value) {
  const match = /^(\d{1,4})\s*(.+)$/.exec(value.trim().toLowerCase());
  if (!match) return null;
  const amount = Number(match[1]);
  const unitText = match[2].normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const unit = ({
    h: 'hours',
    hora: 'hours',
    horas: 'hours',
    d: 'days',
    dia: 'days',
    dias: 'days',
    sem: 'weeks',
    semana: 'weeks',
    semanas: 'weeks',
    mes: 'months',
    meses: 'months',
  })[unitText];
  return Number.isInteger(amount) && amount >= 1 && amount <= 1000 && unit
    ? { amount, unit }
    : null;
}

function parseBrasiliaDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number);
  const localDate = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (
    localDate.getUTCFullYear() !== year ||
    localDate.getUTCMonth() !== month - 1 ||
    localDate.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59
  ) return null;
  return Date.UTC(year, month - 1, day, hour + 3, minute);
}

function createPlanFromModal(interaction) {
  const get = (field) => interaction.fields.getTextInputValue(field).trim();
  const startAt = parseBrasiliaDateTime(get('start'));
  const frequency = parseAmountAndUnit(get('frequency'));
  const duration = parseAmountAndUnit(get('duration'));
  const multiplier = Number(get('multiplier'));
  if (!startAt || startAt <= Date.now()) return { error: 'Informe uma data e hora futura no formato `AAAA-MM-DD HH:mm` (horário de Brasília).' };
  if (!frequency) return { error: 'Informe a repetição como `2 horas`, `1 dia`, `1 semana` ou `1 mês`.' };
  if (!duration) return { error: 'Informe a duração como `6 horas`, `1 dia`, `1 semana` ou `1 mês`.' };
  if (!Number.isInteger(multiplier) || multiplier < 2 || multiplier > 1000) return { error: 'O multiplicador deve ser um número inteiro entre 2 e 1000.' };
  try {
    addInterval(startAt, frequency.amount, frequency.unit);
    addInterval(startAt, duration.amount, duration.unit);
  } catch {
    return { error: 'A repetição ou duração informada é inválida.' };
  }
  const previous = getPlan(interaction.guildId);
  return {
    plan: {
      intervalValue: frequency.amount,
      intervalUnit: frequency.unit,
      durationValue: duration.amount,
      durationUnit: duration.unit,
      multiplier,
      enabled: true,
      activeUntil: previous?.activeUntil > Date.now() ? previous.activeUntil : null,
      nextStartAt: startAt,
      anchorAt: startAt,
      occurrence: 0,
      configuredBy: interaction.user.id,
      configuredAt: Date.now(),
      ...(previous ? { lastStartedAt: previous.lastStartedAt ?? null } : {}),
    },
  };
}

module.exports = {
  eloEventPanel,
  eloCalendarPanel,
  updatePlanSelection,
  clearPlanCalendar,
  computeNextStartAt,
  eloEventModal,
  createPlanFromModal,
  parseBrasiliaDateTime,
};
