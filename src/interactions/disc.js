const {
  ActionRowBuilder,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  SectionBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThumbnailBuilder,
} = require('discord.js');
const { msg } = require('../utils/ui');
const {
  INTERACTION_PREFIX,
  getComposerDraft,
  saveComposerDraft,
  deleteComposerDraft,
  messageBoxComposerPanel,
  buildMessageBoxTextModal,
  buildMessageBoxButtonsModal,
  setupMessageBoxPanel,
} = require('../utils/messageBoxPanel');
const { isStaff } = require('../utils/permissions');

const CONFIG_KEYS = Object.freeze({
  destination: 'mensagem_publica',
  anonymousLog: 'mensagem_anonima_logs',
});
const NO_MENTIONS = { parse: [] };
const MAX_MESSAGE_LENGTH = 4000;

function messageModal(kind) {
  const anonymous = kind === 'anonymous';
  return new ModalBuilder()
    .setCustomId(`${INTERACTION_PREFIX}:submit:${kind}`)
    .setTitle(anonymous ? 'Enviar mensagem anonimamente' : 'Enviar mensagem')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('message')
          .setLabel('Sua mensagem')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Digite sua mensagem')
          .setRequired(true)
          .setMaxLength(MAX_MESSAGE_LENGTH),
      ),
    );
}

function messageContainer({ message, anonymous, name, avatarUrl }) {
  const container = new ContainerBuilder();
  if (anonymous) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent('## 📩 Mensagem enviada anonimamente'),
    );
  } else {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(`## 📩 Mensagem de ${name}`),
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl)),
    );
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(message));
  return container;
}

function auditContainer({ message, user, name }) {
  const container = new ContainerBuilder()
    .setAccentColor(0xe74c3c)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent('## 🔒 Registro de mensagem anônima'),
      new TextDisplayBuilder().setContent(`**Autor:** ${name} (<@${user.id}>)`),
      new TextDisplayBuilder().setContent(`**ID:** \`${user.id}\``),
      new TextDisplayBuilder().setContent('**Mensagem enviada:**'),
      new TextDisplayBuilder().setContent(message),
    );
  return container;
}

function fail(interaction, content) {
  return interaction.reply({
    content,
    flags: MessageFlags.Ephemeral,
    allowedMentions: NO_MENTIONS,
  });
}

