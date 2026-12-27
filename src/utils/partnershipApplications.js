const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle: ComponentButtonStyle,
  EmbedBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { randomUUID } = require('node:crypto');
const store = require('../store');
const db = require('../db');
const { panel, btn, msg } = require('./ui');
const {
  isValidComponentEmoji,
  isValidHexColor,
  isValidHttpsUrl,
  parseHexColor,
} = require('./componentCustomization');

const TABLES = `
CREATE TABLE IF NOT EXISTS partnership_application_config (
  guild_id TEXT PRIMARY KEY,
  panel_channel_id TEXT,
  review_channel_id TEXT,
  announcement_channel_id TEXT,
  panel_message_id TEXT,
  config_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS partnership_applications (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  applicant_id TEXT NOT NULL,
  panel_channel_id TEXT NOT NULL,
  state TEXT NOT NULL,
  app_title TEXT NOT NULL,
  app_description TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  question_labels_json TEXT NOT NULL,
  submitted_server_image_url TEXT,
  upload_prompt_message_id TEXT,
  review_channel_id TEXT NOT NULL,
  review_message_id TEXT,
  announcement_channel_id TEXT NOT NULL,
  announcement_message_id TEXT,
  announcement_mention TEXT NOT NULL DEFAULT 'none',
  minimum_members_required INTEGER NOT NULL DEFAULT 50,
  invite_verification TEXT NOT NULL DEFAULT 'unverified',
  reviewer_id TEXT,
  decision_at INTEGER,
  publication_format TEXT DEFAULT 'container',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_partnership_applications_pending
  ON partnership_applications (guild_id, state, created_at);
CREATE INDEX IF NOT EXISTS idx_partnership_applications_applicant
  ON partnership_applications (guild_id, applicant_id, state);
`;
const PANEL_DRAFT_TTL_MS = 15 * 60_000;
const panelDrafts = new Map();

store.sql.exec(TABLES);
if (!store.sql.prepare('PRAGMA table_info(partnership_applications)').all()
  .some((column) => column.name === 'publication_format')) {
  store.sql.exec(
    "ALTER TABLE partnership_applications ADD COLUMN publication_format TEXT DEFAULT 'container'",
  );
}
if (!store.sql.prepare('PRAGMA table_info(partnership_applications)').all()
  .some((column) => column.name === 'minimum_members_required')) {
  store.sql.exec(
    'ALTER TABLE partnership_applications ADD COLUMN minimum_members_required INTEGER NOT NULL DEFAULT 50',
  );
}
if (!store.sql.prepare('PRAGMA table_info(partnership_applications)').all()
  .some((column) => column.name === 'invite_verification')) {
  store.sql.exec(
    "ALTER TABLE partnership_applications ADD COLUMN invite_verification TEXT NOT NULL DEFAULT 'unverified'",
  );
}
if (!store.sql.prepare('PRAGMA table_info(partnership_applications)').all()
  .some((column) => column.name === 'announcement_mention')) {
  store.sql.exec(
    "ALTER TABLE partnership_applications ADD COLUMN announcement_mention TEXT NOT NULL DEFAULT 'none'",
  );
}

const DEFAULT_CONFIG = Object.freeze({
  title: 'Parceria',
  description: 'Informe os dados do seu servidor e envie a imagem separadamente no canal.',
  image: '',
  thumbnail: '',
  applicationTitle: 'Nova aplicação de parceria',
  applicationDescription: 'Aplicação enviada para análise da equipe.',
  minimumMembers: 0,
  panelFormat: 'container',
  stickerId: null,
  stickerUrl: null,
  buttonLabel: 'Enviar aplicação',
  buttonEmoji: '🤝',
  accentColor: '#5865F2',
  questions: [
    { key: 'minimum_members', label: 'Membros humanos (sem bots)', placeholder: 'Somente números inteiros, sem texto ou separadores', style: 'short', required: true, minLength: 1, maxLength: 8, validation: 'memberCount' },
    { key: 'competent_staff', label: 'Como funciona a equipe staff?', placeholder: 'Descreva a equipe; qualquer resposta serve para análise.', style: 'paragraph', required: true, minLength: 0, maxLength: 1000 },
    { key: 'permanent_invite', label: 'Convite permanente do servidor', placeholder: 'https://discord.gg/...', style: 'short', required: true, minLength: 10, maxLength: 200, validation: 'permanentInvite' },
    { key: 'server_name', label: 'Nome do servidor', placeholder: 'Nome público do servidor', style: 'short', required: true, minLength: 2, maxLength: 100, validation: 'serverName' },
    { key: 'peak_hours', label: 'Horários de pico de atividade', placeholder: 'Ex.: diariamente, entre 19h e 23h', style: 'paragraph', required: true, minLength: 3, maxLength: 500, validation: 'peakHours' },
  ],
});

