const {
  ActionRowBuilder,
  ButtonStyle,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} = require('discord.js');
const elo = require('../eloStore');
const { panel, btn, msg } = require('./ui');
const { fmt } = require('./ranks');

const FIELD_LABEL = { elo: 'Elo', wins: 'Vitórias (W)', losses: 'Derrotas (L)' };
const MODE_LABEL = { solo: '1v1', duo: '2v2' };

function rootPanel(guildId, mode = 'solo', targetId = null, notice = null) {
  const cfg = elo.getConfig(guildId);
  mode = mode === 'duo' ? 'duo' : 'solo';
  const target = targetId ? elo.getPlayer(guildId, targetId, mode) : null;
  const modeSelect = new StringSelectMenuBuilder()
    .setCustomId('cfg:rootmode')
    .setPlaceholder(`Modo: ${MODE_LABEL[mode]}`)
    .addOptions(
      { label: '1v1', value: 'solo', default: mode === 'solo' },
      { label: '2v2', value: 'duo', default: mode === 'duo' },
    );
  const userSelect = new UserSelectMenuBuilder()
    .setCustomId('cfg:rootuser')
    .setPlaceholder('Selecione o jogador')
    .setMinValues(1)
    .setMaxValues(1);
  return msg(panel({
    title: '⚙️ Configuração de Elo',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      'Selecione o modo e o jogador; depois escolha qual registro deseja alterar.',
    fields: [
      { name: 'Elo inicial', value: fmt(Math.max(cfg.elo_inicial, cfg.piso)) },
      { name: 'Piso', value: fmt(cfg.piso) },
      { name: 'Modo', value: MODE_LABEL[mode] },
      { name: 'Jogador', value: targetId ? `<@${targetId}>` : 'Ainda não selecionado' },
      ...(target ? [{
        name: 'Registro atual',
        value: `Elo: **${fmt(target.elo)}** · W: **${target.wins}** · L: **${target.losses}**`,
      }] : []),
    ],
    rows: [
      new ActionRowBuilder().addComponents(modeSelect),
      new ActionRowBuilder().addComponents(userSelect),
    ],
    buttons: [
      btn({ id: 'cfg:field:elo', label: 'Elo', emoji: '🏆', style: ButtonStyle.Primary, disabled: !targetId }),
      btn({ id: 'cfg:field:wins', label: 'Vitórias (W)', emoji: '✅', style: ButtonStyle.Success, disabled: !targetId }),
      btn({ id: 'cfg:field:losses', label: 'Derrotas (L)', emoji: '❌', style: ButtonStyle.Danger, disabled: !targetId }),
      btn({ id: 'cfg:reset', label: 'Resetar jogador', emoji: '♻️', style: ButtonStyle.Danger, disabled: !targetId }),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function fieldPanel(guildId, guild, field, mode = 'solo', targetId = null, notice = null) {
  if (!FIELD_LABEL[field]) throw new Error(`UNKNOWN_ELO_FIELD:${field}`);
  mode = mode === 'duo' ? 'duo' : 'solo';
  const target = targetId ? elo.getPlayer(guildId, targetId, mode) : null;
  const fields = [
    { name: 'Modo', value: MODE_LABEL[mode] },
    { name: 'Jogador', value: `<@${targetId}>` },
  ];
  fields.push({
    name: field === 'elo' ? 'Elo atual' : `${FIELD_LABEL[field]} atuais`,
    value: field === 'elo' ? fmt(target?.elo ?? elo.getConfig(guildId).piso) : String(target?.[field] ?? 0),
  });

  return msg(panel({
    title: `⚙️ Alterar ${FIELD_LABEL[field]}`,
    description: `${notice ? `${notice}\n\n` : ''}Escolha editar, adicionar ou remover o valor deste jogador.`,
    fields,
    buttons: [
        btn({ id: `cfg:operation:${field}:set`, label: 'Editar', emoji: '✏️', style: ButtonStyle.Primary }),
        btn({ id: `cfg:operation:${field}:add`, label: 'Adicionar', emoji: '➕', style: ButtonStyle.Success }),
        btn({ id: `cfg:operation:${field}:remove`, label: 'Remover', emoji: '➖', style: ButtonStyle.Danger }),
        btn({ id: 'cfg:back', label: 'Voltar', emoji: '◀️' }),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function operationModal(field, operation) {
  const label = operation === 'set'
    ? `Novo valor de ${FIELD_LABEL[field]}`
    : operation === 'add'
      ? `Quantidade a adicionar em ${FIELD_LABEL[field]}`
      : `Quantidade a remover de ${FIELD_LABEL[field]}`;
  return new ModalBuilder()
    .setCustomId(`cfg:modal:${field}:${operation}`)
    .setTitle(label.slice(0, 45))
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('amount')
          .setLabel(label)
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMinLength(1)
          .setMaxLength(8),
      ),
    );
}

function resetPanel(guildId, targetId, notice = null, complete = false) {
  const active = elo.openMatchesOf(guildId, targetId, null).length;
  const queued = elo.isQueued(guildId, targetId);
  return msg(panel({
    title: '♻️ Resetar jogador',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Esta ação zera o Elo, W, L, sequência e pico de <@${targetId}> nos modos 1v1 e 2v2. O histórico de partidas será preservado.`,
    fields: [{
      name: 'Jogador',
      value: `<@${targetId}>`,
    }],
    buttons: complete
      ? [btn({ id: 'cfg:back', label: 'Voltar', emoji: '◀️' })]
      : [
        btn({
          id: 'cfg:resetconfirm',
          label: 'Confirmar reset',
          emoji: '♻️',
          style: ButtonStyle.Danger,
          disabled: active > 0 || queued,
        }),
        btn({ id: 'cfg:back', label: 'Cancelar', emoji: '✖️' }),
      ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

module.exports = { FIELD_LABEL, MODE_LABEL, rootPanel, fieldPanel, operationModal, resetPanel, msg };
