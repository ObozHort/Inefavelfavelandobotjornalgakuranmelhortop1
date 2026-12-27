const { MessageFlags } = require('discord.js');
const { ROLE_FUNCTIONS } = require('../config');
const command = require('../commands/select_cargo');
const { errorEmbed } = require('../utils/embeds');
const { canUseConfiguredCommand } = require('../utils/permissions');
const { msg } = require('../utils/ui');

async function handle(interaction) {
  if (!interaction.inGuild() || !canUseConfiguredCommand(interaction.member, 'command_select_cargo')) {
    return interaction.reply({
      embeds: [errorEmbed('Apenas administradores ou cargos autorizados em `/select_cargo` podem configurar cargos do bot.')],
      flags: MessageFlags.Ephemeral,
    });
  }

  const [, action, argument] = interaction.customId.split(':');
  if (action === 'page') {
    const page = Number.parseInt(argument, 10);
    if (!Number.isInteger(page) || page < 0) return undefined;
    return interaction.update(msg(command.buildPanel(page, null, interaction.guildId, interaction.guild), {
      allowedMentions: { parse: [] },
    }));
  }

  if (action === 'function') {
    const page = Number.parseInt(argument, 10);
    const functionKey = interaction.values?.[0];
    if (!Number.isInteger(page) || page < 0 || !ROLE_FUNCTIONS[functionKey]) return undefined;
    return interaction.update(msg(command.buildPanel(page, functionKey, interaction.guildId, interaction.guild), {
      allowedMentions: { parse: [] },
    }));
  }

  if (action === 'roles') {
    const functionKey = argument;
    const roleIds = interaction.values || [];
    if (!ROLE_FUNCTIONS[functionKey] || !roleIds.length) return undefined;
    const roles = roleIds.map((id) => interaction.guild.roles.cache.get(id)).filter(Boolean);
    if (roles.length !== roleIds.length) {
      return interaction.reply({
        embeds: [errorEmbed('Não consegui localizar todos os cargos escolhidos. Abra o painel e tente novamente.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return command.execute(interaction, { funcao: functionKey, selectedRoles: roles });
  }

  if (action === 'remove_roles') {
    const functionKey = argument;
    const roleIds = interaction.values || [];
    if (!ROLE_FUNCTIONS[functionKey] || !roleIds.length) return undefined;
    return command.execute(interaction, {
      funcao: functionKey,
      selectedRoles: [],
      removeRoleIds: roleIds,
    });
  }

  if (action === 'clear' && ROLE_FUNCTIONS[argument]) {
    return command.execute(interaction, {
      funcao: argument,
      selectedRoles: [],
      clear: true,
    });
  }

  return undefined;
}

module.exports = { prefix: 'select_cargo', handle };
