const { MessageFlags } = require('discord.js');
const { isStaff } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const {
  getDraft,
  saveDraft,
  deleteDraft,
  embedPanel,
  editModal,
  buildEmbed,
  validateInput,
} = require('../utils/embedComposer');

const noMentions = { parse: [] };
const fail = (interaction, description) =>
  interaction.reply({ embeds: [errorEmbed(description)], flags: MessageFlags.Ephemeral });

module.exports = {
  prefix: 'embed',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    if (!isStaff(interaction.member)) return fail(interaction, 'Apenas a staff pode configurar ou publicar embeds.');

    const [, action, draftId] = interaction.customId.split(':');
    const draft = getDraft(draftId);
    if (!draft) return fail(interaction, 'Este painel expirou. Use `/embed` para começar uma nova embed.');
    if (draft.userId !== interaction.user.id || draft.guildId !== interaction.guildId) {
      return fail(interaction, 'Este painel de embed pertence a outra pessoa ou servidor.');
    }

    if (action === 'edit' && interaction.isButton()) {
      return interaction.showModal(editModal(draft));
    }

    if (action === 'save' && interaction.isModalSubmit()) {
      const values = {
        title: interaction.fields.getTextInputValue('title').trim(),
        description: interaction.fields.getTextInputValue('description').trim(),
        color: interaction.fields.getTextInputValue('color').trim().toUpperCase(),
        image: interaction.fields.getTextInputValue('image').trim(),
      };
      const validationError = validateInput(values);
      if (validationError) return fail(interaction, validationError);
      saveDraft(draft, values);
      return interaction.update(msg(embedPanel(draft), { allowedMentions: noMentions }));
    }

    if (action === 'notify' && interaction.isButton()) {
      saveDraft(draft, { notifyEveryone: !draft.notifyEveryone });
      return interaction.update(msg(embedPanel(draft), { allowedMentions: noMentions }));
    }

    if (action === 'cancel' && interaction.isButton()) {
      deleteDraft(draft.id);
      return interaction.update(msg(embedPanel(
        draft,
        'Criação cancelada. Nenhuma mensagem foi publicada.',
        true,
      ), { allowedMentions: noMentions }));
    }

    if (action === 'publish' && interaction.isButton()) {
      if (!draft.description) return fail(interaction, 'Edite o conteúdo antes de publicar a embed.');
      if (!interaction.channel?.send || interaction.channel.id !== draft.channelId) {
        return fail(interaction, 'O canal de destino não está disponível. Abra `/embed` novamente no canal desejado.');
      }

      await interaction.deferUpdate();
      try {
        await interaction.channel.send({
          ...(draft.notifyEveryone ? { content: '||@everyone||' } : {}),
          embeds: [buildEmbed(draft)],
          allowedMentions: { parse: draft.notifyEveryone ? ['everyone'] : [] },
        });
      } catch (error) {
        console.error(`[embed] não consegui publicar no canal ${draft.channelId}:`, error);
        return interaction.editReply(msg(embedPanel(
          draft,
          'Não consegui publicar. Confira as permissões do bot no canal e tente novamente.',
        ), { allowedMentions: noMentions }));
      }

      deleteDraft(draft.id);
      return interaction.editReply(msg(embedPanel(
        draft,
        `Embed publicada em <#${draft.channelId}>.`,
        true,
      ), { allowedMentions: noMentions }));
    }

    return undefined;
  },
};
