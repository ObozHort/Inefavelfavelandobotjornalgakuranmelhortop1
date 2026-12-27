const crypto = require('crypto');
const {
  ActionRowBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const db = require('../db');
const store = require('../store');
const { COLORS } = require('../config');
const { isStaff } = require('../utils/permissions');
const { baseEmbed, successEmbed, errorEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');
const gangs = require('../utils/gangs');
const service = require('../utils/gangService');
const {
  pendingGangEnlistmentPhotos,
  enlistmentIntroMessages,
} = require('../utils/gangEnlistmentUploads');
const { logAudit } = require('../utils/audit');

const ephemeral = { flags: MessageFlags.Ephemeral };
const noMentions = { parse: [] };
const approving = new Set(); // evita aprovar a mesma gangue 2x com cliques simultaneos
const submittingEnlistments = new Set();
const enlistmentKey = (guildId, userId) => `${guildId}:${userId}`;

// solicitacao pendente ou gangue em que o usuario ja esta (1 gangue por pessoa)
const blockingGang = (guildId, userId) =>
  store.ownedActive(guildId, userId) ?? store.gangOfUser(guildId, userId);

const fail = (interaction, description) =>
  interaction.reply({ embeds: [errorEmbed(description)], ...ephemeral });

// espera depois de sair de uma gangue: texto para avisar, ou null se esta livre
const waitText = (guildId, userId) => {
  const until = store.cooldownUntil(guildId, userId, 'member');
  return until ? `Voce saiu de uma gangue ha pouco e ainda esta em espera. Libera <t:${Math.floor(until / 1000)}:R> (<t:${Math.floor(until / 1000)}:f>).` : null;
};

// Canais configurados com /select_channel. Retorna null se faltar algum.
function gangChannelIds(g) {
  const approval = g.settings.channels.gangue_aprovacao;
  const announce = g.settings.channels.gangue_anuncio;
  return approval && announce ? { approval, announce } : null;
}

const dmUser = (client, userId, embed) => service.dmUser(client, userId, { embeds: [embed] });

// ---------- paineis ----------

// Pedido na fila da administracao. Muda conforme o status da gangue.
function requestPanel(gang) {
  const pending = gang.status === 'pending';
  const approved = gang.status === 'approved';

  const fields = [
    { name: 'Solicitante', value: `<@${gang.ownerId}>` },
    { name: 'Nome da gangue', value: gang.name },
    { name: 'Nome do cargo', value: gang.roleName },
    { name: 'Convite', value: gang.invite },
    { name: 'Membros informados', value: `${gang.declaredMembers}` },
    { name: 'Verificacao automatica', value: gang.verification },
  ];
  if (!pending) {
    fields.push({
      name: approved ? 'Aprovada por' : 'Recusada por',
      value: `<@${gang.decidedBy}>`,
    });
    if (!approved && gang.rejectReason) fields.push({ name: 'Motivo', value: gang.rejectReason });
  }

  return panel({
    title: pending ? '📥 Solicitacao de gangue' : approved ? '✅ Gangue aprovada' : '❌ Solicitacao recusada',
    color: pending ? COLORS.warning : approved ? COLORS.success : COLORS.error,
    fields,
    image: gang.photoUrl,
    buttons: pending
      ? [
          btn({ id: `gang:approve:${gang.id}`, label: 'Aprovar', emoji: '✅', style: ButtonStyle.Success }),
          btn({ id: `gang:reject:${gang.id}`, label: 'Recusar', emoji: '❌', style: ButtonStyle.Danger }),
        ]
      : [],
  });
}

// ---------- alistamento: botao "Adicionar gangue" ----------

function enlistmentIntroPanel(guildId, guildName, disabled = false) {
  return panel({
    title: '🏴 Alistamento de gangue',
    description: `Voce iniciou o alistamento de uma gangue em **${guildName}**.`,
    fields: [
      {
        name: 'Tenha em maos',
        value:
          '• Link de convite **permanente** do servidor da gangue\n' +
          '• Nome da gangue\n' +
          '• Nome do cargo da gangue\n' +
          '• Quantidade de membros\n' +
          '• (Opcional) Foto da gangue para enviar como anexo depois do formulario\n' +
          '• (Opcional) Nome, cor e foto de cada **divisao** da gangue, adicionadas na proxima etapa',
      },
    ],
    buttons: [
      btn({
        id: `gang:start:${guildId}`,
        label: 'Iniciar alistamento',
        emoji: '📝',
        style: ButtonStyle.Success,
        disabled,
      }),
    ],
  });
}

async function startEnlistment(interaction) {
  const g = db.getGuild(interaction.guildId);

  if (!gangChannelIds(g)) {
    return fail(
      interaction,
      'O sistema de gangues ainda nao foi configurado. Avise um administrador ' +
        '(`/select_channel` para `gangue_aprovacao` e `gangue_anuncio`).',
    );
  }

  const current = blockingGang(interaction.guildId, interaction.user.id);
  if (current) {
    return fail(
      interaction,
      current.status === 'pending'
        ? 'Voce ja tem uma solicitacao em analise. Aguarde a decisao da administracao.'
        : `Voce ja esta na gangue **${current.name}**. Saia ou dissolva-a antes de registrar outra.`,
    );
  }

  const waiting = waitText(interaction.guildId, interaction.user.id);
  if (waiting) return fail(interaction, waiting);

  try {
    await interaction.user.send(msg(enlistmentIntroPanel(
      interaction.guildId,
      interaction.guild.name,
    )));
  } catch {
    return fail(
      interaction,
      'Nao consegui te enviar mensagem no privado. Ative as mensagens diretas deste servidor ' +
        '(Configuracoes de privacidade) e clique de novo.',
    );
  }

  return interaction.reply({
    embeds: [successEmbed('Enviei uma mensagem no seu privado para iniciar o alistamento.')],
    ...ephemeral,
  });
}

// ---------- alistamento: botao dentro da DM abre o modal ----------

function enlistmentModal(guildId) {
  const input = (id, label, placeholder, maxLength, required = true) =>
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId(id)
        .setLabel(label)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder(placeholder)
        .setRequired(required)
        .setMaxLength(maxLength),
    );

  return new ModalBuilder()
    .setCustomId(`gang:modal:${guildId}`)
    .setTitle('Alistamento de gangue')
    .addComponents(
      input('convite', 'Link de convite permanente do servidor', 'https://discord.gg/seuconvite', 100),
      input('nome', 'Nome da gangue', 'Ex: Los Santos Vagos', 50),
      input('cargo', 'Nome do cargo da gangue', 'Ex: Vagos', 50),
      input('membros', 'Quantidade de membros', 'Ex: 25', 7),
    );
}

async function openModal(interaction, guildId) {
  const guild = await interaction.client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return fail(interaction, 'Nao encontrei o servidor desse alistamento.');

  const member = await guild.members.fetch(interaction.user.id).catch(() => null);
  if (!member) return fail(interaction, `Voce nao esta mais em **${guild.name}**.`);

  const current = blockingGang(guildId, interaction.user.id);
  if (current) {
    return fail(
      interaction,
      current.status === 'pending'
        ? 'Voce ja tem uma solicitacao em analise.'
        : `Voce ja esta na gangue **${current.name}**.`,
    );
  }

  const waiting = waitText(guildId, interaction.user.id);
  if (waiting) return fail(interaction, waiting);

  if (store.getDraft(interaction.user.id, guildId)) {
    return fail(interaction, 'Voce ja preencheu os dados. Use o botao **Enviar foto** ou conclua sem foto no painel do rascunho.');
  }

  if (interaction.message) {
    enlistmentIntroMessages.set(
      enlistmentKey(guildId, interaction.user.id),
      interaction.message,
    );
  }
  return interaction.showModal(enlistmentModal(guildId));
}

// ---------- alistamento: envio do modal ----------

async function submitEnlistment(interaction, guildId) {
  await interaction.deferReply(ephemeral);
  const { client, user } = interaction;

  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) {
    return interaction.editReply({ embeds: [errorEmbed('Nao encontrei o servidor desse alistamento.')] });
  }
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) {
    return interaction.editReply({ embeds: [errorEmbed(`Voce nao esta mais em **${guild.name}**.`)] });
  }

  const g = db.getGuild(guildId);
  const ids = gangChannelIds(g);
  if (!ids) {
    return interaction.editReply({
      embeds: [errorEmbed('O sistema de gangues nao esta configurado. Avise um administrador.')],
    });
  }
  if (waitText(guildId, user.id)) {
    return interaction.editReply({ embeds: [errorEmbed(waitText(guildId, user.id))] });
  }
  if (blockingGang(guildId, user.id)) {
    return interaction.editReply({
      embeds: [errorEmbed('Voce ja tem uma gangue ativa ou uma solicitacao em analise.')],
    });
  }

  const f = (id) => interaction.fields.getTextInputValue(id).trim();
  const input = {
    convite: f('convite'),
    nome: f('nome'),
    cargo: f('cargo'),
    membros: f('membros'),
  };

  // ---- validacao dos campos ----
  const errors = [];
  const code = gangs.parseInviteCode(input.convite);
  if (!code) errors.push('Convite invalido. Use um link como `https://discord.gg/abc123`.');
  if (input.nome.length < 2) errors.push('O nome da gangue precisa ter pelo menos 2 caracteres.');
  if (input.cargo.length < 1) errors.push('Informe o nome do cargo.');
  const declared = gangs.parseMemberCount(input.membros);
  if (declared === null) errors.push('Quantidade de membros invalida. Use apenas numeros.');

  if (store.nameTaken(guildId, input.nome)) {
    errors.push('Ja existe uma gangue (ou solicitacao) com esse nome.');
  }
  if (code && store.inviteTaken(guildId, code)) {
    errors.push('Esse convite ja esta registrado em outra gangue.');
  }
  if (
    store.roleNameTaken(guildId, input.cargo) ||
    guild.roles.cache.some((r) => r.name.toLowerCase() === input.cargo.toLowerCase())
  ) {
    errors.push('Ja existe um cargo com esse nome no servidor. Escolha outro.');
  }

  if (errors.length) {
    return interaction.editReply({
      embeds: [errorEmbed(`${errors.map((e) => `• ${e}`).join('\n')}\n\nClique em **Iniciar alistamento** para tentar de novo.`)],
    });
  }

  // ---- verificacao do convite ----
  const info = await gangs.inspectInvite(client, code);
  if (info.state === 'invalid') {
    return interaction.editReply({
      embeds: [errorEmbed('Esse convite nao existe ou expirou. Gere um convite **permanente** e tente de novo.')],
    });
  }
  if (info.state === 'ok' && !info.permanent) {
    return interaction.editReply({
      embeds: [
        errorEmbed(
          'Esse convite expira. Gere um convite **permanente** (expiracao: "Nunca") e tente de novo.',
        ),
      ],
    });
  }

  const draft = {
    gang: {
      name: input.nome,
      roleName: input.cargo,
      invite: `https://discord.gg/${code}`,
      inviteCode: code,
      photoUrl: '',
      declaredMembers: declared,
      verification: gangs.describeVerification(info, declared),
    },
  };
  store.saveDraft(user.id, guildId, draft);
  if (pendingGangEnlistmentPhotos.get(user.id)?.guildId === guildId) {
    pendingGangEnlistmentPhotos.delete(user.id);
  }
  const introMessage = enlistmentIntroMessages.get(enlistmentKey(guildId, user.id));
  if (introMessage) {
    try {
      await introMessage.edit(msg(enlistmentIntroPanel(guildId, guild.name, true)));
    } catch (error) {
      console.error(`[gangs] não consegui desativar o botão inicial de alistamento de ${user.id}:`, error);
    }
  }
  return interaction.editReply(msg(draftPanel(guildId, guild.name, draft)));
}

