const {
  ActionRowBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const db = require('../db');
const { COLORS } = require('../config');
const { isStaff } = require('../utils/permissions');
const { baseEmbed, successEmbed, errorEmbed } = require('../utils/embeds');
const { panel, btn, text, msg } = require('../utils/ui');
const { archiveChannel } = require('../utils/archive');
const { canDeleteTicket, canWorkTickets } = require('../utils/ticketPermissions');

const TIPOS = {
  suporte: {
    label: 'Suporte',
    emoji: '🛠️',
    categoryKey: 'ticket_suporte_categoria',
  },
  parceria: {
    label: 'Parceria',
    emoji: '🤝',
    categoryKey: 'ticket_suporte_categoria',
  },
  recrutamento: {
    label: 'Recrutamento de Jornalista',
    emoji: '📰',
    categoryKey: 'ticket_recrutamento_categoria',
  },
  telagem: {
    label: 'Telagem por suspeita de hack',
    emoji: '🖥️',
    categoryKey: 'ticket_telagem_categoria',
    roleKey: 'telador',
  },
  lider: {
    label: 'Jornal do Top 1',
    emoji: '📰',
    categoryKey: 'ticket_recrutamento_categoria',
    roleKey: 'jornalista',
  },
};

const CALL_STAFF_COOLDOWN_MS = 60_000;
const callStaffCooldown = new Map(); // channelId -> timestamp

const ephemeral = { flags: MessageFlags.Ephemeral };
const noMentions = { parse: [] };
const asRoleIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];
const hasAnyRole = (member, values) => asRoleIds(values).some((roleId) => member?.roles?.cache?.has(roleId));

async function roleExists(guild, roleId) {
  if (!roleId) return false;
  if (guild.roles?.cache?.has(roleId)) return true;
  if (guild.roles?.fetch) return Boolean(await guild.roles.fetch(roleId).catch(() => null));
  return !guild.roles?.cache;
}

// ---------- paineis (botoes dentro do container) ----------

const claimButton = (channelId, disabled = false) =>
  btn({
    id: `ticket:claim:${channelId}`,
    label: disabled ? 'Reivindicado' : 'Reivindicar ticket',
    emoji: '🙋',
    style: disabled ? ButtonStyle.Secondary : ButtonStyle.Success,
    disabled,
  });

const ticketPanel = (user, def, answers, responderRoleId, channelId, claimedBy = null) =>
  panel({
    title: `${def.emoji} Ticket de ${def.label}`,
    description:
      (def.roleKey
        ? `Ola ${user}! Um membro dos cargos ${asRoleIds(responderRoleId).map((roleId) => `<@&${roleId}>`).join(', ')} foi avisado para atender este ticket.\n\n`
        : `Ola ${user}! A staff ja foi avisada e logo vai te atender.\n\n`) +
      (def.roleKey
        ? 'Use o botao abaixo para **fechar** o canal quando o atendimento terminar.'
        : 'Use os botoes abaixo para **fechar** o ticket ou **chamar** um membro da staff.') +
      (claimedBy ? `\n🙋 Atendimento assumido por <@${claimedBy}>.` : ''),
    fields: answers
      ? [
          { name: 'Nome', value: answers.nome },
          { name: 'Idade', value: answers.idade },
          { name: 'Disponibilidade', value: answers.disponibilidade },
          { name: 'Experiencia', value: answers.experiencia },
          { name: 'Motivacao', value: answers.motivo },
        ]
      : [],
    buttons: [
      claimButton(channelId, Boolean(claimedBy)),
      btn({ id: 'ticket:close', label: 'Fechar ticket', emoji: '🔒', style: ButtonStyle.Danger }),
      ...(def.roleKey ? [] : [btn({ id: 'ticket:callstaff', label: 'Chamar staff', emoji: '📣', style: ButtonStyle.Primary })]),
    ],
  });

const claimedPanel = (channelId, staffUser) =>
  panel({
    title: '🙋 Ticket reivindicado',
    color: COLORS.success,
    description: `O ticket <#${channelId}> foi assumido por ${staffUser}.`,
    buttons: [claimButton(channelId, true)],
  });

const closedPanel = (ticket, closer) =>
  panel({
    title: '🔒 Ticket fechado',
    color: COLORS.error,
    description:
      `Ticket de **${TIPOS[ticket.tipo]?.label ?? ticket.tipo}** aberto por <@${ticket.userId}> ` +
      `foi fechado por ${closer}.`,
    buttons: [btn({ id: 'ticket:delete', label: 'Apagar ticket', emoji: '🗑️', style: ButtonStyle.Danger })],
  });

// Edita a mensagem de aviso do canal da staff (se ainda existir).
async function editStaffNotice(guild, ticket, payload, exceptMessageId) {
  if (!ticket.staffMsg || ticket.staffMsg.messageId === exceptMessageId) return;
  const channel = await guild.channels.fetch(ticket.staffMsg.channelId).catch(() => null);
  const message = channel ? await channel.messages.fetch(ticket.staffMsg.messageId).catch(() => null) : null;
  if (message) await message.edit(payload).catch(() => {});
}

