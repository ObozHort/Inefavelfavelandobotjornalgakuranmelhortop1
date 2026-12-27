// Tela da partida 1v1 (uma unica mensagem no canal da partida, editada a cada fase).
const { ActionRowBuilder, ButtonStyle, UserSelectMenuBuilder } = require('discord.js');
const elo = require('../eloStore');
const store = require('../store');
const { COLORS } = require('../config');
const { panel, btn } = require('./ui');
const { rankOf, fmtDelta, fmt, modeInfo, isWar } = require('./ranks');

const mention = (id) => `<@${id}>`;
const code = (v) => `\`${v}\``;
const at = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const GREY = 0x95a5a6;

const PHASE_LABEL = {
  invited: 'aguardando aceite da partida',
  ready: 'aguardando presença',
  roster: 'aguardando a lista de jogadores',
  playing: 'em andamento',
  reporting: 'aguardando o placar do adversário',
  dispute: 'em disputa (clipes)',
  staff: 'aguardando o Rank Manager',
  done: 'encerrada',
  annulled: 'anulada',
};

// "7s" / "1m 05s" / "1h 02m"
function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

function sideLine(match, side) {
  const id = side === 'a' ? match.aId : match.bId;
  const before = side === 'a' ? match.aBefore : match.bBefore;
  if (isWar(match.mode)) {
    const gangId = side === 'a' ? match.aGang : match.bGang;
    const gang = store.getGang(gangId);
    const rating = elo.getGangRating(match.guildId, gangId);
    const value = before ?? rating?.elo ?? 0;
    const r = rankOf(elo.getTable(match.guildId, match.mode), value);
    const list = elo.roster(match.id)[side];
    const head = `**${gang?.name ?? 'Guilda'}** — ${r.emoji} ${r.name} · ${code(`${fmt(value)} Elo`)}\n🎖️ Representante: ${mention(id)}`;
    return list.length ? `${head}\n👥 ${list.map(mention).join(' ')}` : head;
  }
  const team = match.mode !== 'solo';
  const p = elo.getPlayer(match.guildId, id, match.mode);
  const value = before ?? p?.elo ?? 0;
  const r = rankOf(elo.getTable(match.guildId, match.mode), value);
  const head = `${mention(id)}${team ? ' (representante)' : ''} — ${r.emoji} ${r.name} · ${code(`${fmt(value)} Elo`)}`;
  if (!team) return head;
  const list = elo.roster(match.id)[side];
  return list.length ? `${head}\n👥 ${list.map(mention).join(' ')}` : head;
}

const staffBtn = (id, label, emoji, style = ButtonStyle.Secondary) => btn({ id, label, emoji, style });