// ---------- alistamento: envio ----------

function draftPanel(guildId, guildName, draft, notice) {
  const hasPhoto = Boolean(draft.gang.photoUrl);
  return panel({
    title: `🏴 ${draft.gang.name} · ${hasPhoto ? 'pronta para enviar' : 'dados preenchidos'}`,
    color: COLORS.main,
    description:
      (notice ? `${notice}\n\n` : '') +
      `Solicitação para **${guildName}**. As divisões poderão ser criadas pelo líder ou vice após a aprovação.` +
      (hasPhoto ? '\n\nFoto anexada.' : '\n\nA foto é opcional. Envie-a agora ou conclua sem foto.'),
    fields: [
      { name: 'Cargo', value: draft.gang.roleName },
      { name: 'Membros informados', value: String(draft.gang.declaredMembers) },
    ],
    image: draft.gang.photoUrl,
    buttons: hasPhoto
      ? [
          btn({ id: `gang:send:${guildId}`, label: 'Enviar solicitacao', emoji: '📨', style: ButtonStyle.Success }),
          btn({ id: `gang:draftcancel:${guildId}`, label: 'Cancelar', emoji: '✖️', style: ButtonStyle.Danger }),
        ]
      : [
          btn({ id: `gang:photo:${guildId}`, label: 'Enviar foto', emoji: '📷', style: ButtonStyle.Success }),
          btn({ id: `gang:send:${guildId}`, label: 'Concluir sem foto', emoji: '⏭️' }),
          btn({ id: `gang:draftcancel:${guildId}`, label: 'Cancelar', emoji: '✖️', style: ButtonStyle.Danger }),
        ],
  });
}