// ---------- abrir ticket ----------

function recruitmentModal() {
  const input = (id, label, style, placeholder, maxLength) =>
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId(id)
        .setLabel(label)
        .setStyle(style)
        .setPlaceholder(placeholder)
        .setRequired(true)
        .setMaxLength(maxLength),
    );

  return new ModalBuilder()
    .setCustomId('ticket:modal:recrutamento')
    .setTitle('Recrutamento de Jornalista')
    .addComponents(
      input('nome', 'Nome (no jogo/RP)', TextInputStyle.Short, 'Ex: Joao Silva', 80),
      input('idade', 'Idade', TextInputStyle.Short, 'Ex: 18', 3),
      input(
        'experiencia',
        'Experiencia com jornalismo/escrita',
        TextInputStyle.Paragraph,
        'Conte onde ja atuou, se tem portfolio, etc.',
        800,
      ),
      input(
        'motivo',
        'Por que quer ser jornalista?',
        TextInputStyle.Paragraph,
        'Explique sua motivacao.',
        800,
      ),
      input(
        'disponibilidade',
        'Disponibilidade de horarios',
        TextInputStyle.Short,
        'Ex: Seg a sex, 19h as 23h',
        120,
      ),
    );
}

async function openTicket(interaction, tipo, answers) {
  await interaction.deferReply(ephemeral);

  const { guild, user } = interaction;
  const g = db.getGuild(guild.id);
  const def = TIPOS[tipo];

  const categoryId = g.settings.channels[def.categoryKey];
  const staffRoleIds = asRoleIds(g.settings.roles.staff);
  const ticketViewerRoleIds = asRoleIds(g.settings.roles.ticket_viewer);
  const ticketDeleteRoleIds = asRoleIds(g.settings.roles.ticket_delete);
  const ticketResponderRoleIds = asRoleIds(g.settings.roles.ticket_responder);
  const telagemViewerRoleIds = tipo === 'telagem'
    ? asRoleIds(g.settings.roles.ticket_telagem_viewer)
    : [];
  const telagemResponderRoleIds = tipo === 'telagem'
    ? asRoleIds(g.settings.roles.ticket_telagem_responder)
    : [];
  const configuredResponderRoles = def.roleKey
    ? [
        ...asRoleIds(g.settings.roles[def.roleKey]),
        ...(tipo === 'telagem' ? telagemResponderRoleIds : []),
      ].filter(Boolean)
    : [...staffRoleIds, ...ticketResponderRoleIds];
  const existingResponderRoles = [];
  for (const roleId of configuredResponderRoles) {
    if (await roleExists(guild, roleId)) existingResponderRoles.push(roleId);
  }

  if (!categoryId || !existingResponderRoles.length) {
    return interaction.editReply({
      embeds: [
        errorEmbed(
          'O sistema de tickets ainda nao foi configurado. Avise um administrador ' +
            `(precisa configurar a categoria e um cargo de atendimento ${def.roleKey ? `(${def.roleKey})` : '(staff ou ticket_responder)'} com \`/select_channel\` e \`/select_cargo\`).`,
        ),
      ],
    });
  }

  const category = await guild.channels.fetch(categoryId).catch(() => null);
  if (!category || (category.type != null && category.type !== ChannelType.GuildCategory)) {
    return interaction.editReply({
      embeds: [errorEmbed('A categoria configurada nao existe mais.')],
    });
  }

  // impede ticket duplicado do mesmo tipo
  const existing = Object.values(g.tickets).find(
    (t) => t.open && t.userId === user.id && t.tipo === tipo,
  );
  if (existing) {
    const stillThere = await guild.channels.fetch(existing.channelId).catch(() => null);
    if (stillThere) {
      return interaction.editReply({
        embeds: [errorEmbed(`Voce ja tem um ticket aberto: ${stillThere}.`)],
      });
    }
    existing.open = false; // canal foi apagado na mao
  }

  const safeName = user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'user';
  const configuredAllowedRoles = [...new Set([
    ...existingResponderRoles,
    ...staffRoleIds,
    ...ticketResponderRoleIds,
    ...telagemResponderRoleIds,
  ].filter(Boolean))];
  const allowedRoles = [];
  for (const roleId of configuredAllowedRoles) {
    if (await roleExists(guild, roleId)) allowedRoles.push(roleId);
  }
  const configuredViewerRoles = [...new Set([
    ...ticketViewerRoleIds,
    ...ticketDeleteRoleIds,
    ...telagemViewerRoleIds,
  ])]
    .filter((roleId) => !allowedRoles.includes(roleId));
  const viewerRoleIds = [];
  for (const roleId of configuredViewerRoles) {
    if (await roleExists(guild, roleId)) viewerRoleIds.push(roleId);
  }
  let channel;
  try {
    channel = await guild.channels.create({
      name: `${tipo}-${safeName}`,
      type: ChannelType.GuildText,
      parent: category.id,
      topic: `Ticket de ${tipo} • aberto por ${user.tag} (${user.id})`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, type: 0, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: user.id,
          type: 1,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
          ],
        },
        ...allowedRoles.map((roleId) => ({
          id: roleId,
          type: 0,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
          ],
        })),
        ...viewerRoleIds.map((roleId) => ({
          id: roleId,
          type: 0,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
          deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles],
        })),
        {
          id: guild.members.me?.id ?? guild.client.user.id,
          type: 1,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.ManageChannels,
          ],
        },
      ],
    });
  } catch (err) {
    console.error(`[ticket] não consegui criar ticket de ${tipo} para ${user.id}:`, err);
    return interaction.editReply({
      embeds: [errorEmbed('Não consegui criar o canal do ticket. Confira se a categoria e os cargos configurados ainda existem e se o bot pode gerenciar canais e permissões.')],
    });
  }

  const ticket = {
    channelId: channel.id,
    userId: user.id,
    tipo,
    open: true,
    claimedBy: null,
    openedAt: Date.now(),
    answers,
    addedMembers: [],
    staffMsg: null,
  };

  let ticketMessage;
  try {
    const responderMentions = existingResponderRoles.map((roleId) => `<@&${roleId}>`).join(' ');
    ticketMessage = await channel.send(
      msg([text(`${user} ${responderMentions}`), ticketPanel(user, def, answers, existingResponderRoles, channel.id)], {
        allowedMentions: {
          users: [user.id],
          roles: existingResponderRoles,
        },
      }),
    );
  } catch (err) {
    console.error(`[ticket] não consegui publicar o painel do ticket ${channel.id}:`, err);
    await channel.delete('Falha ao publicar painel do ticket').catch((deleteErr) =>
      console.error(`[ticket] não consegui limpar canal incompleto ${channel.id}:`, deleteErr),
    );
    return interaction.editReply({
      embeds: [errorEmbed('O canal foi criado, mas não consegui publicar o painel. Confira as permissões do bot e tente novamente.')],
    });
  }
  ticket.panelMsgId = ticketMessage.id;
  g.tickets[channel.id] = ticket;
  db.save();

  return interaction.editReply({
    embeds: [successEmbed(`Ticket criado: ${channel}`)],
  });
}

