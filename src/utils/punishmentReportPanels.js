const {
  ActionRowBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const db = require('../db');
const { btn, msg, panel } = require('./ui');
const { DEFAULT_PUNISHMENT_REPORT_TEMPLATE } = require('./moderationService');

function getSettings(guildId) {
  const settings = db.getGuild(guildId).settings;
  settings.punishmentReport ??= {};
  settings.punishmentReport.template ??= DEFAULT_PUNISHMENT_REPORT_TEMPLATE;
  return settings.punishmentReport;
}

function reportPanel(guildId) {
  const guildSettings = db.getGuild(guildId).settings;
  const settings = getSettings(guildId);
  const channelId = guildSettings.channels.punishment_report;
  return msg(panel({
    title: '📋 Relatórios de punições · /punish msg',
    description:
      `Canal: ${channelId ? `<#${channelId}>` : 'não selecionado'}\n\n` +
      'Escolha o canal para os relatórios e personalize o texto. Cada relatório inclui o nome/avatar do membro, o motivo e as provas disponíveis.\n' +
      'Variáveis: `{user}`, `{user_id}`, `{server}`, `{punishment}`, `{severity}`, `{count}`, `{reason}`, `{proof}`, `{roles}`, `{duration}`, `{staff}`, `{errors}`.',
    blocks: [settings.template],
    rows: [
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('punishmsg:channel')
          .setPlaceholder('Selecionar canal para os relatórios')
          .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      ),
      new ActionRowBuilder().addComponents(
        btn({ id: 'punishmsg:edit', label: 'Editar mensagem do relatório', emoji: '✏️', style: ButtonStyle.Primary }),
      ),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function templateModal(guildId) {
  const settings = getSettings(guildId);
  return new ModalBuilder()
    .setCustomId('punishmsg:save')
    .setTitle('Editar mensagem de punição')
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('template')
        .setLabel('Texto do relatório · variáveis disponíveis')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(4000)
        .setValue(settings.template),
    ));
}

module.exports = { getSettings, reportPanel, templateModal };
