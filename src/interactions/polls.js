const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const pollStore = require('../utils/pollStore');
const pollService = require('../utils/scheduledPollService');

const ephemeral = { flags: MessageFlags.Ephemeral };
const prefix = 'poll';

function actionButton(id, label, style = ButtonStyle.Secondary) {
  return new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
}

function row(...components) {
  return new ActionRowBuilder().addComponents(...components);
}

function panelPayload() {
  return {
    embeds: [new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('📊 Enquetes agendadas')
      .setDescription('Crie uma enquete para ser publicada automaticamente no canal e horário escolhidos.')],
    components: [row(
      actionButton('poll:create', 'Criar enquete', ButtonStyle.Primary),
      actionButton('poll:list', 'Ver agendadas'),
    )],
    ...ephemeral,
  };
}

function openPanel(interaction) {
  return interaction.reply(panelPayload());
}

function channelChooser(action, pollId) {
  const id = pollId ? `poll:edit-channel:${pollId}` : `poll:channel`;
  return {
    content: pollId
      ? 'Escolha o canal onde a enquete agendada será publicada.'
      : 'Escolha o canal onde a enquete será publicada.',
    components: [row(new ChannelSelectMenuBuilder()
      .setCustomId(id)
      .setPlaceholder('Selecione um canal de texto')
      .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setMinValues(1)
      .setMaxValues(1))],
    ...ephemeral,
  };
}

function pollModal(customId, current) {
  const modal = new ModalBuilder()
    .setCustomId(customId)
    .setTitle(current ? 'Editar enquete agendada' : 'Agendar enquete');
  const localSchedule = current
    ? new Intl.DateTimeFormat('sv-SE', {
      timeZone: pollService.TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(current.scheduledAt))
    : '';
  const fields = [
    new TextInputBuilder()
      .setCustomId('schedule')
      .setLabel('Data e hora (horário de Brasília)')
      .setStyle(TextInputStyle.Short)
      .setPlaceholder('AAAA-MM-DD HH:mm')
      .setRequired(true)
      .setMaxLength(40)
      .setValue(localSchedule),
    new TextInputBuilder()
      .setCustomId('question')
      .setLabel('Pergunta')
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(300)
      .setValue(current?.question ?? ''),
    new TextInputBuilder()
      .setCustomId('options')
      .setLabel('Opções (uma por linha, de 2 a 10)')
      .setStyle(TextInputStyle.Paragraph)
      .setPlaceholder('Primeira opção\nSegunda opção')
      .setRequired(true)
      .setMaxLength(1000)
      .setValue(current?.options.join('\n') ?? ''),
  ];
  return modal.addComponents(...fields.map((field) => row(field)));
}

function scheduledDateText(timestamp) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: pollService.TIME_ZONE,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(timestamp));
}

async function showPollList(interaction) {
  const polls = pollStore.listPolls(interaction.guildId);
  if (!polls.length) {
    return interaction.update({
      embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle('📊 Enquetes agendadas').setDescription('Não há enquetes pendentes.')],
      components: [row(actionButton('poll:create', 'Criar enquete', ButtonStyle.Primary), actionButton('poll:home', 'Voltar'))],
    });
  }
  const choices = polls.map((poll) => ({
    label: `${poll.question.slice(0, 75)}`,
    description: `${scheduledDateText(poll.scheduledAt)} · <#${poll.channelId}>`.slice(0, 100),
    value: poll.id,
  }));
  return interaction.update({
    embeds: [new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('📊 Enquetes agendadas')
      .setDescription(polls.map((poll) =>
        `• <t:${Math.floor(poll.scheduledAt / 1000)}:f> em <#${poll.channelId}> — ${poll.question}`,
      ).join('\n').slice(0, 4000))],
    components: [
      row(new StringSelectMenuBuilder()
        .setCustomId('poll:select')
        .setPlaceholder('Selecione uma enquete para editar ou remover')
        .addOptions(choices)),
      row(actionButton('poll:create', 'Criar enquete', ButtonStyle.Primary), actionButton('poll:home', 'Voltar')),
    ],
  });
}

async function showPollActions(interaction, pollId) {
  const poll = pollStore.getPoll(pollId);
  if (!poll || poll.guildId !== interaction.guildId || poll.status !== 'pending') {
    return interaction.reply({ content: 'Essa enquete não está mais agendada.', ...ephemeral });
  }
  return interaction.update({
    embeds: [new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('Enquete agendada')
      .setDescription(`**${poll.question}**\nCanal: <#${poll.channelId}>\nAgendada para <t:${Math.floor(poll.scheduledAt / 1000)}:F>\n\n${poll.options.map((option, i) => `${i + 1}. ${option}`).join('\n')}`)],
    components: [
      row(actionButton(`poll:edit:${poll.id}`, 'Editar', ButtonStyle.Primary), actionButton(`poll:remove:${poll.id}`, 'Remover', ButtonStyle.Danger)),
      row(actionButton('poll:list', 'Voltar à lista')),
    ],
  });
}