// ---------- reivindicar ----------

async function claimTicket(interaction, channelId) {
  const g = db.getGuild(interaction.guildId);
  const ticket = g.tickets[channelId];
  if (!ticket || !ticket.open) {
    return interaction.reply({
      embeds: [errorEmbed('Esse ticket ja foi fechado.')],
      ...ephemeral,
    });
  }
  const canClaim =
    canWorkTickets(interaction.member, interaction.guildId) ||
    (ticket.tipo === 'telagem' && hasAnyRole(interaction.member, [
      ...asRoleIds(g.settings.roles.telador),
      ...asRoleIds(g.settings.roles.ticket_telagem_responder),
    ])) ||
    (ticket.tipo === 'lider' && hasAnyRole(interaction.member, g.settings.roles.jornalista));
  if (!canClaim) {
    return interaction.reply({
      embeds: [errorEmbed('Apenas a staff, um telador ou um cargo configurado para telagem pode reivindicar este ticket.')],
      ...ephemeral,
    });
  }
  if (ticket.claimedBy) {
    return interaction.reply({
      embeds: [errorEmbed(`Esse ticket ja foi reivindicado por <@${ticket.claimedBy}>.`)],
      allowedMentions: noMentions,
      ...ephemeral,
    });
  }

  ticket.claimedBy = interaction.user.id;
  db.save();

  if (interaction.channelId === channelId && interaction.message.id === ticket.panelMsgId) {
    const def = TIPOS[ticket.tipo];
    const answers = ticket.tipo === 'recrutamento' ? ticket.answers : null;
    await interaction.update(
    msg(ticketPanel(
      `<@${ticket.userId}>`,
      def,
      answers,
      def.roleKey ? g.settings.roles[def.roleKey] : g.settings.roles.staff,
      channelId,
      ticket.claimedBy,
    ), {
        allowedMentions: noMentions,
      }),
    );
  } else {
    await interaction.update(msg(claimedPanel(channelId, interaction.user), { allowedMentions: noMentions }));
  }
  await editStaffNotice(
    interaction.guild,
    ticket,
    msg(claimedPanel(channelId, interaction.user), { allowedMentions: noMentions }),
    interaction.message.id,
  );

  // se o clique veio do canal da staff, avisa dentro do ticket
  if (interaction.channelId !== channelId) {
    const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
    if (channel) {
      await channel.send({
        embeds: [
          baseEmbed({ description: `🙋 ${interaction.user} assumiu este ticket.`, color: COLORS.success }),
        ],
        allowedMentions: noMentions,
      });
    }
  }
}

// ---------- chamar staff aleatorio ----------

