// Navegacao e gestao de gangues: perfil, lista, gerenciar, convites de elenco,
// vice, lideranca e saida. (O alistamento e a aprovacao ficam em gangs.js.)
// customId: gm:<acao>:<arg>[:<arg2>]
const crypto = require('crypto');
const {
  ActionRowBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const store = require('../store');
const db = require('../db');
const { COLORS } = require('../config');
const { errorEmbed } = require('../utils/embeds');
const { baseEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');
const { parseColor, colorToHex } = require('../utils/messages');
const service = require('../utils/gangService');
const { isOptionalImageUrl } = require('../utils/gangs');
const P = require('../utils/gangPanels');
const { canManageGang } = require('../utils/permissions');
const { logAudit } = require('../utils/audit');
const elo = require('../eloStore');

const ephemeral = { flags: MessageFlags.Ephemeral };
const noMentions = { parse: [] };

const fail = (interaction, text) =>
  interaction.reply({ embeds: [errorEmbed(text)], ...ephemeral });

// troca o conteudo da mensagem atual (navegacao dentro do mesmo painel)
const show = (interaction, container) =>
  interaction.update(msg(container, { allowedMentions: noMentions }));

const hubBack = btn({ id: 'hub:open', label: 'Voltar ao hub', emoji: '◀️' });

// ---------- carregamento + permissao ----------

// Carrega a gangue aprovada e confere quem esta agindo. who: 'any' | 'staff' (lider ou vice) | 'leader'
function load(interaction, gangId, who = 'any') {
  const gang = store.getGang(gangId);
  if (!gang || gang.status !== 'approved' || gang.guildId !== interaction.guildId) {
    fail(interaction, 'Essa gangue nao existe mais.');
    return null;
  }
  const uid = interaction.user.id;
  if (who === 'leader' && gang.ownerId !== uid && !canManageGang(interaction.member)) {
    fail(interaction, 'So o **lider** da gangue pode fazer isso.');
    return null;
  }
  if (who === 'staff' && gang.ownerId !== uid && gang.viceId !== uid && !canManageGang(interaction.member)) {
    fail(interaction, 'So o **lider**, o **vice** ou a staff podem fazer isso.');
    return null;
  }
  if (who === 'admin' && gang.ownerId !== uid && !canManageGang(interaction.member)) {
    fail(interaction, 'So o **lider** ou a staff podem fazer isso.');
    return null;
  }
  if (who === 'staff-only' && !canManageGang(interaction.member)) {
    fail(interaction, 'Apenas a staff pode gerenciar outras gangues.');
    return null;
  }
  return gang;
}

// ---------- perfil / lista ----------

async function viewGang(interaction, gangId, back) {
  const gang = store.getGang(gangId);
  if (!gang || gang.status !== 'approved') {
    return show(
      interaction,
      panel({ title: 'Gangue nao encontrada', description: 'Essa gangue nao existe mais.', color: COLORS.error, buttons: [hubBack] }),
    );
  }
  return show(interaction, P.profilePanel(gang, interaction.user.id, { back, staff: canManageGang(interaction.member) }));
}

function noGangPanel() {
  return panel({
    title: '🏴 Voce ainda nao esta em uma gangue',
    description:
      'Peca um convite ao lider de uma gangue, ou registre a sua: o botao abaixo manda o alistamento no seu privado.',
    color: COLORS.warning,
    buttons: [
      btn({ id: 'gang:add', label: 'Registrar minha gangue', emoji: '➕', style: 3 }),
      btn({ id: 'gm:list:0', label: 'Ver gangues', emoji: '📋' }),
      hubBack,
    ],
  });
}

async function myGang(interaction) {
  const gang = store.gangOfUser(interaction.guildId, interaction.user.id);
  return show(interaction, gang ? P.profilePanel(gang, interaction.user.id) : noGangPanel());
}

async function listGangs(interaction, page) {
  return show(interaction, P.listPanel(store.listApproved(interaction.guildId), Number(page) || 0));
}

// ---------- gerenciar ----------

async function manage(interaction, gangId, notice) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  return show(interaction, P.managePanel(gang, interaction.user.id, notice, { staff: canManageGang(interaction.member) }));
}

async function allyInfo(interaction, gangId) {
  const gang = load(interaction, gangId);
  if (!gang) return undefined;
  return show(interaction, P.gangAllyInfoPanel(gang));
}

async function logAllyAcceptance(interaction, guildId, title, description, { issueType, sourceId, gangs = [] }) {
  const channelId = db.getGuild(guildId).settings.channels.gangue_aliados;
  if (!channelId) return;

  const guild = interaction.guild ?? (await interaction.client.guilds.fetch(guildId).catch(() => null));
  const channel = guild ? await guild.channels.fetch(channelId).catch(() => null) : null;
  if (!channel?.send) return;

  const actor = interaction.user;
  const userId = actor.id;
  const story = elo.registerJournalismStory(guildId, issueType, sourceId, {
    title,
    description: `${description}\n\n**Aceito por:** <@${userId}> (\`${userId}\`)`,
    thumbnailUrl: actor.displayAvatarURL({ extension: 'png', size: 128 }),
    images: gangs.map((gang) => gang?.photoUrl).filter(Boolean),
  });
  const notification = panel({
    title,
    description: story.description,
    color: COLORS.success,
    thumbnail: story.thumbnailUrl,
    images: story.images,
    buttons: [btn({ id: `journal:claim:${story.id}`, label: 'Resgatar manchete', emoji: '📰', style: ButtonStyle.Success })],
  });
  try {
    const sent = await channel.send(msg(notification, { allowedMentions: noMentions }));
    elo.updateJournalismStoryMessage(story.id, channelId, sent.id);
  } catch (err) {
    console.error(`[gangue] não consegui publicar o registro jornalístico ${story.id}:`, err);
  }
}

// ---------- convidar ----------

async function inviteScreen(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  return show(interaction, P.invitePanel(gang));
}

async function inviteSend(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;

  await interaction.deferUpdate();
  const { guild, user, client } = interaction;
  const sent = [];
  const skipped = [];

  for (const targetId of interaction.values.slice(0, P.MAX_INVITES)) {
    const skip = (reason) => skipped.push({ userId: targetId, reason });

    if (targetId === user.id) { skip('é você'); continue; }
    const target = await client.users.fetch(targetId).catch(() => null);
    if (!target) { skip('usuário não encontrado'); continue; }
    if (target.bot) { skip('é um bot'); continue; }
    if (store.isMember(gang.id, targetId)) { skip('já está na gangue'); continue; }
    if (store.isAlly(gang.id, targetId)) { skip('é aliado oficial dessa gangue (precisa sair da vaga de aliado antes)'); continue; }
    const wait = store.cooldownUntil(guild.id, targetId, 'member');
    if (wait) { skip(`em espera até <t:${Math.floor(wait / 1000)}:f> (saiu de uma gangue há pouco)`); continue; }

    const member = await guild.members.fetch(targetId).catch(() => null);
    if (!member) { skip('não está no servidor'); continue; }

    if (store.gangOfUser(guild.id, targetId) || store.ownedActive(guild.id, targetId)) {
      skip('já está em (ou lidera) outra gangue');
      continue;
    }
    if (store.openInvite(gang.id, targetId)) { skip('já tem convite em aberto'); continue; }

    const inviteId = crypto.randomUUID();
    store.createInvite({ id: inviteId, gangId: gang.id, userId: targetId, invitedBy: user.id });
    try {
      await target.send(msg(P.inviteDmPanel(gang, inviteId, guild.name, user.id), { allowedMentions: noMentions }));
      sent.push(targetId);
    } catch {
      store.setInviteStatus(inviteId, 'cancelled');
      skip('privado fechado');
    }
  }

  return interaction.editReply(msg(P.inviteResultPanel(gang, sent, skipped), { allowedMentions: noMentions }));
}

// resposta do convidado, no privado
async function inviteAnswer(interaction, inviteId, accept) {
  const invite = store.getInvite(inviteId);
  const done = (title, description, color) =>
    interaction.update(msg(P.dmResultPanel(title, description, color)));

  if (!invite || invite.userId !== interaction.user.id) return done('Convite invalido', 'Esse convite nao e seu.', COLORS.error);
  if (invite.status !== 'pending') return done('Convite encerrado', 'Esse convite ja foi respondido ou expirou.', COLORS.warning);
  if (Date.now() - invite.createdAt > store.INVITE_TTL_MS) {
    store.setInviteStatus(inviteId, 'expired');
    return done('Convite expirado', 'Esse convite passou de 3 dias. Peça outro ao lider.', COLORS.warning);
  }

  const gang = store.getGang(invite.gangId);
  if (!gang || gang.status !== 'approved') {
    store.setInviteStatus(inviteId, 'cancelled');
    return done('Gangue encerrada', 'Essa gangue nao existe mais.', COLORS.error);
  }

  if (!accept) {
    store.setInviteStatus(inviteId, 'declined');
    await interaction.update(msg(P.dmResultPanel('❌ Convite recusado', `Voce recusou o convite${invite.kind === 'ally' ? ' de aliado oficial' : ''} de **${gang.name}**.`, COLORS.error)));
    return service.dmUser(interaction.client, invite.invitedBy, {
      embeds: [baseEmbed({ title: '❌ Convite recusado', color: COLORS.error, description: `<@${invite.userId}> recusou o convite para **${gang.name}**.` })],
    });
  }

  const guild = await interaction.client.guilds.fetch(gang.guildId).catch(() => null);
  const member = guild ? await guild.members.fetch(invite.userId).catch(() => null) : null;
  if (!member) return done('Nao foi possivel entrar', 'Voce nao esta mais no servidor dessa gangue.', COLORS.error);

  if (invite.kind === 'ally') return allyAccept(interaction, invite, gang, done);

  const wait = store.cooldownUntil(gang.guildId, invite.userId, 'member');
  if (wait) return done('Voce ainda esta em espera', `Quem sai de uma gangue precisa esperar para entrar em outra. Voce libera <t:${Math.floor(wait / 1000)}:R>.`, COLORS.warning);
  if (store.isAlly(gang.id, invite.userId)) return done('Nao foi possivel entrar', 'Voce e aliado oficial dessa gangue. Saia da vaga de aliado antes de virar membro.', COLORS.error);

  if (store.gangOfUser(gang.guildId, invite.userId) || store.ownedActive(gang.guildId, invite.userId)) {
    store.setInviteStatus(inviteId, 'cancelled');
    return done('Nao foi possivel entrar', 'Voce ja esta em (ou pediu) outra gangue.', COLORS.error);
  }

  store.setInviteStatus(inviteId, 'accepted'); // reserva o convite antes dos awaits (clique duplo)
  try {
    await service.addToGang(guild, gang, invite.userId);
  } catch (err) {
    console.error('[gm] falha ao entregar cargo do convite:', err);
    store.setInviteStatus(inviteId, 'pending');
    return done(
      'Nao consegui te colocar na gangue',
      'O bot nao conseguiu entregar o cargo. Avise o lider ou a administracao (o cargo do bot precisa estar acima do da gangue).',
      COLORS.error,
    );
  }

  await interaction.update(
    msg(P.dmResultPanel('✅ Voce entrou!', `Agora voce faz parte de **${gang.name}** em **${guild.name}**.`, COLORS.success)),
  );
  return service.dmUser(interaction.client, invite.invitedBy, {
    embeds: [baseEmbed({ title: '✅ Convite aceito', color: COLORS.success, description: `<@${invite.userId}> entrou em **${gang.name}**.` })],
  });
}

// ---------- remover membro ----------

async function kickScreen(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  return show(
    interaction,
    P.userSelectPanel({
      gang,
      title: `➖ Remover de ${gang.name}`,
      description: 'Escolha quem sai da gangue. A pessoa perde o cargo na hora e recebe um aviso no privado.',
      selectId: `gm:kicksel:${gang.id}`,
      placeholder: 'Escolha quem remover...',
    }),
  );
}

async function kickDo(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  const targetId = interaction.values[0];
  const actorIsLeader = gang.ownerId === interaction.user.id;

  let problem = null;
  if (targetId === interaction.user.id) problem = 'Para sair, use **Sair da gangue** no perfil.';
  else if (!store.isMember(gang.id, targetId)) problem = 'Essa pessoa nao esta na gangue.';
  else if (targetId === gang.ownerId) problem = 'O lider nao pode ser removido.';
  else if (!actorIsLeader && targetId === gang.viceId) problem = 'So o lider pode remover o vice.';
  if (problem) return fail(interaction, problem);

  await interaction.deferUpdate();
  await service.removeFromGang(interaction.guild, gang, targetId, `Removido da gangue por ${interaction.user.tag}`);
  store.startCooldown(interaction.guildId, targetId, 'member');
  await service.dmUser(interaction.client, targetId, {
    embeds: [baseEmbed({ title: '➖ Voce saiu de uma gangue', color: COLORS.warning, description: `Voce foi removido de **${gang.name}** em **${interaction.guild.name}**.` })],
  });

  const fresh = store.getGang(gang.id);
  return interaction.editReply(
    msg(P.managePanel(fresh, interaction.user.id, `✅ <@${targetId}> foi removido da gangue.`), { allowedMentions: noMentions }),
  );
}

// ---------- transferencia de membro pela staff ----------

function transferTargetProblem(source, targetId) {
  if (targetId === source.ownerId) return 'Transfira a liderança antes de mover o líder para outra gangue.';
  if (!store.isMember(source.id, targetId)) return 'Essa pessoa não é membro dessa gangue.';
  const current = store.gangOfUser(source.guildId, targetId);
  if (!current || current.id !== source.id) return 'A pessoa não está mais nessa gangue.';
  return null;
}

async function transferScreen(interaction, sourceId) {
  const source = load(interaction, sourceId, 'staff-only');
  if (!source) return undefined;
  return show(
    interaction,
    P.userSelectPanel({
      gang: source,
      title: `🔀 Transferir membro · ${source.name}`,
      description: 'Escolha um membro dessa gangue. O líder precisa ter a liderança transferida antes.',
      selectId: `gm:transfersel:${source.id}`,
      placeholder: 'Escolha quem transferir...',
    }),
  );
}

async function transferDestinationScreen(interaction, sourceId) {
  const source = load(interaction, sourceId, 'staff-only');
  if (!source) return undefined;
  const targetId = interaction.values[0];
  const problem = transferTargetProblem(source, targetId);
  if (problem) return fail(interaction, problem);
  const destinations = store.listApproved(source.guildId).filter((gang) => gang.id !== source.id);
  return show(interaction, P.transferDestinationPanel(source, targetId, destinations));
}

async function transferAsk(interaction, sourceId, targetId) {
  const source = load(interaction, sourceId, 'staff-only');
  if (!source) return undefined;
  const destinationId = interaction.values[0];
  const destination = store.getGang(destinationId);
  const problem = transferTargetProblem(source, targetId);
  if (problem) return fail(interaction, problem);
  if (
    !destination ||
    destination.guildId !== source.guildId ||
    destination.status !== 'approved' ||
    destination.parentId ||
    destination.id === source.id
  ) {
    return fail(interaction, 'Essa gangue de destino não está disponível.');
  }
  return show(
    interaction,
    P.confirmPanel({
      title: '🔀 Confirmar transferência?',
      description: `<@${targetId}> sairá de **${source.name}** e passará para **${destination.name}**. A pessoa não ficará sujeita ao tempo de espera entre gangues.`,
      yesId: `gm:transferdo:${source.id}:${targetId}:${destination.id}`,
      yesLabel: 'Transferir',
      noId: `gm:manage:${source.id}`,
    }),
  );
}

async function transferDo(interaction, sourceId, targetId, destinationId) {
  const source = load(interaction, sourceId, 'staff-only');
  if (!source) return undefined;
  const destination = store.getGang(destinationId);
  const problem = transferTargetProblem(source, targetId);
  if (problem) return fail(interaction, problem);
  if (
    !destination ||
    destination.guildId !== source.guildId ||
    destination.status !== 'approved' ||
    destination.parentId ||
    destination.id === source.id
  ) {
    return fail(interaction, 'Essa gangue de destino não está disponível.');
  }

  const member = await interaction.guild.members.fetch(targetId).catch(() => null);
  if (!member || member.user.bot) return fail(interaction, 'O membro não está mais no servidor ou é um bot.');

  await interaction.deferUpdate();
  try {
    await service.addToGang(interaction.guild, destination, targetId);
    await service.removeFromGang(
      interaction.guild,
      source,
      targetId,
      `Transferido para "${destination.name}" pela staff (${interaction.user.tag})`,
    );
  } catch (err) {
    console.error('[gm] falha ao transferir membro entre gangues:', err);
    const moved = store.isMember(destination.id, targetId) && !store.isMember(source.id, targetId);
    const notice = moved
      ? `⚠️ <@${targetId}> foi transferido, mas ocorreu um erro ao sincronizar cargos da gangue anterior. Confira os cargos no servidor.`
      : '❌ Não foi possível concluir a transferência. Confira as permissões e a posição dos cargos do bot.';
    return interaction.editReply(
      msg(P.managePanel(store.getGang(source.id), interaction.user.id, notice, { staff: true }), { allowedMentions: noMentions }),
    );
  }

  await logAudit(interaction, 'membro_transferido_entre_gangues', {
    target: targetId,
    details: { gangue_anterior: source.id, gangue_nova: destination.id },
  });
  await service.dmUser(interaction.client, targetId, {
    embeds: [
      baseEmbed({
        title: '🔀 Você foi transferido de gangue',
        color: COLORS.success,
        description: `A staff transferiu você de **${source.name}** para **${destination.name}** em **${interaction.guild.name}**.`,
      }),
    ],
  });
  return interaction.editReply(
    msg(
      P.managePanel(
        store.getGang(source.id),
        interaction.user.id,
        `✅ <@${targetId}> foi transferido para **${destination.name}**.`,
        { staff: true },
      ),
      { allowedMentions: noMentions },
    ),
  );
}

// ---------- alterar nome / cargo / cor ----------

async function editScreen(interaction, gangId) {
  const gang = load(interaction, gangId, 'admin');
  if (!gang) return undefined;

  const input = (id, label, value, maxLength, placeholder) => {
    const t = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setRequired(id !== 'cor' && id !== 'foto')
      .setMaxLength(maxLength);
    if (value) t.setValue(String(value));
    if (placeholder) t.setPlaceholder(placeholder);
    return new ActionRowBuilder().addComponents(t);
  };

  const modal = new ModalBuilder()
    .setCustomId(`gm:editmodal:${gang.id}`)
    .setTitle('Alterar gangue')
    .addComponents(
      input('nome', 'Nome da gangue', gang.name, 50),
      input('cargo', 'Nome do cargo', gang.roleName, 50),
      input('cor', 'Cor sólida do cargo (apaga o gradiente)', colorToHex(gang.color), 7, '#5865F2'),
      input('foto', 'URL da foto (opcional)', gang.photoUrl, 500, 'https://exemplo.com/foto.png'),
    );
  return interaction.showModal(modal);
}

async function editSubmit(interaction, gangId) {
  const gang = load(interaction, gangId, 'admin');
  if (!gang) return undefined;

  const f = (id) => interaction.fields.getTextInputValue(id).trim();
  const name = f('nome');
  const roleName = f('cargo');
  const color = parseColor(f('cor'));
  const photoInput = f('foto');
  const photoUrl = photoInput || gang.photoUrl || '';

  const errors = [];
  if (name.length < 2) errors.push('O nome da gangue precisa ter pelo menos 2 caracteres.');
  if (!roleName) errors.push('Informe o nome do cargo.');
  if (color === false) errors.push('Cor invalida. Use hexadecimal, como `#5865F2`.');
  if (!isOptionalImageUrl(photoInput)) errors.push('A foto precisa ser um link direto HTTPS para uma imagem, ou ficar vazia.');
  if (name && store.nameTaken(gang.guildId, name, gang.id)) errors.push('Ja existe uma gangue com esse nome.');
  if (roleName) {
    const clash = interaction.guild.roles.cache.some(
      (r) => r.id !== gang.roleId && r.name.toLowerCase() === roleName.toLowerCase(),
    );
    if (clash || store.roleNameTaken(gang.guildId, roleName, gang.id)) errors.push('Ja existe um cargo com esse nome.');
  }
  if (errors.length) return fail(interaction, errors.map((e) => `• ${e}`).join('\n'));

  await interaction.deferUpdate();

  const newColor = color ?? gang.color; // vazio = mantem
  try {
    const role = gang.roleId ? await interaction.guild.roles.fetch(gang.roleId).catch(() => null) : null;
    if (role) {
      await role.edit(
        {
          name: roleName,
          ...(color !== null && color !== gang.color
            ? { colors: { primaryColor: color, secondaryColor: null, tertiaryColor: null } }
            : {}),
        },
        'Gangue editada pelo lider',
      );
    }
  } catch (err) {
    console.error('[gm] falha ao editar cargo:', err);
    return interaction.followUp({
      embeds: [errorEmbed('O Discord recusou a alteracao do cargo. Confira as permissoes do bot (Gerenciar cargos).')],
      ...ephemeral,
    });
  }

  const updated = store.updateGang(gang.id, { name, roleName, color: newColor, photoUrl });
  const synced = await service.syncLeadershipRoles(interaction.guild, updated, gang);
  await service.refreshAnnounce(interaction.guild, synced);
  await logAudit(interaction, 'gangue_configurada', {
    target: gang.id,
    details: { nome: synced.name, cargo: synced.roleName, cor: synced.color, foto: synced.photoUrl },
  });
  return interaction.editReply(
    msg(P.managePanel(synced, interaction.user.id, '✅ Gangue atualizada.'), { allowedMentions: noMentions }),
  );
}

async function roleColorsScreen(interaction, gangId) {
  const gang = load(interaction, gangId, 'admin');
  if (!gang) return undefined;
  if (!gang.roleId) return fail(interaction, 'O cargo principal dessa gangue nao foi encontrado.');

  const role = await interaction.guild.roles.fetch(gang.roleId);
  if (!role) return fail(interaction, 'O cargo principal dessa gangue nao foi encontrado.');

  const input = (id, label, value, placeholder) => {
    const field = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(7);
    if (value) field.setValue(value);
    if (placeholder) field.setPlaceholder(placeholder);
    return new ActionRowBuilder().addComponents(field);
  };

  return interaction.showModal(
    new ModalBuilder()
      .setCustomId(`gm:rolecolormodal:${gang.id}`)
      .setTitle('Gradiente do cargo')
      .addComponents(
        input(
          'primary',
          'Primeira cor (#RRGGBB)',
          colorToHex(role.colors?.primaryColor),
          '#5865F2',
        ),
        input(
          'secondary',
          'Segunda cor (#RRGGBB)',
          colorToHex(role.colors?.secondaryColor),
          '#EB459E',
        ),
      ),
  );
}

async function roleColorsSubmit(interaction, gangId) {
  const gang = load(interaction, gangId, 'admin');
  if (!gang) return undefined;

  const primaryColor = parseColor(interaction.fields.getTextInputValue('primary'));
  const secondaryColor = parseColor(interaction.fields.getTextInputValue('secondary'));
  if (primaryColor === false || secondaryColor === false) {
    return fail(interaction, 'Informe as duas cores em hexadecimal, por exemplo `#5865F2` e `#EB459E`.');
  }

  await interaction.deferUpdate();
  try {
    const role = await interaction.guild.roles.fetch(gang.roleId);
    if (!role) {
      return interaction.followUp({
        embeds: [errorEmbed('O cargo principal dessa gangue nao foi encontrado.')],
        ...ephemeral,
      });
    }
    await role.setColors(
      { primaryColor, secondaryColor, tertiaryColor: null },
      `Gradiente do cargo da gangue "${gang.name}" alterado pelo lider`,
    );
  } catch (err) {
    console.error('[gm] falha ao definir gradiente do cargo:', err);
    return interaction.followUp({
      embeds: [
        errorEmbed(
          'Nao consegui aplicar o gradiente. Confira se o bot tem **Gerenciar cargos** e se o Discord permite gradientes neste servidor.',
        ),
      ],
      ...ephemeral,
    });
  }

  return interaction.editReply(
    msg(P.managePanel(gang, interaction.user.id, '✅ Gradiente do cargo atualizado.'), {
      allowedMentions: noMentions,
    }),
  );
}

// ---------- vice-lider ----------

async function viceScreen(interaction, gangId) {
  const gang = load(interaction, gangId, 'leader');
  if (!gang) return undefined;
  return show(
    interaction,
    P.userSelectPanel({
      gang,
      title: `🎖️ Vice-líder de ${gang.name}`,
      description:
        (gang.viceId ? `Vice atual: <@${gang.viceId}>\n` : 'Ainda nao ha vice.\n') +
        'O vice pode convidar e remover membros, mas nao altera a gangue nem a lideranca.',
      selectId: `gm:vicesel:${gang.id}`,
      placeholder: 'Escolha o vice (precisa ser membro)...',
      extraButtons: gang.viceId
        ? [btn({ id: `gm:viceclear:${gang.id}`, label: 'Remover vice', emoji: '🗑️' })]
        : [],
    }),
  );
}

async function viceSet(interaction, gangId) {
  const gang = load(interaction, gangId, 'leader');
  if (!gang) return undefined;
  const targetId = interaction.values[0];
  if (targetId === gang.ownerId) return fail(interaction, 'O lider ja e o lider :)');
  if (!store.isMember(gang.id, targetId)) return fail(interaction, 'O vice precisa ser membro da gangue.');
  const updated = store.updateGang(gang.id, { viceId: targetId });
  await service.syncLeadershipRoles(interaction.guild, updated, gang);
  await logAudit(interaction, 'gangue_vicelider_alterado', { target: gang.id, details: { nome: gang.name, vice_anterior: gang.viceId, novo_vice: targetId } });
  return show(interaction, P.managePanel(updated, interaction.user.id, `✅ <@${targetId}> agora e o vice.`));
}

async function viceClear(interaction, gangId) {
  const gang = load(interaction, gangId, 'leader');
  if (!gang) return undefined;
  const updated = store.updateGang(gang.id, { viceId: null });
  const synced = await service.syncLeadershipRoles(interaction.guild, updated, gang);
  await logAudit(interaction, 'gangue_vicelider_removido', { target: gang.id, details: { nome: gang.name, vice_anterior: gang.viceId } });
  return show(interaction, P.managePanel(synced, interaction.user.id, '✅ Vice removido.'));
}

// ---------- passar lideranca ----------

async function xferScreen(interaction, gangId) {
  const gang = load(interaction, gangId, 'leader');
  if (!gang) return undefined;
  return show(
    interaction,
    P.userSelectPanel({
      gang,
      title: `👑 Passar a liderança de ${gang.name}`,
      description: 'Escolha o novo lider (precisa ser membro). Voce continua na gangue como membro.',
      selectId: `gm:xfersel:${gang.id}`,
      placeholder: 'Escolha o novo lider...',
    }),
  );
}

async function xferAsk(interaction, gangId) {
  const gang = load(interaction, gangId, 'leader');
  if (!gang) return undefined;
  const targetId = interaction.values[0];
  if (targetId === gang.ownerId) return fail(interaction, 'Voce ja e o lider.');
  if (!store.isMember(gang.id, targetId)) return fail(interaction, 'O novo lider precisa ser membro da gangue.');
  return show(
    interaction,
    P.confirmPanel({
      title: '👑 Passar a liderança?',
      description: `<@${targetId}> vira o lider de **${gang.name}** e voce passa a ser membro. So o novo lider pode desfazer isso.`,
      yesId: `gm:xferyes:${gang.id}:${targetId}`,
      yesLabel: 'Confirmar',
      noId: `gm:manage:${gang.id}`,
    }),
  );
}

async function xferDo(interaction, gangId, targetId) {
  const gang = load(interaction, gangId, 'leader');
  if (!gang) return undefined;
  if (targetId === gang.ownerId) return fail(interaction, 'Voce ja e o lider.');
  if (!store.isMember(gang.id, targetId)) return fail(interaction, 'O novo lider precisa ser membro da gangue.');
  await interaction.deferUpdate();
  const updated = store.updateGang(gang.id, {
    ownerId: targetId,
    viceId: gang.viceId === targetId ? null : gang.viceId,
  });
  const synced = await service.syncLeadershipRoles(interaction.guild, updated, gang);
  await service.refreshAnnounce(interaction.guild, synced);
  await logAudit(interaction, 'gangue_lideranca_transferida', {
    target: gang.id,
    details: { nome: gang.name, lider_anterior: gang.ownerId, novo_lider: targetId },
  });
  await service.dmUser(interaction.client, targetId, {
    embeds: [baseEmbed({ title: '👑 Voce e o novo lider', color: COLORS.success, description: `<@${gang.ownerId}> passou a lideranca de **${gang.name}** para voce.` })],
  });
  return interaction.editReply(
    msg(P.profilePanel(synced, interaction.user.id), { allowedMentions: noMentions }),
  );
}

// ---------- dissolver ----------

async function dissolveAsk(interaction, gangId) {
  const gang = load(interaction, gangId, 'leader');
  if (!gang) return undefined;
  return show(
    interaction,
    P.confirmPanel({
      title: '💥 Dissolver a gangue?',
      description:
        `**${gang.name}** deixa de existir: o cargo e apagado, o anuncio e removido e ` +
        `todos os ${store.memberCount(gang.id)} membro(s) saem. Nao da para desfazer.`,
      yesId: `gm:dissolveyes:${gang.id}`,
      yesLabel: 'Dissolver',
      noId: `gm:manage:${gang.id}`,
    }),
  );
}

async function dissolveDo(interaction, gangId) {
  const gang = load(interaction, gangId, 'leader');
  if (!gang) return undefined;
  await interaction.deferUpdate();
  await service.dissolve(interaction.guild, gang, interaction.user.id);
  await logAudit(interaction, 'gangue_dissolvida_por_staff', {
    target: gang.id,
    details: { nome: gang.name, lider: gang.ownerId },
  });
  return interaction.editReply(
    msg(panel({ title: '💥 Gangue dissolvida', description: `**${gang.name}** foi removida.`, color: COLORS.success, buttons: [hubBack] })),
  );
}

// ---------- sair ----------

async function leaveAsk(interaction, gangId) {
  const gang = load(interaction, gangId);
  if (!gang) return undefined;
  if (gang.ownerId === interaction.user.id) {
    return fail(interaction, 'O lider nao pode sair. Passe a lideranca ou dissolva a gangue.');
  }
  if (!store.isMember(gang.id, interaction.user.id)) return fail(interaction, 'Voce nao esta nessa gangue.');
  return show(
    interaction,
    P.confirmPanel({
      title: '🚪 Sair da gangue?',
      description: `Voce deixa **${gang.name}** e perde o cargo da gangue.`,
      yesId: `gm:leaveyes:${gang.id}`,
      yesLabel: 'Sair',
      noId: `gm:view:${gang.id}`,
    }),
  );
}

async function leaveDo(interaction, gangId) {
  const gang = load(interaction, gangId);
  if (!gang) return undefined;
  if (gang.ownerId === interaction.user.id || !store.isMember(gang.id, interaction.user.id)) {
    return fail(interaction, 'Nao foi possivel sair dessa gangue.');
  }
  await interaction.deferUpdate();
  await service.removeFromGang(interaction.guild, gang, interaction.user.id, 'Saiu da gangue');
  const until = store.startCooldown(interaction.guildId, interaction.user.id, 'member');
  await service.dmUser(interaction.client, gang.ownerId, {
    embeds: [baseEmbed({ title: '🚪 Saiu da gangue', color: COLORS.warning, description: `<@${interaction.user.id}> saiu de **${gang.name}**.` })],
  });
  return interaction.editReply(
    msg(panel({ title: '🚪 Voce saiu da gangue', description: `Voce nao faz mais parte de **${gang.name}**.${until ? `\nPara entrar em outra gangue, aguarde até <t:${Math.floor(until / 1000)}:f> (${store.timeoutHours(interaction.guildId)} h).` : ''}`, color: COLORS.success, buttons: [hubBack] })),
  );
}

// ---------- aliados oficiais ----------

const untilText = (ms) => `<t:${Math.floor(ms / 1000)}:f>`;

async function allyScreen(interaction, gangId, notice) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  return show(interaction, P.allyPanel(gang, notice));
}

