const {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { randomUUID } = require('node:crypto');
const db = require('../db');
const { canUseConfiguredCommand } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { MAX_REPLIES, getSettings } = require('../utils/chatReplies');
const command = require('../commands/msg');

function replyError(interaction, message) {
  const payload = { embeds: [errorEmbed(message)], flags: MessageFlags.Ephemeral };
  return interaction.replied || interaction.deferred
    ? interaction.followUp(payload)
    : interaction.reply(payload);
}

function responseModal(entry = null) {
  const input = (id, label, style, maxLength, required, value = '') => {
    const field = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setMaxLength(maxLength)
      .setRequired(required);
    if (value) field.setValue(value);
    return field;
  };

  return new ModalBuilder()
    .setCustomId(`msg_chat:save:${entry?.id ?? 'new'}`)
    .setTitle(entry ? 'Editar resposta' : 'Adicionar resposta')
    .addComponents(
      new ActionRowBuilder().addComponents(
        input('text', 'Texto da resposta', TextInputStyle.Paragraph, 1500, true, entry?.text ?? ''),
      ),
      new ActionRowBuilder().addComponents(
        input('emoji', 'Emoji para reagir à mensagem', TextInputStyle.Short, 100, true, entry?.emoji ?? ''),
      ),
      new ActionRowBuilder().addComponents(
        input('media_url', 'URL HTTPS de imagem/GIF (opcional)', TextInputStyle.Short, 450, false, entry?.mediaUrl ?? ''),
      ),
      new ActionRowBuilder().addComponents(
        input('sticker_id', 'ID de figurinha do servidor (opcional)', TextInputStyle.Short, 25, false, entry?.stickerId ?? ''),
      ),
    );
}

function selectedEntry(settings, id) {
  return settings.messages.find((entry) => entry.id === id);
}

async function saveResponse(interaction, id) {
  const text = interaction.fields.getTextInputValue('text').trim();
  const emoji = interaction.fields.getTextInputValue('emoji').trim();
  const mediaUrl = interaction.fields.getTextInputValue('media_url').trim();
  const stickerId = interaction.fields.getTextInputValue('sticker_id').trim();

  if (!text || text.length > 1500) return replyError(interaction, 'O texto precisa ter de 1 a 1500 caracteres.');
  if (!emoji || emoji.length > 100) return replyError(interaction, 'Informe um emoji válido para a reação.');
  if (mediaUrl) {
    try {
      if (new URL(mediaUrl).protocol !== 'https:') throw new Error('URL não HTTPS');
    } catch {
      return replyError(interaction, 'A mídia precisa ser uma URL HTTPS válida.');
    }
  }
  if (stickerId && !/^\d{17,20}$/.test(stickerId)) {
    return replyError(interaction, 'O ID da figurinha deve conter apenas o ID numérico do Discord.');
  }
  if (mediaUrl && stickerId) {
    return replyError(interaction, 'Escolha uma URL de imagem/GIF ou uma figurinha, não os dois.');
  }
  if (stickerId) {
    try {
      await interaction.guild.stickers.fetch(stickerId);
    } catch (error) {
      console.error(`[msg-chat] falha ao validar figurinha ${stickerId} no servidor ${interaction.guildId}:`, error);
      return replyError(interaction, 'Não consegui acessar essa figurinha. Confira o ID e se ela pertence a este servidor.');
    }
  }

  const settings = getSettings(interaction.guildId);
  let savedId = id;
  if (id === 'new') {
    if (settings.messages.length >= MAX_REPLIES) {
      return replyError(interaction, `O limite de ${MAX_REPLIES} respostas já foi atingido.`);
    }
    savedId = randomUUID();
    settings.messages.push({ id: savedId, text, emoji, mediaUrl, stickerId, enabled: true });
  } else {
    const entry = selectedEntry(settings, id);
    if (!entry) return replyError(interaction, 'Essa resposta não existe mais. Reabra `/msg chat` e tente novamente.');
    Object.assign(entry, { text, emoji, mediaUrl, stickerId });
  }
  db.save();
  const page = Math.floor(settings.messages.findIndex((entry) => entry.id === savedId) / 25);
  return interaction.update(command.buildPanel(interaction.guildId, savedId, page));
}

async function sendPreview(interaction, entry) {
  const embeds = entry.mediaUrl ? [new EmbedBuilder().setImage(entry.mediaUrl)] : [];
  return interaction.reply({
    content: `Prévia da resposta:\n${entry.text}\n\nReação configurada: ${entry.emoji}`,
    embeds,
    ...(entry.stickerId ? { stickers: [entry.stickerId] } : {}),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

async function handle(interaction) {
  if (!interaction.inGuild() || !canUseConfiguredCommand(interaction.member, 'command_msg_chat')) {
    return replyError(interaction, 'Apenas administradores ou cargos autorizados em `/msg chat` podem configurar respostas.');
  }

  const [, action, argument] = interaction.customId.split(':');
  if (action === 'save' && interaction.isModalSubmit()) return saveResponse(interaction, argument);

  const settings = getSettings(interaction.guildId);
  if (action === 'select' && interaction.isStringSelectMenu()) {
    const id = interaction.values?.[0];
    if (!selectedEntry(settings, id)) return replyError(interaction, 'Essa resposta não existe mais.');
    const page = Number.parseInt(argument, 10) || 0;
    return interaction.update(command.buildPanel(interaction.guildId, id, page));
  }

  if (action === 'page' && interaction.isButton()) {
    const page = Number.parseInt(argument, 10);
    if (!Number.isInteger(page) || page < 0) return undefined;
    return interaction.update(command.buildPanel(interaction.guildId, null, page));
  }
  if (action === 'add' && interaction.isButton()) {
    if (settings.messages.length >= MAX_REPLIES) return replyError(interaction, `O limite de ${MAX_REPLIES} respostas já foi atingido.`);
    return interaction.showModal(responseModal());
  }
  if (action === 'toggle' && interaction.isButton()) {
    settings.enabled = !settings.enabled;
    db.save();
    return interaction.update(command.buildPanel(interaction.guildId));
  }
  if (['edit', 'delete', 'preview'].includes(action) && interaction.isButton()) {
    if (!argument || argument === 'none') return replyError(interaction, 'Selecione uma resposta primeiro.');
    const entry = selectedEntry(settings, argument);
    if (!entry) return replyError(interaction, 'Essa resposta não existe mais. Reabra `/msg chat` e tente novamente.');
    if (action === 'edit') return interaction.showModal(responseModal(entry));
    if (action === 'preview') return sendPreview(interaction, entry);

    settings.messages = settings.messages.filter((item) => item.id !== entry.id);
    db.save();
    return interaction.update(command.buildPanel(interaction.guildId));
  }
  return undefined;
}

module.exports = { prefix: 'msg_chat', handle };