async function callStaff(interaction) {
  const g = db.getGuild(interaction.guildId);
  const ticket = g.tickets[interaction.channelId];
  if (!ticket || !ticket.open) {
    return interaction.reply({ embeds: [errorEmbed('Isto nao e um ticket aberto.')], ...ephemeral });
  }
  if (ticket.claimedBy) {
    return interaction.reply({
      embeds: [errorEmbed(`Este ticket ja tem um responsavel: <@${ticket.claimedBy}>.`)],
      allowedMentions: noMentions,
      ...ephemeral,
    });
  }

  const last = callStaffCooldown.get(interaction.channelId) ?? 0;
  const wait = CALL_STAFF_COOLDOWN_MS - (Date.now() - last);
  if (wait > 0) {
    return interaction.reply({
      embeds: [errorEmbed(`Aguarde ${Math.ceil(wait / 1000)}s para chamar a staff novamente.`)],
      ...ephemeral,
    });
  }

  const staffRoleIds = asRoleIds([
    ...asRoleIds(g.settings.roles.staff),
    ...asRoleIds(g.settings.roles.ticket_responder),
  ]);
  const staffRoles = staffRoleIds
    .map((roleId) => interaction.guild.roles.cache.get(roleId))
    .filter(Boolean);
  if (!staffRoles.length) {
    return interaction.reply({ embeds: [errorEmbed('Cargo de staff nao configurado.')], ...ephemeral });
  }

  await interaction.deferReply();
  try {
    await interaction.guild.members.fetch(); // precisa do intent "Server Members"
  } catch (error) {
    console.error(`[ticket] falha ao carregar membros para chamar a staff em ${interaction.channelId}:`, error);
    return interaction.editReply({
      embeds: [errorEmbed('Não consegui carregar a equipe para encaminhar o chamado. Confira se o bot tem o intent Server Members.')],
    });
  }
  const candidates = [...new Map(staffRoles.flatMap((role) => [...role.members.values()])
    .filter(
    (m) => !m.user.bot && m.id !== interaction.user.id,
    )
    .map((member) => [member.id, member])).values()];
  if (candidates.length === 0) {
    return interaction.editReply({ embeds: [errorEmbed('Nenhum membro da staff disponivel no momento.')] });
  }

  // sorteia a ordem e avisa por mensagem privada; se o privado de um estiver fechado, tenta o proximo
  const order = [...candidates].sort(() => Math.random() - 0.5);
  const link = `https://discord.com/channels/${interaction.guildId}/${interaction.channelId}`;
  const dmPanel = panel({
    title: '📣 Chamado de ticket',
    color: COLORS.warning,
    description:
      `${interaction.user} precisa de atendimento no ticket de **${TIPOS[ticket.tipo]?.label ?? 'suporte'}** ` +
      `(<#${interaction.channelId}>) em **${interaction.guild.name}**.\n` +
      'Use o botão abaixo para ir direto ao ticket e, lá, clique em **Reivindicar** para assumir.',
    footer: interaction.guild.name,
    buttons: [btn({ label: 'Ir ao ticket', emoji: '🎫', url: link })],
  });
  let chosen = null;
  for (const member of order) {
    try {
      await member.send(msg(dmPanel, { allowedMentions: noMentions }));
      chosen = member;
      break;
    } catch {
      /* privado fechado: tenta o proximo */
    }
  }
  if (!chosen) {
    return interaction.editReply({
      embeds: [errorEmbed('Não consegui avisar ninguém da staff por mensagem privada (todos estão com o privado fechado). Tente de novo mais tarde ou aguarde no ticket.')],
    });
  }
  callStaffCooldown.set(interaction.channelId, Date.now());

  const container = panel({
    title: '📣 Staff chamada',
    color: COLORS.warning,
    description: `${interaction.user} chamou a staff. Um membro foi avisado por mensagem privada.\nQuem for atender pode clicar em **Reivindicar**.`,
    buttons: [claimButton(interaction.channelId)],
  });
  return interaction.editReply(msg(container, { allowedMentions: noMentions }));
}

// ---------- fechar ----------

async function closeTicket(interaction) {
  const g = db.getGuild(interaction.guildId);
  const ticket = g.tickets[interaction.channelId];
  if (!ticket || !ticket.open) {
    return interaction.reply({ embeds: [errorEmbed('Isto nao e um ticket aberto.')], ...ephemeral });
  }
  const isTelador = ticket.tipo === 'telagem' && hasAnyRole(interaction.member, [
    ...asRoleIds(g.settings.roles.telador),
    ...asRoleIds(g.settings.roles.ticket_telagem_responder),
  ]);
  const isJournalist = ticket.tipo === 'lider' && hasAnyRole(interaction.member, g.settings.roles.jornalista);
  const ticketOwnerIds = new Set([ticket.userId, ...asRoleIds(ticket.leaderUserIds)]);
  if (!canWorkTickets(interaction.member, interaction.guildId) && !isTelador && !isJournalist && !ticketOwnerIds.has(interaction.user.id)) {
    return interaction.reply({
      embeds: [errorEmbed('So a staff ou quem abriu o ticket pode fecha-lo.')],
      ...ephemeral,
    });
  }

  return finishTicket(interaction.guild, ticket, interaction.channel, interaction.user, interaction);
}

