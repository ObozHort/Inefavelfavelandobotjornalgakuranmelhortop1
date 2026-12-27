// Telas da Glad: painel do canal, pedido, canal do vencedor e resumo para os jornalistas.
// customId: gl:<acao>[:<id>]
const { ButtonStyle } = require('discord.js');
const elo = require('../eloStore');
const store = require('../store');
const { COLORS } = require('../config');
const { panel, btn } = require('./ui');
const { rankOf, fmt, fmtDelta } = require('./ranks');

const RED = 0xed4245;
const GREY = 0x95a5a6;
const mention = (id) => `<@${id}>`;
const code = (v) => `\`${v}\``;
const gangName = (id) => store.labelOf(id) ?? 'Gangue';

// Painel fixo do canal Glad (enviado por /painel_glad).
function callPanel() {
  return panel({
    title: '⚔️ Glad',
    color: RED,
    description: 'Desafie outra gangue e dispute o ranking de Elo da Glad.',
    sections: [
      {
        text:
          '**Como funciona**\n' +
          '**1 · Chamar** — O líder ou vice define as regras, o tamanho das equipes, os rounds e o horário.\n' +
          '**2 · Jogar** — A outra gangue aceita; depois, os representantes confirmam o placar.\n' +
          '**3 · Publicar** — A vencedora envia o resumo para os jornalistas.',
        button: btn({ id: 'gl:call', label: 'Chamar Glad', emoji: '⚔️', style: ButtonStyle.Danger }),
      },
    ],
    footer: 'Vitórias e derrotas alteram o Elo da gangue no ranking Glad.',
  });
}

function formatLines(g) {
  return [
    `👥 **Pessoas:** ${g.size} contra ${g.size}`,
    `🔁 **Rounds:** ${g.rounds}`,
    `🕒 **Horário:** ${g.scheduled}`,
  ].join('\n');
}

const STATUS_TEXT = {
  expired: '⌛ Pedido expirado: ninguém aceitou a tempo.',
  cancelled: '🚫 Pedido cancelado.',
};

// Pedido no canal de pedidos. Muda conforme o status.
function requestPanel(glad) {
  const gang = store.getGang(glad.gangId);
  const rating = elo.getGangRating(glad.guildId, glad.gangId);
  const table = elo.getTable(glad.guildId, 'guild');
  const value = rating?.elo ?? elo.getConfig(glad.guildId).elo_inicial;
  const r = rankOf(table, value);
  const open = glad.status === 'open';

  const blocks = [
    `**Regras**\n${glad.rules}`,
    formatLines(glad),
  ];
  let footer;
  if (
    glad.status === 'playing' ||
    glad.status === 'played' ||
    glad.status === 'summarized' ||
    glad.status === 'claimed' ||
    glad.status === 'posted' ||
    glad.status === 'annulled'
  ) {
    footer = `✅ Aceita por **${gangName(glad.acceptedGang)}** (${mention(glad.acceptedBy)})`;
  } else if (STATUS_TEXT[glad.status]) {
    footer = STATUS_TEXT[glad.status];
  }
  if (footer) blocks.push(footer);

  return panel({
    title: `⚔️ Glad · ${gang?.name ?? 'Gangue'}`,
    description:
      `**${gang?.name ?? 'Gangue'}** chama uma Glad.\n` +
      `${r.emoji} **${r.name}** · ${code(`${fmt(value)} Elo`)} · chamada por ${mention(glad.requestedBy)}`,
    color: open ? RED : glad.status === 'playing' ? COLORS.success : GREY,
    blocks,
    image: gang?.photoUrl ?? undefined,
    buttons: open
      ? [
          btn({ id: `gl:accept:${glad.id}`, label: 'Aceitar', emoji: '✅', style: ButtonStyle.Success }),
          btn({ id: `gl:cancel:${glad.id}`, label: 'Cancelar pedido', emoji: '✖️', style: ButtonStyle.Secondary }),
        ]
      : [],
  });
}

// Primeira mensagem do canal da Glad: contexto combinado.
function matchInfoPanel(glad) {
  return panel({
    title: '⚔️ Combinado da Glad',
    color: RED,
    description: `**${gangName(glad.gangId)}** vs **${gangName(glad.acceptedGang)}**`,
    blocks: [`**Regras**\n${glad.rules}`, formatLines(glad)],
    footer: 'Conversem aqui. Quando terminar, cada representante clica em Reportar resultado no painel acima.',
  });
}