function normalizeConfig(input, { allowEmptyQuestions = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('A configuração da aplicação deve ser um objeto.');
  }
  const config = { ...DEFAULT_CONFIG, ...input };
  config.title = String(config.title ?? '').trim();
  config.description = String(config.description ?? '').trim();
  config.image = String(config.image ?? '').trim();
  config.thumbnail = String(config.thumbnail ?? '').trim();
  config.applicationTitle = String(config.applicationTitle ?? '').trim();
  config.applicationDescription = String(config.applicationDescription ?? '').trim();
  config.buttonLabel = String(config.buttonLabel ?? '').trim();
  config.buttonEmoji = String(config.buttonEmoji ?? '').trim();
  config.accentColor = String(config.accentColor ?? '').trim().toUpperCase();
  config.minimumMembers = Number(config.minimumMembers ?? DEFAULT_CONFIG.minimumMembers);
  config.panelFormat = String(config.panelFormat ?? 'container');
  config.stickerId = config.stickerId ? String(config.stickerId) : null;
  config.stickerUrl = config.stickerUrl ? String(config.stickerUrl) : null;
  if (!config.title || config.title.length > 200) throw new RangeError('O título do painel deve ter de 1 a 200 caracteres.');
  if (config.description.length > 4000) throw new RangeError('A descrição do painel deve ter no máximo 4000 caracteres.');
  if (config.image && !/^https?:\/\/\S+$/i.test(config.image)) throw new TypeError('A imagem do painel precisa ser uma URL HTTP ou HTTPS.');
  if (config.thumbnail && !isValidHttpsUrl(config.thumbnail)) throw new TypeError('O ícone do painel precisa ser uma URL HTTPS válida.');
  if (config.stickerUrl && !isValidHttpsUrl(config.stickerUrl)) throw new TypeError('A figurinha precisa ter uma URL HTTPS válida.');
  if (!config.applicationTitle || config.applicationTitle.length > 200) {
    throw new RangeError('O título da aplicação deve ter de 1 a 200 caracteres.');
  }
  if (!Number.isInteger(config.minimumMembers) || config.minimumMembers < 0 || config.minimumMembers > 99_999_999) {
    throw new RangeError('A quantidade mínima de membros deve ser 0 (sem mínimo) ou um número inteiro até 99.999.999.');
  }
  if (!['container', 'normal'].includes(config.panelFormat)) {
    throw new TypeError('O formato do painel deve ser container ou mensagem normal.');
  }
  if (!config.buttonLabel || config.buttonLabel.length > 80) {
    throw new RangeError('O texto do botão deve ter de 1 a 80 caracteres.');
  }
  if (!isValidComponentEmoji(config.buttonEmoji)) {
    throw new TypeError('Use um emoji Unicode ou personalizado válido no botão da aplicação.');
  }
  if (!isValidHexColor(config.accentColor)) {
    throw new TypeError('A cor da borda deve estar no formato hexadecimal #RRGGBB.');
  }
  if (config.applicationDescription.length > 4000) {
    throw new RangeError('A descrição da aplicação deve ter no máximo 4000 caracteres.');
  }
  if (!Array.isArray(config.questions) || config.questions.length > 5 ||
      (!allowEmptyQuestions && config.questions.length === 0)) {
    throw new RangeError('Configure de 1 a 5 perguntas para a aplicação.');
  }

  const seen = new Set();
  config.questions = config.questions.map((question) => {
    if (!question || typeof question !== 'object') throw new TypeError('Cada pergunta deve ser um objeto.');
    const key = String(question.key ?? '').trim();
    const label = String(question.label ?? '').trim();
    const minLength = question.validation === 'staffAffirmative' ? 0 : Number(question.minLength ?? 0);
    const maxLength = Number(question.maxLength ?? 1000);
    const validation = question.validation === 'staffAffirmative'
      ? ''
      : question.validation ? String(question.validation) : '';
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(key) || seen.has(key)) {
      throw new TypeError('As chaves das perguntas devem ser únicas e conter apenas letras, números, _ ou -.');
    }
    if (!label || label.length > 45) throw new RangeError('O rótulo de cada pergunta deve ter de 1 a 45 caracteres.');
    if (!Number.isInteger(minLength) || minLength < 0 || minLength > 4000 ||
        !Number.isInteger(maxLength) || maxLength < 1 || maxLength > 4000 ||
        minLength > maxLength) {
      throw new RangeError(`Limites de caracteres inválidos na pergunta "${label}".`);
    }
    if (!['', 'url', 'discordInvite', 'memberCount', 'staffAffirmative', 'permanentInvite', 'serverName', 'peakHours'].includes(validation)) {
      throw new TypeError(`Validação desconhecida na pergunta "${label}".`);
    }
    seen.add(key);
    return {
      key,
      label: question.validation === 'staffAffirmative' && label === 'Sua equipe staff é competente?'
        ? 'Como funciona a equipe staff?'
        : label,
      placeholder: question.validation === 'staffAffirmative'
        ? 'Descreva a equipe; qualquer resposta serve para análise.'
        : String(question.placeholder ?? '').slice(0, 100),
      style: question.style === 'paragraph' ? 'paragraph' : 'short',
      required: question.required !== false,
      minLength,
      maxLength,
      validation,
    };
  });
  return {
    title: config.title,
    description: config.description,
    image: config.image,
    thumbnail: config.thumbnail,
    panelFormat: config.panelFormat,
    stickerId: config.stickerId,
    stickerUrl: config.stickerUrl,
    applicationTitle: config.applicationTitle,
    applicationDescription: config.applicationDescription,
    minimumMembers: config.minimumMembers,
    buttonLabel: config.buttonLabel,
    buttonEmoji: config.buttonEmoji,
    accentColor: config.accentColor,
    questions: config.questions,
  };
}

function getPanelSettings(guildId) {
  const row = store.sql.prepare(
    'SELECT * FROM partnership_application_config WHERE guild_id = ?',
  ).get(guildId);
  if (!row) return null;
  return {
    ...normalizeConfig(JSON.parse(row.config_json), { allowEmptyQuestions: true }),
    guildId,
    panelChannelId: row.panel_channel_id,
    reviewChannelId: db.getGuild(guildId).settings.channels.parceria_solicitacoes || row.review_channel_id,
    announcementChannelId: db.getGuild(guildId).settings.channels.parceria_publicacoes || row.announcement_channel_id,
    panelMessageId: row.panel_message_id,
  };
}