async function deleteTicket(interaction) {
  const g = db.getGuild(interaction.guildId);
  const ticket = g.tickets[interaction.channelId];
  if (!ticket) {
    return interaction.reply({ embeds: [errorEmbed('Este canal não está registrado como ticket.')], ...ephemeral });
  }
  if (!canDeleteTicket(interaction.member, interaction.guildId)) {
    return interaction.reply({
      embeds: [errorEmbed('Apenas a staff ou o cargo configurado para apagar tickets pode apagá-los.')],
      ...ephemeral,
    });
  }
  if (ticket.open !== false || !ticket.closedAt) {
    return interaction.reply({
      embeds: [errorEmbed('Feche o ticket antes de apagá-lo.')],
      ...ephemeral,
    });
  }

  await interaction.deferReply(ephemeral);
  try {
    await interaction.channel.delete(`Ticket apagado por ${interaction.user.tag} (${interaction.user.id})`);
  } catch (err) {
    console.error(`[ticket] falha ao apagar ${ticket.channelId}:`, err);
    return interaction.editReply({
      embeds: [errorEmbed('Não consegui apagar o canal do ticket. Confira as permissões do bot.')],
    });
  }

  const now = Date.now();
  ticket.open = false;
  ticket.deletedBy = interaction.user.id;
  ticket.deletedAt = now;
  if (!ticket.closedAt) {
    ticket.closedBy = interaction.user.id;
    ticket.closedAt = now;
  }
  db.save();

  const logChannelId = g.settings.channels.ticket_logs;
  const logChannel = logChannelId
    ? await interaction.guild.channels.fetch(logChannelId).catch(() => null)
    : null;
  if (logChannel) {
    try {
      await logChannel.send({
        embeds: [
          baseEmbed({ title: `🗑️ Ticket apagado (${TIPOS[ticket.tipo]?.label ?? ticket.tipo})`, color: COLORS.error }).addFields(
            { name: 'Aberto por', value: `<@${ticket.userId}>`, inline: true },
            { name: 'Reivindicado por', value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'Ninguem', inline: true },
            { name: 'Apagado por', value: `<@${interaction.user.id}>`, inline: true },
            { name: 'ID do canal', value: ticket.channelId },
          ),
        ],
        allowedMentions: noMentions,
      });
    } catch (err) {
      console.error(`[ticket] falha ao registrar a exclusão de ${ticket.channelId}:`, err);
    }
  } else if (logChannelId) {
    console.error(`[ticket] canal de logs ${logChannelId} não foi encontrado.`);
  }

  return interaction.editReply({ embeds: [successEmbed('Ticket apagado e registrado no histórico.')] });
}

