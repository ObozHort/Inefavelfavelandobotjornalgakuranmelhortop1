const {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const challenges = require('../utils/gangRankChallengeService');
const svc = require('../utils/forcedChallengeService');
const panels = require('../utils/forcedPanels');
const { isStaff } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');

const ephemeral = { flags: MessageFlags.Ephemeral };
const fail = (interaction, message) => interaction.reply({ embeds: [errorEmbed(message)], ...ephemeral });

function rulesModal(customId, title, values = {}) {
  const optionalValue = (builder, value) => {
    if (value) builder.setValue(String(value).slice(0, 80));
    return builder;
  };
  const rules = new TextInputBuilder()
    .setCustomId('rules')
    .setLabel('Regras da Glad')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Ex.: sem armas de fogo, sem relíquia...')
    .setRequired(true)
    .setMinLength(3)
    .setMaxLength(600);
  if (values.rules) rules.setValue(String(values.rules).slice(0, 600));
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title.slice(0, 45))
    .addComponents(
      new ActionRowBuilder().addComponents(rules),
      new ActionRowBuilder().addComponents(optionalValue(
        new TextInputBuilder()
          .setCustomId('size')
          .setLabel('Quantidade de pessoas (de cada lado)')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('Ex.: 5')
          .setRequired(true)
          .setMaxLength(2),
        values.size,
      )),
      new ActionRowBuilder().addComponents(optionalValue(
        new TextInputBuilder()
          .setCustomId('rounds')
          .setLabel('Melhor de quantos rounds?')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('Ex.: 3')
          .setRequired(true)
          .setMaxLength(2),
        values.rounds,
      )),
      new ActionRowBuilder().addComponents(optionalValue(
        new TextInputBuilder()
          .setCustomId('scheduled')
          .setLabel('Horário marcado')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('Ex.: hoje às 21h (Brasília)')
          .setRequired(true)
          .setMaxLength(80)
          .setMinLength(2),
        values.scheduled,
      )),
    );
}

function parseRules(interaction) {
  const field = (name) => interaction.fields.getTextInputValue(name).trim();
  const size = Number(field('size'));
  const rounds = Number(field('rounds'));
  if (!Number.isInteger(size) || size < 1 || size > 50) {
    return { error: 'Quantidade de pessoas inválida (use um número de 1 a 50).' };
  }
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 99) {
    return { error: 'A quantidade de rounds precisa ser um número de 1 a 99.' };
  }
  return { rules: field('rules'), size, rounds, scheduled: field('scheduled') };
}

async function beginChallenge(interaction) {
  const target = svc.challengeTarget(interaction.guildId, interaction.user.id);
  if (target.error) return fail(interaction, target.error);
  return interaction.showModal(rulesModal(
    `forced:proposal:${target.challenger.id}:${target.target.id}`,
    `Desafiar #${target.targetPosition} · ${target.target.name}`,
  ));
}

async function submitProposal(interaction, challengerGangId, defenderGangId) {
  const data = parseRules(interaction);
  if (data.error) return fail(interaction, data.error);
  const eligible = svc.challengeTarget(interaction.guildId, interaction.user.id);
  if (eligible.error) return fail(interaction, eligible.error);
  if (eligible.challenger.id !== challengerGangId || eligible.target.id !== defenderGangId) {
    return fail(interaction, 'A posição mudou. Atualize o painel e envie um novo desafio para a gangue uma posição acima.');
  }

  await interaction.deferReply(ephemeral);
  const result = await svc.submitProposal(interaction.guild, interaction.user.id, { ...data, defenderGangId });
  if (result.error) return interaction.editReply({ embeds: [errorEmbed(result.error)] });
  return interaction.editReply({
    embeds: [successEmbed(`Desafio aceito automaticamente. Os líderes podem combinar as regras em ${result.channel}.`)],
  });
}

async function editRules(interaction, challengeId) {
  const challenge = challenges.get(challengeId);
  if (!challenge || challenge.guildId !== interaction.guildId) return fail(interaction, 'Essa disputa não existe mais.');
  if (!svc.canManageChallenge(challenge, interaction.user.id)) {
    return fail(interaction, 'Só os líderes ou vices das duas gangues podem editar as regras.');
  }
  if (challenge.status !== 'negotiating') return fail(interaction, 'As regras não podem mais ser alteradas depois que a partida começou.');
  return interaction.showModal(rulesModal(`forced:edit_submit:${challenge.id}`, 'Propor regras da disputa', challenge));
}