// Canal do vencedor: botão que abre o modal do resumo.
function winnerPanel(glad, match) {
  const aWon = match.winnerId === match.aId;
  const winGang = aWon ? match.aGang : match.bGang;
  const loseGang = aWon ? match.bGang : match.aGang;
  const score =
    match.scoreA != null && match.scoreB != null ? ` por ${code(aWon ? `${match.scoreA}x${match.scoreB}` : `${match.scoreB}x${match.scoreA}`)}` : '';
  const summarySent = ['summarized', 'claimed', 'posted'].includes(glad.status);
  const closed = Boolean(glad.summaryClosedAt) || glad.status === 'summary_closed';
  const claimed = glad.ticketClaimedBy
    ? `\nResponsável pelo atendimento: ${mention(glad.ticketClaimedBy)}.`
    : '';
  const description = closed
    ? `**${gangName(winGang)}** venceu **${gangName(loseGang)}**${score}.\nO ticket do resumo foi encerrado pela staff.`
    : summarySent
      ? `**${gangName(winGang)}** venceu **${gangName(loseGang)}**${score}.\nO resumo escrito já foi enviado aos jornalistas. A foto é opcional: use **Enviar foto** para anexá-la e encerrar o ticket; a staff também pode fechá-lo.`
      : `**${gangName(winGang)}** venceu **${gangName(loseGang)}**${score}.\nPreencha o resumo escrito para os jornalistas. Depois, a foto será opcional; a staff pode fechar o ticket quando precisar.`;
  const ticketDescription = `${description}${closed ? '' : claimed}`;
  return panel({
    title: '🏆 Vitória na Glad!',
    color: COLORS.success,
    description: ticketDescription,
    buttons: closed
      ? [btn({ id: `gl:delete:${glad.id}`, label: 'Apagar ticket', emoji: '🗑️', style: ButtonStyle.Danger })]
      : [
          btn({
            id: `gl:sum:${glad.id}`,
            label: summarySent ? 'Resumo enviado' : 'Enviar resumo',
            emoji: '📝',
            style: ButtonStyle.Success,
            disabled: summarySent,
          }),
          btn({
            id: `gl:photo:${glad.id}`,
            label: 'Enviar foto',
            emoji: '📷',
            disabled: !summarySent || Boolean(glad.sumImage) || Boolean(glad.photoRequestedAt),
          }),
          btn({ id: `gl:close:${glad.id}`, label: 'Fechar', emoji: '🔒', style: ButtonStyle.Secondary }),
          btn({
            id: `gl:ticket_claim:${glad.id}`,
            label: glad.ticketClaimedBy ? 'Ticket reivindicado' : 'Reivindicar ticket',
            emoji: '🙋',
            style: glad.ticketClaimedBy ? ButtonStyle.Secondary : ButtonStyle.Primary,
            disabled: Boolean(glad.ticketClaimedBy),
          }),
        ],
  });
}

// Resumo montado para os jornalistas.
function newsPanel(glad, match, { claimed = false, claimedBy = null, posted = false, postedBy = null } = {}) {
  const isClaimed = claimed || posted || glad.status === 'claimed' || glad.status === 'posted';
  const claimant = claimedBy ?? postedBy ?? glad.postedBy;
  const aWon = match.winnerId === match.aId;
  const [wg, lg] = aWon ? [match.aGang, match.bGang] : [match.bGang, match.aGang];
  const [wd, ld] = aWon ? [match.aDelta, match.bDelta] : [match.bDelta, match.aDelta];
  const score =
    match.scoreA != null && match.scoreB != null ? `${aWon ? match.scoreA : match.scoreB}x${aWon ? match.scoreB : match.scoreA}` : '—';
  const decided = match.decidedBy ? `\n-# Placar decidido pela staff (${mention(match.decidedBy)}).` : '';
  return panel({
    title: `📰 Glad · ${gangName(wg)} vs ${gangName(lg)}`,
    color: isClaimed ? GREY : COLORS.warning,
    description:
      `🏆 **Vencedora:** ${gangName(wg)} · placar ${code(score)}\n` +
      `📈 ${gangName(wg)} ${code(`${fmtDelta(wd ?? 0)} Elo`)} · ${gangName(lg)} ${code(`${fmtDelta(ld ?? 0)} Elo`)}` +
      decided,
    blocks: [
      `${formatLines(glad)}\n\n**Regras**\n${glad.rules}`,
      `**Observação**\n${glad.sumNotes}`,
      `**Farpa**\n${glad.sumTaunt}`,
      `**MVPs**\n${glad.sumMvps}`,
      `-# Resumo enviado por ${mention(glad.sumBy)} · ${isClaimed ? `✅ manchete resgatada por ${mention(claimant)}` : 'aguardando um jornalista resgatar'}`,
    ],
    image: glad.sumImage,
    buttons: isClaimed ? [] : [btn({ id: `gl:claim:${glad.id}`, label: 'Resgatar manchete', emoji: '📰', style: ButtonStyle.Success })],
  });
}

module.exports = { callPanel, requestPanel, matchInfoPanel, winnerPanel, newsPanel };
