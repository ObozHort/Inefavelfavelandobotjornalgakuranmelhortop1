const { ActionRowBuilder, ButtonStyle, UserSelectMenuBuilder } = require('discord.js');
const { COLORS } = require('../config');
const { panel, btn } = require('./ui');

const shortLabel = (value) => String(value).slice(0, 80);

function setupEventPanel(organizerId) {
  return panel({
    title: '🏆 Criar evento competitivo',
    description:
      `Organizador: <@${organizerId}>\n` +
      'Escolha quantas pessoas serão premiadas. Depois, informe o prêmio e cadastre os participantes.',
    buttons: [
      btn({ id: `evento:setup:${organizerId}:1`, label: '1 vencedor', emoji: '🥇', style: ButtonStyle.Primary }),
      btn({ id: `evento:setup:${organizerId}:2`, label: '2 vencedores', emoji: '🏅', style: ButtonStyle.Primary }),
      btn({ id: `evento:setup:${organizerId}:3`, label: '3 vencedores', emoji: '🏆', style: ButtonStyle.Primary }),
    ],
  });
}

function eventPanel(event, participants, matches, tickets, image, manualCandidates = []) {
  const statusText = {
    collecting: 'Selecionando participantes',
    ready: 'Inscrições prontas',
    active: `Rodada ${event.round}`,
    playoff: `Desempate · rodada ${event.round}`,
    playoff_manual: 'Decisão manual dos vencedores',
    finished: 'Finalizado',
    cancelled: 'Cancelado',
  }[event.status];
  const lines = participants
    .slice(0, 12)
    .map((p, index) => {
      const roster = p.memberIds?.length ? p.memberIds.map((id) => `<@${id}>`).join(' + ') : `<@${p.userId}>`;
      return `${index + 1}. ${roster} **${p.nickname}** — **${p.points}** pts · ${p.wins ?? 0}W/${p.losses ?? 0}L`;
    })
    .join('\n');
  const blocks = [
    `**Placar${participants.length > 12 ? ' (12 primeiros)' : ''}**\n${lines || 'Ainda não há participantes.'}`,
  ];
  const buttons = [];
  const rows = [];

  if (event.status === 'collecting') {
    blocks.unshift(
      `Selecione os participantes no menu e confirme a lista. Cada nova seleção adiciona jogadores; selecionar alguém novamente remove essa pessoa. ` +
      `Seleção atual: **${event.draftCount ?? 0}** jogador(es).`,
    );
    rows.push(
      new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder()
          .setCustomId(`evento:roster:${event.id}`)
          .setPlaceholder('Selecione até 25 participantes')
          .setMinValues(1)
          .setMaxValues(25),
      ),
    );
    buttons.push(
      btn({
        id: `evento:confirm_roster:${event.id}`,
        label: 'Confirmar jogadores',
        emoji: '✅',
        style: ButtonStyle.Success,
        disabled: (event.draftCount ?? 0) < 2,
      }),
    );
  } else if (event.status === 'ready') {
    buttons.push(btn({ id: `evento:edit:${event.id}`, label: 'Editar participantes', emoji: '👥' }));
    buttons.push(
      btn({
        id: `evento:start:${event.id}`,
        label: 'Randomizar / configurar',
        emoji: '🎲',
        style: ButtonStyle.Success,
        disabled: participants.length < 2,
      }),
    );
  } else if (event.status === 'playoff_manual') {
    const remaining = event.playoffSlots ?? 0;
    const names = manualCandidates
      .map((id) => participants.find((player) => player.id === id))
      .filter(Boolean)
      .slice(0, 10)
      .map((player) => `• ${player.nickname}`)
      .join('\n');
    blocks.unshift(
      `**Decisão da staff**\n` +
        `As duas repescagens terminaram sem desempate. Escolha ${remaining} vencedor(es) entre os classificados abaixo. ` +
        `Em eventos de equipes, selecione um integrante por equipe.\n${names || 'Não há candidatos válidos.'}`,
    );
    if (remaining > 0) {
      rows.push(
        new ActionRowBuilder().addComponents(
          new UserSelectMenuBuilder()
            .setCustomId(`evento:manual_winners:${event.id}`)
            .setPlaceholder(`Selecione ${remaining} vencedor(es) entre os classificados`)
            .setMinValues(remaining)
            .setMaxValues(remaining),
        ),
      );
    }
  } else if (event.status === 'active' || event.status === 'playoff') {
    const pending = matches.find((match) => match.status === 'pending');
    if (pending) {
      const a = participants.find((p) => (p.id ?? p.userId) === pending.playerA);
      const b = participants.find((p) => (p.id ?? p.userId) === pending.playerB);
      blocks.unshift(
        `**${event.status === 'playoff' ? 'Desempate' : 'Partida atual'}**\n` +
          `${a?.memberIds?.map((id) => `<@${id}>`).join(' + ') ?? `<@${pending.playerA}>`} **${a?.nickname ?? 'Equipe A'}** vs ` +
          `${b?.memberIds?.map((id) => `<@${id}>`).join(' + ') ?? `<@${pending.playerB}>`} **${b?.nickname ?? 'Equipe B'}**`,
      );
      const matchControls = [
        btn({
          id: `evento:win:${event.id}:${pending.id}:a`,
          label: shortLabel(`${a?.nickname ?? 'Jogador A'} venceu`),
          emoji: '🏆',
          style: ButtonStyle.Success,
        }),
        btn({
          id: `evento:win:${event.id}:${pending.id}:b`,
          label: shortLabel(`${b?.nickname ?? 'Jogador B'} venceu`),
          emoji: '🏆',
          style: ButtonStyle.Success,
        }),
      ];
      if (event.status === 'active') {
        matchControls.push(
          btn({
            id: `evento:skip:${event.id}:${pending.id}`,
            label: 'Pular luta',
            emoji: '⏭️',
            style: ButtonStyle.Secondary,
          }),
          btn({
            id: `evento:randomize_round:${event.id}`,
            label: 'Sortear de novo',
            emoji: '🎲',
            style: ButtonStyle.Primary,
          }),
        );
      }
      matchControls.push(btn({
        id: `evento:schedule:${event.id}:0`,
        label: 'Ver ordem',
        emoji: '📋',
        style: ButtonStyle.Secondary,
      }));
      rows.push(new ActionRowBuilder().addComponents(...matchControls));
    } else if (event.status === 'active') {
      if (matches.some((match) => match.status === 'skipped')) {
        rows.push(new ActionRowBuilder().addComponents(
          btn({
            id: `evento:randomize_round:${event.id}`,
            label: 'Sortear lutas puladas',
            emoji: '🎲',
            style: ButtonStyle.Primary,
          }),
          btn({
            id: `evento:schedule:${event.id}:0`,
            label: 'Ver ordem',
            emoji: '📋',
            style: ButtonStyle.Secondary,
          }),
        ));
      }
      if (participants.some((participant) => participant.points >= event.maxPoints)) {
        buttons.push(
          btn({ id: `evento:finish:${event.id}`, label: 'Concluir evento', emoji: '🏁', style: ButtonStyle.Success }),
        );
      } else {
        buttons.push(
          btn({ id: `evento:next:${event.id}`, label: 'Sortear próxima rodada', emoji: '🎲', style: ButtonStyle.Primary }),
        );
      }
    } else {
      buttons.push(
        btn({ id: `evento:finish:${event.id}`, label: 'Concluir desempate', emoji: '🏁', style: ButtonStyle.Danger }),
      );
    }

  } else if (event.status === 'finished') {
    const winners = tickets
      .map((ticket) => {
        const participant = participants.find((p) =>
          p.userId === ticket.userId || p.memberIds?.includes(ticket.userId),
        );
        return `🏅 <@${ticket.userId}> **${participant?.nickname ?? 'Vencedor'}** · ${ticket.closedAt ? 'ticket fechado' : `<#${ticket.channelId}>`}`;
      })
      .join('\n');
    blocks.unshift(`**Premiação**\n${winners || 'Nenhum ticket de premiação foi criado.'}`);
  } else if (event.status === 'cancelled') {
    blocks.unshift('Este evento foi cancelado. Nenhuma premiação será enviada.');
  }

  if (!['finished', 'cancelled'].includes(event.status)) {
    buttons.push(btn({ id: `evento:cancel:${event.id}`, label: 'Cancelar evento', emoji: '🗑️', style: ButtonStyle.Danger }));
  }

  return panel({
    title: '🏆 Evento competitivo',
    color: event.status === 'finished' ? COLORS.success : COLORS.main,
    description:
      `**Organizador:** <@${event.organizerId}>\n` +
      `**Status:** ${statusText}\n` +
      `**Premiação:** ${event.prize}\n` +
      `**Modo:** ${event.mode === 'teams' ? `Equipes de ${event.teamSize}` : 'Solo'} · **Meta:** ${event.maxPoints} pontos\n` +
      `**Vagas premiadas:** ${event.winnersCount} · **${event.mode === 'teams' ? 'Equipes' : 'Participantes'}:** ${participants.length}`,
    blocks,
    buttons,
    rows,
    image,
  });
}