async function submitEditedRules(interaction, challengeId) {
  const challenge = challenges.get(challengeId);
  if (!challenge || challenge.guildId !== interaction.guildId) return fail(interaction, 'Essa disputa não existe mais.');
  const data = parseRules(interaction);
  if (data.error) return fail(interaction, data.error);
  await interaction.deferReply(ephemeral);
  const result = await svc.updateRules(interaction.guild, challenge, { ...data, userId: interaction.user.id });
  if (result.error) return interaction.editReply({ embeds: [errorEmbed(result.error)] });
  return interaction.editReply({ embeds: [successEmbed('Nova proposta enviada. Os dois lados precisam confirmar as regras novamente.')] });
}

async function confirmRules(interaction, challengeId) {
  const challenge = challenges.get(challengeId);
  if (!challenge || challenge.guildId !== interaction.guildId) return fail(interaction, 'Essa disputa não existe mais.');
  await interaction.deferUpdate();
  const result = await svc.confirmRules(interaction.guild, challenge, interaction.user.id);
  if (result.error) {
    return interaction.followUp({ embeds: [errorEmbed(result.error)], ...ephemeral });
  }
  if (result.match) {
    return interaction.followUp({
      embeds: [successEmbed('As regras foram confirmadas pelos dois lados. A partida começou neste ticket.')],
      ...ephemeral,
    });
  }
  return undefined;
}

async function acceptChallenge(interaction, challengeId) {
  const challenge = challenges.get(challengeId);
  if (!challenge || challenge.guildId !== interaction.guildId) return fail(interaction, 'Essa Forced não existe mais.');
  await interaction.deferUpdate();
  const result = await svc.acceptChallenge(interaction.guild, challenge, interaction.user.id);
  if (result.error) return interaction.followUp({ embeds: [errorEmbed(result.error)], ...ephemeral });
  return interaction.followUp({
    embeds: [successEmbed('Forced aceita. Os dois lados podem confirmar as regras no ticket.')],
    ...ephemeral,
  });
}

async function dodgeChallenge(interaction, challengeId) {
  const challenge = challenges.get(challengeId);
  if (!challenge || challenge.guildId !== interaction.guildId) return fail(interaction, 'Essa Forced não existe mais.');
  await interaction.deferUpdate();
  const result = await svc.dodge(interaction.guild, challenge, interaction.user.id);
  if (result.error) return interaction.followUp({ embeds: [errorEmbed(result.error)], ...ephemeral });
  return interaction.followUp({
    embeds: [successEmbed(`Dodge registrado. O prazo foi estendido para <t:${Math.floor(result.challenge.deadlineAt / 1000)}:F>.`)],
    ...ephemeral,
  });
}

async function cancelChallenge(interaction, challengeId) {
  const challenge = challenges.get(challengeId);
  if (!challenge || challenge.guildId !== interaction.guildId) return fail(interaction, 'Essa disputa não existe mais.');
  await interaction.deferUpdate();
  const result = await svc.cancel(interaction.guild, challenge, interaction.user.id, isStaff(interaction.member));
  if (result.error) return interaction.followUp({ embeds: [errorEmbed(result.error)], ...ephemeral });
  return interaction.followUp({ embeds: [successEmbed('Disputa cancelada.')], ...ephemeral });
}

function canEditForced(interaction) {
  return isStaff(interaction.member);
}