function configurePanel(guildId, config = {}, channels = {}) {
  if (!guildId) throw new TypeError('guildId é obrigatório.');
  const existing = getPanelSettings(guildId);
  const normalized = normalizeConfig({ ...existing, ...config });
  const guildSettings = db.getGuild(guildId).settings;
  const panelChannelId = channels.panelChannelId ?? config.panelChannelId ?? existing?.panelChannelId;
  const reviewChannelId = channels.reviewChannelId ?? config.reviewChannelId ??
    guildSettings.channels.parceria_solicitacoes ?? existing?.reviewChannelId;
  const announcementChannelId =
    channels.announcementChannelId ?? config.announcementChannelId ??
    guildSettings.channels.parceria_publicacoes ?? existing?.announcementChannelId;
  if (!panelChannelId || !reviewChannelId || !announcementChannelId) {
    throw new TypeError('Configure panelChannelId, reviewChannelId e announcementChannelId.');
  }
  store.sql.prepare(`
    INSERT INTO partnership_application_config
      (guild_id, panel_channel_id, review_channel_id, announcement_channel_id, panel_message_id, config_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET
      panel_channel_id = excluded.panel_channel_id,
      review_channel_id = excluded.review_channel_id,
      announcement_channel_id = excluded.announcement_channel_id,
      config_json = excluded.config_json,
      updated_at = excluded.updated_at
  `).run(
    guildId,
    panelChannelId,
    reviewChannelId,
    announcementChannelId,
    existing?.panelMessageId ?? null,
    JSON.stringify(normalized),
    Date.now(),
  );
  return getPanelSettings(guildId);
}

function buildPanel(config) {
  const settings = normalizeConfig(config);
  return panel({
    title: settings.title,
    description: settings.description,
    color: parseHexColor(settings.accentColor),
    image: settings.image || undefined,
    images: settings.stickerUrl && settings.panelFormat === 'container' ? [settings.stickerUrl] : [],
    thumbnail: settings.thumbnail || undefined,
    buttons: [btn({
      id: 'partnership:open',
      label: settings.buttonLabel,
      emoji: settings.buttonEmoji,
      style: ButtonStyle.Primary,
    })],
  });
}

function buildPlainPanelPayload(config, { ephemeral = false } = {}) {
  const settings = normalizeConfig(config);
  const content = [`## ${settings.title}`, settings.description].filter(Boolean).join('\n\n').slice(0, 1990);
  const payload = {
    content,
    components: [new ActionRowBuilder().addComponents(btn({
      id: 'partnership:open',
      label: settings.buttonLabel,
      emoji: settings.buttonEmoji,
      style: ButtonStyle.Primary,
    }))],
    allowedMentions: { parse: [] },
  };
  if (settings.image || settings.thumbnail) {
    const image = new EmbedBuilder();
    if (settings.image) image.setImage(settings.image);
    if (settings.thumbnail) image.setThumbnail(settings.thumbnail);
    image.setColor(parseHexColor(settings.accentColor));
    payload.embeds = [image];
  }
  if (settings.stickerId) payload.stickers = [settings.stickerId];
  if (ephemeral) payload.flags = MessageFlags.Ephemeral;
  return payload;
}

function buildPanelPayload(config, { ephemeral = false } = {}) {
  const settings = normalizeConfig(config);
  if (settings.panelFormat === 'normal') return buildPlainPanelPayload(settings, { ephemeral });
  return msg(buildPanel(settings), {
    allowedMentions: { parse: [] },
    ephemeral,
  });
}

function buildPanelSetupModal(config = DEFAULT_CONFIG) {
  const settings = normalizeConfig(config);
  const modal = new ModalBuilder()
    .setCustomId('partnership:configure')
    .setTitle('Configurar painel de parceria')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('panel_title').setLabel('Título do painel')
          .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200).setValue(settings.title),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('intro').setLabel('Texto introdutório')
          .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)
          .setValue(settings.description.slice(0, 1000)),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('image_url').setLabel('URL da imagem (opcional)')
          .setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(200),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('application_title').setLabel('Título da aplicação')
          .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200).setValue(settings.applicationTitle),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('question_labels').setLabel('Cinco perguntas, uma por linha')
          .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(500)
          .setValue(settings.questions.map((question) => question.label).join('\n')),
      ),
    );
  if (settings.image) {
    modal.components[2].components[0].setValue(settings.image.slice(0, 200));
  }
  return modal;
}

function createPanelDraft(userId, guildId, channelId, config = getPanelSettings(guildId) ?? DEFAULT_CONFIG) {
  for (const [id, draft] of panelDrafts) {
    if (draft.expiresAt <= Date.now()) panelDrafts.delete(id);
  }
  const draft = {
    id: randomUUID(),
    userId,
    guildId,
    channelId,
    config: normalizeConfig(config),
    expiresAt: Date.now() + PANEL_DRAFT_TTL_MS,
  };
  panelDrafts.set(draft.id, draft);
  return draft;
}

function getPanelDraft(id) {
  const draft = panelDrafts.get(id);
  if (!draft) return null;
  if (draft.expiresAt <= Date.now()) {
    panelDrafts.delete(id);
    return null;
  }
  return draft;
}

function savePanelDraft(draft, values) {
  draft.config = normalizeConfig({ ...draft.config, ...values });
  draft.expiresAt = Date.now() + PANEL_DRAFT_TTL_MS;
  return draft;
}

function deletePanelDraft(id) {
  return panelDrafts.delete(id);
}