async function allyInviteScreen(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  const free = store.MAX_ALLIES - store.allyCount(gang.id);
  if (free <= 0) return show(interaction, P.allyPanel(gang, '⚠️ O limite de 1 aliado externo foi atingido. Remova o aliado atual para convidar outra pessoa.'));
  return show(interaction, P.allyInvitePanel(gang, free));
}

async function allyInviteSend(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  await interaction.deferUpdate();
  const { guild, user, client } = interaction;
  const sent = [];
  const skipped = [];
  let free = store.MAX_ALLIES - store.allyCount(gang.id);

  for (const targetId of interaction.values.slice(0, store.MAX_ALLIES)) {
    const skip = (reason) => skipped.push({ userId: targetId, reason });
    if (free <= 0) { skip('sem vaga de aliado oficial'); continue; }
    if (targetId === user.id) { skip('é você'); continue; }
    const target = await client.users.fetch(targetId).catch(() => null);
    if (!target) { skip('usuário não encontrado'); continue; }
    if (target.bot) { skip('é um bot'); continue; }
    if (store.isMember(gang.id, targetId)) { skip('já é membro dessa gangue'); continue; }
    if (store.allyOf(guild.id, targetId)) { skip('já é aliado oficial de uma gangue'); continue; }
    const member = await guild.members.fetch(targetId).catch(() => null);
    if (!member) { skip('não está no servidor'); continue; }
    const wait = store.cooldownUntil(guild.id, targetId, 'ally');
    if (wait) { skip(`em espera até ${untilText(wait)} (saiu de uma vaga de aliado há pouco)`); continue; }
    if (store.openInvite(gang.id, targetId, 'ally')) { skip('já tem convite em aberto'); continue; }

    const inviteId = crypto.randomUUID();
    store.createInvite({ id: inviteId, gangId: gang.id, userId: targetId, invitedBy: user.id, kind: 'ally' });
    try {
      await target.send(msg(P.inviteDmPanel(gang, inviteId, guild.name, user.id, 'ally'), { allowedMentions: noMentions }));
      sent.push(targetId);
      free -= 1; // reserva a vaga no lote; o limite real e conferido de novo ao aceitar
    } catch {
      store.setInviteStatus(inviteId, 'cancelled');
      skip('privado fechado');
    }
  }
  return interaction.editReply(msg(P.inviteResultPanel(gang, sent, skipped, { ally: true }), { allowedMentions: noMentions }));
}