function createHandler({ getChannels = channelsFromDatabase } = {}) {
  function getAuthorizedDraft(interaction, draftId) {
    const draft = getComposerDraft(draftId);
    if (!draft || draft.guildId !== interaction.guildId) return { error: 'Esta configuração expirou ou não existe mais.' };
    if (draft.userId !== interaction.user.id) return { error: 'Somente quem abriu esta configuração pode alterá-la.' };
    if (!isStaff(interaction.member)) return { error: 'Apenas a staff ou administradores podem configurar este painel.' };
    return { draft };
  }

  async function editComposer(interaction, action, draftId) {
    if (!interaction.inGuild()) return undefined;
    const { draft, error } = getAuthorizedDraft(interaction, draftId);
    if (error) return fail(interaction, error);

    if (action === 'edit_text' && interaction.isButton()) {
      return interaction.showModal(buildMessageBoxTextModal(draft));
    }
    if (action === 'edit_buttons' && interaction.isButton()) {
      return interaction.showModal(buildMessageBoxButtonsModal(draft));
    }
    if (action === 'save_text' && interaction.isModalSubmit()) {
      const values = {
        title: interaction.fields.getTextInputValue('title').trim(),
        text: interaction.fields.getTextInputValue('text').trim(),
        color: interaction.fields.getTextInputValue('color').trim(),
        image: interaction.fields.getTextInputValue('image').trim(),
        thumbnail: interaction.fields.getTextInputValue('thumbnail').trim(),
      };
      try {
        saveComposerDraft(draft, values);
      } catch (saveError) {
        return fail(interaction, saveError.message);
      }
      return interaction.update(msg(messageBoxComposerPanel(draft, 'Texto, cor e imagens salvos.'), {
        allowedMentions: NO_MENTIONS,
      }));
    }
    if (action === 'save_buttons' && interaction.isModalSubmit()) {
      const values = {
        namedButtonLabel: interaction.fields.getTextInputValue('named_label').trim(),
        namedButtonEmoji: interaction.fields.getTextInputValue('named_emoji').trim(),
        anonymousButtonLabel: interaction.fields.getTextInputValue('anonymous_label').trim(),
        anonymousButtonEmoji: interaction.fields.getTextInputValue('anonymous_emoji').trim(),
      };
      try {
        saveComposerDraft(draft, values);
      } catch (saveError) {
        return fail(interaction, saveError.message);
      }
      return interaction.update(msg(messageBoxComposerPanel(draft, 'Botões e emojis salvos.'), {
        allowedMentions: NO_MENTIONS,
      }));
    }
    if (action === 'cancel' && interaction.isButton()) {
      deleteComposerDraft(draft.id);
      return interaction.update(msg(messageBoxComposerPanel(draft, 'Configuração cancelada.', true), {
        allowedMentions: NO_MENTIONS,
      }));
    }
    if (action === 'publish' && interaction.isButton()) {
      if (interaction.channelId !== draft.channelId) return fail(interaction, 'O painel só pode ser publicado no canal em que a configuração foi iniciada.');
      await interaction.deferUpdate();
      try {
        const result = await setupMessageBoxPanel(interaction, draft.settings);
        if (result.error) {
          return interaction.editReply(msg(messageBoxComposerPanel(draft, result.error), {
            allowedMentions: NO_MENTIONS,
          }));
        }
        deleteComposerDraft(draft.id);
        return interaction.editReply(msg(messageBoxComposerPanel(draft, 'Painel publicado neste canal.', true), {
          allowedMentions: NO_MENTIONS,
        }));
      } catch (publishError) {
        console.error(`[message-box] failed to publish configured panel for ${interaction.user.id}:`, publishError);
        return interaction.editReply(msg(messageBoxComposerPanel(draft, 'Não foi possível publicar o painel. Verifique as permissões do bot e tente novamente.'), {
          allowedMentions: NO_MENTIONS,
        }));
      }
    }
    return undefined;
  }

  async function openModal(interaction, kind) {
    if (!interaction.inGuild()) return undefined;
    return interaction.showModal(messageModal(kind));
  }

  async function submit(interaction, kind) {
    if (!interaction.inGuild()) return undefined;
    const message = interaction.fields.getTextInputValue('message').trim();
    if (!message) return fail(interaction, 'Digite uma mensagem antes de enviar.');

    const channels = getChannels(interaction.guildId);
    const destinationId = channels?.[CONFIG_KEYS.destination];
    const auditId = channels?.[CONFIG_KEYS.anonymousLog];
    if (!destinationId) return fail(interaction, 'O canal de destino das mensagens não está configurado.');
    if (kind === 'anonymous' && !auditId) {
      return fail(interaction, 'O registro privado de mensagens anônimas não está configurado; sua mensagem não foi enviada.');
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guildChannels = interaction.guild.channels;
    const destination = await guildChannels.fetch(destinationId).catch((error) => {
      console.error(`[message-box] failed to fetch destination ${destinationId}:`, error);
      return null;
    });
    if (!destination?.send) {
      return interaction.editReply({
        content: 'Não foi possível acessar o canal de destino; sua mensagem não foi enviada.',
        allowedMentions: NO_MENTIONS,
      });
    }

    const user = interaction.user;
    const member = interaction.member;
    const name = member?.displayName ?? user.globalName ?? user.username ?? 'Membro';
    const avatarUrl = member?.displayAvatarURL?.({ extension: 'png', size: 128 })
      ?? user.displayAvatarURL({ extension: 'png', size: 128 });

    if (kind === 'anonymous') {
      const auditChannel = await guildChannels.fetch(auditId).catch((error) => {
        console.error(`[message-box] failed to fetch anonymous log channel ${auditId}:`, error);
        return null;
      });
      if (!auditChannel?.send) {
        return interaction.editReply({
          content: 'Não foi possível acessar o registro privado; sua mensagem anônima não foi enviada.',
          allowedMentions: NO_MENTIONS,
        });
      }
      try {
        await auditChannel.send({
          ...msg(auditContainer({ message, user, name })),
          allowedMentions: NO_MENTIONS,
        });
      } catch (error) {
        console.error(`[message-box] failed to audit anonymous message from ${user.id}:`, error);
        return interaction.editReply({
          content: 'Não foi possível registrar sua mensagem anonimamente; ela não foi enviada.',
          allowedMentions: NO_MENTIONS,
        });
      }
    }

    try {
      await destination.send({
        ...msg(messageContainer({ message, anonymous: kind === 'anonymous', name, avatarUrl })),
        allowedMentions: NO_MENTIONS,
      });
    } catch (error) {
      console.error(`[message-box] failed to publish message from ${user.id}:`, error);
      return interaction.editReply({
        content: 'Não foi possível enviar sua mensagem. Tente novamente mais tarde.',
        allowedMentions: NO_MENTIONS,
      });
    }
    return interaction.editReply({
      content: kind === 'anonymous' ? 'Sua mensagem foi enviada anonimamente.' : 'Sua mensagem foi enviada.',
      allowedMentions: NO_MENTIONS,
    });
  }

  return async function handle(interaction) {
    const [, action, argument] = interaction.customId.split(':');
    if (['edit_text', 'edit_buttons', 'publish', 'cancel', 'save_text', 'save_buttons'].includes(action)) {
      return editComposer(interaction, action, argument);
    }
    if (action === 'normal' && interaction.isButton()) return openModal(interaction, 'normal');
    if (action === 'anonymous' && interaction.isButton()) return openModal(interaction, 'anonymous');
    if (action === 'submit' && interaction.isModalSubmit() && ['normal', 'anonymous'].includes(argument)) {
      return submit(interaction, argument);
    }
    return undefined;
  };
}

function channelsFromDatabase(guildId) {
  const db = require('../db');
  return db.getGuild(guildId).settings.channels;
}

module.exports = {
  prefix: INTERACTION_PREFIX,
  CONFIG_KEYS,
  createHandler,
  handle: createHandler(),
  messageModal,
};