async function finishTicket(guild, ticket, channel, closer, interaction = null) {
  const g = db.getGuild(guild.id);
  const closerId = interaction ? interaction.user.id : 'system';
  const closerLabel = interaction ? `${closer}` : String(closer);
  ticket.open = false;
  ticket.closedBy = closerId;
  ticket.closedAt = Date.now();
  db.save();

  const closedMessage = msg(closedPanel(ticket, closerLabel), { allowedMentions: noMentions });
  if (interaction) {
    try {
      await interaction.update(closedMessage);
    } catch (err) {
      console.error(`[ticket] não consegui atualizar o container fechado de ${ticket.channelId}:`, err);
    }
  } else {
    const savedMessage = ticket.panelMsgId
      ? await channel.messages.fetch(ticket.panelMsgId).catch(() => null)
      : null;
    try {
      if (savedMessage) await savedMessage.edit(closedMessage);
      else await channel.send(closedMessage);
    } catch (err) {
      console.error(`[ticket] não consegui atualizar o container do ticket ${ticket.channelId}:`, err);
    }
  }

  await editStaffNotice(guild, ticket, closedMessage, interaction?.message?.id);

  const logChannelId = g.settings.channels.ticket_logs;
  const logChannel = logChannelId
    ? await guild.channels.fetch(logChannelId).catch(() => null)
    : null;
  if (logChannel) {
    const def = TIPOS[ticket.tipo];
    const closedBy = interaction ? `${interaction.user}` : 'Fechamento automático diário (00:00, horário de Brasília)';
    try {
      await logChannel.send({
        embeds: [
          baseEmbed({ title: `🔒 Ticket fechado (${def.label})`, color: COLORS.error }).addFields(
            { name: 'Aberto por', value: `<@${ticket.userId}>`, inline: true },
            { name: 'Reivindicado por', value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'Ninguem', inline: true },
            { name: 'Fechado por', value: closedBy, inline: true },
          ),
        ],
        allowedMentions: noMentions,
      });
    } catch (err) {
      console.error(`[ticket] não consegui registrar o fechamento de ${ticket.channelId}:`, err);
    }
  } else if (logChannelId) {
    console.error(`[ticket] canal de logs ${logChannelId} não foi encontrado.`);
  }

  const staffRole = g.settings.roles.staff;
  const viewerRoles = asRoleIds(g.settings.roles.ticket_viewer);
  const deleteRoles = asRoleIds(g.settings.roles.ticket_delete);
  const responderRoles = asRoleIds(g.settings.roles.ticket_responder);
  const teladorRoles = ticket.tipo === 'telagem' ? asRoleIds(g.settings.roles.telador) : [];
  const journalistRoles = ticket.tipo === 'lider' ? asRoleIds(g.settings.roles.jornalista) : [];
  const problems = await archiveChannel(channel, {
    userIds: [...new Set([ticket.userId, ...asRoleIds(ticket.leaderUserIds), ...(ticket.addedMembers ?? [])])],
    viewerRoleIds: [...new Set([
      ...asRoleIds(staffRole),
      ...viewerRoles,
      ...deleteRoles,
      ...responderRoles,
      ...teladorRoles,
      ...journalistRoles,
    ])],
    name: `fechado-${channel.name}`,
    categoryId: ticket.tipo === 'telagem'
      ? g.settings.channels.ticket_telagem_arquivo_categoria ?? g.settings.channels.ticket_arquivo_categoria
      : g.settings.channels.ticket_arquivo_categoria,
    reason: `Ticket fechado por ${closerLabel}`,
  });
  ticket.archivedAt = Date.now();
  db.save();
  if (problems.length) {
    console.error('[ticket] arquivamento incompleto:', problems);
    if (interaction) {
      await interaction.followUp({
        embeds: [
          errorEmbed(
            'Nao consegui arquivar tudo (confira as permissoes do bot: Gerenciar canais e cargos). ' +
              'Quem abriu o ticket pode ainda estar vendo o canal.',
          ),
        ],
        ...ephemeral,
      }).catch(() => {});
    }
  }
}

async function closeAllOpenTickets(client) {
  let complete = true;
  for (const guild of client.guilds.cache.values()) {
    const g = db.getGuild(guild.id);
    for (const ticket of Object.values(g.tickets).filter((entry) => entry.open)) {
      try {
        const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
        if (!channel) {
          ticket.open = false;
          ticket.closedBy = 'system';
          ticket.closedAt = Date.now();
          db.save();
          console.warn(`[ticket] canal ${ticket.channelId} não encontrado durante o fechamento diário; ticket marcado como fechado.`);
          continue;
        }
        await finishTicket(
          guild,
          ticket,
          channel,
          'fechamento automático diário (00:00, horário de Brasília)',
        );
      } catch (err) {
        complete = false;
        console.error(`[ticket] falha no fechamento diário do ticket ${ticket.channelId}:`, err);
      }
    }
  }
  return complete;
}

async function syncTicketRole(guild, previousRoleId, nextRoleId, { canRespond = false } = {}) {
  const g = db.getGuild(guild.id);
  const result = { updated: 0, failed: [] };
  const asIds = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : []).filter(Boolean))];
  const previous = asIds(previousRoleId);
  const next = asIds(nextRoleId);
  const protectedRoleIds = new Set([
    ...asIds(g.settings.roles.staff),
    ...asIds(g.settings.roles.ticket_viewer),
    ...asIds(g.settings.roles.ticket_delete),
    ...asIds(g.settings.roles.ticket_responder),
    ...asIds(g.settings.roles.ticket_telagem_viewer),
    ...asIds(g.settings.roles.ticket_telagem_responder),
    ...Object.values(TIPOS).flatMap((type) => asIds(type.roleKey && g.settings.roles[type.roleKey])),
  ].filter(Boolean));
  const ticketsToSync = canRespond
    ? Object.values(g.tickets).filter((ticket) => ticket.open)
    : Object.values(g.tickets);
  for (const ticket of ticketsToSync) {
    try {
      const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
      if (!channel?.permissionOverwrites) {
        throw new Error('Canal inexistente ou sem suporte a permissões.');
      }
      const responderRoleIds = TIPOS[ticket.tipo]?.roleKey
        ? asIds(g.settings.roles[TIPOS[ticket.tipo].roleKey])
        : asIds(g.settings.roles.staff);
      const fullAccessRoleIds = new Set([
        ...asIds(g.settings.roles.staff),
        ...responderRoleIds,
        ...asIds(g.settings.roles.ticket_responder),
        ...(canRespond ? next : []),
      ].filter(Boolean));
      for (const roleId of next) {
        const canSend = canRespond || fullAccessRoleIds.has(roleId);
        await channel.permissionOverwrites.edit(
          roleId,
          {
            ViewChannel: true,
            ReadMessageHistory: true,
            SendMessages: canSend,
            AttachFiles: canSend,
          },
          { reason: 'Atualização do cargo que pode visualizar tickets' },
        );
      }
      for (const roleId of previous) {
        if (!next.includes(roleId) && !protectedRoleIds.has(roleId)) {
          await channel.permissionOverwrites.delete(
            roleId,
            'Cargo de visualização de tickets substituído',
          );
        }
      }
      result.updated += 1;
    } catch (err) {
      console.error(`[ticket] falha ao atualizar o cargo de visualização em ${ticket.channelId}:`, err);
      result.failed.push(ticket.channelId);
    }
  }
  return result;
}

