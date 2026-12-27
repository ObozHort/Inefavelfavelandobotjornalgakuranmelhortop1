const {
  ActionRowBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const eventStore = require('../eventStore');
const { canManageEvent, canConfigureEloEvent, isAdmin } = require('../utils/permissions');
const { errorEmbed, successEmbed, baseEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');
const { archiveChannel, slug } = require('../utils/archive');
const eventService = require('../utils/eventService');
const { canDeleteTicket, canWorkTickets } = require('../utils/ticketPermissions');
const db = require('../db');
const {
  eloEventPanel,
  eloCalendarPanel,
  createPlanFromModal,
  updatePlanSelection,
  clearPlanCalendar,
  computeNextStartAt,
} = require('../utils/eloEventPanel');
const { getPlan, savePlan, addInterval } = require('../utils/eloDouble');
const {
  eventStaffControlsPanel,
  eventStaffAddPanel,
  eventSchedulePanel,
  setupEventPanel,
} = require('../utils/eventPanels');

const ephemeral = { flags: MessageFlags.Ephemeral };
const noMentions = { parse: [] };
const fail = (interaction, message) => interaction.reply({ embeds: [errorEmbed(message)], ...ephemeral });
const roleIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];

async function finalizeAndNotify(interaction, event, finalize = eventService.finalizeEvent) {
  const result = await finalize(interaction.guild, event);
  if (result.error) {
    const failedWinners = result.failures?.length
      ? `\n**Vencedores sem ticket:** ${result.failures.map((id) => `<@${id}>`).join(', ')}.\nConfira os logs do bot para o motivo de cada falha.`
      : '';
    await interaction.followUp({
      embeds: [errorEmbed(`${result.error}${failedWinners}`)],
      allowedMentions: noMentions,
      ...ephemeral,
    });
  } else if (result.manualDecisionRequired) {
    await interaction.followUp({
      embeds: [successEmbed('As duas repescagens terminaram empatadas. A staff deve selecionar manualmente os vencedores no painel.')],
      ...ephemeral,
    });
  } else if (result.dmFailures?.length || result.announcementFailure) {
    await interaction.followUp({
      embeds: [
        errorEmbed(
          [
            result.dmFailures?.length
              ? `Não consegui enviar DM para: ${result.dmFailures.map((id) => `<@${id}>`).join(', ')}.`
              : '',
            result.announcementFailure ?? '',
            'Os tickets de premiação foram criados; confira as permissões e os canais configurados.',
          ].filter(Boolean).join('\n'),
        ),
      ],
      allowedMentions: noMentions,
      ...ephemeral,
    });
  } else if (result.winners) {
    await interaction.followUp({
      embeds: [successEmbed(`Evento finalizado. Ticket(s) de premiação criado(s) para ${result.winners.length} vencedor(es).`)],
      ...ephemeral,
    });
  }
  const updated = eventStore.getEvent(event.id);
  await interaction.message.edit(await eventService.panelPayload(updated, interaction.guild));
}

async function claimPrizeTicket(interaction, eventId) {
  const ticket = eventStore.getTicket(interaction.channelId);
  const event = eventStore.getEvent(eventId);
  if (!ticket || ticket.eventId !== eventId || !event) return fail(interaction, 'Esse ticket de premiação não existe.');
  if (ticket.closedAt) return fail(interaction, 'Esse ticket já foi fechado.');
  if (!canWorkTickets(interaction.member, interaction.guildId)) {
    return fail(interaction, 'Apenas a staff ou os cargos configurados para atender tickets podem reivindicar este ticket.');
  }
  if (!eventStore.claimTicket(ticket.channelId, interaction.user.id)) {
    const updated = eventStore.getTicket(ticket.channelId);
    return fail(interaction, updated?.claimedBy ? `Esse ticket já foi assumido por <@${updated.claimedBy}>.` : 'Não foi possível reivindicar esse ticket.');
  }
  return interaction.update(msg(panel({
    title: '🙋 Ticket de premiação reivindicado',
    color: 0x57f287,
    description: `Este ticket foi assumido por <@${interaction.user.id}>. O responsável vai conversar com você por aqui.`,
    buttons: [
      btn({ id: `evento:reivindicar_ticket:${event.id}`, label: 'Reivindicado', emoji: '🙋', disabled: true }),
      btn({ id: `evento:fechar_ticket:${event.id}`, label: 'Fechar ticket', emoji: '🔒', style: ButtonStyle.Danger }),
    ],
  }), { allowedMentions: noMentions }));
}

async function closePrizeTicket(interaction, eventId) {
  const ticket = eventStore.getTicket(interaction.channelId);
  const event = eventStore.getEvent(eventId);
  if (!ticket || ticket.eventId !== eventId || !event) return fail(interaction, 'Esse ticket de premiação não existe.');
  if (ticket.closedAt) return fail(interaction, 'Esse ticket já foi fechado.');
  if (interaction.user.id !== ticket.userId && interaction.user.id !== event.organizerId && !canWorkTickets(interaction.member, interaction.guildId)) {
    return fail(interaction, 'Só o vencedor ou o organizador do evento pode fechar este ticket.');
  }

  eventStore.closeTicket(eventId, ticket.userId, ticket.channelId);
  await interaction.update(
    msg(
      panel({
        title: '🔒 Ticket de premiação fechado',
        color: 0xed4245,
        description: `Fechado por <@${interaction.user.id}>. O vencedor perdeu acesso; o organizador mantém o registro.`,
        buttons: [
          btn({
            id: `evento:apagar_ticket:${event.id}`,
            label: 'Apagar ticket',
            emoji: '🗑️',
            style: ButtonStyle.Danger,
          }),
        ],
      }),
      { allowedMentions: noMentions },
    ),
  );
  const problems = await archiveChannel(interaction.channel, {
    userIds: [ticket.userId, ...ticket.addedMembers],
    viewerRoleIds: [
      ...new Set(
        [
          ...roleIds(db.getGuild(interaction.guildId).settings.roles.staff),
          ...roleIds(db.getGuild(interaction.guildId).settings.roles.ticket_viewer),
          ...roleIds(db.getGuild(interaction.guildId).settings.roles.ticket_delete),
          ...roleIds(db.getGuild(interaction.guildId).settings.roles.ticket_responder),
        ].filter(Boolean),
      ),
    ],
    name: `fechado-premio-${slug(ticket.userId, 12)}`,
    categoryId: db.getGuild(interaction.guildId).settings.channels.evento_premios_arquivo_categoria,
    reason: `Ticket de premiação fechado por ${interaction.user.tag}`,
  });
  await eventService.refreshPanel(interaction.guild, eventId);
  if (problems.length) {
    console.error('[evento] falha ao arquivar ticket:', problems);
    await interaction.followUp({
      embeds: [errorEmbed('O ticket foi marcado como fechado, mas não consegui remover todo o acesso do vencedor.')],
      ...ephemeral,
    });
  }
}

async function deletePrizeTicket(interaction, eventId) {
  const ticket = eventStore.getTicket(interaction.channelId);
  const event = eventStore.getEvent(eventId);
  if (!ticket || ticket.eventId !== eventId || !event || event.guildId !== interaction.guildId) {
    return fail(interaction, 'Esse ticket de premiação não existe.');
  }
  if (!ticket.closedAt) return fail(interaction, 'Feche o ticket antes de apagá-lo.');
  if (!canDeleteTicket(interaction.member, interaction.guildId)) {
    return fail(interaction, 'Apenas a staff ou o cargo configurado para apagar tickets pode apagá-los.');
  }

  await interaction.deferReply(ephemeral);
  try {
    await interaction.channel.delete(`Ticket de premiação apagado por ${interaction.user.tag} (${interaction.user.id})`);
  } catch (error) {
    console.error(`[evento] falha ao apagar ticket de premiação ${ticket.channelId}:`, error);
    return interaction.editReply({ embeds: [errorEmbed('Não consegui apagar o canal. Confira as permissões do bot.')] });
  }

  eventStore.markTicketDeleted(eventId, ticket.userId, ticket.channelId, interaction.user.id);
  const logChannelId = db.getGuild(interaction.guildId).settings.channels.ticket_logs;
  const logChannel = logChannelId ? await interaction.guild.channels.fetch(logChannelId).catch(() => null) : null;
  if (logChannel) {
    await logChannel.send({
      embeds: [
        baseEmbed({
          title: '🗑️ Ticket de premiação apagado',
          description:
            `Evento: ${eventId}\nVencedor: <@${ticket.userId}>\n` +
            `Apagado por: <@${interaction.user.id}>\nCanal: ${ticket.channelId}`,
          color: 0xed4245,
        }),
      ],
      allowedMentions: noMentions,
    }).catch((error) => console.error(`[evento] falha ao registrar exclusão de ticket ${ticket.channelId}:`, error));
  } else if (logChannelId) {
    console.error(`[evento] canal de logs ${logChannelId} não foi encontrado.`);
  }
  return interaction.editReply({ embeds: [successEmbed('Ticket de premiação apagado e registrado.')] });
}

module.exports = {
  prefix: 'evento',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, eventId, matchId, side] = interaction.customId.split(':');
    if (action === 'elo_config') {
      if (!canConfigureEloEvent(interaction.member)) return fail(interaction, 'Você não pode configurar o evento de Elo.');
      return interaction.update(msg(eloEventPanel(interaction.guildId), { allowedMentions: noMentions }));
    }

    if (action === 'elo_calendar') {
      if (!canConfigureEloEvent(interaction.member)) return fail(interaction, 'Você não pode configurar o evento de Elo.');
      return interaction.update(msg(eloCalendarPanel(interaction.guildId), { allowedMentions: noMentions }));
    }

    if (action === 'elo_back') {
      if (!canConfigureEloEvent(interaction.member)) return fail(interaction, 'Você não pode configurar o evento de Elo.');
      return interaction.update(msg(eloEventPanel(interaction.guildId), { allowedMentions: noMentions }));
    }

    if (action === 'elo_calendar_clear') {
      if (!canConfigureEloEvent(interaction.member)) return fail(interaction, 'Você não pode configurar o evento de Elo.');
      clearPlanCalendar(interaction.guildId, interaction.user.id);
      return interaction.update(msg(eloCalendarPanel(interaction.guildId), { allowedMentions: noMentions }));
    }

    if (action === 'elo_set' && interaction.isStringSelectMenu()) {
      if (!canConfigureEloEvent(interaction.member)) return fail(interaction, 'Você não pode configurar o evento de Elo.');
      const result = updatePlanSelection(interaction.guildId, eventId, interaction.values[0], interaction.user.id);
      if (result.error) return fail(interaction, result.error);
      const isCalendar = ['dayOfMonth', 'dayOfMonth25', 'monthOfYear'].includes(eventId);
      return interaction.update(
        msg(isCalendar ? eloCalendarPanel(interaction.guildId) : eloEventPanel(interaction.guildId), {
          allowedMentions: noMentions,
        }),
      );
    }

    if (action === 'elo_toggle') {
      if (!canConfigureEloEvent(interaction.member)) return fail(interaction, 'Você não pode configurar o evento de Elo.');
      const plan = getPlan(interaction.guildId);
      if (!plan) return fail(interaction, 'Configure o evento de Elo antes de ativá-lo.');
      const enabled = eventId === 'on';
      if (enabled) {
        const settings = db.getGuild(interaction.guildId).settings;
        if (!(settings.channels.evento_elo ?? settings.channels.evento_2x)) {
          return fail(interaction, 'Selecione o canal de avisos em `/select_channel` → `evento_elo` antes de ativar.');
        }
        let nextStartAt = plan.nextStartAt;
        let anchorAt = plan.anchorAt;
        let occurrence = Number.isSafeInteger(plan.occurrence) ? plan.occurrence : 0;
        if (!Number.isFinite(nextStartAt) || nextStartAt <= Date.now()) {
          if (Number.isInteger(plan.hour) || Number.isInteger(plan.dayOfMonth) || Number.isInteger(plan.monthOfYear)) {
            const schedule = computeNextStartAt(plan);
            nextStartAt = schedule.nextStartAt;
            anchorAt = schedule.nextStartAt;
            occurrence = 0;
          } else {
            anchorAt = Date.now();
            occurrence = 1;
            nextStartAt = addInterval(anchorAt, plan.intervalValue, plan.intervalUnit);
          }
        }
        savePlan(interaction.guildId, {
          ...plan,
          enabled: true,
          nextStartAt,
          anchorAt,
          occurrence,
        });
      } else {
        savePlan(interaction.guildId, { ...plan, enabled: false, activeUntil: null });
      }
      return interaction.update(msg(eloEventPanel(interaction.guildId), { allowedMentions: noMentions }));
    }

    if (action === 'elo_save' && interaction.isModalSubmit()) {
      if (!canConfigureEloEvent(interaction.member)) return fail(interaction, 'Você não pode configurar o evento de Elo.');
      const result = createPlanFromModal(interaction);
      if (result.error) return fail(interaction, result.error);
      savePlan(interaction.guildId, result.plan);
      return interaction.reply(
        msg(eloEventPanel(interaction.guildId), { ephemeral: true, allowedMentions: noMentions }),
      );
    }

    const event = eventStore.getEvent(eventId);
    if (action === 'manual_winners') {
      if (!event || event.guildId !== interaction.guildId || event.status !== 'playoff_manual') {
        return fail(interaction, 'Este evento não está aguardando uma decisão manual.');
      }
      if (!canManageEvent(interaction.member, event)) return fail(interaction, 'Você não pode administrar este evento.');
      if (!interaction.isUserSelectMenu()) return fail(interaction, 'Use o seletor de participantes do painel.');
      await interaction.deferUpdate();
      return finalizeAndNotify(
        interaction,
        event,
        (guild, currentEvent) => eventService.finalizeManualWinners(guild, currentEvent, interaction.values),
      );
    }

    if (action === 'randomize' && interaction.isModalSubmit()) {
      if (!event || event.guildId !== interaction.guildId) return fail(interaction, 'Esse evento não existe mais.');
      if (!canManageEvent(interaction.member, event)) return fail(interaction, 'Você não pode administrar este evento.');
      if (!['collecting', 'ready'].includes(event.status)) return fail(interaction, 'O evento já foi iniciado.');
      await interaction.deferReply(ephemeral);
      const requestedMode = interaction.fields.getTextInputValue('mode').trim().toLowerCase();
      const mode = ['equipes', 'equipe', 'team', 'teams'].includes(requestedMode) ? 'teams' : requestedMode;
      const teamSize = Number(interaction.fields.getTextInputValue('team_size').trim());
      const maxPoints = Number(interaction.fields.getTextInputValue('max_points').trim());
      const result = eventService.configureAndStart(event, { mode, teamSize, maxPoints });
      if (result.error) return interaction.editReply({ embeds: [errorEmbed(result.error)] });
      await eventService.refreshPanel(interaction.guild, event.id);
      return interaction.editReply({
        embeds: [successEmbed(`Evento iniciado no modo **${mode === 'teams' ? 'equipes' : 'solo'}**. Meta: **${maxPoints} pontos**.`)],
      });
    }

    if (action === 'staff_select') {
      if (!event || event.guildId !== interaction.guildId) return fail(interaction, 'Esse evento não existe mais.');
      if (!canManageEvent(interaction.member, event)) return fail(interaction, 'Você não pode administrar este evento.');
      if (!isAdmin(interaction.member)) return fail(interaction, 'Somente administradores podem registrar Wins e Losses.');
      const userId = interaction.values[0];
      if (!eventStore.participants(event.id).some((player) => player.userId === userId)) {
        return fail(interaction, 'Esse jogador não participa do evento.');
      }
      return interaction.update(
        msg(eventStaffControlsPanel(event, userId), { allowedMentions: noMentions }),
      );
    }

    if (action === 'new_event') {
      if (!event || event.guildId !== interaction.guildId) return fail(interaction, 'Esse evento não existe mais.');
      if (!isAdmin(interaction.member)) return fail(interaction, 'Somente administradores podem criar outro evento.');
      return interaction.reply(
        msg(setupEventPanel(interaction.user.id), { ephemeral: true, allowedMentions: noMentions }),
      );
    }

    if (action === 'staff_add_panel') {
      if (!event || event.guildId !== interaction.guildId) return fail(interaction, 'Esse evento não existe mais.');
      if (!canManageEvent(interaction.member, event)) return fail(interaction, 'Você não pode administrar este evento.');
      if (!isAdmin(interaction.member)) return fail(interaction, 'Somente administradores podem adicionar participantes.');
      return interaction.update(msg(eventStaffAddPanel(event), { allowedMentions: noMentions }));
    }

    if (action === 'staff_add' && interaction.isUserSelectMenu()) {
      if (!event || event.guildId !== interaction.guildId) return fail(interaction, 'Esse evento não existe mais.');
      if (!canManageEvent(interaction.member, event)) return fail(interaction, 'Você não pode administrar este evento.');
      if (!isAdmin(interaction.member)) return fail(interaction, 'Somente administradores podem adicionar participantes.');
      await interaction.deferUpdate();
      const players = [];
      for (const userId of interaction.values) {
        let member;
        try {
          member = await interaction.guild.members.fetch(userId);
        } catch (error) {
          if (error?.code !== 10007 && error?.status !== 404) throw error;
        }
        if (member && !member.user.bot) players.push({ userId, nickname: member.displayName });
      }
      const result = eventStore.addParticipants(event.id, players);
      if (result.error) {
        return interaction.followUp({
          embeds: [errorEmbed('Só é possível adicionar participantes a um evento solo em andamento.')],
          ...ephemeral,
        });
      }
      await eventService.refreshPanel(interaction.guild, event.id);
      return interaction.followUp({
        embeds: [successEmbed(`${result.added} participante(s) adicionado(s) para as próximas rodadas.`)],
        ...ephemeral,
      });
    }

    if (action === 'staff_settings') {
      if (!event || event.guildId !== interaction.guildId) return fail(interaction, 'Esse evento não existe mais.');
      if (!canManageEvent(interaction.member, event)) return fail(interaction, 'Você não pode administrar este evento.');
      if (!isAdmin(interaction.member)) return fail(interaction, 'Somente administradores podem editar o evento.');
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId(`evento:staff_settings_save:${event.id}`)
          .setTitle('Editar meta e prêmio')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('max_points')
                .setLabel('Pontos necessários para vencer (1 a 1000)')
                .setStyle(TextInputStyle.Short)
                .setValue(String(event.maxPoints))
                .setRequired(true)
                .setMaxLength(4),
            ),
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('winners')
                .setLabel('Quantidade de vencedores (1 a 3)')
                .setStyle(TextInputStyle.Short)
                .setValue(String(event.winnersCount))
                .setRequired(true)
                .setMaxLength(1),
            ),
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('prize')
                .setLabel('Premiação')
                .setStyle(TextInputStyle.Paragraph)
                .setValue(event.prize.slice(0, 1000))
                .setRequired(true)
                .setMaxLength(1000),
            ),
          ),
      );
    }

    if (action === 'staff_settings_save' && interaction.isModalSubmit()) {
      if (!event || event.guildId !== interaction.guildId) return fail(interaction, 'Esse evento não existe mais.');
      if (!canManageEvent(interaction.member, event)) return fail(interaction, 'Você não pode administrar este evento.');
      if (!isAdmin(interaction.member)) return fail(interaction, 'Somente administradores podem editar o evento.');
      const maxPoints = Number(interaction.fields.getTextInputValue('max_points').trim());
      const winnersCount = Number(interaction.fields.getTextInputValue('winners').trim());
      const prize = interaction.fields.getTextInputValue('prize').trim();
      if (!Number.isInteger(maxPoints) || maxPoints < 1 || maxPoints > 1000) return fail(interaction, 'A meta deve ser um número entre 1 e 1000.');
      if (![1, 2, 3].includes(winnersCount)) return fail(interaction, 'A quantidade de vencedores deve ser de 1 a 3.');
      if (!prize) return fail(interaction, 'A premiação não pode ficar vazia.');
      await interaction.deferReply(ephemeral);
      try {
        eventStore.setOptions(event.id, { mode: event.mode, teamSize: event.teamSize, maxPoints });
      } catch (error) {
        if (error.message === 'EVENT_CLOSED') return interaction.editReply({ embeds: [errorEmbed('Este evento não pode mais ser editado.')] });
        throw error;
      }
      eventStore.updateEvent(event.id, { winnersCount, prize });
      await eventService.refreshPanel(interaction.guild, event.id);
      return interaction.editReply({
        embeds: [successEmbed(`Meta atualizada para **${maxPoints} pontos**; vencedores: **${winnersCount}**.`)],
      });
    }

    if (action === 'staff_result') {
      if (!event || event.guildId !== interaction.guildId) return fail(interaction, 'Esse evento não existe mais.');
      if (!canManageEvent(interaction.member, event)) return fail(interaction, 'Você não pode administrar este evento.');
      if (!isAdmin(interaction.member)) return fail(interaction, 'Somente administradores podem registrar Wins e Losses.');
      if (!['win', 'loss'].includes(side)) return fail(interaction, 'Ação administrativa inválida.');
      const result = eventStore.adjustPlayerResult(event.id, matchId, side);
      if (result.error) return fail(interaction, 'Não foi possível registrar o resultado para esse participante.');
      await interaction.deferUpdate();
      await interaction.message.edit(
        msg(eventStaffControlsPanel(eventStore.getEvent(event.id), matchId), { allowedMentions: noMentions }),
      );
      await eventService.refreshPanel(interaction.guild, event.id);
      return undefined;
    }

    if (action === 'reivindicar_ticket') return claimPrizeTicket(interaction, eventId);
    if (action === 'fechar_ticket') return closePrizeTicket(interaction, eventId);
    if (action === 'apagar_ticket') return deletePrizeTicket(interaction, eventId);

    if (action === 'setup') {
      if (!canManageEvent(interaction.member)) return fail(interaction, 'Você não pode criar eventos.');
      if (interaction.user.id !== eventId) return fail(interaction, 'Só quem usou `/evento` pode configurar este painel.');
      const winnersCount = Number(matchId);
      if (![1, 2, 3].includes(winnersCount)) return fail(interaction, 'Quantidade de vencedores inválida.');
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId(`evento:prize:${eventId}:${winnersCount}`)
          .setTitle('Premiação do evento')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('prize')
                .setLabel('Descreva a premiação')
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(true)
                .setMaxLength(300),
            ),
          ),
      );
    }

    if (action === 'prize' && interaction.isModalSubmit()) {
      if (!canManageEvent(interaction.member)) return fail(interaction, 'Você não pode criar eventos.');
      if (interaction.user.id !== eventId) return fail(interaction, 'Só quem usou `/evento` pode configurar este evento.');
      const winnersCount = Number(matchId);
      if (![1, 2, 3].includes(winnersCount)) return fail(interaction, 'Quantidade de vencedores inválida.');
      const prize = interaction.fields.getTextInputValue('prize').trim();
      if (!prize) return fail(interaction, 'A descrição da premiação não pode ficar vazia.');
      const result = await eventService.createEventFlow(interaction, eventId, winnersCount, prize);
      if (result.error) return fail(interaction, result.error);
      return undefined;
    }

    if (!event || event.guildId !== interaction.guildId) return fail(interaction, 'Esse evento não existe mais.');
    if (!canManageEvent(interaction.member, event)) {
      return fail(interaction, 'Você não tem um dos cargos configurados para administrar este evento.');
    }

    if (action === 'schedule' || action === 'schedule_page') {
      if (!['active', 'playoff'].includes(event.status)) {
        return fail(interaction, 'A ordem de confrontos só está disponível durante uma rodada.');
      }
      const isPlayoff = event.status === 'playoff';
      const matches = eventStore.matchesForRound(event.id, event.round, isPlayoff);
      const payload = msg(
        eventSchedulePanel(event, eventStore.competitors(event.id), matches, Number(matchId)),
        { ephemeral: action === 'schedule', allowedMentions: noMentions },
      );
      return action === 'schedule_page' ? interaction.update(payload) : interaction.reply(payload);
    }

    if (action === 'skip') {
      if (event.status !== 'active') return fail(interaction, 'Só é possível pular lutas de uma rodada regular.');
      const match = eventStore.getMatch(matchId);
      if (!match || match.eventId !== event.id || match.isPlayoff) {
        return fail(interaction, 'Essa luta não pertence à rodada regular deste evento.');
      }
      const result = eventStore.skipMatch(event.id, match.id);
      if (result.error) return fail(interaction, 'Essa luta já foi resolvida ou não pode ser pulada.');
      await interaction.deferUpdate();
      await eventService.refreshPanel(interaction.guild, event.id);
      const hasNextMatch = eventStore.matchesForRound(event.id, event.round)
        .some((roundMatch) => roundMatch.status === 'pending');
      return interaction.followUp({
        embeds: [successEmbed(
          hasNextMatch
            ? 'Luta pulada sem alterar vitórias, derrotas ou pontos. O próximo confronto está disponível no painel.'
            : 'Luta pulada sem alterar vitórias, derrotas ou pontos. Não há outra luta pendente; use os controles do painel para sortear as puladas ou avançar a rodada.',
        )],
        ...ephemeral,
      });
    }

    if (action === 'randomize_round') {
      const result = eventService.randomizeUnfinishedMatches(event);
      if (result.error) return fail(interaction, result.error);
      await interaction.deferUpdate();
      await eventService.refreshPanel(interaction.guild, event.id);
      return interaction.followUp({
        embeds: [successEmbed(`Confrontos pendentes sorteados novamente: **${result.pairings.filter((pairing) => pairing.playerB).length}** luta(s).`)],
        ...ephemeral,
      });
    }

    if (action === 'roster' && interaction.isUserSelectMenu()) {
      if (event.status !== 'collecting') return fail(interaction, 'A lista de jogadores já foi confirmada.');
      const selectedIds = interaction.values;
      if (!eventStore.toggleRosterDraft(event.id, selectedIds)) return fail(interaction, 'Não foi possível salvar a seleção de jogadores.');
      await interaction.deferUpdate();
      return eventService.refreshPanel(interaction.guild, event.id);
    }

    if (action === 'confirm_roster') {
      if (event.status !== 'collecting') return fail(interaction, 'A lista de jogadores já foi confirmada.');
      const selectedIds = eventStore.rosterDraft(event.id);
      if (selectedIds.length < 2) return fail(interaction, 'Selecione pelo menos dois jogadores antes de confirmar.');
      await interaction.deferUpdate();
      const players = [];
      for (const userId of selectedIds) {
        let member;
        try {
          member = await interaction.guild.members.fetch(userId);
        } catch (error) {
          if (error?.code !== 10007 && error?.status !== 404) throw error;
        }
        if (member && !member.user.bot) players.push({ userId, nickname: member.displayName });
      }
      if (players.length < 2) {
        return interaction.followUp({
          embeds: [errorEmbed('Não consegui validar dois participantes humanos no servidor.')],
          ...ephemeral,
        });
      }
      eventStore.replaceParticipants(event.id, players);
      eventStore.setRegistrationStatus(event.id, 'ready');
      return eventService.refreshPanel(interaction.guild, event.id);
    }

    if (action === 'edit') {
      if (!['collecting', 'ready'].includes(event.status)) {
        return fail(interaction, 'A lista de participantes só pode ser alterada antes do início.');
      }
      eventStore.setRegistrationStatus(event.id, 'collecting');
      eventStore.setRosterDraft(event.id, eventStore.participants(event.id).map((player) => player.userId));
      await interaction.deferUpdate();
      return eventService.refreshPanel(interaction.guild, event.id);
    }

    if (action === 'start') {
      if (event.status !== 'ready') return fail(interaction, 'Aguarde o fim do cadastro antes de iniciar.');
      return interaction.showModal(
        new ModalBuilder()
          .setCustomId(`evento:randomize:${event.id}`)
          .setTitle('Sortear e configurar evento')
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('mode')
                .setLabel('Modo: solo ou equipes')
                .setStyle(TextInputStyle.Short)
                .setValue(event.mode)
                .setRequired(true)
                .setMaxLength(5),
            ),
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('team_size')
                .setLabel('Jogadores por equipe (2 a 25)')
                .setStyle(TextInputStyle.Short)
                .setValue(String(event.teamSize))
                .setRequired(true)
                .setMaxLength(2),
            ),
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('max_points')
                .setLabel('Pontos necessários para vencer (1 a 1000)')
                .setStyle(TextInputStyle.Short)
                .setValue(String(event.maxPoints))
                .setRequired(true)
                .setMaxLength(4),
            ),
          ),
      );
    }

    if (action === 'next') {
      if (event.status !== 'active') return fail(interaction, 'Não há uma rodada regular pronta para sortear.');
      await interaction.deferUpdate();
      const result = eventService.startNextRound(event);
      if (result.error) {
        return interaction.followUp({ embeds: [errorEmbed(result.error)], ...ephemeral });
      }
      return eventService.refreshPanel(interaction.guild, event.id);
    }

    if (action === 'finish') {
      if (!['active', 'playoff'].includes(event.status)) return fail(interaction, 'O evento não pode ser encerrado agora.');
      await interaction.deferUpdate();
      return finalizeAndNotify(interaction, event);
    }

    if (action === 'cancel') {
      if (['finished', 'cancelled'].includes(event.status)) return fail(interaction, 'Este evento já foi encerrado.');
      eventService.stopRosterInput(event.id);
      const updated = eventStore.updateEvent(event.id, { status: 'cancelled' });
      await interaction.deferUpdate();
      return eventService.refreshPanel(interaction.guild, updated.id);
    }

    if (action === 'win') {
      const match = eventStore.getMatch(matchId);
      if (!match || match.eventId !== event.id) return fail(interaction, 'Essa partida não pertence ao evento.');
      const winnerId = side === 'a' ? match.playerA : side === 'b' ? match.playerB : null;
      const result = eventStore.recordWinner(event.id, match.id, winnerId);
      if (result.error) return fail(interaction, 'Esse resultado já foi registrado ou não é válido.');

      const updated = eventStore.getEvent(event.id);
      if (
        (updated.status === 'playoff' && eventService.isRoundComplete(updated, true)) ||
        (updated.status === 'active' && eventService.targetReached(updated))
      ) {
        await interaction.deferUpdate();
        return finalizeAndNotify(interaction, updated);
      }
      await interaction.deferUpdate();
      return eventService.refreshPanel(interaction.guild, updated.id);
    }

    return undefined;
  },
};