const expired = (interaction) =>
  interaction.reply({
    embeds: [errorEmbed('Esse rascunho expirou. Clique em **Iniciar alistamento** para começar de novo.')],
    ...ephemeral,
  });

async function draftCancel(interaction, guildId) {
  store.deleteDraft(interaction.user.id, guildId);
  if (pendingGangEnlistmentPhotos.get(interaction.user.id)?.guildId === guildId) {
    pendingGangEnlistmentPhotos.delete(interaction.user.id);
  }
  const key = enlistmentKey(guildId, interaction.user.id);
  const introMessage = enlistmentIntroMessages.get(key);
  if (introMessage) {
    try {
      const guild = await interaction.client.guilds.fetch(guildId);
      await introMessage.edit(msg(enlistmentIntroPanel(guildId, guild.name)));
    } catch (error) {
      console.error(`[gangs] não consegui reativar o botão de alistamento de ${interaction.user.id}:`, error);
    }
    enlistmentIntroMessages.delete(key);
  }
  return interaction.update(
    msg(panel({ title: 'Alistamento cancelado', description: 'Nada foi enviado.', color: COLORS.main })),
  );
}

async function submitDraftToApproval(client, user, guildId, draft) {
  const key = enlistmentKey(guildId, user.id);
  if (submittingEnlistments.has(key)) return { busy: true };
  submittingEnlistments.add(key);
  try {
    return await sendDraftToApproval(client, user, guildId, draft);
  } finally {
    submittingEnlistments.delete(key);
  }
}