// resposta do convidado: vira aliado oficial se ainda houver vaga e ele estiver livre
async function allyAccept(interaction, invite, gang, done) {
  const guildId = gang.guildId;
  const wait = store.cooldownUntil(guildId, invite.userId, 'ally');
  if (wait) return done('Voce ainda esta em espera', `Quem sai de uma vaga de aliado precisa esperar para ocupar outra. Voce libera ${untilText(wait)}.`, COLORS.warning);
  if (store.isMember(gang.id, invite.userId)) {
    store.setInviteStatus(invite.id, 'cancelled');
    return done('Nao foi possivel', 'Voce ja e membro dessa gangue.', COLORS.error);
  }
  const current = store.allyOf(guildId, invite.userId);
  if (current) {
    store.setInviteStatus(invite.id, 'cancelled');
    return done('Nao foi possivel', `Voce ja e aliado oficial de **${current.name}**. Cada jogador so pode ser aliado de uma gangue.`, COLORS.error);
  }
  store.setInviteStatus(invite.id, 'accepted'); // reserva o convite antes dos awaits (clique duplo)
  if (!store.addAlly(gang.id, guildId, invite.userId)) {
    store.setInviteStatus(invite.id, 'cancelled');
    return done('Nao foi possivel', 'As vagas de aliado oficial dessa gangue ja foram preenchidas.', COLORS.error);
  }
  await interaction.update(
    msg(P.dmResultPanel('🤝 Voce e aliado oficial!', `Voce agora pode jogar por **${gang.name}** como aliado oficial. Voce continua na sua gangue.`, COLORS.success)),
  );
  await logAllyAcceptance(
    interaction,
    guildId,
    '🤝 Aliado oficial confirmado',
    `<@${invite.userId}> aceitou ser aliado oficial de **${gang.name}** (${store.allyCount(gang.id)}/${store.MAX_ALLIES}).`,
    { issueType: 'member_ally', sourceId: invite.id, gangs: [gang] },
  );
  return service.dmUser(interaction.client, invite.invitedBy, {
    embeds: [baseEmbed({ title: '🤝 Aliado oficial confirmado', color: COLORS.success, description: `<@${invite.userId}> aceitou ser aliado oficial de **${gang.name}** (${store.allyCount(gang.id)}/${store.MAX_ALLIES}).` })],
  });
}