function panelDraftComposer(draft, notice = null, complete = false, guild = null, stickerPage = 0, showStickers = false) {
  const config = draft.config;
  const stickers = showStickers ? [...(guild?.stickers?.cache?.values?.() ?? [])] : [];
  const stickerPageCount = Math.max(1, Math.ceil(stickers.length / 24));
  const currentStickerPage = Math.max(0, Math.min(stickerPageCount - 1, stickerPage));
  const stickerOptions = [
    { label: 'Sem figurinha', value: 'none', description: 'Remover a figurinha do painel' },
    ...stickers.slice(currentStickerPage * 24, (currentStickerPage + 1) * 24).map((sticker) => ({
      label: String(sticker.name || sticker.id).slice(0, 100),
      value: sticker.id,
      description: `Usar figurinha ${sticker.format ?? 'do servidor'}`.slice(0, 100),
    })),
  ];
  const rows = complete ? [] : [
    new ActionRowBuilder().addComponents(
      btn({ id: `partnership:edit_content:${draft.id}`, label: 'Texto e imagens', emoji: '📝', style: ButtonStyle.Primary }),
      btn({ id: `partnership:edit_criteria:${draft.id}`, label: 'Critérios e botão', emoji: '⚙️' }),
      btn({
        id: `partnership:format_panel:${draft.id}`,
        label: config.panelFormat === 'container' ? 'Usar texto + botão' : 'Usar container',
        emoji: '🔁',
      }),
      btn({ id: `partnership:preview:${draft.id}`, label: 'Visualizar', emoji: '👁️' }),
    ),
    new ActionRowBuilder().addComponents(
      btn({ id: `partnership:stickers:${draft.id}`, label: 'Figurinha', emoji: '✨' }),
      btn({ id: `partnership:publish:${draft.id}`, label: 'Publicar painel', emoji: '📨', style: ButtonStyle.Success }),
      btn({ id: `partnership:cancel:${draft.id}`, label: 'Cancelar', emoji: '✖️', style: ButtonStyle.Danger }),
    ),
  ];
  if (showStickers && !complete) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`partnership:select_sticker:${draft.id}`)
        .setPlaceholder(config.stickerId ? 'Trocar figurinha' : 'Selecionar figurinha do servidor')
        .addOptions(stickerOptions),
    ));
    if (stickerPageCount > 1) {
      rows.push(new ActionRowBuilder().addComponents(
        btn({
          id: `partnership:sticker_page:${draft.id}:${currentStickerPage - 1}`,
          label: 'Figurinhas anteriores',
          disabled: currentStickerPage === 0,
        }),
        btn({
          id: `partnership:sticker_page:${draft.id}:${currentStickerPage + 1}`,
          label: 'Mais figurinhas',
          disabled: currentStickerPage >= stickerPageCount - 1,
        }),
      ));
    }
  }
  return panel({
    title: 'Configurar painel de parceria',
    description: notice || `Destino: <#${draft.channelId}>`,
    color: parseHexColor(config.accentColor),
    blocks: [
      `**Título:** ${config.title}\n**Descrição:** ${config.description}`,
      `**Mínimo de membros:** ${config.minimumMembers || 'sem mínimo'}\n**Formato do painel:** ${config.panelFormat === 'container' ? 'Container' : 'Texto + botão'}\n**Figurinha:** ${config.stickerId ? (guild?.stickers?.cache?.get(config.stickerId)?.name ?? `ID ${config.stickerId}`) : 'não configurada'}\n**Botão:** ${config.buttonEmoji} ${config.buttonLabel}\n**Borda:** \`${config.accentColor}\``,
      `**Imagem:** ${config.image || 'não configurada'}\n**Ícone:** ${config.thumbnail || 'não configurado'}`,
      `**Perguntas:**\n${config.questions.map((question, index) => `${index + 1}. ${question.label}`).join('\n')}`,
    ],
    rows,
    footer: complete ? 'Configuração encerrada.' : 'Emojis externos exigem que o bot possa usar emojis externos neste canal.',
  });
}

function buildPanelContentModal(draft) {
  const { config } = draft;
  const input = ({ id, label, value, maxLength, style = TextInputStyle.Short, required = false, placeholder }) => {
    const field = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setRequired(required)
      .setMaxLength(maxLength);
    if (placeholder) field.setPlaceholder(placeholder);
    if (value) field.setValue(String(value).slice(0, maxLength));
    return new ActionRowBuilder().addComponents(field);
  };
  return new ModalBuilder()
    .setCustomId(`partnership:save_content:${draft.id}`)
    .setTitle('Texto e imagens do painel')
    .addComponents(
      input({ id: 'panel_title', label: 'Título do painel', value: config.title, maxLength: 200, required: true }),
      input({
        id: 'intro',
        label: 'Descrição do painel',
        value: config.description,
        maxLength: 1000,
        style: TextInputStyle.Paragraph,
        required: true,
      }),
      input({ id: 'image_url', label: 'URL da imagem grande (opcional)', value: config.image, maxLength: 1000 }),
      input({ id: 'icon_url', label: 'URL do ícone/miniatura (opcional)', value: config.thumbnail, maxLength: 1000 }),
      input({
        id: 'question_labels',
        label: 'Cinco perguntas, uma por linha',
        value: config.questions.map((question) => question.label).join('\n'),
        maxLength: 500,
        style: TextInputStyle.Paragraph,
        required: true,
      }),
    );
}

function buildPanelCriteriaModal(draft) {
  const { config } = draft;
  const input = ({ id, label, value, maxLength, required = true, placeholder }) => {
    const field = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setRequired(required)
      .setMaxLength(maxLength);
    if (placeholder) field.setPlaceholder(placeholder);
    if (value !== undefined && value !== null) field.setValue(String(value).slice(0, maxLength));
    return new ActionRowBuilder().addComponents(field);
  };
  return new ModalBuilder()
    .setCustomId(`partnership:save_criteria:${draft.id}`)
    .setTitle('Critérios e botão da parceria')
    .addComponents(
      input({ id: 'minimum_members', label: 'Mínimo (0 = sem mínimo)', value: config.minimumMembers, maxLength: 8 }),
      input({ id: 'application_title', label: 'Título da aplicação', value: config.applicationTitle, maxLength: 200 }),
      input({ id: 'button_label', label: 'Texto do botão', value: config.buttonLabel, maxLength: 80 }),
      input({
        id: 'button_emoji',
        label: 'Emoji do botão',
        value: config.buttonEmoji,
        maxLength: 100,
        placeholder: '🔥 ou <:nome:id> ou <a:nome:id>',
      }),
      input({ id: 'accent_color', label: 'Cor da borda (#RRGGBB)', value: config.accentColor, maxLength: 7 }),
    );
}