function statusBlock(match) {
  const { aId, bId } = match;
  const deadline = match.deadlineAt ? at(match.deadlineAt) : '';

  switch (match.phase) {
    case 'ready':
      return [
        `⏳ **Confirmem presença** até ${deadline}. Quem não confirmar a tempo anula a partida.`,
        `${match.aReady ? '✅' : '⏳'} ${mention(aId)}`,
        `${match.bReady ? '✅' : '⏳'} ${mention(bId)}`,
      ].join('\n');

    case 'invited': {
      const accepted = [
        `${match.aInviteAccepted ? '✅' : '⏳'} ${mention(aId)} ${match.aInviteAccepted ? 'aceitou' : 'aguardando resposta'}`,
        `${match.bInviteAccepted ? '✅' : '⏳'} ${mention(bId)} ${match.bInviteAccepted ? 'aceitou' : 'aguardando resposta'}`,
      ];
      return [
        '📨 **Convite para jogar enviado no privado.** Cada pessoa precisa aceitar; se alguém recusar, o outro volta para a fila. O convite não expira automaticamente.',
        '⚠️ Recusar o convite desconta metade do Elo que você perderia numa derrota neste modo. Se não responder, a partida continua aberta sem penalidade.',
        ...accepted,
      ].join('\n');
    }

    case 'roster': {
      const r = elo.roster(match.id);
      const size = modeInfo(match.mode).size;
      const war = isWar(match.mode);
      const line = (rep, ids) =>
        `${ids.length ? '✅' : '⏳'} ${mention(rep)} — ${ids.length ? ids.map(mention).join(' ') : `ainda não informou os ${size} jogadores`}`;
      return [
        `📋 **Representantes, informem os ${size} jogadores** ${war ? 'da sua guilda (só membros)' : 'do seu time'} no menu abaixo até ${deadline}. ` +
          'Quando os dois informarem, a partida é liberada e as listas ficam travadas. Quem não informar a tempo anula a partida.',
        line(aId, r.a),
        line(bId, r.b),
      ].join('\n');
    }

    case 'playing':
      return (
        (match.mode === 'solo'
          ? '⚔️ **Partida liberada.** Combinem e joguem. Quando terminar, cada um clica em **Reportar resultado** com o placar.\n'
          : '⚔️ **Partida liberada.** Joguem no Roblox. Quando terminar, cada **representante** clica em **Reportar resultado** com o placar.\n') +
        'A partida não será encerrada por falta de reporte.'
      );

    case 'reporting': {
      const reported = match.aRepSelf != null ? aId : bId;
      return `📝 ${mention(reported)} já reportou o placar. ${mention(reported === aId ? bId : aId)} precisa reportar também para confirmar o resultado. A partida continuará aberta e haverá lembretes a cada 5 minutos.`;
    }

    case 'dispute':
    case 'staff': {
      const clip = (url, id) => (url ? `🎬 ${mention(id)}: ${url}` : `⏳ ${mention(id)}: ainda não enviou o clipe`);
      const head =
        match.phase === 'dispute'
          ? `⚠️ **Os placares divergem.** Cada jogador envia o **clipe da partida completa** até ${deadline}; a staff confere e decide. Sem nenhum clipe, a partida é anulada.`
          : '🕵️ **Prazo dos clipes encerrado.** Aguardando a decisão da staff.';
      return [
        head,
        '',
        `${mention(aId)} reportou ${code(`${match.aRepSelf}x${match.aRepOpp}`)}`,
        `${mention(bId)} reportou ${code(`${match.bRepSelf}x${match.bRepOpp}`)}`,
        '',
        clip(match.aClip, aId),
        clip(match.bClip, bId),
      ].join('\n');
    }

    case 'done': {
      const win = match.winnerId;
      const lose = win === aId ? bId : aId;
      const score =
        match.scoreA != null && match.scoreB != null
          ? ` por ${code(win === aId ? `${match.scoreA}x${match.scoreB}` : `${match.scoreB}x${match.scoreA}`)}`
          : '';
      const how = match.decidedBy
        ? ` (decisão da staff: ${mention(match.decidedBy)})`
        : match.awardedReporterId
          ? ` (vitória atribuída pelo reporte de ${mention(match.awardedReporterId)} após 5 minutos sem resposta)`
          : '';
      const table = elo.getTable(match.guildId, match.mode);
      if (isWar(match.mode)) {
        const aWon = win === aId;
        const [wg, lg] = aWon ? [match.aGang, match.bGang] : [match.bGang, match.aGang];
        const gl = (gangId, before, d) => {
          const after = (before ?? 0) + (d ?? 0);
          const rating = elo.getGangRating(match.guildId, gangId);
          return `**${store.labelOf(gangId) ?? 'Guilda'}**: ${code(`${fmtDelta(d ?? 0)} Elo`)} → ${code(fmt(after))} (${rankOf(table, after).emoji} ${rankOf(table, after).name}) · **Vitórias totais: ${rating?.wins ?? 0} · Derrotas totais: ${rating?.losses ?? 0}**`;
        };
        return [
          `🏆 **${store.labelOf(wg) ?? 'Guilda'} venceu ${store.labelOf(lg) ?? 'Guilda'}**${score}${how}`,
          '',
          gl(wg, aWon ? match.aBefore : match.bBefore, aWon ? match.aDelta : match.bDelta),
          gl(lg, aWon ? match.bBefore : match.aBefore, aWon ? match.bDelta : match.aDelta),
          '',
          '-# Canal arquivado: staff e Rank Manager continuam vendo, como registro.',
        ].join('\n');
      }
      if (match.mode !== 'solo') {
        const rows = elo.roster(match.id).rows;
        const winSide = win === aId ? 'a' : 'b';
        const block = (title, side) => [
          title,
          ...rows
            .filter((r) => r.side === side)
            .map((r) => {
              const after = (r.before ?? 0) + (r.delta ?? 0);
            const player = elo.getPlayer(match.guildId, r.userId, match.mode);
              return `${mention(r.userId)}: ${code(`${fmtDelta(r.delta ?? 0)} Elo`)} → ${code(fmt(after))} (${rankOf(table, after).emoji} ${rankOf(table, after).name}) · **Vitórias totais: ${player?.wins ?? 0} · Derrotas totais: ${player?.losses ?? 0}**`;
            }),
        ];
        return [
          `🏆 **O time de ${mention(win)} venceu o time de ${mention(lose)}**${score}${how}`,
          '',
          ...block('**Vencedores**', winSide),
          '',
          ...block('**Perdedores**', winSide === 'a' ? 'b' : 'a'),
          '',
          '-# Canal arquivado: staff e Rank Manager continuam vendo, como registro.',
        ].join('\n');
      }
      const delta = (id) => {
        const mine = id === aId;
        const d = mine ? match.aDelta : match.bDelta;
        const before = mine ? match.aBefore : match.bBefore;
        const after = (before ?? 0) + (d ?? 0);
        const player = elo.getPlayer(match.guildId, id, match.mode);
        return `${mention(id)}: ${code(`${fmtDelta(d ?? 0)} Elo`)} → ${code(fmt(after))} (${rankOf(table, after).emoji} ${rankOf(table, after).name}) · **Vitórias totais: ${player?.wins ?? 0} · Derrotas totais: ${player?.losses ?? 0}**`;
      };
      return [
        `🏆 **${mention(win)} venceu ${mention(lose)}**${score}${how}`,
        '',
        delta(win),
        delta(lose),
        '',
        '-# Canal arquivado: staff e Rank Manager continuam vendo, como registro.',
      ].join('\n');
    }

    case 'annulled':
      return `🚫 **Partida anulada** — ${match.annulReason ?? 'sem motivo informado'}.\nO Elo não mudou.\n-# Canal arquivado: staff e Rank Manager continuam vendo, como registro.`;

    default:
      return '';
  }
}

