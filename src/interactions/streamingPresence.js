const {
  ActionRowBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { errorEmbed } = require('../utils/embeds');
const { isStaff } = require('../utils/permissions');
const { btn, msg, panel } = require('../utils/ui');
const {
  getPresenceSettings,
  isValidTwitchChannelUrl,
  updatePresenceSettings,
} = require('../utils/botPresence');

const noMentions = { parse: [] };
const INTERVAL_CHOICES = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600, 900, 1800, 3600];

function settingsPanel(settings, notice = null) {
  const messages = settings.messages
    .map((message, index) => `**${index + 1}.** ${message}`)
    .join('\n');
  return panel({
    title: 'Editar atividade Transmitindo',
    description: notice || 'Configure as mensagens, o intervalo e o canal Twitch diretamente neste painel.',
    blocks: [
      messages,
      `**Intervalo:** ${settings.intervalSeconds} segundos`,
      settings.streamUrl
        ? `**Canal Twitch:** ${settings.streamUrl}`
        : '**Canal Twitch:** não configurado. Informe o link do seu canal para o Discord exibir o indicador roxo de transmissão.',
    ],
    rows: [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('str:set_interval')
          .setPlaceholder(`Intervalo atual: ${settings.intervalSeconds} segundos`)
          .addOptions(INTERVAL_CHOICES.map((seconds) => ({
            label: `${seconds} segundo${seconds === 1 ? '' : 's'}`,
            value: String(seconds),
            default: seconds === settings.intervalSeconds,
          }))),
      ),
    ],
    buttons: [
      btn({
        id: 'str:edit_messages',
        label: 'Editar as 5 mensagens',
        emoji: '📝',
        style: ButtonStyle.Primary,
      }),
      btn({
        id: 'str:edit_interval',
        label: 'Outro intervalo',
        emoji: '⏱️',
      }),
      btn({
        id: 'str:edit_url',
        label: settings.streamUrl ? 'Alterar canal Twitch' : 'Configurar canal Twitch',
        emoji: '🟣',
      }),
    ],
    footer: 'O menu oferece intervalos comuns. Use “Outro intervalo” para definir de 5 a 3600 segundos.',
  });
}

function messagesModal(settings) {
  const modal = new ModalBuilder()
    .setCustomId('str:save_messages')
    .setTitle('Editar mensagens Transmitindo');

  for (let index = 0; index < settings.messages.length; index += 1) {
    const input = new TextInputBuilder()
      .setCustomId(`message_${index + 1}`)
      .setLabel(`Mensagem ${index + 1}`)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(128)
      .setValue(settings.messages[index]);
    modal.addComponents(new ActionRowBuilder().addComponents(input));
  }
  return modal;
}

function twitchUrlModal(settings) {
  const input = new TextInputBuilder()
    .setCustomId('stream_url')
    .setLabel('Link do seu canal Twitch')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(200)
    .setPlaceholder('https://www.twitch.tv/seucanal');
  if (settings.streamUrl) input.setValue(settings.streamUrl);

  return new ModalBuilder()
    .setCustomId('str:save_url')
    .setTitle('Configurar canal Twitch')
    .addComponents(new ActionRowBuilder().addComponents(input));
}

function intervalModal(settings) {
  const input = new TextInputBuilder()
    .setCustomId('interval_seconds')
    .setLabel('Intervalo em segundos (5–3600)')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(4)
    .setValue(String(settings.intervalSeconds));

  return new ModalBuilder()
    .setCustomId('str:save_interval')
    .setTitle('Definir intervalo')
    .addComponents(new ActionRowBuilder().addComponents(input));
}

function saveSettings(interaction, settings, notice) {
  try {
    const updated = updatePresenceSettings(settings, interaction.client);
    return interaction.update(msg(settingsPanel(updated, notice), { allowedMentions: noMentions }));
  } catch (error) {
    return interaction.reply({
      embeds: [errorEmbed(error.message)],
      flags: MessageFlags.Ephemeral,
      allowedMentions: noMentions,
    });
  }
}

async function handle(interaction) {
  if (!interaction.inGuild()) return undefined;
  if (!isStaff(interaction.member)) {
    return interaction.reply({
      embeds: [errorEmbed('Apenas a staff pode editar a atividade do bot.')],
      flags: MessageFlags.Ephemeral,
    });
  }

  const [, action] = interaction.customId.split(':');
  const settings = getPresenceSettings();

  if (action === 'edit_messages' && interaction.isButton()) {
    return interaction.showModal(messagesModal(settings));
  }
  if (action === 'edit_interval' && interaction.isButton()) {
    return interaction.showModal(intervalModal(settings));
  }
  if (action === 'edit_url' && interaction.isButton()) {
    return interaction.showModal(twitchUrlModal(settings));
  }
  if (action === 'set_interval' && interaction.isStringSelectMenu()) {
    const intervalSeconds = Number(interaction.values[0]);
    if (!INTERVAL_CHOICES.includes(intervalSeconds)) {
      return interaction.reply({
        embeds: [errorEmbed('Selecione um intervalo válido no menu.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return saveSettings(
      interaction,
      { ...settings, intervalSeconds },
      `Intervalo atualizado para ${intervalSeconds} segundos.`,
    );
  }
  if (action === 'save_interval' && interaction.isModalSubmit()) {
    const intervalSeconds = Number(interaction.fields.getTextInputValue('interval_seconds').trim());
    if (!Number.isInteger(intervalSeconds) || intervalSeconds < 5 || intervalSeconds > 3600) {
      return interaction.reply({
        embeds: [errorEmbed('Informe um número inteiro entre 5 e 3600 segundos.')],
        flags: MessageFlags.Ephemeral,
        allowedMentions: noMentions,
      });
    }
    return saveSettings(
      interaction,
      { ...settings, intervalSeconds },
      `Intervalo personalizado atualizado para ${intervalSeconds} segundos.`,
    );
  }
  if (action === 'save_messages' && interaction.isModalSubmit()) {
    const messages = settings.messages.map((_, index) =>
      interaction.fields.getTextInputValue(`message_${index + 1}`).trim());
    return saveSettings(
      interaction,
      { ...settings, messages },
      'Mensagens salvas. A rotação já foi reiniciada.',
    );
  }
  if (action === 'save_url' && interaction.isModalSubmit()) {
    const streamUrl = interaction.fields.getTextInputValue('stream_url').trim();
    if (!isValidTwitchChannelUrl(streamUrl)) {
      return interaction.reply({
        embeds: [errorEmbed('Informe o link HTTPS de um canal Twitch, como https://www.twitch.tv/seucanal.')],
        flags: MessageFlags.Ephemeral,
        allowedMentions: noMentions,
      });
    }
    return saveSettings(
      interaction,
      { ...settings, streamUrl },
      'Canal Twitch salvo e atividade atualizada.',
    );
  }
  return undefined;
}

module.exports = {
  prefix: 'str',
  handle,
  settingsPanel,
  messagesModal,
  intervalModal,
  twitchUrlModal,
};
