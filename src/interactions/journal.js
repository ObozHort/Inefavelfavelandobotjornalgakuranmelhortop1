const { MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const { isJournalist } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const headlineRequestService = require('../utils/headlineRequestService');

const noMentions = { parse: [] };
const ephemeral = { flags: MessageFlags.Ephemeral };

function messageAttachments(message) {
  return [...(message?.attachments?.values?.() ?? [])].map(({ id, filename, description }) => ({
    id,
    filename,
    ...(description ? { description } : {}),
  }));
}

async function syncClaimedMessage(interaction, issue) {
  if (!issue || !interaction.message?.edit) return false;
  const updated = headlineRequestService.storyPanel(issue);
  try {
    await interaction.message.edit({
      ...msg(updated, { allowedMentions: noMentions }),
      attachments: messageAttachments(interaction.message),
    });
    return true;
  } catch (err) {
    console.error(`[jornal] não consegui sincronizar a mensagem da manchete ${issue.id}:`, err);
    return false;
  }
}

async function claim(interaction, issueId) {
  if (!isJournalist(interaction.member)) {
    return interaction.reply({
      embeds: [errorEmbed('Apenas jornalistas ou a staff podem resgatar essa manchete.')],
      ...ephemeral,
    });
  }
  const result = elo.claimJournalismStory(Number(issueId), interaction.user.id);
  if (!result.ok) {
    if (result.reason === 'already_claimed' && result.issue) {
      await syncClaimedMessage(interaction, result.issue);
    }
    const message = result.reason === 'cooldown'
      ? `Você ainda está no intervalo. Aguarde mais **${result.remaining}** manchete(s) ou peça à staff para liberar uma utilização.`
      : result.reason === 'already_claimed'
        ? (result.claimedBy
          ? `Essa manchete já foi resgatada por <@${result.claimedBy}>.`
          : 'Essa manchete já foi resgatada por outro jornalista.')
        : 'Essa manchete não está mais disponível.';
    return interaction.reply({
      embeds: [errorEmbed(message)],
      allowedMentions: noMentions,
      ...ephemeral,
    });
  }

  const { issue } = result;
  const updated = headlineRequestService.storyPanel(issue);
  try {
    await interaction.update({
      ...msg(updated, { allowedMentions: noMentions }),
      attachments: messageAttachments(interaction.message),
    });
  } catch (err) {
    console.error(`[jornal] manchete ${issue.id} foi resgatada, mas interaction.update falhou:`, err);
    const synced = await syncClaimedMessage(interaction, issue);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        embeds: [errorEmbed(synced
          ? 'Manchete resgatada e container atualizado.'
          : 'Manchete resgatada, mas não consegui atualizar o container.')],
        ...ephemeral,
      }).catch((replyError) => console.error('[jornal] falha ao responder resgate:', replyError));
    }
  }
}

module.exports = {
  prefix: 'journal',
  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, issueId] = interaction.customId.split(':');
    if (action === 'claim') return claim(interaction, issueId);
    return undefined;
  },
};
