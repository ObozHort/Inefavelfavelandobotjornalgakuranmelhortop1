const { MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const { isJournalist } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const headlineRequestService = require('../utils/headlineRequestService');

const noMentions = { parse: [] };
const ephemeral = { flags: MessageFlags.Ephemeral };

async function claim(interaction, issueId) {
  if (!isJournalist(interaction.member)) {
    return interaction.reply({
      embeds: [errorEmbed('Apenas jornalistas ou a staff podem resgatar essa manchete.')],
      ...ephemeral,
    });
  }
  const result = elo.claimJournalismStory(Number(issueId), interaction.user.id);
  if (!result.ok) {
    const message = result.reason === 'cooldown'
      ? `Você ainda está no intervalo. Aguarde mais **${result.remaining}** manchete(s) ou peça à staff para liberar uma utilização.`
      : result.reason === 'already_claimed'
        ? 'Essa manchete já foi resgatada por outro jornalista.'
        : 'Essa manchete não está mais disponível.';
    return interaction.reply({ embeds: [errorEmbed(message)], ...ephemeral });
  }

  const { issue } = result;
  const updated = headlineRequestService.storyPanel(issue);
  try {
    const attachments = [...(interaction.message?.attachments?.values?.() ?? [])]
      .map(({ id, filename, description }) => ({ id, filename, description }));
    await interaction.update({
      ...msg(updated, { allowedMentions: noMentions }),
      attachments,
    });
  } catch (err) {
    console.error(`[jornal] manchete ${issue.id} foi resgatada, mas não consegui atualizar a mensagem:`, err);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({
        embeds: [errorEmbed('Manchete resgatada, mas não consegui atualizar o container.')],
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
