const { ChannelType, MessageFlags } = require('discord.js');
const db = require('../db');
const { canManageModeration } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { logAudit } = require('../utils/audit');
const { reportPanel, templateModal } = require('../utils/punishmentReportPanels');

function fail(interaction, text) {
  const payload = { embeds: [errorEmbed(text)], flags: MessageFlags.Ephemeral };
  return interaction.deferred || interaction.replied
    ? interaction.editReply(payload)
    : interaction.reply(payload);
}

module.exports = {
  prefix: 'punishmsg',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    if (!canManageModeration(interaction.member, 'moderation_automod')) {
      return fail(interaction, 'Apenas a staff autorizada ou administradores podem configurar os relatórios.');
    }

    const [, action] = interaction.customId.split(':');
    if (action === 'channel' && interaction.isChannelSelectMenu()) {
      const channel = await interaction.guild.channels.fetch(interaction.values[0]).catch((error) => {
        console.error(`[punish-report] falha buscando canal ${interaction.values[0]}:`, error);
        return null;
      });
      if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
        return fail(interaction, 'Selecione um canal de texto válido para os relatórios.');
      }
      db.getGuild(interaction.guildId).settings.channels.punishment_report = channel.id;
      db.save();
      await logAudit(interaction, 'canal_relatorio_punicao_configurado', {
        target: channel.id,
        details: { canal: channel.name },
      });
      return interaction.update(reportPanel(interaction.guildId));
    }

    if (action === 'edit' && interaction.isButton()) {
      return interaction.showModal(templateModal(interaction.guildId));
    }

    if (action === 'save' && interaction.isModalSubmit()) {
      const template = interaction.fields.getTextInputValue('template').trim();
      if (!template) return fail(interaction, 'O texto do relatório não pode ficar vazio.');
      db.getGuild(interaction.guildId).settings.punishmentReport = { template };
      db.save();
      await logAudit(interaction, 'modelo_relatorio_punicao_configurado', {
        target: interaction.guildId,
      });
      const payload = reportPanel(interaction.guildId);
      return interaction.message
        ? interaction.update(payload)
        : interaction.reply(payload);
    }

    return undefined;
  },
};