async function allyKickScreen(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  if (!store.allyCount(gang.id)) return show(interaction, P.allyPanel(gang, 'Não há aliados oficiais para remover.'));
  return show(interaction, P.allyKickPanel(gang));
}

async function allyKickDo(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  const targetId = interaction.values[0];
  if (!store.isAlly(gang.id, targetId)) return fail(interaction, 'Essa pessoa nao e aliada oficial da gangue.');
  await interaction.deferUpdate();
  store.removeAlly(gang.id, targetId);
  store.startCooldown(interaction.guildId, targetId, 'ally');
  await service.dmUser(interaction.client, targetId, {
    embeds: [baseEmbed({ title: '➖ Fim da aliança', color: COLORS.warning, description: `Voce deixou de ser aliado oficial de **${gang.name}** em **${interaction.guild.name}**.` })],
  });
  return interaction.editReply(msg(P.allyPanel(store.getGang(gang.id), `✅ <@${targetId}> não é mais aliado oficial.`), { allowedMentions: noMentions }));
}

async function allyLeaveAsk(interaction, gangId) {
  const gang = load(interaction, gangId);
  if (!gang) return undefined;
  if (!store.isAlly(gang.id, interaction.user.id)) return fail(interaction, 'Voce nao e aliado oficial dessa gangue.');
  const hours = store.timeoutHours(interaction.guildId);
  return show(
    interaction,
    P.confirmPanel({
      title: '🚪 Deixar de ser aliado oficial?',
      description: `Voce deixa de jogar por **${gang.name}**.${hours ? ` Depois disso, só pode ocupar outra vaga de aliado depois de **${hours} h**.` : ''}`,
      yesId: `gm:aleaveyes:${gang.id}`,
      yesLabel: 'Sair',
      noId: `gm:view:${gang.id}`,
    }),
  );
}

