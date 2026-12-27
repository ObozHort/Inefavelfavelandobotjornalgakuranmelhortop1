const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { msg, panel, btn } = require('./ui');
const {
  isValidComponentEmoji,
  isValidHexColor,
  isValidHttpsUrl,
  parseHexColor,
} = require('./componentCustomization');

const INTERACTION_PREFIX = 'messagebox';
const NO_MENTIONS = { parse: [] };
const DRAFT_TTL_MS = 15 * 60_000;
const drafts = new Map();
const DEFAULT_OPTIONS = Object.freeze({
  title: 'Caixa de mensagens',
  text: 'Escolha se deseja enviar sua mensagem com seu nome ou anonimamente.',
  color: '#5865F2',
  image: '',
  thumbnail: '',
  namedButtonLabel: 'Enviar com meu nome',
  namedButtonEmoji: '✉️',
  anonymousButtonLabel: 'Enviar anonimamente',
  anonymousButtonEmoji: '🕶️',
});

function validateMessageBoxSettings(settings) {
  if (!isValidHexColor(settings.color)) return 'A cor da borda precisa estar no formato hexadecimal #RRGGBB.';
  if (settings.image && !isValidHttpsUrl(settings.image)) return 'A imagem precisa ser uma URL HTTPS válida.';
  if (settings.thumbnail && !isValidHttpsUrl(settings.thumbnail)) return 'O ícone precisa ser uma URL HTTPS válida.';
  for (const [label, value] of [
    ['botão identificado', settings.namedButtonLabel],
    ['botão anônimo', settings.anonymousButtonLabel],
  ]) {
    if (!String(value ?? '').trim() || String(value).trim().length > 80) {
      return `O texto do ${label} deve ter de 1 a 80 caracteres.`;
    }
  }
  for (const [label, emoji] of [
    ['identificado', settings.namedButtonEmoji],
    ['anônimo', settings.anonymousButtonEmoji],
  ]) {
    if (!isValidComponentEmoji(emoji)) {
      return `Informe um emoji Unicode ou personalizado válido para o botão ${label}.`;
    }
  }
  if (!String(settings.title ?? '').trim() || Array.from(String(settings.title)).length > 100) {
    return 'O título do painel deve ter de 1 a 100 caracteres.';
  }
  if (!String(settings.text ?? '').trim() || Array.from(String(settings.text)).length > 4000) {
    return 'O texto do painel deve ter de 1 a 4000 caracteres.';
  }
  return null;
}

function createComposerDraft(userId, guildId, channelId) {
  for (const [id, draft] of drafts) {
    if (draft.expiresAt <= Date.now()) drafts.delete(id);
  }
  const draft = {
    id: crypto.randomUUID(),
    userId,
    guildId,
    channelId,
    settings: { ...DEFAULT_OPTIONS },
    expiresAt: Date.now() + DRAFT_TTL_MS,
  };
  drafts.set(draft.id, draft);
  return draft;
}

function getComposerDraft(id) {
  const draft = drafts.get(id);
  if (!draft) return null;
  if (draft.expiresAt <= Date.now()) {
    drafts.delete(id);
    return null;
  }
  return draft;
}

function saveComposerDraft(draft, values) {
  const settings = { ...draft.settings, ...values };
  const error = validateMessageBoxSettings(settings);
  if (error) throw new Error(error);
  draft.settings = settings;
  draft.expiresAt = Date.now() + DRAFT_TTL_MS;
  return draft;
}

function deleteComposerDraft(id) {
  return drafts.delete(id);
}

function messageBoxComposerPanel(draft, notice = null, complete = false) {
  const settings = draft.settings;
  const characters = Array.from(String(settings.text));
  const textBlocks = [];
  for (let index = 1500; index < characters.length; index += 1800) {
    textBlocks.push(characters.slice(index, index + 1800).join(''));
  }
  return panel({
    title: settings.title,
    description: characters.slice(0, 1500).join(''),
    color: parseHexColor(settings.color),
    image: settings.image || undefined,
    thumbnail: settings.thumbnail || undefined,
    blocks: [
      ...textBlocks,
      `**Cor da borda:** \`${settings.color}\``,
      `**Com nome:** ${settings.namedButtonEmoji} ${settings.namedButtonLabel}\n**Anônimo:** ${settings.anonymousButtonEmoji} ${settings.anonymousButtonLabel}`,
      `**Imagem:** ${settings.image || 'não configurada'}\n**Ícone:** ${settings.thumbnail || 'não configurado'}`,
      ...(notice ? [notice] : []),
    ],
    buttons: complete
      ? []
      : [
        btn({ id: `messagebox:edit_text:${draft.id}`, label: 'Texto e imagens', emoji: '📝', style: ButtonStyle.Primary }),
        btn({ id: `messagebox:edit_buttons:${draft.id}`, label: 'Botões e emojis', emoji: '🔘' }),
        btn({ id: `messagebox:publish:${draft.id}`, label: 'Publicar painel', emoji: '📨', style: ButtonStyle.Success }),
        btn({ id: `messagebox:cancel:${draft.id}`, label: 'Cancelar', emoji: '✖️', style: ButtonStyle.Danger }),
      ],
    footer: complete
      ? 'Configuração encerrada.'
      : `Destino: <#${draft.channelId}> · emojis externos exigem a permissão Usar emojis externos.`,
  });
}