function eventSchedulePanel(event, participants, matches, requestedPage = 0) {
  const visibleMatches = matches.filter((match) => match.status !== 'rescheduled');
  const pageSize = event.mode === 'teams' ? 2 : 8;
  const pageCount = Math.max(1, Math.ceil(visibleMatches.length / pageSize));
  const page = Math.max(0, Math.min(Number(requestedPage) || 0, pageCount - 1));
  const start = page * pageSize;
  const currentMatch = visibleMatches.find((match) => match.status === 'pending');
  const participant = (id) => participants.find((entry) => entry.id === id);
  const playerName = (id) => participant(id)?.nickname ?? 'Participante';
  const blocks = [];
  visibleMatches.slice(start, start + pageSize).forEach((match, index) => {
    const number = start + index + 1;
    const status = match.status === 'done'
      ? `✅ Finalizada — venceu **${playerName(match.winnerId)}**`
      : match.status === 'bye'
        ? '🍀 Passagem livre'
        : match.status === 'skipped'
          ? '⏭️ Pulada para depois'
          : match.id === currentMatch?.id
            ? '➡️ Confronto atual'
            : '⌛ Na fila';
    blocks.push(`**${number}. ${status}**`);
    if (event.mode === 'teams') {
      const roster = (id) => {
        const team = participant(id);
        return (team?.members ?? [])
          .map((member) => `• ${String(member.nickname).slice(0, 64)}`)
          .join('\n') || `• ${playerName(id)}`;
      };
      blocks.push(`**Equipe A${match.playerB ? '' : ' · passagem livre'}**\n${roster(match.playerA)}`);
      if (match.playerB) blocks.push(`**Equipe B**\n${roster(match.playerB)}`);
    } else {
      const player = (id) => {
        const entry = participant(id);
        const mention = entry?.memberIds?.length
          ? entry.memberIds.map((memberId) => `<@${memberId}>`).join(' + ')
          : `<@${id}>`;
        return `${mention} **${playerName(id)}**`;
      };
      blocks.push(match.playerB
        ? `${player(match.playerA)} × ${player(match.playerB)}`
        : `${player(match.playerA)} — passagem livre`);
    }
  });
  const buttons = [];
  if (page > 0) {
    buttons.push(btn({
      id: `evento:schedule_page:${event.id}:${page - 1}`,
      label: 'Anterior',
      emoji: '◀️',
    }));
  }
  if (page + 1 < pageCount) {
    buttons.push(btn({
      id: `evento:schedule_page:${event.id}:${page + 1}`,
      label: 'Próxima',
      emoji: '▶️',
    }));
  }

  return panel({
    title: `📋 Ordem dos confrontos · rodada ${event.round}`,
    description: `Página ${page + 1} de ${pageCount}. Resultados concluídos são mantidos; o primeiro confronto pendente é o atual.`,
    blocks: blocks.length ? blocks : ['Não há confrontos nesta rodada.'],
    buttons,
  });
}

