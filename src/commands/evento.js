const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const eventStore = require('../eventStore');
const { errorEmbed } = require('../utils/embeds');
const { btn, msg, panel } = require('../utils/ui');
const { setupEventPanel, eventStaffControlsPanel } = require('../utils/eventPanels');
const { canManageEvent, canConfigureEloEvent, isAdmin } = require('../utils/permissions');
const { eloEventPanel } = require('../utils/eloEventPanel');

const ephemeral = { flags: MessageFlags.Ephemeral };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('evento')
    .setDescription('Cria eventos competitivos ou configura o multiplicador de Elo')
    .addSubcommand((subcommand) =>
      subcommand.setName('criar').setDescription('Abre o painel para criar ou administrar um evento'),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName('elo').setDescription('Abre o painel de configuração do evento de Elo'),
    ),

  async execute(interaction) {
    if (interaction.options.getSubcommand() === 'elo') {
      if (!canConfigureEloEvent(interaction.member)) {
        return interaction.reply({
          embeds: [errorEmbed('Apenas administradores ou cargos autorizados podem configurar o evento de Elo. Configure o acesso com `/select_cargo` → `elo_event_manager`.')],
          ...ephemeral,
        });
      }
      return interaction.reply(msg(eloEventPanel(interaction.guildId), { ephemeral: true, allowedMentions: { parse: [] } }));
    }

    if (!canManageEvent(interaction.member)) {
      return interaction.reply({
        embeds: [
          errorEmbed(
            'Você não pode administrar eventos. Um administrador deve configurar o cargo de gerenciamento de eventos com `/select_cargo`.',
          ),
        ],
        ...ephemeral,
      });
    }

    const existing = eventStore.openEventOfGuild(interaction.guildId);
    if (existing) {
      if (isAdmin(interaction.member) && ['active', 'playoff'].includes(existing.status)) {
        return interaction.reply(
          msg(eventStaffControlsPanel(existing), { ephemeral: true, allowedMentions: { parse: [] } }),
        );
      }
      const eventUrl = existing.panelMessageId
        ? `https://discord.com/channels/${interaction.guildId}/${existing.channelId}/${existing.panelMessageId}`
        : null;
      return interaction.reply(
        msg(
          panel({
            title: '🏆 Já existe um evento em andamento',
            description: `Status: **${existing.status}**. Use o painel principal para editar os jogadores e acompanhar a competição.`,
            buttons: eventUrl
              ? [btn({ label: 'Abrir painel do evento', emoji: '↗️', url: eventUrl })]
              : [],
          }),
          { ephemeral: true, allowedMentions: { parse: [] } },
        ),
      );
    }

    return interaction.reply(msg(setupEventPanel(interaction.user.id), { allowedMentions: { parse: [] } }));
  },
};
