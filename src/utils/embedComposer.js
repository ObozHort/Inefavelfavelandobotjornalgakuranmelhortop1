const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { panel, btn, msg } = require('./ui');

const DRAFT_TTL_MS = 15 * 60_000;
const drafts = new Map();
const clip = (value, limit) => String(value ?? '').slice(0, limit);

function createDraft(userId, guildId, channelId) {
  for (const [id, draft] of drafts) {
    if (draft.expiresAt <= Date.now()) drafts.delete(id);
  }
  const draft = {
    id: crypto.randomUUID(),
    userId,
    guildId,
    channelId,
    title: '',
    description: '',
    color: '#5865F2',
    image: '',
    notifyEveryone: false,
    expiresAt: Date.now() + DRAFT_TTL_MS,
  };
  drafts.set(draft.id, draft);
  return draft;
}

function getDraft(id) {
  const draft = drafts.get(id);
  if (!draft) return null;
  if (draft.expiresAt <= Date.now()) {
    drafts.delete(id);
    return null;
  }
  return draft;
}

function saveDraft(draft, values) {
  Object.assign(draft, values, { expiresAt: Date.now() + DRAFT_TTL_MS });
  return draft;
}

function deleteDraft(id) {
  return drafts.delete(id);
}

function embedPanel(draft, notice = null, complete = false) {
  const characters = Array.from(draft.description);
  const textBlocks = [];
  for (let index = 0; index < characters.length; index += 1800) {
    textBlocks.push(characters.slice(index, index + 1800).join(''));
  }
  if (!textBlocks.length) textBlocks.push('*O texto da embed ainda não foi definido.*');
  return panel({
    title: '✨ Criar embed',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Destino: <#${draft.channelId}>\n` +
      `**Título:** ${draft.title || 'Não definido'}\n` +
      `**Cor:** \`${draft.color}\` · **Imagem:** ${draft.image ? 'configurada' : 'não configurada'}\n` +
      `**Avisar @everyone:** ${draft.notifyEveryone ? 'Ativado' : 'Desativado'}`,
    color: Number.parseInt(draft.color.slice(1), 16),
    blocks: textBlocks,
    images: draft.image ? [draft.image] : [],
    buttons: complete
      ? []
      : [
        btn({ id: `embed:edit:${draft.id}`, label: 'Editar conteúdo', emoji: '✏️', style: ButtonStyle.Primary }),
        btn({
          id: `embed:notify:${draft.id}`,
          label: draft.notifyEveryone ? 'Desativar @everyone' : 'Ativar @everyone',
          emoji: '📣',
        }),
        btn({
          id: `embed:publish:${draft.id}`,
          label: 'Publicar',
          emoji: '📨',
          style: ButtonStyle.Success,
          disabled: !draft.description,
        }),
        btn({ id: `embed:cancel:${draft.id}`, label: 'Cancelar', emoji: '✖️', style: ButtonStyle.Danger }),
      ],
  });
}

function editModal(draft) {
  const input = ({ id, label, value, style = TextInputStyle.Short, maxLength, required = false, placeholder }) => {
    const field = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setRequired(required)
      .setMaxLength(maxLength);
    if (placeholder) field.setPlaceholder(placeholder);
    if (value) field.setValue(clip(value, maxLength));
    return new ActionRowBuilder().addComponents(field);
  };

  return new ModalBuilder()
    .setCustomId(`embed:save:${draft.id}`)
    .setTitle('Editar embed')
    .addComponents(
      input({ id: 'title', label: 'Título (opcional)', value: draft.title, maxLength: 256 }),
      input({
        id: 'description',
        label: 'Texto da embed',
        value: draft.description,
        style: TextInputStyle.Paragraph,
        maxLength: 4000,
        required: true,
      }),
      input({
        id: 'color',
        label: 'Cor hexadecimal (#RRGGBB)',
        value: draft.color,
        maxLength: 7,
        required: true,
        placeholder: '#5865F2',
      }),
      input({
        id: 'image',
        label: 'Imagem (URL HTTPS opcional)',
        value: draft.image,
        maxLength: 1000,
        placeholder: 'https://...',
      }),
    );
}

function buildEmbed(draft) {
  const embed = new EmbedBuilder()
    .setColor(Number.parseInt(draft.color.slice(1), 16))
    .setDescription(draft.description);
  if (draft.title) embed.setTitle(draft.title);
  if (draft.image) embed.setImage(draft.image);
  return embed;
}

function validateInput({ description, color, image }) {
  if (!description) return 'O texto da embed não pode ficar vazio.';
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return 'A cor deve estar no formato hexadecimal #RRGGBB.';
  if (image) {
    try {
      if (new URL(image).protocol !== 'https:') throw new Error('HTTPS_REQUIRED');
    } catch {
      return 'A imagem precisa ser uma URL HTTPS válida.';
    }
  }
  return null;
}

module.exports = {
  createDraft,
  getDraft,
  saveDraft,
  deleteDraft,
  embedPanel,
  editModal,
  buildEmbed,
  validateInput,
};