const COLOR = {
  invited: COLORS.warning,
  ready: COLORS.warning,
  playing: 0x5865f2,
  reporting: 0x5865f2,
  dispute: COLORS.error,
  staff: COLORS.error,
  done: COLORS.success,
  annulled: GREY,
};

// names: { a, b } nomes para os botoes da staff
function matchPanel(match, names = {}, { allowDelete = false } = {}) {
  const id = match.id;
  const open = match.status === 'open';
  const buttons = [];
  const rows = [];
  const mode = modeInfo(match.mode);

  if (open) {
    rows.push(
      new ActionRowBuilder().addComponents(
        btn({
          id: `pm:claim_ticket:${id}`,
          label: match.ticketClaimedBy ? 'Ticket reivindicado' : 'Reivindicar ticket',
          emoji: '🙋',
          style: match.ticketClaimedBy ? ButtonStyle.Secondary : ButtonStyle.Success,
          disabled: Boolean(match.ticketClaimedBy),
        }),
      ),
    );
    if (match.phase === 'invited') {
      const refusalA = elo.matchRefusalStatus(match.guildId, match.aId, match.mode);
      const refusalB = elo.matchRefusalStatus(match.guildId, match.bId, match.mode);
      buttons.push(
        btn({ id: `pm:inviteAccept:${id}`, label: 'Aceitar partida', emoji: '✅', style: ButtonStyle.Success }),
        btn({ id: `pm:inviteDecline:${id}`, label: 'Recusar (-50% Elo)', emoji: '✖️', style: ButtonStyle.Danger, disabled: refusalA.blocked && refusalB.blocked }),
      );
    }
    if (match.phase === 'roster') {
      rows.push(
        new ActionRowBuilder().addComponents(
          new UserSelectMenuBuilder()
            .setCustomId(`pm:roster:${id}`)
            .setPlaceholder(`Representante: selecione os ${mode.size} jogadores do seu time`)
            .setMinValues(mode.size)
            .setMaxValues(mode.size),
        ),
      );
    }
    if (match.phase === 'ready') {
      buttons.push(btn({ id: `pm:ready:${id}`, label: 'Confirmar presença', emoji: '✅', style: ButtonStyle.Success }));
    }
    if (match.phase === 'playing' || match.phase === 'reporting') {
      buttons.push(btn({ id: `pm:rep:${id}`, label: 'Reportar resultado', emoji: '📝', style: ButtonStyle.Primary }));
    }
    if (match.phase === 'dispute') {
      buttons.push(btn({ id: `pm:clip:${id}`, label: 'Enviar clipe', emoji: '🎬', style: ButtonStyle.Primary }));
    }
    if (match.phase === 'dispute' || match.phase === 'staff') {
      buttons.push(
        staffBtn(`pm:win:${id}:a`, `Vitória de ${(names.a ?? 'Jogador 1').slice(0, 30)}`, '🏆', ButtonStyle.Success),
        staffBtn(`pm:win:${id}:b`, `Vitória de ${(names.b ?? 'Jogador 2').slice(0, 30)}`, '🏆', ButtonStyle.Success),
      );
    }
    buttons.push(staffBtn(`pm:annul:${id}`, 'Anular (staff)', '🚫', ButtonStyle.Danger));
  } else if (allowDelete) {
    buttons.push(staffBtn(`pm:deleteTicket:${id}`, 'Apagar ticket', '🗑️', ButtonStyle.Danger));
  }

  return panel({
    title: `${mode.emoji} Partida ${mode.label}`,
    description:
      `${sideLine(match, 'a')}\n**vs**\n${sideLine(match, 'b')}\n-# Partida ${code(id)} · ${PHASE_LABEL[match.phase] ?? match.phase}` +
      (match.ticketClaimedBy ? `\n🙋 Atendimento: ${mention(match.ticketClaimedBy)}` : ''),
    color: COLOR[match.phase] ?? COLORS.main,
    blocks: [statusBlock(match)],
    footer: open && match.phase !== 'done' ? 'Os botões de staff só funcionam para a staff.' : undefined,
    buttons,
    rows,
  });
}