async function allyLeaveDo(interaction, gangId) {
  const gang = load(interaction, gangId);
  if (!gang) return undefined;
  if (!store.removeAlly(gang.id, interaction.user.id)) return fail(interaction, 'Voce nao e aliado oficial dessa gangue.');
  await interaction.deferUpdate();
  const until = store.startCooldown(interaction.guildId, interaction.user.id, 'ally');
  await service.dmUser(interaction.client, gang.ownerId, {
    embeds: [baseEmbed({ title: '🚪 Aliado oficial saiu', color: COLORS.warning, description: `<@${interaction.user.id}> deixou de ser aliado oficial de **${gang.name}**.` })],
  });
  return interaction.editReply(
    msg(panel({ title: '🚪 Voce saiu da aliança', description: `Voce nao e mais aliado oficial de **${gang.name}**.${until ? `\nPara ocupar outra vaga de aliado, aguarde até ${untilText(until)}.` : ''}`, color: COLORS.success, buttons: [hubBack] })),
  );
}

// ---------- aliancas entre gangues ----------

async function gangAllianceScreen(interaction, gangId, notice) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  if (gang.parentId) return fail(interaction, 'Somente gangues principais podem formar uma aliança.');
  return show(interaction, P.gangAlliancePanel(gang, notice));
}