async function sendDraftToApproval(client, user, guildId, draft) {
  const guild = await client.guilds.fetch(guildId).catch((error) => {
    console.error(`[gangs] não consegui acessar o servidor ${guildId} para enviar o alistamento:`, error);
    return null;
  });
  if (!guild) return { error: 'Nao encontrei o servidor desse alistamento.' };
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return { error: `Voce nao esta mais em **${guild.name}**.` };
  const g = db.getGuild(guildId);
  const ids = gangChannelIds(g);
  if (!ids) return { error: 'O sistema de gangues nao esta configurado. Avise um administrador.' };
  const waiting = waitText(guildId, user.id);
  if (waiting) return { error: waiting };
  if (blockingGang(guildId, user.id)) {
    return { error: 'Voce ja tem uma gangue ativa ou uma solicitacao em analise.' };
  }

  // o tempo passou desde o modal: confere de novo se os nomes e o convite continuam livres
  const gd = draft.gang;
  const clash = [];
  if (store.nameTaken(guildId, gd.name)) clash.push(`a gangue **${gd.name}**`);
  if (store.inviteTaken(guildId, gd.inviteCode)) clash.push('o convite');
  if (
    store.roleNameTaken(guildId, gd.roleName) ||
    guild.roles.cache.some((role) => role.name.toLowerCase() === gd.roleName.toLowerCase())
  ) {
    clash.push('o nome do cargo');
  }
  if (clash.length) {
    return { error: `Nao deu para enviar: ja existe ${clash.join(', ')}. Cancele e refaca o alistamento.` };
  }

  const channel = await guild.channels.fetch(ids.approval).catch((error) => {
    console.error(`[gangs] não consegui acessar o canal de aprovação ${ids.approval}:`, error);
    return null;
  });
  if (!channel?.send) {
    return { error: 'Nao consegui acessar o canal de aprovacao da gangue. Avise um administrador.' };
  }

  const gang = {
    id: crypto.randomUUID(),
    guildId,
    ownerId: user.id,
    ...gd,
    status: 'pending',
    createdAt: Date.now(),
  };
  try {
    store.insertGang(gang);
  } catch (error) {
    console.error('[gangs] falha ao registrar solicitacao no banco:', error);
    return { error: 'Nao consegui registrar a solicitacao da gangue. Confirme os dados e tente novamente.' };
  }

  let sent = null;
  try {
    sent = await channel.send(msg(requestPanel(gang), { allowedMentions: noMentions }));
  } catch (error) {
    console.error('[gangs] falha ao enviar solicitacao:', error);
  }
  if (!sent) {
    store.sql.prepare('DELETE FROM gangs WHERE id = ?').run(gang.id);
    return { error: 'Nao consegui enviar a solicitacao para a administracao. Avise um administrador e tente de novo.' };
  }
  store.updateGang(gang.id, { requestChannelId: channel.id, requestMessageId: sent.id });
  store.deleteDraft(user.id, guildId);
  if (pendingGangEnlistmentPhotos.get(user.id)?.guildId === guildId) {
    pendingGangEnlistmentPhotos.delete(user.id);
  }
  enlistmentIntroMessages.delete(enlistmentKey(guildId, user.id));
  return { gang, guild };
}