function parsePanelSetup(values, baseConfig = DEFAULT_CONFIG) {
  const current = normalizeConfig(baseConfig);
  if (current.questions.length !== 5) {
    throw new RangeError('O painel de parceria precisa manter as cinco perguntas de elegibilidade.');
  }
  const labels = String(values.question_labels ?? '').split(/\r?\n/).map((label) => label.trim());
  if (labels.length !== 5 || labels.some((label) => !label)) {
    throw new RangeError('Informe exatamente cinco rótulos de pergunta, um por linha.');
  }
  const questions = current.questions.map((question, index) => ({ ...question, label: labels[index] }));
  return normalizeConfig({
    ...current,
    title: values.panel_title,
    description: values.intro,
    image: values.image_url ?? '',
    applicationTitle: values.application_title,
    applicationDescription: values.intro,
    questions,
  });
}

async function publishPanel(guildId, channel, config = null) {
  if (!channel?.send || !channel.id) throw new TypeError('Informe o canal de texto do painel.');
  let settings = getPanelSettings(guildId);
  if (config) {
    settings = configurePanel(guildId, { ...settings, ...config }, {
      panelChannelId: channel.id,
      reviewChannelId: config.reviewChannelId ?? settings?.reviewChannelId,
      announcementChannelId: config.announcementChannelId ?? settings?.announcementChannelId,
    });
  }
  if (!settings || settings.panelChannelId !== channel.id) {
    throw new TypeError('Configure os canais de revisão e anúncio antes de publicar o painel.');
  }
  if (settings.panelMessageId && channel.messages?.fetch) {
    const previous = await channel.messages.fetch(settings.panelMessageId).catch(() => null);
    if (previous?.edit) {
      await previous.edit(buildPanelPayload(settings));
      return previous;
    }
  }
  const message = await channel.send(buildPanelPayload(settings));
  store.sql.prepare(
    'UPDATE partnership_application_config SET panel_message_id = ?, updated_at = ? WHERE guild_id = ?',
  ).run(message.id, Date.now(), guildId);
  return message;
}

function canManagePartnership(member, roleKey) {
  if (!member) return false;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  if (!member.guild?.id || !['partnership_panel', 'partnership_review'].includes(roleKey)) return false;
  const configured = db.getGuild(member.guild.id).settings.roles[roleKey];
  const roleIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
  return roleIds.some((roleId) => roleId && member.roles?.cache?.has(roleId));
}

async function setupPartnershipPanel(guildId, panelChannel, config, member) {
  if (!canManagePartnership(member, 'partnership_panel')) {
    throw new Error('Você não tem permissão para configurar o painel de parceria.');
  }
  const previous = getPanelSettings(guildId);
  const settings = configurePanel(guildId, config, {
    panelChannelId: panelChannel.id,
    reviewChannelId: db.getGuild(guildId).settings.channels.parceria_solicitacoes,
    announcementChannelId: db.getGuild(guildId).settings.channels.parceria_publicacoes,
  });
  const published = await publishPanel(guildId, panelChannel, settings);
  if (previous?.panelMessageId && previous.panelChannelId !== panelChannel.id && panelChannel.guild?.channels?.fetch) {
    try {
      const oldChannel = await panelChannel.guild.channels.fetch(previous.panelChannelId);
      const oldMessage = await oldChannel?.messages?.fetch(previous.panelMessageId);
      await oldMessage?.delete();
    } catch (error) {
      console.warn('[partnership] não consegui remover o painel anterior:', error.message);
    }
  }
  return published;
}

