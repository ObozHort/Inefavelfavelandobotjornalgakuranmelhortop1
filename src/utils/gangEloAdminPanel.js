const {
  ActionRowBuilder,
  ButtonStyle,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const gangStore = require('../store');
const elo = require('../eloStore');
const { btn, msg, panel } = require('./ui');
const { fmt } = require('./ranks');

const MODES = {
  glad: 'Glad',
  forced: 'Forced',
};
const FIELDS = {
  elo: 'Elo',
  wins: 'Vitórias (W)',
  losses: 'Derrotas (L)',
};
const PAGE_SIZE = 25;

function approvedGangs(guildId) {
  return gangStore.listApproved(guildId);
}

function gangRootPanel(guildId, mode = 'glad', gangId = null, page = 0, notice = null) {
  const gangs = approvedGangs(guildId);
  const maxPage = Math.max(0, Math.ceil(gangs.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(Math.max(0, page), maxPage);
  const selectedGang = gangs.find((gang) => gang.id === gangId) ?? null;
  const rating = selectedGang ? elo.getGangRatingForMode(guildId, gangId, mode) : null;
  const initialElo = Math.max(elo.getConfig(guildId).elo_inicial, elo.getConfig(guildId).piso);
  const modeMenu = new StringSelectMenuBuilder()
    .setCustomId('cfg:gangmode')
    .setPlaceholder(`Modo: ${MODES[mode]}`)
    .addOptions(
      { label: 'Glad', value: 'glad', default: mode === 'glad' },
      { label: 'Forced', value: 'forced', default: mode === 'forced' },
    );
  const gangMenu = new StringSelectMenuBuilder()
    .setCustomId('cfg:gangselect')
    .setPlaceholder(selectedGang ? `Gangue: ${selectedGang.name}`.slice(0, 100) : 'Selecione a gangue')
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      gangs.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((gang) => ({
        label: gang.name.slice(0, 100),
        value: gang.id,
        default: gang.id === gangId,
      })),
    );

  return msg(panel({
    title: '⚙️ Configuração de Elo · Gangues',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      'Escolha o ranking **Glad** ou **Forced**, selecione uma gangue e ajuste Elo, vitórias e derrotas. O reset afeta os dois rankings.',
    fields: [
      { name: 'Modo', value: MODES[mode] },
      { name: 'Gangue', value: selectedGang?.name ?? 'Ainda não selecionada' },
      ...(selectedGang ? [{
        name: `Registro atual · ${MODES[mode]}`,
        value: `Elo: **${fmt(rating?.elo ?? initialElo)}** · W: **${rating?.wins ?? 0}** · L: **${rating?.losses ?? 0}**`,
      }] : []),
    ],
    buttons: [
      btn({ id: 'cfg:gangfield:elo', label: 'Elo', emoji: '🏆', style: ButtonStyle.Primary, disabled: !selectedGang }),
      btn({ id: 'cfg:gangfield:wins', label: 'Vitórias (W)', emoji: '✅', style: ButtonStyle.Success, disabled: !selectedGang }),
      btn({ id: 'cfg:gangfield:losses', label: 'Derrotas (L)', emoji: '❌', style: ButtonStyle.Danger, disabled: !selectedGang }),
      btn({ id: 'cfg:gangreset', label: 'Resetar gangue', emoji: '♻️', style: ButtonStyle.Danger, disabled: !selectedGang }),
    ],
    ...(gangs.length > PAGE_SIZE ? {
      footer: `Página ${currentPage + 1}/${maxPage + 1}`,
    } : {}),
    rows: [
      ...(gangs.length ? [new ActionRowBuilder().addComponents(gangMenu)] : []),
      new ActionRowBuilder().addComponents(modeMenu),
      ...(gangs.length > PAGE_SIZE ? [
        new ActionRowBuilder().addComponents(
          btn({ id: `cfg:gangpage:${Math.max(0, currentPage - 1)}`, label: 'Página anterior', disabled: currentPage === 0 }),
          btn({ id: `cfg:gangpage:${Math.min(maxPage, currentPage + 1)}`, label: 'Próxima página', disabled: currentPage === maxPage }),
        ),
      ] : []),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function gangFieldPanel(guildId, mode, gangId, field, notice = null) {
  if (!FIELDS[field]) throw new Error(`UNKNOWN_GANG_ELO_FIELD:${field}`);
  const gang = gangStore.getGang(gangId);
  const rating = elo.getGangRatingForMode(guildId, gangId, mode);
  const initialElo = Math.max(elo.getConfig(guildId).elo_inicial, elo.getConfig(guildId).piso);
  const value = rating?.[field] ?? (field === 'elo' ? initialElo : 0);
  return msg(panel({
    title: `⚙️ Alterar ${FIELDS[field]} · ${gang?.name ?? 'Gangue'}`,
    description: `${notice ? `${notice}\n\n` : ''}Modo: **${MODES[mode]}**. Escolha editar, adicionar ou remover o valor.`,
    fields: [{ name: `${FIELDS[field]} atual`, value: field === 'elo' ? fmt(value) : String(value) }],
    buttons: [
      btn({ id: `cfg:gangoperation:${field}:set`, label: 'Editar', emoji: '✏️', style: ButtonStyle.Primary }),
      btn({ id: `cfg:gangoperation:${field}:add`, label: 'Adicionar', emoji: '➕', style: ButtonStyle.Success }),
      btn({ id: `cfg:gangoperation:${field}:remove`, label: 'Remover', emoji: '➖', style: ButtonStyle.Danger }),
      btn({ id: 'cfg:gangback', label: 'Voltar', emoji: '◀️' }),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function gangOperationModal(field, operation) {
  const description = operation === 'set'
    ? `Novo valor de ${FIELDS[field]}`
    : `${operation === 'add' ? 'Quantidade a adicionar em' : 'Quantidade a remover de'} ${FIELDS[field]}`;
  return new ModalBuilder()
    .setCustomId(`cfg:gangmodal:${field}:${operation}`)
    .setTitle(description.slice(0, 45))
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('amount')
          .setLabel(description)
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMinLength(1)
          .setMaxLength(8),
      ),
    );
}

function gangResetPanel(guildId, gangId, notice = null, complete = false) {
  const gang = gangStore.getGang(gangId);
  return msg(panel({
    title: `♻️ Resetar gangue · ${gang?.name ?? 'Gangue'}`,
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      'Esta ação restaura o Elo inicial e zera W/L dos rankings **Glad e Forced**. O histórico de partidas será preservado.',
    buttons: complete
      ? [btn({ id: 'cfg:gangback', label: 'Voltar', emoji: '◀️' })]
      : [
          btn({ id: 'cfg:gangresetconfirm', label: 'Confirmar reset', emoji: '♻️', style: ButtonStyle.Danger }),
          btn({ id: 'cfg:gangback', label: 'Cancelar', emoji: '✖️' }),
        ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

module.exports = {
  FIELDS,
  MODES,
  PAGE_SIZE,
  approvedGangs,
  gangRootPanel,
  gangFieldPanel,
  gangOperationModal,
  gangResetPanel,
};