async function gangAllianceInviteScreen(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  if (gang.parentId) return fail(interaction, 'Somente gangues principais podem formar uma aliança.');
  if (store.gangAlliance(gang.guildId, gang.id)) {
    return show(interaction, P.gangAlliancePanel(gang, 'Sua gangue já tem uma aliança ativa ou um pedido pendente.'));
  }
  const targets = store
    .listApproved(gang.guildId)
    .filter((target) => target.id !== gang.id && !store.gangAlliance(gang.guildId, target.id));
  return show(interaction, P.gangAllianceSelectPanel(gang, targets));
}

async function gangAllianceInviteSend(interaction, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  const target = store.getGang(interaction.values[0]);
  if (!target || target.guildId !== gang.guildId || target.status !== 'approved' || target.parentId || target.id === gang.id) {
    return fail(interaction, 'Essa gangue não está disponível para aliança.');
  }

  await interaction.deferUpdate();
  const allianceId = crypto.randomUUID();
  const created = store.createGangAlliance({
    id: allianceId,
    guildId: gang.guildId,
    gangA: gang.id,
    gangB: target.id,
    requestedBy: interaction.user.id,
  });
  if (!created.ok) {
    const notice =
      created.reason === 'source_busy'
        ? 'Sua gangue já tem uma aliança ativa ou um pedido pendente.'
        : created.reason === 'target_busy'
          ? `**${target.name}** já tem uma aliança ativa ou um pedido pendente.`
          : 'Não foi possível criar o pedido. Confira se as duas gangues continuam afiliadas.';
    return interaction.editReply(msg(P.gangAlliancePanel(store.getGang(gang.id), notice), { allowedMentions: noMentions }));
  }

  const recipients = [target.ownerId];
  const payload = msg(P.gangAllianceInviteDmPanel(gang, target, allianceId, interaction.guild.name), {
    allowedMentions: noMentions,
  });
  const deliveries = await Promise.all(
    recipients.map(async (userId) => {
      try {
        const user = await interaction.client.users.fetch(userId);
        await user.send(payload);
        return true;
      } catch {
        return false;
      }
    }),
  );
  if (!deliveries.some(Boolean)) {
    store.closeGangAlliance(allianceId, gang.id, interaction.user.id);
    return interaction.editReply(
      msg(P.gangAlliancePanel(store.getGang(gang.id), `Não consegui avisar a liderança de **${target.name}** no privado. O pedido foi cancelado.`), {
        allowedMentions: noMentions,
      }),
    );
  }

  return interaction.editReply(
    msg(P.gangAlliancePanel(store.getGang(gang.id), `✅ Pedido de aliança enviado para **${target.name}**.`), {
      allowedMentions: noMentions,
    }),
  );
}