function buildApplicationModal(config) {
  const { ActionRowBuilder, ModalBuilder, TextInputBuilder } = require('discord.js');
  const settings = normalizeConfig(config);
  const modal = new ModalBuilder()
    .setCustomId('partnership:submit')
    .setTitle(settings.title.slice(0, 45));
  for (const question of settings.questions) {
    const field = new TextInputBuilder()
      .setCustomId(question.key)
      .setLabel(question.label)
      .setStyle(question.style === 'paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(question.required)
      .setMinLength(question.required ? question.minLength : 0)
      .setMaxLength(question.maxLength);
    if (question.placeholder) field.setPlaceholder(question.placeholder);
    modal.addComponents(new ActionRowBuilder().addComponents(field));
  }
  return modal;
}

function validateAnswers(config, rawAnswers) {
  const settings = normalizeConfig(config);
  const answers = {};
  const errors = [];
  for (const question of settings.questions) {
    const value = String(rawAnswers[question.key] ?? '').trim();
    if (question.required && !value) {
      errors.push(`**${question.label}** é obrigatório.`);
      continue;
    }
    if ((value || question.required) && value.length < question.minLength) {
      errors.push(`**${question.label}** precisa ter ao menos ${question.minLength} caracteres.`);
    }
    if (value.length > question.maxLength) {
      errors.push(`**${question.label}** pode ter no máximo ${question.maxLength} caracteres.`);
    }
    if (value && question.validation === 'url' && !/^https?:\/\/\S+$/i.test(value)) {
      errors.push(`**${question.label}** precisa ser uma URL HTTP ou HTTPS.`);
    }
    if (value && question.validation === 'discordInvite' &&
        !/^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/[a-z0-9-]+\/?$/i.test(value)) {
      errors.push(`**${question.label}** precisa ser um convite válido do Discord.`);
    }
    if (value && question.validation === 'memberCount' && !/^\d+$/.test(value)) {
      errors.push(`**${question.label}** aceita somente números inteiros, sem letras ou separadores.`);
    }
    if (value && question.validation === 'permanentInvite' && !isDiscordInviteUrl(value)) {
      errors.push(`**${question.label}** precisa ser um link de convite do Discord.`);
    }
    if (value && question.validation === 'serverName' && value.length < 2) {
      errors.push(`**${question.label}** precisa informar o nome do servidor.`);
    }
    if (value && question.validation === 'peakHours' && value.length < 3) {
      errors.push(`**${question.label}** precisa informar os horários de pico.`);
    }
    if (value) answers[question.key] = value;
  }
  for (const error of validatePartnershipEligibility(answers, settings.minimumMembers)) {
    if (!errors.includes(error)) errors.push(error);
  }
  const serverDescription = String(rawAnswers.server_description ?? '').trim();
  if (serverDescription.length > 4000) {
    errors.push('A descrição do servidor pode ter no máximo 4000 caracteres.');
  } else if (serverDescription) {
    answers.server_description = serverDescription;
  }
  return { answers, errors };
}

function isDiscordInviteUrl(value) {
  return /^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/[a-z0-9-]+\/?$/i.test(String(value ?? '').trim());
}

function validatePartnershipEligibility(answers) {
  const errors = [];
  const members = String(answers.minimum_members ?? '').trim();
  if (!/^\d+$/.test(members)) errors.push('Informe somente números inteiros de membros humanos (sem bots).');
  if (!isDiscordInviteUrl(answers.permanent_invite)) {
    errors.push('Informe um link de convite válido do Discord.');
  }
  if (String(answers.server_name ?? '').trim().length < 2) {
    errors.push('Informe o nome do servidor.');
  }
  if (String(answers.peak_hours ?? '').trim().length < 3) {
    errors.push('Informe os horários de pico de atividade.');
  }
  return errors;
}

async function verifyPermanentInvite(value) {
  const match = String(value ?? '').trim().match(
    /^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([a-z0-9-]+)\/?$/i,
  );
  if (!match) return { valid: false, error: 'Informe um link de convite válido do Discord.' };
  try {
    const response = await fetch(
      `https://discord.com/api/v10/invites/${encodeURIComponent(match[1])}?with_counts=true`,
      { signal: AbortSignal.timeout(6000) },
    );
    if (response.status === 404) return { valid: false, status: 'invalid', error: 'O convite não existe ou expirou.' };
    if (!response.ok) {
      return {
        valid: true,
        status: 'unverified',
        warning: 'A API do Discord não confirmou o convite; a equipe pode verificar o link manualmente.',
      };
    }
    const invite = await response.json();
    if (invite.temporary === true) {
      return { valid: false, status: 'temporary', error: 'O convite está marcado como temporário; envie um convite permanente.' };
    }
    return {
      valid: true,
      status: invite.temporary === false ? 'permanent' : 'unverified',
      warning: invite.temporary === undefined
        ? 'A API do Discord não informou se o convite é permanente; a equipe pode verificar o link manualmente.'
        : undefined,
    };
  } catch (error) {
    console.warn('[partnership] não consegui consultar o convite no Discord; envio segue para revisão:', error.message);
    return {
      valid: true,
      status: 'unverified',
      warning: 'Não foi possível consultar o convite agora; a equipe pode verificar o link manualmente.',
    };
  }
}

function createWaitingApplication(guildId, applicantId, panelChannelId, settings, answers, inviteVerification = 'unverified') {
  store.sql.prepare(`
    UPDATE partnership_applications SET state = 'expired'
    WHERE guild_id = ? AND applicant_id = ? AND state = 'awaiting_image' AND expires_at <= ?
  `).run(guildId, applicantId, Date.now());
  const pending = store.sql.prepare(`
    SELECT id FROM partnership_applications
    WHERE guild_id = ? AND applicant_id = ? AND state = 'awaiting_image'
  `).get(guildId, applicantId);
  if (pending) return { error: 'Você já tem uma aplicação aguardando imagem neste servidor.' };

  const id = randomUUID().replace(/-/g, '').slice(0, 20);
  store.sql.prepare(`
    INSERT INTO partnership_applications
      (id, guild_id, applicant_id, panel_channel_id, state, app_title, app_description,
       answers_json, question_labels_json, review_channel_id, announcement_channel_id,
       minimum_members_required, invite_verification, publication_format, created_at, expires_at)
    VALUES (?, ?, ?, ?, 'awaiting_image', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `).run(
    id,
    guildId,
    applicantId,
    panelChannelId,
    settings.applicationTitle,
    settings.applicationDescription,
    JSON.stringify(answers),
    JSON.stringify({
      ...Object.fromEntries(settings.questions.map((question) => [question.key, question.label])),
      ...(answers.server_description ? { server_description: 'Descrição do servidor' } : {}),
    }),
    settings.reviewChannelId,
    settings.announcementChannelId,
    settings.minimumMembers,
    inviteVerification,
    Date.now(),
    Date.now() + 20 * 60_000,
  );
  return { application: getApplication(id) };
}

function submitPartnershipApplication(guildId, applicantId, panelChannelId, settings, rawAnswers, inviteVerification = 'unverified') {
  const validation = validateAnswers(settings, rawAnswers);
  if (validation.errors.length) return { ...validation, error: validation.errors.join('\n') };
  return {
    ...validation,
    ...createWaitingApplication(guildId, applicantId, panelChannelId, settings, validation.answers, inviteVerification),
  };
}

function getApplication(id) {
  const row = store.sql.prepare('SELECT * FROM partnership_applications WHERE id = ?').get(id);
  if (!row) return null;
  return {
    ...row,
    answers: JSON.parse(row.answers_json),
    questionLabels: JSON.parse(row.question_labels_json),
  };
}

function getWaitingApplication(guildId, userId, channelId) {
  const row = store.sql.prepare(`
    SELECT id FROM partnership_applications
    WHERE guild_id = ? AND applicant_id = ? AND panel_channel_id = ? AND state = 'awaiting_image'
      AND expires_at > ?
    ORDER BY created_at DESC LIMIT 1
  `).get(guildId, userId, channelId, Date.now());
  return row ? getApplication(row.id) : null;
}

function setUploadPrompt(id, messageId) {
  return store.sql.prepare(`
    UPDATE partnership_applications SET upload_prompt_message_id = ?
    WHERE id = ? AND state = 'awaiting_image'
  `).run(messageId, id).changes > 0;
}

function cancelWaitingApplication(id) {
  return store.sql.prepare(`
    UPDATE partnership_applications SET state = 'cancelled'
    WHERE id = ? AND state = 'awaiting_image'
  `).run(id).changes > 0;
}

function beginImageFinalization(id, imageUrl) {
  return store.sql.prepare(`
    UPDATE partnership_applications SET state = 'pending', submitted_server_image_url = ?
    WHERE id = ? AND state = 'awaiting_image'
  `).run(imageUrl, id).changes > 0;
}

function restoreImageWait(id) {
  return store.sql.prepare(`
    UPDATE partnership_applications
    SET state = 'awaiting_image', submitted_server_image_url = NULL,
        review_message_id = NULL
    WHERE id = ? AND state = 'pending'
  `).run(id).changes > 0;
}

function setReviewMessage(id, channelId, messageId, imageUrl) {
  return store.sql.prepare(`
    UPDATE partnership_applications
    SET review_channel_id = ?, review_message_id = ?, submitted_server_image_url = ?
    WHERE id = ? AND state = 'pending' AND review_message_id IS NULL
  `).run(channelId, messageId, imageUrl, id).changes > 0;
}

function setPublicationFormat(id, applicantId, format) {
  if (!['container', 'normal'].includes(format)) throw new TypeError('Formato de publicação inválido.');
  const updated = store.sql.prepare(`
    UPDATE partnership_applications SET publication_format = ?
    WHERE id = ? AND applicant_id = ? AND state = 'pending' AND publication_format IS NULL
  `).run(format, id, applicantId).changes > 0;
  return updated ? getApplication(id) : null;
}

function setInviteVerification(id, verification) {
  if (!['permanent', 'unverified', 'temporary', 'invalid'].includes(verification)) {
    throw new TypeError('Estado de validação do convite inválido.');
  }
  return store.sql.prepare(`
    UPDATE partnership_applications SET invite_verification = ?
    WHERE id = ? AND state = 'pending'
  `).run(verification, id).changes > 0;
}

function setAnnouncementMention(id, mention) {
  if (!['none', 'here', 'everyone'].includes(mention)) {
    throw new TypeError('Opção de menção inválida para o anúncio.');
  }
  return store.sql.prepare(`
    UPDATE partnership_applications SET announcement_mention = ?
    WHERE id = ? AND state = 'pending'
  `).run(mention, id).changes > 0;
}

function decideApplication(id, state, reviewerId) {
  if (!['approved', 'rejected'].includes(state)) throw new TypeError('Decisão inválida.');
  const changed = store.sql.prepare(`
    UPDATE partnership_applications SET state = ?, reviewer_id = ?, decision_at = ?
    WHERE id = ? AND state = 'pending'
  `).run(state, reviewerId, Date.now(), id).changes > 0;
  return changed ? getApplication(id) : null;
}

function restorePendingDecision(id) {
  return store.sql.prepare(`
    UPDATE partnership_applications SET state = 'pending', reviewer_id = NULL, decision_at = NULL
    WHERE id = ? AND state = 'approved' AND announcement_message_id IS NULL
  `).run(id).changes > 0;
}

function setAnnouncementMessage(id, messageId) {
  return store.sql.prepare(`
    UPDATE partnership_applications SET announcement_message_id = ?
    WHERE id = ? AND state = 'approved'
  `).run(messageId, id).changes > 0;
}

function answerFields(application, maxLength) {
  return Object.entries(application.answers)
    .filter(([key]) => key !== 'server_description')
    .map(([key, value]) => ({
      name: application.questionLabels[key] ?? key,
      value: String(value).slice(0, maxLength),
    }));
}

function serverDescriptionBlocks(application) {
  const description = String(application.answers.server_description ?? '');
  const chunks = description.match(/[\s\S]{1,1700}/g) ?? [];
  return chunks.map((chunk, index) => (
    `${index === 0 ? '**Descrição do servidor**\n' : ''}${chunk}`
  ));
}

function buildReviewPanel(application, { disabled = false, image = application.submitted_server_image_url, staffPing = '' } = {}) {
  const fields = answerFields(application, 300);
  const memberCount = Number(application.answers.minimum_members);
  const minimumMembers = Number(application.minimum_members_required || 0);
  const eligibilityNote = minimumMembers > 0 && memberCount < minimumMembers
    ? `⚠️ O servidor informou ${memberCount} membro(s), abaixo do referencial de ${minimumMembers}. A aplicação segue para avaliação manual da equipe.`
    : minimumMembers > 0
      ? `O número informado atende ao referencial de ${minimumMembers} membros.`
      : 'Sem mínimo de membros configurado; a equipe avalia o número informado manualmente.';
  const inviteNote = application.invite_verification === 'permanent'
    ? '✅ Convite consultado e confirmado como permanente.'
    : application.invite_verification === 'temporary'
      ? '⚠️ O convite foi identificado como temporário.'
      : application.invite_verification === 'invalid'
        ? '⚠️ O convite não foi encontrado.'
        : '⚠️ O Discord não confirmou se o convite é permanente; confira o link antes de decidir.';
  const mention = ['here', 'everyone'].includes(application.announcement_mention)
    ? `@${application.announcement_mention}`
    : 'Nenhuma menção';
  const rows = disabled ? [] : [
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`partnership:mention:${application.id}`)
        .setPlaceholder('Menção na publicação aprovada')
        .setMinValues(1)
        .setMaxValues(1)
        .addOptions(
          { label: 'Não marcar ninguém', value: 'none', default: !application.announcement_mention || application.announcement_mention === 'none' },
          { label: 'Marcar @here', value: 'here', default: application.announcement_mention === 'here' },
          { label: 'Marcar @everyone', value: 'everyone', default: application.announcement_mention === 'everyone' },
        ),
    ),
  ];
  return panel({
    title: application.app_title,
    description: `${application.app_description}\n\n**Solicitante:** <@${application.applicant_id}>`,
    fields,
    image: image || undefined,
    blocks: [
      `Formato para publicação: **${
        application.publication_format === 'normal'
          ? 'Mensagem normal'
          : application.publication_format === 'container'
            ? 'Container'
            : 'Aguardando escolha do solicitante'
      }**`,
      eligibilityNote,
      inviteNote,
      `Menção na publicação: **${mention}**.`,
      ...serverDescriptionBlocks(application),
      ...(staffPing ? [staffPing] : []),
    ],
    footer: `Aplicação ${application.id} • enviada em ${new Date(application.created_at).toLocaleString('pt-BR')}`,
    buttons: [
      btn({
        id: `partnership:approve:${application.id}`,
        label: 'Aprovar',
        emoji: '✅',
        style: ButtonStyle.Success,
        disabled,
      }),
      btn({
        id: `partnership:reject:${application.id}`,
        label: 'Rejeitar',
        emoji: '❌',
        style: ButtonStyle.Danger,
        disabled,
      }),
    ],
    rows,
  });
}