async function syncTelagemRole(guild, previousRoles, nextRoles, { canRespond = false } = {}) {
  const g = db.getGuild(guild.id);
  const previous = asRoleIds(previousRoles);
  const next = asRoleIds(nextRoles);
  const groupKey = canRespond ? 'ticket_telagem_responder' : 'ticket_telagem_viewer';
  const currentRoles = asRoleIds(g.settings.roles[groupKey]);
  const protectedRoles = new Set([
    ...asRoleIds(g.settings.roles.staff),
    ...asRoleIds(g.settings.roles.telador),
    ...asRoleIds(g.settings.roles.ticket_viewer),
    ...asRoleIds(g.settings.roles.ticket_delete),
    ...asRoleIds(g.settings.roles.ticket_responder),
    ...asRoleIds(g.settings.roles[canRespond ? 'ticket_telagem_viewer' : 'ticket_telagem_responder']),
  ]);
  const result = { updated: 0, failed: [] };
  for (const ticket of Object.values(g.tickets).filter((entry) => entry.tipo === 'telagem' && entry.open)) {
    try {
      const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
      if (!channel?.permissionOverwrites) throw new Error('Canal de telagem inexistente ou sem suporte a permissões.');
      for (const roleId of previous) {
        if (!next.includes(roleId) && !currentRoles.includes(roleId) && !protectedRoles.has(roleId) && channel.permissionOverwrites.cache.has(roleId)) {
          await channel.permissionOverwrites.delete(roleId, 'Cargo de atendimento de telagem substituído');
        }
      }
      for (const roleId of next) {
        await channel.permissionOverwrites.edit(roleId, canRespond
          ? {
              ViewChannel: true,
              SendMessages: true,
              ReadMessageHistory: true,
              AttachFiles: true,
            }
          : {
              ViewChannel: true,
              SendMessages: false,
              ReadMessageHistory: true,
              AttachFiles: false,
            });
      }
      result.updated += 1;
    } catch (error) {
      console.error(`[ticket] falha ao atualizar acesso de telagem em ${ticket.channelId}:`, error);
      result.failed.push(ticket.channelId);
    }
  }
  return result;
}

async function refreshOpenTicketPanels(guild) {
  const g = db.getGuild(guild.id);
  const result = { updated: 0, failed: [] };
  for (const ticket of Object.values(g.tickets).filter((entry) => entry.open)) {
    try {
      const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
      if (!channel || !ticket.panelMsgId) continue;
      const message = await channel.messages.fetch(ticket.panelMsgId).catch(() => null);
      if (!message) continue;
      const def = TIPOS[ticket.tipo];
      if (!def) continue;
      const responderRoleIds = def.roleKey
        ? asRoleIds(g.settings.roles[def.roleKey])
        : asRoleIds(g.settings.roles.staff);
      await message.edit(msg([
        text(`<@${ticket.userId}>`),
        ticketPanel(
          `<@${ticket.userId}>`,
          def,
          ticket.answers ?? null,
          responderRoleIds,
          ticket.channelId,
          ticket.claimedBy,
        ),
      ], { allowedMentions: noMentions }));
      result.updated += 1;
    } catch (err) {
      console.error(`[ticket] falha ao atualizar o painel ${ticket.panelMsgId ?? ticket.channelId}:`, err);
      result.failed.push(ticket.channelId);
    }
  }
  return result;
}

// ---------- roteador ----------