async function gangAllianceRespond(interaction, allianceId, accept) {
  const alliance = store.getGangAlliance(allianceId);
  const done = (title, description, color = COLORS.warning) =>
    interaction.update(msg(P.dmResultPanel(title, description, color)));
  if (!alliance || alliance.status !== 'pending') {
    return done('Pedido encerrado', 'Esse pedido de aliança já foi respondido ou cancelado.');
  }

  const target = store.getGang(alliance.gangB);
  const result = store.respondGangAlliance(allianceId, interaction.user.id, accept);
  if (!result.ok) {
    return done(
      'Não foi possível responder',
      result.reason === 'not_authorized'
        ? `Somente o líder de **${target?.name ?? 'a gangue convidada'}** pode responder a esse pedido.`
        : 'A gangue convidada não está mais disponível para aceitar o pedido.',
      COLORS.error,
    );
  }

  const source = store.getGang(alliance.gangA);
  const updatedTarget = store.getGang(alliance.gangB);
  const description = accept
    ? `A aliança entre **${source?.name ?? 'a gangue solicitante'}** e **${updatedTarget?.name ?? 'a gangue convidada'}** foi confirmada.`
    : `O pedido de aliança de **${source?.name ?? 'a gangue solicitante'}** foi recusado.`;
  await interaction.update(
    msg(P.dmResultPanel(
      accept ? '🤝 Aliança confirmada' : '❌ Pedido de aliança recusado',
      description,
      accept ? COLORS.success : COLORS.warning,
    ), { allowedMentions: noMentions }),
  );
  if (accept) {
    await logAllyAcceptance(
      interaction,
      alliance.guildId,
      '🤝 Aliança entre gangues confirmada',
      `A aliança entre **${source?.name ?? 'a gangue solicitante'}** e **${updatedTarget?.name ?? 'a gangue convidada'}** foi aceita.`,
      { issueType: 'gang_ally', sourceId: allianceId, gangs: [source, updatedTarget] },
    );
  }
  const leaders = [...new Set([source?.ownerId, source?.viceId, updatedTarget?.ownerId, updatedTarget?.viceId].filter((id) => id && id !== interaction.user.id))];
  await Promise.all(leaders.map((userId) => service.dmUser(interaction.client, userId, {
    embeds: [baseEmbed({ title: accept ? '🤝 Aliança confirmada' : '❌ Pedido de aliança recusado', description, color: accept ? COLORS.success : COLORS.warning })],
  })));
  return undefined;
}

