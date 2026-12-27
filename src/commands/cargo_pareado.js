const { ActionRowBuilder, RoleSelectMenuBuilder, SlashCommandBuilder, MessageFlags } = require('discord.js');
const db = require('../db');
const { errorEmbed } = require('../utils/embeds');
const { canUseConfiguredCommand } = require('../utils/permissions');
const { msg, panel } = require('../utils/ui');

function pairsPanel(guild, notice = null) {
  const pairs = Array.isArray(db.getGuild(guild.id).settings.rolePairs)
    ? db.getGuild(guild.id).settings.rolePairs
    : [];
  const pairLines = pairs.map(({ roleId, linkedRoleId }) => {
    const first = guild.roles.cache.get(roleId);
    const second = guild.roles.cache.get(linkedRoleId);
    return `• ${first ? `<@&${roleId}>` : `Cargo removido (${roleId})`} ↔ ${second ? `<@&${linkedRoleId}>` : `Cargo removido (${linkedRoleId})`}`;
  });
  const selector = new RoleSelectMenuBuilder()
    .setCustomId('paired_role:select')
    .setPlaceholder('Selecione dois cargos para vincular')
    .setMinValues(1)
    .setMaxValues(2);

  return panel({
    title: 'Vincular cargos',
    description: notice || 'Ao adicionar ou remover um dos cargos de um membro, o outro será sincronizado automaticamente.',
    blocks: [
      pairLines.length
        ? `**Vínculos atuais**\n${pairLines.join('\n')}`
        : 'Ainda não há cargos vinculados.',
      '**Como usar**\nSelecione **dois cargos** para criar um vínculo. Para remover um vínculo, selecione **apenas um** dos cargos daquele par.',
    ],
    rows: [new ActionRowBuilder().addComponents(selector)],
    footer: 'Um cargo só pode participar de um vínculo por vez.',
  });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('cargo_pareado')
    .setDescription('Abre o painel para vincular cargos que devem ser atribuídos juntos'),

  async execute(interaction) {
    if (!canUseConfiguredCommand(interaction.member, 'command_select_cargo')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas administradores ou cargos autorizados em `/select_cargo` podem vincular cargos.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    return interaction.reply(msg(pairsPanel(interaction.guild), {
      ephemeral: true,
      allowedMentions: { parse: [] },
    }));
  },

  pairsPanel,
};