function eventStaffControlsPanel(event, selectedUserId) {
  const rows = [
    new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId(`evento:staff_select:${event.id}`)
        .setPlaceholder('Escolha um participante')
        .setMinValues(1)
        .setMaxValues(1),
    ),
    new ActionRowBuilder().addComponents(
      btn({ id: `evento:new_event:${event.id}`, label: 'Criar outro evento', emoji: '➕', style: ButtonStyle.Primary }),
    ),
  ];
  return panel({
    title: '🛠️ Controles administrativos do evento',
    description:
      `Evento: **${event.id}** · ${event.status}\n` +
      `${selectedUserId ? `Participante selecionado: <@${selectedUserId}>` : 'Selecione um participante para registrar uma Win ou Loss.'}\n` +
      'Uma Win adiciona 1 ponto e uma vitória; uma Loss remove 1 ponto (mínimo 0) e registra uma derrota.',
    buttons: selectedUserId
      ? [
          btn({ id: `evento:staff_result:${event.id}:${selectedUserId}:win`, label: 'Win', emoji: '🏆', style: ButtonStyle.Success }),
          btn({ id: `evento:staff_result:${event.id}:${selectedUserId}:loss`, label: 'Loss', emoji: '📉', style: ButtonStyle.Danger }),
          btn({ id: `evento:staff_settings:${event.id}`, label: 'Editar meta/prêmio', emoji: '⚙️' }),
          btn({ id: `evento:staff_add_panel:${event.id}`, label: 'Adicionar jogadores', emoji: '➕' }),
          btn({ id: `evento:cancel:${event.id}`, label: 'Cancelar evento', emoji: '🗑️', style: ButtonStyle.Danger }),
        ]
      : [
          btn({ id: `evento:staff_settings:${event.id}`, label: 'Editar meta/prêmio', emoji: '⚙️' }),
          btn({ id: `evento:staff_add_panel:${event.id}`, label: 'Adicionar jogadores', emoji: '➕' }),
          btn({ id: `evento:cancel:${event.id}`, label: 'Cancelar evento', emoji: '🗑️', style: ButtonStyle.Danger }),
        ],
    rows,
  });
}

function eventStaffAddPanel(event) {
  return panel({
    title: '➕ Adicionar participantes',
    description:
      event.mode === 'teams'
        ? 'Não é possível adicionar jogadores a um evento de equipes já iniciado. Cancele e crie outro evento para sortear as equipes novamente.'
        : 'Selecione os novos participantes. Eles entram na próxima rodada; apenas administradores podem usar este painel.',
    rows: event.mode === 'solo' && event.status === 'active'
      ? [
          new ActionRowBuilder().addComponents(
            new UserSelectMenuBuilder()
              .setCustomId(`evento:staff_add:${event.id}`)
              .setPlaceholder('Selecione até 25 participantes')
              .setMinValues(1)
              .setMaxValues(25),
          ),
        ]
      : [],
  });
}

module.exports = {
  setupEventPanel,
  eventPanel,
  eventSchedulePanel,
  eventStaffControlsPanel,
  eventStaffAddPanel,
};