module.exports = {
  prefix: 'forced',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, arg, subarg, extra] = interaction.customId.split(':');
    if (action === 'challenge') return beginChallenge(interaction);
    if (action === 'proposal' && interaction.isModalSubmit()) return submitProposal(interaction, arg, subarg);
    if (action === 'edit') return editRules(interaction, arg);
    if (action === 'edit_submit' && interaction.isModalSubmit()) return submitEditedRules(interaction, arg);
    if (action === 'accept') return acceptChallenge(interaction, arg);
    if (action === 'dodge') return dodgeChallenge(interaction, arg);
    if (action === 'confirm') return confirmRules(interaction, arg);
    if (action === 'cancel') return cancelChallenge(interaction, arg);
    if (action === 'refresh') {
      return interaction.update(msg(panels.leaderboardPanel(interaction.guild, interaction.user), {
        allowedMentions: { parse: [] },
      }));
    }
    if (action === 'edit_position' && interaction.isStringSelectMenu()) {
      if (!canEditForced(interaction)) return fail(interaction, 'Apenas a staff pode editar as posições do Top Forced.');
      const position = Number(interaction.values[0]);
      return interaction.update(msg(panels.editForcedGangPanel(interaction.guildId, position), {
        allowedMentions: { parse: [] },
      }));
    }
    if (action === 'edit_page') {
      if (!canEditForced(interaction)) return fail(interaction, 'Apenas a staff pode editar as posições do Top Forced.');
      return interaction.update(msg(panels.editForcedGangPanel(interaction.guildId, Number(arg), Number(subarg)), {
        allowedMentions: { parse: [] },
      }));
    }
    if (action === 'edit_positions') {
      if (!canEditForced(interaction)) return fail(interaction, 'Apenas a staff pode editar as posições do Top Forced.');
      return interaction.update(msg(panels.editForcedPositionsPanel(interaction.guildId), {
        allowedMentions: { parse: [] },
      }));
    }
    if (action === 'edit_top_page' || action === 'edit_gangs_page') {
      if (!canEditForced(interaction)) return fail(interaction, 'Apenas a staff pode editar as posições do Top Forced.');
      return interaction.update(msg(panels.editForcedPositionsPanel(interaction.guildId, Number(arg), Number(subarg)), {
        allowedMentions: { parse: [] },
      }));
    }
    if (action === 'assign_slot' && interaction.isStringSelectMenu()) {
      if (!canEditForced(interaction)) return fail(interaction, 'Apenas a staff pode editar as posições do Top Forced.');
      await interaction.deferUpdate();
      const position = Number(arg);
      const topPage = Number(subarg);
      const gangPage = Number(extra);
      const selectedGang = interaction.values[0];
      const result = selectedGang === panels.REMOVE_FROM_TOP_OPTION
        ? challenges.removeFromForcedTop(interaction.guildId, position)
        : challenges.setManualTopPosition(interaction.guildId, position, selectedGang);
      if (result.error) return interaction.followUp({ embeds: [errorEmbed(result.error)], ...ephemeral });
      const boardUpdated = await panels.refreshLeaderboard(interaction.guild);
      await interaction.editReply(msg(panels.editForcedPositionsPanel(interaction.guildId, topPage, gangPage), {
        allowedMentions: { parse: [] },
      }));
      const actionLabel = selectedGang === panels.REMOVE_FROM_TOP_OPTION
        ? `Gangue removida do Top #${position}; cadastro, pontos e histórico foram preservados.`
        : `Gangue movida para o Top #${position}.`;
      return interaction.followUp({
        embeds: [successEmbed(boardUpdated
          ? `${actionLabel} O leaderboard foi atualizado.`
          : `${actionLabel} Não encontrei o leaderboard publicado; use /forced painel para publicar um painel atualizado.`)],
        ...ephemeral,
      });
    }
    if (action === 'assign' && interaction.isStringSelectMenu()) {
      if (!canEditForced(interaction)) return fail(interaction, 'Apenas a staff pode editar as posições do Top Forced.');
      await interaction.deferUpdate();
      const position = Number(arg);
      const page = Number(subarg);
      const result = challenges.setManualTopPosition(interaction.guildId, position, interaction.values[0]);
      if (result.error) return interaction.followUp({ embeds: [errorEmbed(result.error)], ...ephemeral });
      const boardUpdated = await panels.refreshLeaderboard(interaction.guild);
      await interaction.editReply(msg(panels.editForcedGangPanel(interaction.guildId, position, page), {
        allowedMentions: { parse: [] },
      }));
      return interaction.followUp({
        embeds: [successEmbed(boardUpdated
          ? `Posição #${position} salva e leaderboard atualizado.`
          : `Posição #${position} salva, mas não encontrei o leaderboard publicado. Use /forced painel para publicar um painel atualizado.`)],
        ...ephemeral,
      });
    }
    if (action === 'view') {
      return interaction.update(msg(panels.historyPanel(interaction.guild, arg), { allowedMentions: { parse: [] } }));
    }
    if (action === 'home') {
      return interaction.update(msg(panels.leaderboardPanel(interaction.guild, interaction.user), { allowedMentions: { parse: [] } }));
    }
    return undefined;
  },
};
