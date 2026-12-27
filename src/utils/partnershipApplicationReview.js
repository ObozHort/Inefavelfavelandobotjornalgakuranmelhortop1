const { MessageFlags } = require('discord.js');
const db = require('../db');
const { errorEmbed, successEmbed } = require('./embeds');
const { msg } = require('./ui');
const applications = require('./partnershipApplications');

async function respondError(interaction, text) {
  const payload = { embeds: [errorEmbed(text)], flags: MessageFlags.Ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload);
  return interaction.reply(payload);
}

async function decide(interaction, action, applicationId) {
  if (!applications.canManagePartnership(interaction.member, 'partnership_review')) {
    return respondError(interaction, 'Somente a equipe de revisão de parcerias pode decidir aplicações.');
  }
  let application = applications.getApplication(applicationId);
  if (!application || application.state !== 'pending' ||
      application.review_channel_id !== interaction.channelId ||
      application.review_message_id !== interaction.message.id) {
    return respondError(interaction, 'Esta aplicação não está mais aguardando revisão.');
  }
  if (action === 'mention') {
    const mention = interaction.values?.[0];
    if (!['none', 'here', 'everyone'].includes(mention)) {
      return respondError(interaction, 'Escolha uma opção de menção válida.');
    }
    await interaction.deferUpdate();
    if (!applications.setAnnouncementMention(application.id, mention)) {
      return respondError(interaction, 'Não consegui salvar a menção desta aplicação; ela pode já ter sido decidida.');
    }
    const updated = applications.getApplication(application.id);
    const roleIds = applications.getStaffRoleIds(interaction.guild);
    const staffPing = roleIds.map((id) => `<@&${id}>`).join(' ');
    return interaction.message.edit(msg(
      applications.buildReviewPanel(updated, { staffPing }),
      { allowedMentions: { parse: [], roles: roleIds } },
    ));
  }

  await interaction.deferUpdate();
  if (action === 'approve') {
    const eligibilityErrors = applications.validatePartnershipEligibility(
      application.answers,
      application.minimum_members_required ?? applications.DEFAULT_CONFIG.minimumMembers,
    );
    if (eligibilityErrors.length) {
      return respondError(interaction, `A aplicação não atende aos requisitos:\n${eligibilityErrors.join('\n')}`);
    }
    if (!application.publication_format) {
      return respondError(interaction, 'Aguarde o solicitante escolher o formato da publicação antes de aprovar.');
    }
    const inviteResult = await applications.verifyPermanentInvite(application.answers.permanent_invite);
    if (!inviteResult.valid) return respondError(interaction, inviteResult.error);
    applications.setInviteVerification(application.id, inviteResult.status);
    application = applications.getApplication(application.id);
  }

  let announcementChannel = null;
  if (action === 'approve') {
    announcementChannel = await interaction.guild.channels.fetch(application.announcement_channel_id).catch(() => null);
    if (!announcementChannel?.send) {
      return respondError(interaction, 'O canal de publicações configurado não está disponível.');
    }
  }

  const decided = applications.decideApplication(
    application.id,
    action === 'approve' ? 'approved' : 'rejected',
    interaction.user.id,
  );
  if (!decided) return respondError(interaction, 'Outro membro da equipe já decidiu esta aplicação.');

  const warnings = [];
  if (action === 'approve') {
    try {
      const announcement = await announcementChannel.send(applications.buildAnnouncementPayload(decided));
      applications.setAnnouncementMessage(application.id, announcement.id);
    } catch (error) {
      applications.restorePendingDecision(application.id);
      console.error(`[partnership] falha ao publicar a aplicação ${application.id}:`, error);
      return respondError(interaction, 'Não consegui publicar o anúncio. A aplicação voltou para a fila de revisão.');
    }

    const configuredRole = db.getGuild(interaction.guildId).settings.roles.partnership_approved;
    const roleIds = [...new Set((Array.isArray(configuredRole) ? configuredRole : [configuredRole]).filter(Boolean))];
    if (roleIds.length) {
      try {
        const applicant = await interaction.guild.members.fetch(application.applicant_id);
        await applicant.roles.add(roleIds, 'Parceria aprovada');
      } catch (error) {
        console.error(`[partnership] não consegui conceder o cargo de parceria à pessoa ${application.applicant_id}:`, error);
        warnings.push('A parceria foi aprovada, mas não consegui conceder o cargo configurado. Confira as permissões e hierarquia de cargos do bot.');
      }
    }
  } else {
    try {
      const applicant = await interaction.client.users.fetch(application.applicant_id);
      await applicant.send(
        `Sua solicitação de parceria no servidor **${interaction.guild.name}** foi recusada pela equipe. Se tiver dúvidas, entre em contato com a staff.`,
      );
    } catch (error) {
      console.error(`[partnership] não consegui enviar a decisão de rejeição por DM para ${application.applicant_id}:`, error);
      warnings.push('A solicitação foi rejeitada, mas não consegui avisar a pessoa por DM; ela pode estar com mensagens privadas fechadas.');
    }
  }

  const updated = applications.getApplication(application.id);
  try {
    const roleIds = applications.getStaffRoleIds(interaction.guild);
    const staffPing = roleIds.map((id) => `<@&${id}>`).join(' ');
    await interaction.message.edit(msg(
      applications.buildReviewPanel(updated, { disabled: true, staffPing }),
      { allowedMentions: { parse: [], roles: roleIds } },
    ));
  } catch (error) {
    console.error(`[partnership] não consegui atualizar os botões da aplicação ${application.id}:`, error);
  }
  return interaction.followUp({
    embeds: [
      successEmbed(action === 'approve' ? 'Aplicação aprovada e publicada.' : 'Aplicação rejeitada.'),
      ...warnings.map((warning) => errorEmbed(warning)),
    ],
    flags: MessageFlags.Ephemeral,
  });
}

module.exports = { decide };