function staffDecisionPanel(match) {
  const rostersComplete =
    match.mode === 'solo' ||
    isWar(match.mode) ||
    (elo.roster(match.id).a.length === modeInfo(match.mode).size &&
      elo.roster(match.id).b.length === modeInfo(match.mode).size);
  const canChooseWinner = rostersComplete;
  const buttons = [];
  if (canChooseWinner) {
    buttons.push(
      staffBtn(`pm:decidewin:${match.id}:a`, 'Vitória lado A', '🏆', ButtonStyle.Success),
      staffBtn(`pm:decidewin:${match.id}:b`, 'Vitória lado B', '🏆', ButtonStyle.Success),
    );
  }
  buttons.push(
    staffBtn(`pm:decideannul:${match.id}`, 'Anular partida', '🚫', ButtonStyle.Danger),
    staffBtn(`pm:rematch:${match.id}`, 'Refazer partida', '🔁', ButtonStyle.Primary),
    staffBtn(`pm:canceldecision:${match.id}`, 'Cancelar', '✖️'),
  );
  return panel({
    title: 'Decisão da staff',
    description:
      `${sideLine(match, 'a')}\n**vs**\n${sideLine(match, 'b')}\n\n` +
      (canChooseWinner
        ? 'Escolha o vencedor, anule a partida ou refaça-a com os mesmos participantes.'
        : 'Ainda não há escalações completas para atribuir uma vitória. Você pode anular ou refazer a partida.'),
    color: COLORS.warning,
    buttons,
  });
}