function buildPublicationFormatPanel(application) {
  return panel({
    title: 'Como deseja publicar sua parceria?',
    description: `<@${application.applicant_id}>, escolha se a publicação da parceria deve ser um container ou uma mensagem normal com texto e botão. A escolha vale se a aplicação for aprovada.`,
    buttons: [
      new ButtonBuilder()
        .setCustomId(`partnership:format:${application.id}:container`)
        .setLabel('Container')
        .setStyle(ComponentButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`partnership:format:${application.id}:normal`)
        .setLabel('Mensagem normal')
        .setStyle(ComponentButtonStyle.Secondary),
    ],
  });
}

function getServerLink(application) {
  const entry = Object.entries(application.answers).find(([key]) =>
    /^(server_?link|invite|server_?invite|permanent_?invite)$/i.test(key),
  );
  if (!entry) return null;
  const raw = String(entry[1]).trim();
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function buildAnnouncementPanel(application) {
  const serverLink = getServerLink(application);
  const mention = ['here', 'everyone'].includes(application.announcement_mention)
    ? `@${application.announcement_mention}`
    : '';
  const descriptionParts = String(application.answers.server_description ?? '').trim()
    .match(/[\s\S]{1,1400}/g) ?? [];
  const firstDescriptionPart = descriptionParts.shift() ?? '';
  return panel({
    description: [mention, firstDescriptionPart].filter(Boolean).join('\n\n'),
    blocks: descriptionParts,
    image: application.submitted_server_image_url || undefined,
    buttons: serverLink ? [btn({
      label: 'Entrar no servidor',
      url: serverLink,
      emoji: '🔗',
    })] : [],
  });
}

function buildNormalAnnouncement(application) {
  const mention = ['here', 'everyone'].includes(application.announcement_mention)
    ? `@${application.announcement_mention}`
    : '';
  const description = String(application.answers.server_description ?? '').trim();
  const components = [];
  const serverLink = getServerLink(application);
  if (serverLink) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setLabel('Entrar no servidor')
        .setStyle(ComponentButtonStyle.Link)
        .setURL(serverLink)
        .setEmoji('🔗'),
    ));
  }
  const payload = {
    components,
    allowedMentions: { parse: mention ? ['everyone'] : [] },
  };
  if (mention) payload.content = mention;
  if (description || application.submitted_server_image_url) {
    const announcement = new EmbedBuilder();
    if (description) announcement.setDescription(description);
    if (application.submitted_server_image_url) {
      announcement.setImage(application.submitted_server_image_url);
    }
    payload.embeds = [announcement];
  }
  return payload;
}