async function requestEnlistmentPhoto(interaction, guildId) {
  const draft = store.getDraft(interaction.user.id, guildId);
  if (!draft) return expired(interaction);
  if (draft.gang.photoUrl) return fail(interaction, 'A foto ja foi enviada. Use **Enviar solicitacao** para concluir.');
  if (!interaction.channel?.send) return fail(interaction, 'Nao consegui abrir esta conversa para receber a foto.');

  await interaction.deferUpdate();
  let prompt;
  try {
    prompt = await interaction.channel.send(
      msg(
        panel({
          title: '📷 Envie a foto da gangue',
          description:
            'Anexe a imagem nesta conversa (PNG, JPG, GIF, WEBP ou AVIF). ' +
            'Depois que recebermos a foto, a solicitacao sera enviada automaticamente para a administracao. ' +
            'A foto e opcional: se quiser continuar sem ela, volte ao painel e escolha **Concluir sem foto**.',
          color: COLORS.main,
          buttons: [
            btn({ id: `gang:draftcancel:${guildId}`, label: 'Cancelar alistamento', emoji: '✖️', style: ButtonStyle.Danger }),
          ],
        }),
      ),
    );
  } catch (error) {
    console.error(`[gangs] não consegui publicar o pedido de foto de ${interaction.user.id}:`, error);
    return interaction.followUp({
      embeds: [errorEmbed('Nao consegui pedir a foto nesta conversa. Tente novamente.')],
      ...ephemeral,
    });
  }
  pendingGangEnlistmentPhotos.set(interaction.user.id, {
    guildId,
    promptMessageId: prompt.id,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
  });
  return undefined;
}

async function sendRequest(interaction, guildId) {
  const { client, user } = interaction;
  const draft = store.getDraft(user.id, guildId);
  if (!draft) return expired(interaction);
  await interaction.deferUpdate();
  const result = await submitDraftToApproval(client, user, guildId, draft);
  if (result.busy) {
    return interaction.followUp({ embeds: [errorEmbed('O alistamento ja esta sendo enviado. Aguarde um momento.')], ...ephemeral });
  }
  if (result.error) {
    return interaction.followUp({ embeds: [errorEmbed(result.error)], ...ephemeral });
  }

  return interaction.editReply(
    msg(
      panel({
        title: '📨 Solicitacao enviada',
        color: COLORS.success,
        description:
          `A gangue **${result.gang.name}** foi enviada para a administracao. ` +
          'As divisões poderão ser criadas depois da aprovação pelo líder ou vice. Você recebe uma mensagem aqui no privado quando houver decisão.',
      }),
    ),
  );
}

