const crypto = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonStyle,
  ModalBuilder,
  RoleSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { btn, msg, panel } = require('./ui');
const {
  isValidComponentEmoji,
  isValidHexColor,
  parseHexColor,
  isValidHttpsUrl,
} = require('./componentCustomization');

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
    roleId: null,
    title: 'Escolha seu cargo',
    description: 'Clique no botão abaixo para receber o cargo. Clique novamente para removê-lo.',
    buttonLabel: 'Receber cargo',
    buttonEmoji: '🎭',
    accentColor: '#5865F2',
    imageUrl: '',
    thumbnailUrl: '',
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

function setupPanel(draft, notice = null, complete = false) {
  const blocks = [
    notice,
    `**Cargo:** ${draft.roleId ? `<@&${draft.roleId}>` : 'não selecionado'}`,
    `**Título:** ${draft.title || 'não definido'}\n**Texto do botão:** ${draft.buttonLabel} ${draft.buttonEmoji}`,
    `**Cor da borda:** \`${draft.accentColor}\``,
    `**Imagem:** ${draft.imageUrl ? 'configurada' : 'não configurada'} · **Ícone:** ${draft.thumbnailUrl ? 'configurado' : 'não configurado'}`,
    `**Texto:**\n${draft.description || 'não definido'}`,
  ].filter(Boolean);

  if (!complete) {
    blocks.push('Selecione o cargo que será entregue e edite o texto antes de publicar, se desejar.');
  }

  const rows = complete
    ? []
    : [new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder()
        .setCustomId(`rr:role:${draft.id}`)
        .setPlaceholder('Selecione o cargo que o painel vai entregar')
        .setMinValues(1)
        .setMaxValues(1),
    )];

  return panel({
    title: 'Configurar painel de cargo',
    description: `Destino: <#${draft.channelId}>`,
    color: Number.parseInt(draft.accentColor.slice(1), 16),
    image: draft.imageUrl || undefined,
    thumbnail: draft.thumbnailUrl || undefined,
    blocks,
    rows,
    buttons: complete
      ? []
      : [
        btn({
          id: `rr:edit:${draft.id}`,
          label: 'Editar painel',
          emoji: '✏️',
          style: ButtonStyle.Primary,
        }),
        btn({
          id: `rr:media:${draft.id}`,
          label: 'Imagem/ícone',
          emoji: '🖼️',
        }),
        btn({
          id: `rr:publish:${draft.id}`,
          label: 'Publicar painel',
          emoji: '📨',
          style: ButtonStyle.Success,
          disabled: !draft.roleId,
        }),
        btn({
          id: `rr:cancel:${draft.id}`,
          label: 'Cancelar',
          emoji: '✖️',
          style: ButtonStyle.Danger,
        }),
      ],
    footer: complete ? 'Configuração encerrada.' : 'O painel publicado permite receber e remover o cargo pelo botão.',
  });
}

function editModal(draft) {
  const input = ({ id, label, value, maxLength, style = TextInputStyle.Short, required = false, placeholder }) => {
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
    .setCustomId(`rr:save:${draft.id}`)
    .setTitle('Editar painel de cargo')
    .addComponents(
      input({ id: 'title', label: 'Título', value: draft.title, maxLength: 100 }),
      input({
        id: 'description',
        label: 'Texto do painel',
        value: draft.description,
        maxLength: 1000,
        style: TextInputStyle.Paragraph,
        required: true,
      }),
      input({ id: 'button', label: 'Texto do botão', value: draft.buttonLabel, maxLength: 80, required: true }),
      input({
        id: 'emoji',
        label: 'Emoji do botão',
        value: draft.buttonEmoji,
        maxLength: 100,
        required: true,
        placeholder: '🔥 ou <:nome:id> ou <a:nome:id>',
      }),
      input({ id: 'accent_color', label: 'Cor da borda (#RRGGBB)', value: draft.accentColor, maxLength: 7, required: true }),
    );
}

function mediaModal(draft) {
  const input = ({ id, label, value }) => {
    const field = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setRequired(false)
      .setMaxLength(1000)
      .setPlaceholder('https://...');
    if (value) field.setValue(clip(value, 1000));
    return new ActionRowBuilder().addComponents(field);
  };
  return new ModalBuilder()
    .setCustomId(`rr:save_media:${draft.id}`)
    .setTitle('Imagem e ícone do painel')
    .addComponents(
      input({ id: 'image_url', label: 'URL da imagem grande', value: draft.imageUrl }),
      input({ id: 'thumbnail_url', label: 'URL do ícone/miniatura', value: draft.thumbnailUrl }),
    );
}

function validateInput({ description, buttonLabel, buttonEmoji, accentColor }) {
  if (!description?.trim()) return 'O texto do painel não pode ficar vazio.';
  if (!buttonLabel?.trim()) return 'O texto do botão não pode ficar vazio.';
  if (!isValidComponentEmoji(buttonEmoji)) {
    return 'Use um emoji Unicode ou personalizado (formato <:nome:id> ou <a:nome:id>).';
  }
  if (!isValidHexColor(accentColor || '')) {
    return 'A cor da borda deve estar no formato hexadecimal #RRGGBB.';
  }
  return null;
}

function validateMediaInput({ imageUrl, thumbnailUrl }) {
  for (const [label, value] of [['imagem', imageUrl], ['ícone', thumbnailUrl]]) {
    if (value && !isValidHttpsUrl(value)) {
      return `A URL da ${label} precisa ser HTTPS válida.`;
    }
  }
  return null;
}

function publicPanel(draft) {
  return msg(panel({
    title: draft.title || 'Escolha seu cargo',
    description: draft.description,
    color: parseHexColor(draft.accentColor),
    image: draft.imageUrl || undefined,
    thumbnail: draft.thumbnailUrl || undefined,
    blocks: [`**Cargo entregue:** <@&${draft.roleId}>`],
    buttons: [
      btn({
        id: 'rr:toggle',
        label: draft.buttonLabel || 'Receber cargo',
        emoji: draft.buttonEmoji || '🎭',
        style: ButtonStyle.Primary,
      }),
    ],
    footer: 'Clique novamente para remover o cargo.',
  }), {
    allowedMentions: { parse: [] },
  });
}

module.exports = {
  createDraft,
  getDraft,
  saveDraft,
  deleteDraft,
  setupPanel,
  editModal,
  mediaModal,
  validateInput,
  validateMediaInput,
  publicPanel,
};