async function saveModal(interaction, action, pollId, channelId) {
  const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
  if (
    !channel ||
    ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) ||
    !channel.permissionsFor(interaction.guild.members.me)?.has(['SendMessages', 'SendPolls'])
  ) {
    return interaction.reply({ content: 'Não consigo publicar enquetes nesse canal. Verifique as permissões do bot.', ...ephemeral });
  }
  const schedule = pollService.parseScheduledAt(interaction.fields.getTextInputValue('schedule'));
  if (schedule.error) {
    const message = schedule.error === 'DATE_IN_PAST'
      ? 'A data e a hora precisam estar no futuro.'
      : schedule.error === 'DATE_TOO_FAR'
        ? 'Agende para no máximo um ano a partir de agora.'
        : 'Data inválida. Informe `AAAA-MM-DD HH:mm` no horário de Brasília.';
    return interaction.reply({ content: message, ...ephemeral });
  }
  const pollData = pollService.validatePoll({
    question: interaction.fields.getTextInputValue('question'),
    options: interaction.fields.getTextInputValue('options'),
  });
  if (pollData.error === 'INVALID_QUESTION') {
    return interaction.reply({ content: 'Informe uma pergunta com até 300 caracteres.', ...ephemeral });
  }
  if (pollData.error) {
    return interaction.reply({ content: 'Informe de 2 a 10 opções únicas, cada uma com até 55 caracteres.', ...ephemeral });
  }

  if (action === 'new') {
    pollStore.createPoll({
      guildId: interaction.guildId,
      channelId,
      creatorId: interaction.user.id,
      question: pollData.question,
      options: pollData.options,
      scheduledAt: schedule.scheduledAt,
    });
  } else {
    const result = pollStore.updatePoll(pollId, interaction.guildId, interaction.user.id, {
      channelId,
      question: pollData.question,
      options: pollData.options,
      scheduledAt: schedule.scheduledAt,
    });
    if (result.error === 'NOT_OWNER') {
      return interaction.reply({ content: 'Somente quem criou a enquete pode editá-la.', ...ephemeral });
    }
    if (result.error) {
      return interaction.reply({ content: 'Essa enquete não está mais pendente para edição.', ...ephemeral });
    }
  }
  return interaction.reply({
    content: `Enquete ${action === 'new' ? 'agendada' : 'atualizada'} para <t:${Math.floor(schedule.scheduledAt / 1000)}:F> em <#${channelId}>.`,
    ...ephemeral,
  });
}

async function handle(interaction) {
  if (!interaction.inGuild()) return undefined;
  const [, action, argument, channelId] = interaction.customId.split(':');
  if (interaction.isButton()) {
    if (action === 'create') {
      const chooser = channelChooser('new');
      delete chooser.flags;
      return interaction.update(chooser);
    }
    if (action === 'list') return showPollList(interaction);
    if (action === 'home') {
      const payload = panelPayload();
      delete payload.flags;
      return interaction.update(payload);
    }
    if (action === 'edit') {
      const poll = pollStore.getPoll(argument);
      if (!poll || poll.guildId !== interaction.guildId || poll.status !== 'pending') {
        return interaction.reply({ content: 'Essa enquete não está mais agendada.', ...ephemeral });
      }
      if (poll.creatorId !== interaction.user.id) {
        return interaction.reply({ content: 'Somente quem criou a enquete pode editá-la.', ...ephemeral });
      }
      return interaction.reply(channelChooser('edit', poll.id));
    }
    if (action === 'remove') {
      const result = pollStore.cancelPoll(argument, interaction.guildId, interaction.user.id);
      const content = result.cancelled
        ? 'Enquete removida da agenda.'
        : result.error === 'NOT_OWNER'
          ? 'Somente quem criou a enquete pode removê-la.'
          : 'Essa enquete não está mais pendente.';
      return interaction.reply({ content, ...ephemeral });
    }
    return undefined;
  }
  if (interaction.isChannelSelectMenu()) {
    const selectedChannelId = interaction.values[0];
    if (action === 'channel') return interaction.showModal(pollModal(`poll:submit:new:${selectedChannelId}`));
    if (action === 'edit-channel') {
      const poll = pollStore.getPoll(argument);
      if (!poll || poll.guildId !== interaction.guildId || poll.status !== 'pending') {
        return interaction.reply({ content: 'Essa enquete não está mais agendada.', ...ephemeral });
      }
      if (poll.creatorId !== interaction.user.id) {
        return interaction.reply({ content: 'Somente quem criou a enquete pode editá-la.', ...ephemeral });
      }
      return interaction.showModal(pollModal(`poll:submit:edit:${poll.id}:${selectedChannelId}`, poll));
    }
    return undefined;
  }
  if (interaction.isStringSelectMenu() && action === 'select') {
    return showPollActions(interaction, interaction.values[0]);
  }
  if (interaction.isModalSubmit() && action === 'submit') {
    const selectedChannelId = argument === 'new' ? channelId : interaction.customId.split(':')[4];
    const pollId = argument === 'edit' ? channelId : undefined;
    return saveModal(interaction, argument, pollId, selectedChannelId);
  }
  return undefined;
}

module.exports = { prefix, panelPayload, openPanel, handle };