// ---------- administracao: aprovar ----------

async function approveGang(interaction, gangId) {
  if (!isStaff(interaction.member)) return fail(interaction, 'Apenas a administracao pode aprovar gangues.');

  const g = db.getGuild(interaction.guildId);
  let gang = store.getGang(gangId);
  if (!gang || gang.status !== 'pending') return fail(interaction, 'Essa solicitacao ja foi processada.');
  if (approving.has(gangId)) return fail(interaction, 'Essa solicitacao esta sendo processada. Aguarde.');
  approving.add(gangId);

  try {
    await interaction.deferUpdate();
    const guild = interaction.guild;

    const owner = await guild.members.fetch(gang.ownerId).catch(() => null);
    if (!owner) {
      return interaction.followUp({
        embeds: [errorEmbed('O solicitante saiu do servidor. Recuse a solicitacao.')],
        ...ephemeral,
      });
    }

    // cria os cargos e entrega o cargo da gangue e o de líder ao solicitante
    const createdRoles = [];
    let role;
    let leaderRole;
    let viceRole;
    try {
      role = await guild.roles.create({
        name: gang.roleName,
        mentionable: false,
        reason: `Gangue "${gang.name}" aprovada por ${interaction.user.tag}`,
      });
      createdRoles.push(role);
      leaderRole = await guild.roles.create({
        name: service.leadershipRoleName('Líder', gang.name),
        permissions: [],
        mentionable: false,
        reason: `Cargo de líder da gangue "${gang.name}"`,
      });
      createdRoles.push(leaderRole);
      viceRole = await guild.roles.create({
        name: service.leadershipRoleName('Vice-líder', gang.name),
        permissions: [],
        mentionable: false,
        reason: `Cargo de vice-líder da gangue "${gang.name}"`,
      });
      createdRoles.push(viceRole);
      await service.ensureLeadershipRolesAboveMember(role, leaderRole, viceRole, guild);
      await owner.roles.add(role, `Líder da gangue "${gang.name}"`);
      await owner.roles.add(leaderRole, `Cargo de liderança da gangue "${gang.name}"`);
    } catch (err) {
      console.error('[gangs] falha ao criar/entregar cargos:', err);
      for (const createdRole of createdRoles) await createdRole.delete().catch(() => {});
      return interaction.followUp({
        embeds: [
          errorEmbed(
            'Nao consegui criar ou entregar os cargos. Confira se o bot tem **Gerenciar cargos** ' +
              'e se o cargo do bot esta acima dos cargos que ele precisa dar.',
          ),
        ],
        ...ephemeral,
      });
    }

    gang = store.approveGangRecord(gang.id, {
      status: 'approved',
      code: store.nextCode(gang.guildId),
      roleId: role.id,
      leaderRoleId: leaderRole.id,
      viceRoleId: viceRole.id,
      decidedBy: interaction.user.id,
      decidedAt: Date.now(),
    });
    if (!gang) {
      for (const createdRole of createdRoles) await createdRole.delete().catch(() => {});
      return interaction.followUp({
        embeds: [errorEmbed('A solicitação deixou de estar pendente. Atualize o painel e tente novamente.')],
        ...ephemeral,
      });
    }
    for (const request of store.divisionRequestsOf(gang.id, 'bundled')) {
      store.updateDivisionRequest(request.id, {
        status: 'rejected',
        decidedBy: interaction.user.id,
        rejectReason: 'Divisões devem ser criadas após a aprovação da gangue.',
      });
    }

    let extraLeadershipRolesOk = true;
    try {
      await service.syncLeadershipExtraRoles(guild, gang);
    } catch (err) {
      extraLeadershipRolesOk = false;
      console.error('[gangs] falha ao entregar o cargo adicional de liderança:', err);
    }

    let gladAccessOk = true;
    try {
      await service.grantLeadershipRolesGladAccess(guild, leaderRole, viceRole);
    } catch (err) {
      gladAccessOk = false;
      console.error('[gangs] falha ao liberar acesso dos cargos ao canal de pedidos Glad:', err);
    }

    // anuncio publico
    const announceChannel = g.settings.channels.gangue_anuncio
      ? await guild.channels.fetch(g.settings.channels.gangue_anuncio).catch(() => null)
      : null;
    let announceOk = false;
    if (announceChannel) {
      try {
        const announced = await announceChannel.send(msg(service.announcePanel(gang), { allowedMentions: noMentions }));
        gang = store.updateGang(gang.id, {
          announceChannelId: announceChannel.id,
          announceMessageId: announced.id,
        });
        announceOk = true;
      } catch (err) {
        console.error('[gangs] falha ao postar anuncio:', err);
      }
    }

    await interaction.editReply(msg(requestPanel(gang), { allowedMentions: noMentions }));
    await logAudit(interaction, 'gangue_aprovada', {
      target: gang.id,
      details: { nome: gang.name, codigo: gang.code, solicitante: gang.ownerId },
    });

    if (!announceOk || !gladAccessOk || !extraLeadershipRolesOk) {
      const warnings = [];
      if (!announceOk) {
        warnings.push(
          'nao consegui postar o anuncio. Confira o canal `gangue_anuncio` e as permissoes do bot nele.',
        );
      }
      if (!gladAccessOk) {
        warnings.push(
          'nao consegui liberar o acesso dos cargos de liderança ao canal de pedidos da Glad. ' +
            'Configure `glad_pedidos` com `/select_channel` e confira as permissoes do bot.',
        );
      }
      if (!extraLeadershipRolesOk) {
        warnings.push('nao consegui entregar o cargo adicional de líder/vice. Confira as permissoes do bot e os cargos configurados em `/select_cargo`.');
      }
      await interaction.followUp({
        embeds: [
          errorEmbed(
            `A gangue foi aprovada e o cargo foi entregue, mas ${warnings.join(' Além disso, ')}`,
          ),
        ],
        ...ephemeral,
      });
    }

    await dmUser(
      interaction.client,
      gang.ownerId,
      baseEmbed({
        title: '✅ Gangue aprovada!',
        color: COLORS.success,
        description: `A gangue **${gang.name}** foi aprovada em **${guild.name}**. O cargo **${gang.roleName}** foi entregue a voce. As divisões podem ser criadas pelo hub da gangue.`,
      }),
    );
  } finally {
    approving.delete(gangId);
  }
}

