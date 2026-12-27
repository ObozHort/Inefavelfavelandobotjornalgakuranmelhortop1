const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const store = require('../store');
const { errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const { profilePanel, staffSelectionPanel } = require('../utils/gangPanels');
const { noGangPanel } = require('../interactions/gm');
const { canManageGang } = require('../utils/permissions');

const ephemeral = { ephemeral: true, allowedMentions: { parse: [] } };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('gangue')
    .setDescription('Abre sua gangue ou os controles de gerenciamento da staff')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('membro')
        .setDescription('Abre sua gangue ou consulta outra gangue')
        .addStringOption((option) =>
          option
            .setName('nome')
            .setDescription('Gangue para consultar (opcional)')
            .setAutocomplete(true)
            .setRequired(false),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('staff')
        .setDescription('Seleciona uma gangue para gerenciar como staff'),
    ),

  async autocomplete(interaction) {
    const typed = interaction.options.getFocused().toLowerCase();
    const choices = store
      .listApproved(interaction.guildId)
      .filter((gang) => gang.name.toLowerCase().includes(typed))
      .slice(0, 25)
      .map((gang) => ({ name: gang.name.slice(0, 100), value: gang.id }));
    return interaction.respond(choices);
  },

  async execute(interaction) {
    const subcommand = interaction.options.getSubcommand?.() ?? 'membro';
    if (subcommand === 'staff') {
      if (!canManageGang(interaction.member)) {
        return interaction.reply({
          embeds: [errorEmbed('Apenas a staff ou os cargos configurados podem usar `/gangue staff`.')],
          flags: MessageFlags.Ephemeral,
        });
      }
      return interaction.reply(
        msg(staffSelectionPanel(store.listApproved(interaction.guildId)), ephemeral),
      );
    }

    const typed = interaction.options.getString('nome');
    if (!typed) {
      const mine = store.gangOfUser(interaction.guildId, interaction.user.id);
      return interaction.reply(
        msg(mine ? profilePanel(mine, interaction.user.id) : noGangPanel(), ephemeral),
      );
    }

    let gang = store.getGang(typed);
    if (!gang || gang.guildId !== interaction.guildId || gang.status !== 'approved') {
      gang = store.findByName(interaction.guildId, typed);
    }
    if (!gang) {
      return interaction.reply({
        embeds: [errorEmbed('Não encontrei essa gangue. Escolha uma da lista que aparece ao digitar.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(
      msg(profilePanel(gang, interaction.user.id, { staff: canManageGang(interaction.member) }), ephemeral),
    );
  },
};