async function gangAllianceClose(interaction, allianceId, gangId) {
  const gang = load(interaction, gangId, 'staff');
  if (!gang) return undefined;
  const result = store.closeGangAlliance(allianceId, gang.id, interaction.user.id);
  if (!result.ok) return fail(interaction, 'Essa aliança já foi encerrada ou você não pode alterá-la.');
  const message = result.alliance.status === 'ended' ? 'Aliança encerrada.' : 'Pedido de aliança cancelado.';
  return show(interaction, P.gangAlliancePanel(store.getGang(gang.id), message));
}

// ---------- roteador ----------

module.exports = {
  prefix: 'gm',
  noGangPanel,

  async handle(interaction) {
    const [, action, a, b, c] = interaction.customId.split(':');

    // convites chegam no privado (sem servidor); o resto so vale dentro de um servidor
    if (action === 'invyes') return inviteAnswer(interaction, a, true);
    if (action === 'invno') return inviteAnswer(interaction, a, false);
    if (action === 'galyes') return gangAllianceRespond(interaction, a, true);
    if (action === 'galno') return gangAllianceRespond(interaction, a, false);
    if (!interaction.inGuild()) return undefined;

    switch (action) {
      case 'view': return viewGang(interaction, a);
      case 'mine': return myGang(interaction);
      case 'staff_list':
        if (!canManageGang(interaction.member)) return fail(interaction, 'Apenas a staff pode selecionar gangues para gerenciar.');
        return show(
          interaction,
          P.staffSelectionPanel(store.listApproved(interaction.guildId), a),
        );
      case 'staff_select': {
        if (!canManageGang(interaction.member)) return fail(interaction, 'Apenas a staff pode gerenciar outras gangues.');
        const gang = load(interaction, interaction.values[0], 'staff-only');
        if (!gang) return undefined;
        const page = Number(a) || 0;
        return show(
          interaction,
          P.managePanel(gang, interaction.user.id, null, {
            staff: true,
            back: btn({ id: `gm:staff_list:${page}`, label: 'Voltar à lista', emoji: '◀️' }),
          }),
        );
      }
      case 'list': return listGangs(interaction, a);
      case 'listsel':
        return viewGang(interaction, interaction.values[0], btn({ id: 'gm:list:0', label: 'Voltar à lista', emoji: '◀️' }));
      case 'manage':
      case 'refresh': return manage(interaction, a);
      case 'allyinfo': return allyInfo(interaction, a);
      case 'inv': return inviteScreen(interaction, a);
      case 'invsel': return inviteSend(interaction, a);
      case 'kick': return kickScreen(interaction, a);
      case 'kicksel': return kickDo(interaction, a);
      case 'transfer': return transferScreen(interaction, a);
      case 'transfersel': return transferDestinationScreen(interaction, a);
      case 'transferdest': return transferAsk(interaction, a, b);
      case 'transferdo': return transferDo(interaction, a, b, c);
      case 'edit': return editScreen(interaction, a);
      case 'editmodal': return editSubmit(interaction, a);
      case 'rolecolor': return roleColorsScreen(interaction, a);
      case 'rolecolormodal': return roleColorsSubmit(interaction, a);
      case 'vice': return viceScreen(interaction, a);
      case 'vicesel': return viceSet(interaction, a);
      case 'viceclear': return viceClear(interaction, a);
      case 'xfer': return xferScreen(interaction, a);
      case 'xfersel': return xferAsk(interaction, a);
      case 'xferyes': return xferDo(interaction, a, b);
      case 'dissolve': return dissolveAsk(interaction, a);
      case 'dissolveyes': return dissolveDo(interaction, a);
      case 'leave': return leaveAsk(interaction, a);
      case 'leaveyes': return leaveDo(interaction, a);
      case 'ally': return allyScreen(interaction, a);
      case 'ainv': return allyInviteScreen(interaction, a);
      case 'ainvsel': return allyInviteSend(interaction, a);
      case 'akick': return allyKickScreen(interaction, a);
      case 'akicksel': return allyKickDo(interaction, a);
      case 'aleave': return allyLeaveAsk(interaction, a);
      case 'aleaveyes': return allyLeaveDo(interaction, a);
      case 'galliance': return gangAllianceScreen(interaction, a);
      case 'galnew': return gangAllianceInviteScreen(interaction, a);
      case 'gallisel': return gangAllianceInviteSend(interaction, a);
      case 'galcancel':
      case 'galend': return gangAllianceClose(interaction, a, b);
      default: return undefined;
    }
  },
};