function buildAnnouncementPayload(application) {
  if (application.publication_format === 'normal') return buildNormalAnnouncement(application);
  const mention = ['here', 'everyone'].includes(application.announcement_mention);
  return msg(buildAnnouncementPanel(application), {
    allowedMentions: { parse: mention ? ['everyone'] : [] },
  });
}

function makeImageAttachment(buffer, name) {
  return new AttachmentBuilder(buffer, { name });
}

function getStaffRoleIds(guild) {
  const configured = db.getGuild(guild.id).settings.roles.partnership_review;
  return [...new Set((Array.isArray(configured) ? configured : [configured]).filter(Boolean))];
}

module.exports = {
  DEFAULT_CONFIG,
  configurePanel,
  getPanelSettings,
  setupPartnershipPanel,
  canManagePartnership,
  buildPanel,
  buildPanelPayload,
  renderPartnershipPanel: buildPanel,
  buildPanelSetupModal,
  parsePanelSetup,
  createPanelDraft,
  getPanelDraft,
  savePanelDraft,
  deletePanelDraft,
  panelDraftComposer,
  buildPanelContentModal,
  buildPanelCriteriaModal,
  publishPanel,
  buildApplicationModal,
  validateAnswers,
  validatePartnershipEligibility,
  verifyPermanentInvite,
  createWaitingApplication,
  submitPartnershipApplication,
  getApplication,
  getWaitingApplication,
  setUploadPrompt,
  cancelWaitingApplication,
  beginImageFinalization,
  restoreImageWait,
  setReviewMessage,
  setPublicationFormat,
  setInviteVerification,
  setAnnouncementMention,
  decideApplication,
  restorePendingDecision,
  setAnnouncementMessage,
  buildReviewPanel,
  buildPublicationFormatPanel,
  buildAnnouncementPanel,
  buildNormalAnnouncement,
  buildAnnouncementPayload,
  getServerLink,
  makeImageAttachment,
  getStaffRoleIds,
};