function buildMessageBoxTextModal(draft) {
  const { settings } = draft;
  const field = ({ id, label, value, maxLength, style = TextInputStyle.Short, required = false, placeholder }) => {
    const input = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setRequired(required)
      .setMaxLength(maxLength);
    if (placeholder) input.setPlaceholder(placeholder);
    if (value) input.setValue(String(value).slice(0, maxLength));
    return new ActionRowBuilder().addComponents(input);
  };
  return new ModalBuilder()
    .setCustomId(`${INTERACTION_PREFIX}:save_text:${draft.id}`)
    .setTitle('Texto e imagens da caixa')
    .addComponents(
      field({ id: 'title', label: 'Título', value: settings.title, maxLength: 100, required: true }),
      field({
        id: 'text',
        label: 'Descrição do painel',
        value: settings.text,
        maxLength: 4000,
        style: TextInputStyle.Paragraph,
        required: true,
      }),
      field({ id: 'color', label: 'Cor da borda (#RRGGBB)', value: settings.color, maxLength: 7, required: true }),
      field({ id: 'image', label: 'URL da imagem grande (opcional)', value: settings.image, maxLength: 1000 }),
      field({ id: 'thumbnail', label: 'URL do ícone/miniatura (opcional)', value: settings.thumbnail, maxLength: 1000 }),
    );
}

function buildMessageBoxButtonsModal(draft) {
  const { settings } = draft;
  const field = ({ id, label, value, maxLength, placeholder }) => {
    const input = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(maxLength);
    if (placeholder) input.setPlaceholder(placeholder);
    if (value) input.setValue(String(value).slice(0, maxLength));
    return new ActionRowBuilder().addComponents(input);
  };
  return new ModalBuilder()
    .setCustomId(`${INTERACTION_PREFIX}:save_buttons:${draft.id}`)
    .setTitle('Botões da caixa de mensagens')
    .addComponents(
      field({ id: 'named_label', label: 'Texto do botão identificado', value: settings.namedButtonLabel, maxLength: 80 }),
      field({
        id: 'named_emoji',
        label: 'Emoji do botão identificado',
        value: settings.namedButtonEmoji,
        maxLength: 100,
        placeholder: '✉️ ou <:nome:id> ou <a:nome:id>',
      }),
      field({ id: 'anonymous_label', label: 'Texto do botão anônimo', value: settings.anonymousButtonLabel, maxLength: 80 }),
      field({
        id: 'anonymous_emoji',
        label: 'Emoji do botão anônimo',
        value: settings.anonymousButtonEmoji,
        maxLength: 100,
        placeholder: '🕶️ ou <:nome:id> ou <a:nome:id>',
      }),
    );
}

function renderMessageBoxPanel(options = {}) {
  const {
    title,
    text,
    color,
    image,
    thumbnail,
    namedButtonLabel,
    namedButtonEmoji,
    anonymousButtonLabel,
    anonymousButtonEmoji,
  } = { ...DEFAULT_OPTIONS, ...options };
  const textBlocks = [];
  const characters = Array.from(String(text));
  for (let index = 1500; index < characters.length; index += 1800) {
    textBlocks.push(characters.slice(index, index + 1800).join(''));
  }
  const firstTextBlock = characters.slice(0, 1500).join('');
  return panel({
    title,
    description: firstTextBlock,
    blocks: textBlocks,
    color: parseHexColor(color),
    image: image || undefined,
    thumbnail: thumbnail || undefined,
    buttons: [
      btn({
        id: `${INTERACTION_PREFIX}:normal`,
        label: namedButtonLabel,
        emoji: namedButtonEmoji,
        style: ButtonStyle.Primary,
      }),
      btn({
        id: `${INTERACTION_PREFIX}:anonymous`,
        label: anonymousButtonLabel,
        emoji: anonymousButtonEmoji,
        style: ButtonStyle.Secondary,
      }),
    ],
  });
}

async function setupMessageBoxPanel(interaction, options, { staffCheck } = {}) {
  const settings = { ...DEFAULT_OPTIONS, ...options };
  const canPublish = staffCheck ?? require('./permissions').isStaff;
  if (!canPublish(interaction.member)) {
    return { error: 'Apenas a staff ou administradores podem enviar painéis.' };
  }
  const validationError = validateMessageBoxSettings(settings);
  if (validationError) return { error: validationError };
  if (!interaction.channel?.send) {
    return { error: 'Não foi possível enviar o painel neste canal.' };
  }
  const message = await interaction.channel.send({
    ...msg(renderMessageBoxPanel(settings), { allowedMentions: NO_MENTIONS }),
  });
  return { message };
}

module.exports = {
  INTERACTION_PREFIX,
  DEFAULT_OPTIONS,
  validateMessageBoxSettings,
  createComposerDraft,
  getComposerDraft,
  saveComposerDraft,
  deleteComposerDraft,
  messageBoxComposerPanel,
  buildMessageBoxTextModal,
  buildMessageBoxButtonsModal,
  messageBoxPanel: renderMessageBoxPanel,
  renderMessageBoxPanel,
  setupMessageBoxPanel,
};