// ---------- administracao: recusar (abre modal pedindo o motivo) ----------

async function rejectPrompt(interaction, gangId) {
  if (!isStaff(interaction.member)) return fail(interaction, 'Apenas a administracao pode recusar gangues.');

  const gang = store.getGang(gangId);
  if (!gang || gang.status !== 'pending') return fail(interaction, 'Essa solicitacao ja foi processada.');

  const modal = new ModalBuilder()
    .setCustomId(`gang:rejectmodal:${gangId}`)
    .setTitle('Recusar gangue')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('motivo')
          .setLabel('Motivo (opcional, o solicitante recebe)')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
          .setMaxLength(500),
      ),
    );
  return interaction.showModal(modal);
}

async function rejectSubmit(interaction, gangId) {
  if (!isStaff(interaction.member)) return fail(interaction, 'Apenas a administracao pode recusar gangues.');

  let gang = store.getGang(gangId);
  if (!gang || gang.status !== 'pending') return fail(interaction, 'Essa solicitacao ja foi processada.');

  for (const r of store.divisionRequestsOf(gang.id, 'bundled')) {
    store.updateDivisionRequest(r.id, {
      status: 'rejected',
      decidedBy: interaction.user.id,
      rejectReason: 'Divisões devem ser criadas após a aprovação da gangue.',
    });
  }
  gang = store.updateGang(gang.id, {
    status: 'rejected',
    decidedBy: interaction.user.id,
    decidedAt: Date.now(),
    rejectReason: interaction.fields.getTextInputValue('motivo').trim() || null,
  });

  const updated = msg(requestPanel(gang), { allowedMentions: noMentions });
  if (interaction.isFromMessage()) await interaction.update(updated);
  else await interaction.reply({ embeds: [successEmbed('Solicitacao recusada.')], ...ephemeral });
  await logAudit(interaction, 'gangue_recusada', {
    target: gang.id,
    details: { nome: gang.name, solicitante: gang.ownerId, motivo: gang.rejectReason || null },
  });

  await dmUser(
    interaction.client,
    gang.ownerId,
    baseEmbed({
      title: '❌ Solicitacao recusada',
      color: COLORS.error,
      description:
        `A solicitacao da gangue **${gang.name}** em **${interaction.guild.name}** foi recusada.` +
        (gang.rejectReason ? `\n\n**Motivo:** ${gang.rejectReason}` : ''),
    }),
  );
}

