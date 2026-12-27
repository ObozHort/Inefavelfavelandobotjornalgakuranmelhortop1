const { MessageFlags, PermissionFlagsBits } = require('discord.js');
const db = require('../db');
const pairedRoles = require('../events/pairedRoles');
const { errorEmbed } = require('../utils/embeds');
const { canUseConfiguredCommand } = require('../utils/permissions');
const { logAudit } = require('../utils/audit');
const { sanitize } = require('../utils/safeLog');
const { msg } = require('../utils/ui');
const { pairsPanel } = require('../commands/cargo_pareado');

function fail(interaction, description) {
  return interaction.reply({
    embeds: [errorEmbed(description)],
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

async function findAssignableRoles(guild, roleIds) {
  const botMember = guild.members.me || await guild.members.fetchMe();
  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
    throw new Error('O bot precisa da permissão Gerenciar cargos para sincronizar os vínculos.');
  }

  const roles = await Promise.all(roleIds.map(async (roleId) =>
    guild.roles.cache.get(roleId) || guild.roles.fetch(roleId)));
  if (roles.some((role) => !role)) throw new Error('Um dos cargos selecionados não existe mais.');
  if (roles.some((role) => role.id === guild.id || role.managed)) {
    throw new Error('Cargos @everyone e cargos gerenciados por integrações não podem ser vinculados.');
  }
  if (roles.some((role) => botMember.roles.highest.comparePositionTo(role) <= 0)) {
    throw new Error('Mova o cargo do bot acima dos dois cargos que deseja vincular.');
  }
  return roles;
}

async function handle(interaction) {
  if (!interaction.inGuild() || !interaction.isRoleSelectMenu()) return undefined;
  if (!canUseConfiguredCommand(interaction.member, 'command_select_cargo')) {
    return fail(interaction, 'Apenas administradores ou cargos autorizados em `/select_cargo` podem vincular cargos.');
  }

  const selectedIds = [...new Set(interaction.values || [])];
  if (selectedIds.length < 1 || selectedIds.length > 2) {
    return fail(interaction, 'Selecione um cargo para remover um vínculo ou dois cargos para criar um vínculo.');
  }

  const guildData = db.getGuild(interaction.guildId);
  const pairs = Array.isArray(guildData.settings.rolePairs)
    ? guildData.settings.rolePairs
    : [];
  const nextPairs = [...pairs];

  if (selectedIds.length === 1) {
    const selectedRoleId = selectedIds[0];
    const existing = pairs.find((pair) =>
      pair.roleId === selectedRoleId || pair.linkedRoleId === selectedRoleId);
    if (!existing) return fail(interaction, 'Esse cargo não participa de um vínculo; selecione dois cargos para criar um.');

    await interaction.deferUpdate();
    guildData.settings.rolePairs = pairs.filter((pair) => pair !== existing);
    db.save();
    try {
      await logAudit(interaction, 'vinculo_cargos_removido', {
        target: selectedRoleId,
        details: { cargo: selectedRoleId, cargo_vinculado: existing.roleId === selectedRoleId ? existing.linkedRoleId : existing.roleId },
      });
    } catch (error) {
      console.error(`[paired-roles] falha ao registrar auditoria: ${sanitize(error?.stack || error?.message || error)}`);
    }

    const role = interaction.guild.roles.cache.get(selectedRoleId);
    return interaction.editReply(msg(pairsPanel(
      interaction.guild,
      `Vínculo do cargo **${role?.name || selectedRoleId}** removido.`,
    ), { allowedMentions: { parse: [] } }));
  }

  if (selectedIds[0] === selectedIds[1]) {
    return fail(interaction, 'Selecione dois cargos diferentes para criar um vínculo.');
  }

  let roles;
  try {
    roles = await findAssignableRoles(interaction.guild, selectedIds);
  } catch (error) {
    return fail(interaction, sanitize(error?.message || 'Não foi possível usar esses cargos.'));
  }

  const [first, second] = roles;
  const roleIdSet = new Set(selectedIds);
  const configuredPairs = pairs.filter((pair) =>
    !roleIdSet.has(pair.roleId) && !roleIdSet.has(pair.linkedRoleId));
  const savedPair = { roleId: first.id, linkedRoleId: second.id };
  configuredPairs.push(savedPair);

  await interaction.deferUpdate();
  guildData.settings.rolePairs = configuredPairs;
  db.save();

  try {
    await logAudit(interaction, 'vinculo_cargos_configurado', {
      target: first.id,
      details: { cargo: first.name, cargo_vinculado: second.name },
    });
  } catch (error) {
    console.error(`[paired-roles] falha ao registrar auditoria: ${sanitize(error?.stack || error?.message || error)}`);
  }

  let result;
  try {
    result = await pairedRoles.syncExistingMembers(interaction.guild, savedPair);
  } catch (error) {
    console.error(`[paired-roles] vínculo salvo, mas a sincronização inicial falhou: ${sanitize(error?.stack || error?.message || error)}`);
    return interaction.editReply(msg(pairsPanel(
      interaction.guild,
      `Vínculo entre **${first.name}** e **${second.name}** salvo, mas não consegui sincronizar os membros existentes: ${sanitize(error?.message || error)}.`,
    ), { allowedMentions: { parse: [] } }));
  }

  const notice = result.failures.length
    ? `Vínculo salvo entre **${first.name}** e **${second.name}**. Sincronizei ${result.rolesAdded} cargo(s); ${result.failures.length} membro(s) não puderam ser atualizados. Confira as permissões e os logs.`
    : `Vínculo criado entre **${first.name}** e **${second.name}**. Sincronizei ${result.rolesAdded} cargo(s) dos membros que já tinham apenas um deles.`;
  return interaction.editReply(msg(pairsPanel(interaction.guild, notice), {
    allowedMentions: { parse: [] },
  }));
}

module.exports = { prefix: 'paired_role', handle, findAssignableRoles };