// aviso curto no privado quando a partida foi encontrada
function foundPanel(match, guildId, opponentId, recipientId) {
  const myAccepted = recipientId === match.aId ? match.aInviteAccepted : match.bInviteAccepted;
  const opponentAccepted = recipientId === match.aId ? match.bInviteAccepted : match.aInviteAccepted;
  const refusal = elo.matchRefusalStatus(match.guildId, recipientId, match.mode);
  const invited = match.phase === 'invited';
  return panel({
    title: `${modeInfo(match.mode).emoji} Partida ${modeInfo(match.mode).label} encontrada!`,
    description:
      invited
        ? `${match.mode === 'solo' ? 'Seu adversário' : 'O representante adversário'} é ${mention(opponentId)}. ${
            myAccepted
              ? 'Você aceitou. Aguardando a resposta da outra pessoa.'
              : opponentAccepted
                ? 'A outra pessoa já aceitou. Aceite para liberar a partida ou recuse para voltar à fila.'
                : 'Escolha se aceita jogar esta partida ou se prefere recusar para voltar à fila.'
          }\n\n⚠️ Recusar desconta metade do Elo que você perderia numa derrota; se não responder, a partida continua aberta sem penalidade.`
        : `Todos aceitaram. Abra o canal da partida pelo botão abaixo e confirme presença para começar.`,
    color: invited ? COLORS.warning : COLORS.success,
    buttons: invited
      ? [
          btn({ id: `pm:inviteAccept:${match.id}`, label: myAccepted ? 'Aceito' : 'Aceitar partida', emoji: '✅', style: ButtonStyle.Success, disabled: myAccepted }),
          btn({ id: `pm:inviteDecline:${match.id}`, label: refusal.blocked ? 'Recusas esgotadas hoje' : `Recusar (-50% Elo) · ${refusal.remaining}/3`, emoji: '✖️', style: ButtonStyle.Danger, disabled: myAccepted || refusal.blocked }),
        ]
      : [btn({ label: 'Abrir a partida', emoji: '🥊', url: `https://discord.com/channels/${guildId}/${match.channelId}` })],
  });
}

function inviteResultPanel(title, description, color = COLORS.warning) {
  return panel({ title, description, color });
}

function inviteDmOutcomePanel(match, opponentId, outcome, penalty = 0) {
  if (outcome === 'declined') {
    return inviteResultPanel('❌ Partida recusada', `Você recusou a partida contra ${mention(opponentId)} e perdeu ${fmt(penalty)} Elo (metade da perda de uma derrota). O outro jogador voltou para a fila.`);
  }
  if (outcome === 'opponent_declined') {
    return inviteResultPanel('❌ Partida recusada', `${mention(opponentId)} recusou a partida. Você voltou para a fila; quem recusou perdeu metade do Elo de uma derrota.`);
  }
  if (outcome === 'expired') {
    return inviteResultPanel('⌛ Convite expirado', 'A partida foi cancelada porque o convite não foi respondido a tempo. Entre na fila novamente para buscar outra.');
  }
  return foundPanel(match, match.guildId, opponentId, match.aId === opponentId ? match.bId : match.aId);
}

// resultado enviado por privado (o canal some para os jogadores ao arquivar)
function resultDmPanel(match) {
  return panel({
    title: match.status === 'annulled' ? '🚫 Partida anulada' : '🏆 Partida encerrada',
    description: statusBlock(match).replace(/\n-# Canal arquivado.*$/s, ''),
    color: match.status === 'annulled' ? GREY : COLORS.success,
  });
}

module.exports = {
  matchPanel,
  staffDecisionPanel,
  foundPanel,
  inviteResultPanel,
  inviteDmOutcomePanel,
  resultDmPanel,
  duration,
  PHASE_LABEL,
};