// ---------- remover gangue ----------

async function removePrompt(interaction) {
  const gang = store.ownedActive(interaction.guildId, interaction.user.id);

  if (!gang) return fail(interaction, 'Voce nao possui nenhuma gangue registrada (so o lider pode remover).');
  if (gang.status === 'pending') {
    return fail(interaction, 'Sua solicitacao ainda esta em analise. Aguarde a decisao da administracao.');
  }

  const confirm = panel({
    title: '⚠️ Remover gangue',
    color: COLORS.warning,
    description:
      `Tem certeza que deseja remover **${gang.name}**?\n` +
      'Os cargos da gangue e de liderança serão apagados e o anúncio será removido. Isso não pode ser desfeito.',
    buttons: [
      btn({ id: `gang:rmyes:${gang.id}`, label: 'Confirmar remocao', emoji: '🗑️', style: ButtonStyle.Danger }),
      btn({ id: 'gang:rmno', label: 'Cancelar', style: ButtonStyle.Secondary }),
    ],
  });
  return interaction.reply(msg(confirm, { ephemeral: true }));
}

async function removeConfirm(interaction, gangId) {
  const gang = store.getGang(gangId);

  if (!gang || gang.status !== 'approved') {
    return interaction.update(
      msg(panel({ title: 'Gangue nao encontrada', description: 'Essa gangue ja foi removida.', color: COLORS.error })),
    );
  }
  if (gang.ownerId !== interaction.user.id && !isStaff(interaction.member)) {
    return fail(interaction, 'So o lider da gangue pode remove-la.');
  }

  await service.dissolve(interaction.guild, gang, interaction.user.id);
  await logAudit(interaction, 'gangue_removida', {
    target: gang.id,
    details: { nome: gang.name, lider: gang.ownerId },
  });

  return interaction.update(
    msg(
      panel({
        title: '🗑️ Gangue removida',
        color: COLORS.success,
        description: `A gangue **${gang.name}** foi removida. Os cargos e o anúncio foram apagados.`,
      }),
    ),
  );
}

function removeCancel(interaction) {
  return interaction.update(
    msg(panel({ title: 'Cancelado', description: 'Nada foi alterado.', color: COLORS.main })),
  );
}

// ---------- roteador ----------

module.exports = {
  prefix: 'gang',

  async handle(interaction) {
    const [, action, arg] = interaction.customId.split(':');

    switch (action) {
      case 'add':
        return startEnlistment(interaction);
      case 'start':
        return openModal(interaction, arg);
      case 'modal':
        return submitEnlistment(interaction, arg);
      case 'photo':
        return requestEnlistmentPhoto(interaction, arg);
      case 'send':
        return sendRequest(interaction, arg);
      case 'draftcancel':
        return draftCancel(interaction, arg);
      case 'approve':
        return approveGang(interaction, arg);
      case 'reject':
        return rejectPrompt(interaction, arg);
      case 'rejectmodal':
        return rejectSubmit(interaction, arg);
      case 'remove':
        return removePrompt(interaction);
      case 'rmyes':
        return removeConfirm(interaction, arg);
      case 'rmno':
        return removeCancel(interaction);
      default:
        return undefined;
    }
  },

  submitDraftToApproval,
};
