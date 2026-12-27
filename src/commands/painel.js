const { MessageFlags, SlashCommandBuilder } = require('discord.js');
const db = require('../db');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { isStaff } = require('../utils/permissions');
const headlineRequestService = require('../utils/headlineRequestService');
const {
  createComposerDraft,
  messageBoxComposerPanel,
} = require('../utils/messageBoxPanel');
const partnershipApplications = require('../utils/partnershipApplications');
const { msg } = require('../utils/ui');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('painel')
    .setDescription('Publica painéis do bot')
    .setDefaultMemberPermissions(null)
    .addSubcommand((subcommand) =>
      subcommand
        .setName('manchete')
        .setDescription('Publica ou atualiza o painel para relatar uma Glad'),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('disc')
        .setDescription('Abre o container para configurar e publicar o painel de mensagens'),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('prc')
        .setDescription('Configura e publica o painel de parcerias neste canal'),
    ),

  async execute(interaction) {
    const subcommand = interaction.options?.getSubcommand?.() ?? 'manchete';
    if (subcommand === 'prc') {
      if (!partnershipApplications.canManagePartnership(interaction.member, 'partnership_panel')) {
        return interaction.reply({
          embeds: [errorEmbed('Somente quem tem o cargo configurado para parcerias pode publicar este painel.')],
          flags: MessageFlags.Ephemeral,
        });
      }
      const draft = partnershipApplications.createPanelDraft(
        interaction.user.id,
        interaction.guildId,
        interaction.channelId,
      );
      return interaction.reply(msg(partnershipApplications.panelDraftComposer(draft), {
        ephemeral: true,
        allowedMentions: { parse: [] },
      }));
    }

    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem publicar este painel.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    if (subcommand === 'disc') {
      const draft = createComposerDraft(interaction.user.id, interaction.guildId, interaction.channelId);
      return interaction.reply(msg(messageBoxComposerPanel(draft), {
        ephemeral: true,
        allowedMentions: { parse: [] },
      }));
    }

    if (subcommand !== 'manchete') return undefined;
    const channels = db.getGuild(interaction.guildId).settings.channels;
    if (!channels.glad_manchete_avulsa_destino) {
      return interaction.reply({
        embeds: [errorEmbed('Configure também `/select_channel` → **Glad: destino dos relatos e fotos do /painel manchete**.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const channelId = channels.glad_manchete_avulsa;
    if (!channelId) {
      return interaction.reply({
        embeds: [errorEmbed('Configure primeiro `/select_channel` → **Glad: painel para pedidos avulsos de manchete**.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const channel = await interaction.guild.channels.fetch(channelId).catch((error) => {
      console.error(`[jornal] não consegui buscar o canal do painel de manchetes ${channelId}:`, error);
      return null;
    });
    if (!channel?.send || !channel.messages?.fetch) {
      return interaction.reply({
        embeds: [errorEmbed('O canal configurado para o painel não existe ou não está acessível ao bot.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    try {
      await headlineRequestService.syncRequestPanel(interaction.guild, channel);
    } catch (error) {
      console.error('[jornal] falha ao publicar painel de relato de Glad:', error);
      return interaction.reply({
        embeds: [errorEmbed('Não consegui publicar o painel. Confira as permissões do bot no canal selecionado.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    return interaction.reply({
      embeds: [successEmbed(`Painel **Relatar resultado da Glad** publicado/atualizado em ${channel}.`)],
      allowedMentions: { parse: [] },
      flags: MessageFlags.Ephemeral,
    });
  },
};
