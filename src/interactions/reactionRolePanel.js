const { MessageFlags, PermissionFlagsBits } = require('discord.js');
const db = require('../db');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { isAdmin } = require('../utils/permissions');
const { logAudit } = require('../utils/audit');
const { sanitize } = require('../utils/safeLog');
const { msg } = require('../utils/ui');
const {
  getDraft,
  saveDraft,
  deleteDraft,
  setupPanel,
  editModal,
  mediaModal,
  validateInput,
  validateMediaInput,
  publicPanel,
} = require('../utils/reactionRoleComposer');

const noMentions = { parse: [] };
const SELF_ASSIGN_BLOCKED_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.ManageNicknames,
];
const fail = (interaction, description) => interaction.reply({
  embeds: [errorEmbed(description)],
  flags: MessageFlags.Ephemeral,
  allowedMentions: noMentions,
});

async function getAssignableRole(guild, roleId) {
  const role = guild.roles.cache.get(roleId) || await guild.roles.fetch(roleId);
  if (!role) throw new Error('O cargo selecionado não existe mais.');
  if (role.id === guild.id || role.managed) {
    throw new Error('Esse cargo não pode ser entregue pelo painel.');
  }
  if (SELF_ASSIGN_BLOCKED_PERMISSIONS.some((permission) => role.permissions.has(permission))) {
    throw new Error('Cargos com permissões administrativas ou de moderação não podem ser autoatribuídos.');
  }

  const botMember = guild.members.me || await guild.members.fetchMe();
  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    throw new Error('O bot precisa da permissão Gerenciar cargos para entregar esse cargo.');
  }
  if (botMember.roles.highest.comparePositionTo(role) <= 0) {
    throw new Error(`Mova o cargo do bot acima de **${role.name}** na lista de cargos.`);
  }
  return role;
}

async function toggleRole(interaction) {
  const entry = db.peekGuild(interaction.guildId)?.reactionRoles?.[interaction.message.id];
  if (!entry || entry.mode !== 'button') {
    return fail(interaction, 'Este painel de cargo não está mais ativo.');
  }

  try {
    const role = await getAssignableRole(interaction.guild, entry.roleId);
    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (member.roles.cache.has(role.id)) {
      await member.roles.remove(role, 'Remoção pelo painel de autoatribuição');
      return interaction.reply({
        embeds: [successEmbed(`Removi o cargo **${role.name}** de você.`)],
        flags: MessageFlags.Ephemeral,
        allowedMentions: noMentions,
      });
    }

    await member.roles.add(role, 'Autoatribuição pelo painel');
    return interaction.reply({
      embeds: [successEmbed(`Você recebeu o cargo **${role.name}**.`)],
      flags: MessageFlags.Ephemeral,
      allowedMentions: noMentions,
    });
  } catch (error) {
    console.error(`[reaction-role] falha ao alternar cargo: ${sanitize(error?.stack || error?.message || error)}`);
    return fail(interaction, sanitize(error?.message || 'Não consegui alterar esse cargo.'));
  }
}

async function handle(interaction) {
  if (!interaction.inGuild()) return undefined;
  const [, action, draftId] = interaction.customId.split(':');

  if (action === 'toggle' && interaction.isButton()) {
    return toggleRole(interaction);
  }
  if (!isAdmin(interaction.member)) {
    return fail(interaction, 'Apenas administradores podem configurar painéis de autoatribuição de cargo.');
  }

  const draft = getDraft(draftId);
  if (!draft) return fail(interaction, 'Este painel expirou. Use `/reaction_role` para criar outro.');
  if (draft.userId !== interaction.user.id || draft.guildId !== interaction.guildId) {
    return fail(interaction, 'Este painel de cargo pertence a outra pessoa ou servidor.');
  }

  if (action === 'role' && interaction.isRoleSelectMenu()) {
    try {
      const role = await getAssignableRole(interaction.guild, interaction.values[0]);
      saveDraft(draft, { roleId: role.id });
      return interaction.update(msg(setupPanel(draft), { allowedMentions: noMentions }));
    } catch (error) {
      return fail(interaction, sanitize(error?.message || 'Não consegui usar esse cargo.'));
    }
  }

  if (action === 'edit' && interaction.isButton()) {
    return interaction.showModal(editModal(draft));
  }

  if (action === 'media' && interaction.isButton()) {
    return interaction.showModal(mediaModal(draft));
  }

  if (action === 'save' && interaction.isModalSubmit()) {
    const values = {
      title: interaction.fields.getTextInputValue('title').trim(),
      description: interaction.fields.getTextInputValue('description').trim(),
      buttonLabel: interaction.fields.getTextInputValue('button').trim(),
      buttonEmoji: interaction.fields.getTextInputValue('emoji').trim(),
      accentColor: interaction.fields.getTextInputValue('accent_color').trim(),
    };
    const validationError = validateInput(values);
    if (validationError) return fail(interaction, validationError);
    saveDraft(draft, values);
    return interaction.update(msg(setupPanel(draft), { allowedMentions: noMentions }));
  }

  if (action === 'save_media' && interaction.isModalSubmit()) {
    const values = {
      imageUrl: interaction.fields.getTextInputValue('image_url').trim(),
      thumbnailUrl: interaction.fields.getTextInputValue('thumbnail_url').trim(),
    };
    const validationError = validateMediaInput(values);
    if (validationError) return fail(interaction, validationError);
    saveDraft(draft, values);
    return interaction.update(msg(setupPanel(draft), { allowedMentions: noMentions }));
  }

  if (action === 'cancel' && interaction.isButton()) {
    deleteDraft(draft.id);
    return interaction.update(msg(setupPanel(
      draft,
      'Criação cancelada. Nenhum painel foi publicado.',
      true,
    ), { allowedMentions: noMentions }));
  }

  if (action === 'publish' && interaction.isButton()) {
    if (!draft.roleId) return fail(interaction, 'Selecione um cargo antes de publicar.');
    if (!interaction.channel?.send || interaction.channel.id !== draft.channelId) {
      return fail(interaction, 'O canal de destino não está disponível. Use `/reaction_role` novamente no canal desejado.');
    }

    try {
      await getAssignableRole(interaction.guild, draft.roleId);
    } catch (error) {
      return fail(interaction, sanitize(error?.message || 'Não consegui entregar esse cargo.'));
    }

    await interaction.deferUpdate();
    let sent;
    try {
      sent = await interaction.channel.send(publicPanel(draft));
    } catch (error) {
      console.error(`[reaction-role] falha ao publicar: ${sanitize(error?.stack || error?.message || error)}`);
      return interaction.editReply(msg(setupPanel(
        draft,
        'Não consegui publicar o container. Confira a permissão Enviar mensagens no canal.',
      ), { allowedMentions: noMentions }));
    }

    const guildData = db.getGuild(interaction.guildId);
    guildData.reactionRoles[sent.id] = {
      roleId: draft.roleId,
      channelId: sent.channelId,
      mode: 'button',
    };
    db.save();
    deleteDraft(draft.id);
    try {
      await logAudit(interaction, 'painel_cargo_publicado', {
        target: sent.id,
        details: { cargo_id: draft.roleId, canal: sent.channelId, modo: 'botao' },
      });
    } catch (error) {
      console.error(`[reaction-role] falha ao registrar auditoria: ${sanitize(error?.stack || error?.message || error)}`);
    }
    return interaction.editReply(msg(setupPanel(
      draft,
      `Painel publicado em <#${sent.channelId}>.`,
      true,
    ), { allowedMentions: noMentions }));
  }

  return undefined;
}

module.exports = { prefix: 'rr', handle, getAssignableRole };
