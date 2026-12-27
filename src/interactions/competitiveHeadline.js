const {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const db = require('../db');
const elo = require('../eloStore');
const { CHANNEL_FUNCTIONS } = require('../config');
const { isStaff } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { btn, msg, panel } = require('../utils/ui');
const service = require('../utils/competitiveHeadlineService');

const ephemeral = { flags: MessageFlags.Ephemeral };

function summaryModal(requestId) {
  return new ModalBuilder()
    .setCustomId(`compheadline:submit:${requestId}`)
    .setTitle('Resumo para a manchete')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('summary')
          .setLabel('Como você conseguiu essas vitórias?')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Conte os momentos marcantes e como as partidas se desenrolaram')
          .setRequired(true)
          .setMaxLength(1200),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('style')
          .setLabel('Qual estilo você usou?')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Estratégia, armas, função ou estilo de jogo')
          .setRequired(true)
          .setMaxLength(500),
      ),
    );
}

function thresholdModal(mode, current) {
  const label = mode === 'solo' ? '1v1' : '2v2';
  return new ModalBuilder()
    .setCustomId(`compheadline:threshold_submit:${mode}`)
    .setTitle(`Mínimo de vitórias · ${label}`)
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('minimum')
        .setLabel('Vitórias por pedido de manchete')
        .setStyle(TextInputStyle.Short)
        .setValue(String(current))
        .setRequired(true)
        .setMaxLength(5),
    ));
}

async function controlPanelChannel(interaction) {
  const channelId = db.getGuild(interaction.guildId).settings.channels.manchete_comp1v12v2;
  if (!channelId || channelId !== interaction.channelId) {
    await interaction.reply({
      embeds: [errorEmbed(`Use o painel no canal configurado em \`/select_channel\` → **${CHANNEL_FUNCTIONS.manchete_comp1v12v2.label}**.`)],
      ...ephemeral,
    });
    return false;
  }
  return true;
}

async function submitSummary(interaction, requestId) {
  const request = elo.getCompetitiveHeadlineRequest(requestId);
  if (!request || request.userId !== interaction.user.id || request.status !== 'pending_summary') {
    return interaction.reply({ embeds: [errorEmbed('Este pedido de manchete não está mais aguardando um resumo.')], ...ephemeral });
  }

  const summary = interaction.fields.getTextInputValue('summary').trim();
  const style = interaction.fields.getTextInputValue('style').trim();
  if (!summary || !style) {
    return interaction.reply({ embeds: [errorEmbed('Preencha o resumo e o estilo de jogo antes de enviar.')], ...ephemeral });
  }
  const updated = elo.setCompetitiveHeadlineSummary(requestId, interaction.user.id, summary, style);
  if (!updated) {
    return interaction.reply({ embeds: [errorEmbed('Este pedido já foi respondido ou expirou.')], ...ephemeral });
  }

  let prompt;
  try {
    prompt = await interaction.channel.send(msg(panel({
      title: `📸 Foto do personagem · ${request.mode === 'solo' ? '1v1' : '2v2'}`,
      description: `Responda a esta mensagem com **uma foto anexada** do personagem usado nas ${request.wins} vitórias. O bot encaminhará o resumo e a foto para os jornalistas do servidor associado a este pedido.`,
    }), { allowedMentions: { parse: [] } }));
  } catch (error) {
    elo.reopenCompetitiveHeadlineSummary(requestId, interaction.user.id);
    console.error(`[manchete] não consegui enviar a mensagem de foto do pedido ${requestId}:`, error);
    return interaction.reply({
      embeds: [errorEmbed('Não consegui pedir a foto por mensagem privada. Verifique se consegue receber mensagens do bot e tente novamente.')],
      ...ephemeral,
    });
  }

  if (!elo.setCompetitiveHeadlinePhotoPrompt(requestId, interaction.user.id, prompt.id)) {
    await prompt.delete().catch((error) => console.error(`[manchete] não consegui apagar o aviso órfão ${prompt.id}:`, error));
    return interaction.reply({ embeds: [errorEmbed('Este pedido não está mais aguardando uma foto.')], ...ephemeral });
  }
  return interaction.reply({ content: 'Resumo salvo. Responda à mensagem de foto enviada pelo bot com o anexo do personagem.' });
}

async function submitThreshold(interaction, mode) {
  if (!interaction.inGuild() || !isStaff(interaction.member)) {
    return interaction.reply({ embeds: [errorEmbed('Apenas a staff ou administradores podem configurar esse painel.')], ...ephemeral });
  }
  if (!['solo', 'duo'].includes(mode) || !(await controlPanelChannel(interaction))) return undefined;
  const raw = interaction.fields.getTextInputValue('minimum').trim();
  const minimum = Number(raw);
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(minimum) || minimum > 10000) {
    return interaction.reply({ embeds: [errorEmbed('Informe um número inteiro entre 1 e 10000.')], ...ephemeral });
  }

  const config = service.settingsFor(interaction.guildId);
  config.minimumWins[mode] = minimum;
  db.save();
  try {
    if (interaction.message) {
      await interaction.message.edit(msg(service.controlPanel(interaction.guildId), { allowedMentions: { parse: [] } }));
    } else {
      await service.refreshControlPanel(interaction.guild);
    }
  } catch (error) {
    console.error(`[manchete] mínimo atualizado, mas não consegui atualizar o painel do servidor ${interaction.guildId}:`, error);
    return interaction.reply({
      embeds: [
        successEmbed(`O mínimo foi salvo como **${minimum}** vitória(s) para ${mode === 'solo' ? '1v1' : '2v2'}.`),
        errorEmbed('Não consegui atualizar a mensagem do painel. Execute `/manchete comp1v12v2` para publicar/atualizar novamente.'),
      ],
      ...ephemeral,
    });
  }
  return interaction.reply({
    embeds: [successEmbed(`A manchete de ${mode === 'solo' ? '1v1' : '2v2'} agora é solicitada a cada **${minimum} vitória(s)**.`)],
    ...ephemeral,
  });
}

module.exports = {
  prefix: 'compheadline',

  async handle(interaction) {
    const [, action, argument] = interaction.customId.split(':');

    if (action === 'summary' && interaction.isButton()) {
      const request = elo.getCompetitiveHeadlineRequest(argument);
      if (!request || request.userId !== interaction.user.id || request.status !== 'pending_summary') {
        return interaction.reply({ embeds: [errorEmbed('Este pedido de manchete não está mais aguardando um resumo.')], ...ephemeral });
      }
      return interaction.showModal(summaryModal(request.id));
    }
    if (action === 'submit' && interaction.isModalSubmit()) {
      return submitSummary(interaction, argument);
    }
    if (!interaction.inGuild() || !isStaff(interaction.member)) {
      return interaction.reply({ embeds: [errorEmbed('Apenas a staff ou administradores podem configurar manchetes competitivas.')], ...ephemeral });
    }
    if (!(await controlPanelChannel(interaction))) return undefined;

    if (action === 'toggle' && interaction.isButton()) {
      const config = service.settingsFor(interaction.guildId);
      config.enabled = !config.enabled;
      db.save();
      return interaction.update(msg(service.controlPanel(interaction.guildId), {
        allowedMentions: { parse: [] },
      }));
    }
    if (action === 'threshold' && interaction.isButton() && ['solo', 'duo'].includes(argument)) {
      const config = service.settingsFor(interaction.guildId);
      return interaction.showModal(thresholdModal(argument, config.minimumWins[argument]));
    }
    if (action === 'threshold_submit' && interaction.isModalSubmit()) {
      return submitThreshold(interaction, argument);
    }
    return undefined;
  },
};