module.exports = {
  prefix: 'ticket',

  async handle(interaction) {
    const [, action, arg] = interaction.customId.split(':');

    if (action === 'open') {
      if (arg === 'recrutamento') return interaction.showModal(recruitmentModal());
      if (arg === 'telagem') return openTicket(interaction, 'telagem', null);
      if (arg === 'parceria') return openTicket(interaction, 'parceria', null);
      if (arg === 'suporte') return openTicket(interaction, 'suporte', null);
      return interaction.reply({
        embeds: [errorEmbed('Esse tipo de ticket não existe.')],
        ...ephemeral,
      });
    }

    if (action === 'modal' && interaction.isModalSubmit()) {
      const f = (id) => interaction.fields.getTextInputValue(id).trim();
      return openTicket(interaction, 'recrutamento', {
        nome: f('nome'),
        idade: f('idade'),
        experiencia: f('experiencia'),
        motivo: f('motivo'),
        disponibilidade: f('disponibilidade'),
      });
    }

    if (action === 'claim') return claimTicket(interaction, arg);
    if (action === 'callstaff') return callStaff(interaction);
    if (action === 'close') return closeTicket(interaction);
    if (action === 'delete') return deleteTicket(interaction);
  },
  closeAllOpenTickets,
  syncTicketRole,
  syncTicketViewerRole: syncTicketRole,
  syncTelagemRole,
  refreshOpenTicketPanels,
  async createLeaderInterviewTicket(guild, { mode, leaderIds }) {
    const g = db.getGuild(guild.id);
    const def = TIPOS.lider;
    const categoryId = g.settings.channels[def.categoryKey];
    const category = categoryId ? await guild.channels.fetch(categoryId).catch(() => null) : null;
    if (!category || category.type !== ChannelType.GuildCategory) {
      return { error: 'Configure uma categoria válida em /select_channel → ticket_recrutamento_categoria.' };
    }
    const configuredJournalistRoleIds = asRoleIds(g.settings.roles.jornalista);
    const journalistRoleIds = (await Promise.all(
      configuredJournalistRoleIds.map((id) => guild.roles.fetch(id).catch(() => null)),
    )).filter(Boolean).map((role) => role.id);
    if (!journalistRoleIds.length) {
      return { error: 'Configure um cargo de jornalista válido em /select_cargo → jornalista.' };
    }
    const validMembers = (await Promise.all(
      [...new Set(leaderIds)].map((id) => guild.members.fetch(id).catch(() => null)),
    )).filter(Boolean);
    if (!validMembers.length) return { error: 'Não encontrei os jogadores do Top 1 neste servidor.' };

    const wantedRoleIds = asRoleIds([
      ...journalistRoleIds,
      ...asRoleIds(g.settings.roles.staff),
      ...asRoleIds(g.settings.roles.ticket_responder),
      ...asRoleIds(g.settings.roles.ticket_viewer),
      ...asRoleIds(g.settings.roles.ticket_delete),
    ]);
    const existingRoleIds = new Set((await Promise.all(
      wantedRoleIds.map((id) => guild.roles.fetch(id).catch(() => null)),
    )).filter(Boolean).map((role) => role.id));
    const staffRoleIds = asRoleIds([
      ...asRoleIds(g.settings.roles.staff),
      ...asRoleIds(g.settings.roles.ticket_responder),
    ]).filter((id) => existingRoleIds.has(id));
    const viewerRoleIds = asRoleIds([
      ...asRoleIds(g.settings.roles.ticket_viewer),
      ...asRoleIds(g.settings.roles.ticket_delete),
    ]).filter((id) => existingRoleIds.has(id) && !staffRoleIds.includes(id) && !journalistRoleIds.includes(id));
    const memberRoleIds = [...new Set([...journalistRoleIds, ...staffRoleIds])];
    const basePermissions = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.AttachFiles,
      PermissionFlagsBits.EmbedLinks,
    ];
    const channel = await guild.channels.create({
      name: `jornal-top1-${mode}-${validMembers[0].user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'player'}`,
      type: ChannelType.GuildText,
      parent: category.id,
      topic: `Entrevista do Top 1 ${mode} · criado automaticamente`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, type: 0, deny: [PermissionFlagsBits.ViewChannel] },
        ...validMembers.map((member) => ({ id: member.id, type: 1, allow: basePermissions })),
        ...memberRoleIds.map((id) => ({ id, type: 0, allow: basePermissions })),
        ...viewerRoleIds.map((id) => ({
          id,
          type: 0,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
          deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles],
        })),
        {
          id: guild.members.me?.id ?? guild.client.user.id,
          type: 1,
          allow: [...basePermissions, PermissionFlagsBits.ManageChannels],
        },
      ],
    });
    const ticket = {
      channelId: channel.id,
      userId: validMembers[0].id,
      tipo: 'lider',
      leaderMode: mode,
      leaderUserIds: validMembers.map((member) => member.id),
      open: true,
      claimedBy: null,
      openedAt: Date.now(),
      answers: null,
      addedMembers: [],
      staffMsg: null,
    };
    g.tickets[channel.id] = ticket;
    db.save();
    try {
      const users = validMembers.map((member) => `<@${member.id}>`).join(' e ');
      const message = await channel.send({
        ...msg([
          text(journalistRoleIds.map((id) => `<@&${id}>`).join(' ')),
          ticketPanel(users, def, null, journalistRoleIds, channel.id),
        ]),
        allowedMentions: { users: validMembers.map((member) => member.id), roles: journalistRoleIds },
      });
      ticket.panelMsgId = message.id;
      db.save();
    } catch (error) {
      delete g.tickets[channel.id];
      db.save();
      await channel.delete('Falha ao publicar o painel do ticket de liderança').catch((deleteError) =>
        console.error(`[ticket] não consegui limpar o ticket incompleto ${channel.id}:`, deleteError.message),
      );
      throw error;
    }
    return { channel, ticket };
  },
};
