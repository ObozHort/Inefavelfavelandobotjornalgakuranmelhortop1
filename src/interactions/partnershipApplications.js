const {
  ActionRowBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { randomUUID } = require('node:crypto');
const { errorEmbed } = require('../utils/embeds');
const { btn, panel, msg } = require('../utils/ui');
const applications = require('../utils/partnershipApplications');

const ephemeral = { flags: MessageFlags.Ephemeral };
const FORM_DRAFT_TTL_MS = 20 * 60_000;
const formDrafts = new Map();

function fail(interaction, message) {
  return interaction.reply({ embeds: [errorEmbed(message)], ...ephemeral });
}

async function openForm(interaction) {
  const settings = applications.getPanelSettings(interaction.guildId);
  if (!settings || interaction.channelId !== settings.panelChannelId) {
    return fail(interaction, 'Este painel de parceria não está configurado neste canal.');
  }
  if (!settings.questions.length) {
    return fail(interaction, 'O formulário de parceria ainda não foi configurado.');
  }
  return interaction.showModal(applications.buildApplicationModal(settings));
}

async function submitForm(interaction) {
  const settings = applications.getPanelSettings(interaction.guildId);
  if (!settings || interaction.channelId !== settings.panelChannelId) {
    return fail(interaction, 'Este painel não está mais ativo neste canal.');
  }
  const rawAnswers = Object.fromEntries(settings.questions.map((question) => [
    question.key,
    interaction.fields.getTextInputValue(question.key),
  ]));
  const { answers, errors } = applications.validateAnswers(settings, rawAnswers);
  if (errors.length) return fail(interaction, errors.join('\n'));

  for (const [id, draft] of formDrafts) {
    if (draft.expiresAt <= Date.now()) formDrafts.delete(id);
  }
  const draftId = randomUUID();
  formDrafts.set(draftId, {
    guildId: interaction.guildId,
    panelChannelId: interaction.channelId,
    applicantId: interaction.user.id,
    settings,
    answers,
    expiresAt: Date.now() + FORM_DRAFT_TTL_MS,
  });
  return interaction.reply(msg(panel({
    title: 'Adicione uma descrição do servidor',
    description: 'Escreva um texto de apresentação para a equipe. Você pode incluir detalhes sobre a comunidade, atividades e diferenciais do servidor (até 4.000 caracteres).',
    buttons: [
      btn({
        id: `partnership:description:${draftId}`,
        label: 'Escrever descrição',
        emoji: '📝',
        style: ButtonStyle.Primary,
      }),
    ],
    footer: 'Esta etapa é privada; somente você verá o botão e o formulário.',
  }), {
    ephemeral: true,
    allowedMentions: { parse: [] },
  }));
}

function getOwnedFormDraft(interaction, draftId) {
  const draft = formDrafts.get(draftId);
  if (!draft || draft.expiresAt <= Date.now()) {
    formDrafts.delete(draftId);
    return null;
  }
  if (
    draft.guildId !== interaction.guildId ||
    draft.panelChannelId !== interaction.channelId ||
    draft.applicantId !== interaction.user.id
  ) return null;
  return draft;
}

function buildServerDescriptionModal(draftId) {
  const input = new TextInputBuilder()
    .setCustomId('server_description')
    .setLabel('Descrição do servidor')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMinLength(1)
    .setMaxLength(4000)
    .setPlaceholder('Apresente seu servidor e o que torna sua comunidade especial.');
  return new ModalBuilder()
    .setCustomId(`partnership:save_description:${draftId}`)
    .setTitle('Descrição do servidor')
    .addComponents(new ActionRowBuilder().addComponents(input));
}

async function submitServerDescription(interaction, draftId) {
  const draft = getOwnedFormDraft(interaction, draftId);
  if (!draft) return fail(interaction, 'Esta etapa expirou ou não pertence a você. Inicie novamente pelo painel de parceria.');
  const description = interaction.fields.getTextInputValue('server_description').trim();
  if (!description || description.length > 4000) {
    return fail(interaction, 'A descrição precisa ter de 1 a 4.000 caracteres.');
  }

  const rawAnswers = { ...draft.answers, server_description: description };
  const validation = applications.validateAnswers(draft.settings, rawAnswers);
  if (validation.errors.length) return fail(interaction, validation.errors.join('\n'));

  await interaction.deferReply(ephemeral);
  const inviteResult = await applications.verifyPermanentInvite(validation.answers.permanent_invite);
  if (!inviteResult.valid) {
    return interaction.editReply({ embeds: [errorEmbed(inviteResult.error)] });
  }
  const result = applications.submitPartnershipApplication(
    interaction.guildId,
    interaction.user.id,
    interaction.channelId,
    draft.settings,
    rawAnswers,
    inviteResult.status,
  );
  if (result.error) {
    formDrafts.delete(draftId);
    return interaction.editReply({ embeds: [errorEmbed(result.error)] });
  }

  formDrafts.delete(draftId);
  return interaction.editReply(msg(panel({
    title: 'Aplicação recebida',
    description: `Anexe a imagem do servidor no canal <#${draft.panelChannelId}> nos próximos 20 minutos. Ela será enviada à equipe e removida deste canal após a cópia.`,
    buttons: [
      btn({
        id: `partnership:ignore_upload:${result.application.id}`,
        label: 'Ignorar / cancelar solicitação',
        emoji: '✖️',
        style: ButtonStyle.Danger,
      }),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } }));
}

async function configurePanel(interaction) {
  if (!applications.canManagePartnership(interaction.member, 'partnership_panel')) {
    return fail(interaction, 'Somente quem tem o cargo de configuração de parcerias pode publicar o painel.');
  }
  const existing = applications.getPanelSettings(interaction.guildId);
  let config;
  try {
    const values = Object.fromEntries(
      ['panel_title', 'intro', 'image_url', 'application_title', 'question_labels']
        .map((key) => [key, interaction.fields.getTextInputValue(key)]),
    );
    config = applications.parsePanelSetup(values, existing ?? applications.DEFAULT_CONFIG);
  } catch (error) {
    return fail(interaction, error.message);
  }
  await interaction.deferReply(ephemeral);
  try {
    await applications.setupPartnershipPanel(
      interaction.guildId,
      interaction.channel,
      config,
      interaction.member,
    );
    return interaction.editReply(msg(panel({
      title: 'Painel de parceria publicado',
      description: `O formulário configurado foi publicado em <#${interaction.channelId}>.`,
    }), { ephemeral: true, allowedMentions: { parse: [] } }));
  } catch (error) {
    console.error('[partnership] falha ao publicar painel:', error);
    return interaction.editReply({ embeds: [errorEmbed(error.message || 'Não consegui publicar o painel de parceria.')] });
  }
}

function getOwnedPanelDraft(interaction, draftId) {
  const draft = applications.getPanelDraft(draftId);
  if (!draft || draft.guildId !== interaction.guildId) return null;
  if (draft.userId !== interaction.user.id) return null;
  if (!applications.canManagePartnership(interaction.member, 'partnership_panel')) return null;
  return draft;
}

async function configureDraft(interaction, action, draftId, format) {
  const draft = getOwnedPanelDraft(interaction, draftId);
  if (!draft) return fail(interaction, 'Este painel expirou ou não pertence a você. Use `/painel prc` para abrir outro.');

  if (action === 'edit_content' && interaction.isButton()) {
    return interaction.showModal(applications.buildPanelContentModal(draft));
  }
  if (action === 'edit_criteria' && interaction.isButton()) {
    return interaction.showModal(applications.buildPanelCriteriaModal(draft));
  }
  if (action === 'save_content' && interaction.isModalSubmit()) {
    const labels = interaction.fields.getTextInputValue('question_labels')
      .split(/\r?\n/)
      .map((label) => label.trim());
    if (labels.length !== 5 || labels.some((label) => !label)) {
      return fail(interaction, 'Informe exatamente cinco rótulos de pergunta, um por linha.');
    }
    try {
      applications.savePanelDraft(draft, {
        title: interaction.fields.getTextInputValue('panel_title').trim(),
        description: interaction.fields.getTextInputValue('intro').trim(),
        image: interaction.fields.getTextInputValue('image_url').trim(),
        thumbnail: interaction.fields.getTextInputValue('icon_url').trim(),
        questions: draft.config.questions.map((question, index) => ({
          ...question,
          label: labels[index],
        })),
      });
      return interaction.update(msg(applications.panelDraftComposer(draft, 'Texto, perguntas e imagens salvos.'), {
        allowedMentions: { parse: [] },
      }));
    } catch (error) {
      return fail(interaction, error.message);
    }
  }
  if (action === 'save_criteria' && interaction.isModalSubmit()) {
    const minimumMembers = Number(interaction.fields.getTextInputValue('minimum_members').trim());
    if (!Number.isInteger(minimumMembers) || minimumMembers < 0 || minimumMembers > 99_999_999) {
      return fail(interaction, 'O mínimo deve ser 0 (sem mínimo) ou um número inteiro até 99.999.999.');
    }
    try {
      applications.savePanelDraft(draft, {
        minimumMembers,
        applicationTitle: interaction.fields.getTextInputValue('application_title').trim(),
        buttonLabel: interaction.fields.getTextInputValue('button_label').trim(),
        buttonEmoji: interaction.fields.getTextInputValue('button_emoji').trim(),
        accentColor: interaction.fields.getTextInputValue('accent_color').trim().toUpperCase(),
      });
      return interaction.update(msg(applications.panelDraftComposer(draft, 'Critério, botão e cor salvos.'), {
        allowedMentions: { parse: [] },
      }));
    } catch (error) {
      return fail(interaction, error.message);
    }
  }
  if (action === 'cancel' && interaction.isButton()) {
    applications.deletePanelDraft(draft.id);
    return interaction.update(msg(applications.panelDraftComposer(
      draft,
      'Configuração cancelada. Nenhum painel foi publicado.',
      true,
    ), { allowedMentions: { parse: [] } }));
  }
  if (action === 'format_panel' && interaction.isButton()) {
    const panelFormat = draft.config.panelFormat === 'container' ? 'normal' : 'container';
    if (panelFormat === 'container' && draft.config.stickerId && !draft.config.stickerUrl) {
      return fail(interaction, 'Esta figurinha animada não pode ser exibida dentro de um container. Remova-a ou use o formato mensagem normal.');
    }
    applications.savePanelDraft(draft, {
      panelFormat,
    });
    return interaction.update(msg(applications.panelDraftComposer(
      draft,
      `Formato do painel alterado para ${draft.config.panelFormat === 'container' ? 'Container' : 'Texto + botão'}.`,
    ), { allowedMentions: { parse: [] } }));
  }
  if (action === 'preview' && interaction.isButton()) {
    return interaction.reply(applications.buildPanelPayload(draft.config, { ephemeral: true }));
  }
  if (action === 'stickers' && interaction.isButton()) {
    try {
      await interaction.guild.stickers.fetch();
    } catch (error) {
      console.error(`[partnership] não consegui carregar as figurinhas de ${interaction.guildId}:`, error);
      return fail(interaction, 'Não consegui carregar as figurinhas deste servidor. Confira as permissões do bot e tente novamente.');
    }
    return interaction.update(msg(applications.panelDraftComposer(
      draft,
      'Escolha uma figurinha do servidor ou selecione “Sem figurinha”.',
      false,
      interaction.guild,
      0,
      true,
    ), { allowedMentions: { parse: [] } }));
  }
  if (action === 'sticker_page' && interaction.isButton()) {
    const stickerPage = Number.parseInt(format, 10);
    if (!Number.isInteger(stickerPage) || stickerPage < 0) return undefined;
    return interaction.update(msg(applications.panelDraftComposer(
      draft,
      'Escolha uma figurinha do servidor ou selecione “Sem figurinha”.',
      false,
      interaction.guild,
      stickerPage,
      true,
    ), { allowedMentions: { parse: [] } }));
  }
  if (action === 'select_sticker' && interaction.isStringSelectMenu()) {
    const stickerId = interaction.values?.[0];
    if (stickerId !== 'none' && !interaction.guild.stickers.cache.has(stickerId)) {
      return fail(interaction, 'Essa figurinha não está mais disponível neste servidor. Atualize o seletor e tente novamente.');
    }
    const sticker = stickerId === 'none' ? null : interaction.guild.stickers.cache.get(stickerId);
    const stickerUrl = sticker?.url && /\.(?:png|apng|gif)(?:$|[?#])/i.test(sticker.url)
      ? sticker.url
      : null;
    if (draft.config.panelFormat === 'container' && sticker && !stickerUrl) {
      return fail(interaction, 'Esta figurinha animada só pode ser usada no formato mensagem normal. Troque o formato ou escolha outra figurinha.');
    }
    applications.savePanelDraft(draft, {
      stickerId: sticker?.id ?? null,
      stickerUrl,
    });
    return interaction.update(msg(applications.panelDraftComposer(
      draft,
      'Figurinha escolhida. Use **Visualizar** para conferir antes de publicar.',
      false,
      interaction.guild,
      0,
      true,
    ), { allowedMentions: { parse: [] } }));
  }
  if (action === 'publish' && interaction.isButton()) {
    if (interaction.channelId !== draft.channelId) {
      return fail(interaction, 'O painel deve ser publicado no canal em que o comando `/painel prc` foi iniciado.');
    }
    await interaction.deferUpdate();
    try {
      await applications.setupPartnershipPanel(
        interaction.guildId,
        interaction.channel,
        draft.config,
        interaction.member,
      );
      applications.deletePanelDraft(draft.id);
      return interaction.editReply(msg(applications.panelDraftComposer(
        draft,
        `Painel de parceria publicado em <#${interaction.channelId}>.`,
        true,
      ), { allowedMentions: { parse: [] } }));
    } catch (error) {
      console.error('[partnership] falha ao publicar painel configurado:', error);
      return interaction.editReply(msg(applications.panelDraftComposer(
        draft,
        `Não consegui publicar o painel: ${error.message || 'erro desconhecido'}`,
      ), { allowedMentions: { parse: [] } }));
    }
  }
  return undefined;
}

async function choosePublicationFormat(interaction, applicationId, format) {
  const application = applications.getApplication(applicationId);
  if (
    !application ||
    application.state !== 'pending' ||
    application.applicant_id !== interaction.user.id ||
    application.panel_channel_id !== interaction.channelId
  ) {
    return fail(interaction, 'Somente o solicitante pode escolher o formato desta aplicação.');
  }

  const updated = applications.setPublicationFormat(applicationId, interaction.user.id, format);
  if (!updated) {
    return fail(interaction, 'O formato desta aplicação já foi escolhido ou ela não está mais aguardando decisão.');
  }

  const formatLabel = format === 'container' ? 'Container' : 'Mensagem normal';
  await interaction.reply(msg(panel({
    title: 'Preferência registrada',
    description: `Você escolheu **${formatLabel}** para a publicação da parceria, caso ela seja aprovada.`,
  }), { ephemeral: true, allowedMentions: { parse: [] } }));
  try {
    await interaction.message.delete();
  } catch (error) {
    console.error(`[partnership] não consegui remover a mensagem pública de escolha ${applicationId}:`, error);
  }

  try {
    const reviewChannel = await interaction.guild.channels.fetch(updated.review_channel_id);
    const reviewMessage = await reviewChannel?.messages?.fetch(updated.review_message_id);
    if (reviewMessage) {
      const roleIds = applications.getStaffRoleIds(interaction.guild);
      await reviewMessage.edit(msg(applications.buildReviewPanel(updated), {
        allowedMentions: { parse: [], roles: roleIds },
      }));
    }
  } catch (error) {
    console.error(`[partnership] não consegui atualizar o formato na revisão ${applicationId}:`, error);
  }
  return undefined;
}

module.exports = {
  prefix: 'partnership',
  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, applicationId, format] = interaction.customId.split(':');
    if ([
      'edit_content',
      'edit_criteria',
      'save_content',
      'save_criteria',
      'format_panel',
      'preview',
      'stickers',
      'sticker_page',
      'select_sticker',
      'publish',
      'cancel',
    ].includes(action)) {
      return configureDraft(interaction, action, applicationId, format);
    }
    if (action === 'open' && interaction.isButton()) return openForm(interaction);
    if (action === 'submit' && interaction.isModalSubmit()) return submitForm(interaction);
    if (action === 'description' && interaction.isButton()) {
      if (!getOwnedFormDraft(interaction, applicationId)) {
        return fail(interaction, 'Esta etapa expirou ou não pertence a você. Inicie novamente pelo painel de parceria.');
      }
      return interaction.showModal(buildServerDescriptionModal(applicationId));
    }
    if (action === 'save_description' && interaction.isModalSubmit()) {
      return submitServerDescription(interaction, applicationId);
    }
    if (action === 'ignore_upload' && interaction.isButton()) {
      const application = applications.getApplication(applicationId);
      if (
        !application ||
        application.guild_id !== interaction.guildId ||
        application.panel_channel_id !== interaction.channelId ||
        application.applicant_id !== interaction.user.id ||
        application.state !== 'awaiting_image'
      ) {
        return fail(interaction, 'Esta solicitação já foi enviada, cancelada ou expirou.');
      }
      if (!applications.cancelWaitingApplication(applicationId)) {
        return fail(interaction, 'Não consegui cancelar esta solicitação porque ela já foi processada.');
      }
      return interaction.update(msg(panel({
        title: 'Solicitação cancelada',
        description: 'A aplicação foi cancelada; a imagem não é mais necessária.',
      }), { ephemeral: true, allowedMentions: { parse: [] } }));
    }
    if (action === 'configure' && interaction.isModalSubmit()) return configurePanel(interaction);
    if (action === 'format' && interaction.isButton()) {
      return choosePublicationFormat(interaction, applicationId, format);
    }
    if (action === 'mention' && interaction.isStringSelectMenu()) {
      return require('../utils/partnershipApplicationReview').decide(interaction, action, applicationId);
    }
    if ((action === 'approve' || action === 'reject') && interaction.isButton()) {
      return require('../utils/partnershipApplicationReview').decide(interaction, action, applicationId);
    }
    return undefined;
  },
};
