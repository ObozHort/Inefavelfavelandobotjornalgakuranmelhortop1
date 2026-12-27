const { EmbedBuilder, MessageFlags, escapeMarkdown } = require('discord.js');
const db = require('../db');
const store = require('../store');
const { COLORS } = require('../config');
const { isJournalist } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { isImageUrl } = require('../utils/gangs');

const ephemeral = { flags: MessageFlags.Ephemeral };

// "3x1", "3 x 1", "3-1", "3:1", "3 a 1" -> [3, 1]
const SCORE = /^(\d{1,3})\s*(?:x|×|:|-|–|a)\s*(\d{1,3})$/i;

function buildArticle({ guild, member, image, a, b, scoreA, scoreB }) {
  const nameA = escapeMarkdown(a);
  const nameB = escapeMarkdown(b);

  let result;
  if (scoreA === scoreB) result = `**${nameA}** e **${nameB}** empataram em **${scoreA} × ${scoreB}**.`;
  else {
    const [winner, loser, high, low] =
      scoreA > scoreB ? [nameA, nameB, scoreA, scoreB] : [nameB, nameA, scoreB, scoreA];
    result = `**${winner}** venceu **${loser}** por **${high} × ${low}**.`;
  }

  const flag = (mine, other) => (mine > other ? '🏆' : '🏴');

  return new EmbedBuilder()
    .setColor(COLORS.main)
    .setAuthor({ name: `${guild.name} • Jornal`, iconURL: guild.iconURL() ?? undefined })
    .setTitle(`📰 ${nameA} ${scoreA} × ${scoreB} ${nameB}`)
    .setDescription(result)
    .addFields(
      { name: `${flag(scoreA, scoreB)} ${nameA}`, value: `**${scoreA}**`, inline: true },
      { name: 'Placar', value: `**${scoreA} × ${scoreB}**`, inline: true },
      { name: `${flag(scoreB, scoreA)} ${nameB}`, value: `**${scoreB}**`, inline: true },
    )
    .setImage(image)
    .setFooter({ text: `Por ${member.displayName}`, iconURL: member.displayAvatarURL() })
    .setTimestamp();
}

async function publish(interaction) {
  if (!isJournalist(interaction.member)) {
    return interaction.reply({
      embeds: [errorEmbed('Apenas jornalistas podem publicar no jornal.')],
      ...ephemeral,
    });
  }

  const f = (id) => interaction.fields.getTextInputValue(id).trim();
  const input = { manchete: f('manchete'), a: f('gangue_a'), b: f('gangue_b'), placar: f('placar') };

  const errors = [];
  if (!isImageUrl(input.manchete)) {
    errors.push('A manchete precisa ser um **link direto** para imagem (termina em .png, .jpg, .jpeg, .gif ou .webp).');
  }
  if (!input.a || !input.b) errors.push('Informe o nome das duas gangues.');
  else if (input.a.toLowerCase() === input.b.toLowerCase()) errors.push('As duas gangues precisam ser diferentes.');
  const score = input.placar.match(SCORE);
  if (!score) errors.push('Placar invalido. Use o formato `3x1`.');

  if (errors.length) {
    return interaction.reply({
      embeds: [
        errorEmbed(
          `${errors.map((e) => `• ${e}`).join('\n')}\n\n` +
            `Para nao digitar tudo de novo, copie:\n\`\`\`\n${input.manchete}\n${input.a}\n${input.b}\n${input.placar}\n\`\`\``,
        ),
      ],
      ...ephemeral,
    });
  }

  // canal do jornal (se configurado) ou o canal onde o comando foi usado
  const g = db.getGuild(interaction.guildId);
  const channelId = g.settings.channels.jornal;
  const channel = channelId
    ? await interaction.guild.channels.fetch(channelId).catch(() => null)
    : interaction.channel;
  if (!channel) {
    return interaction.reply({
      embeds: [errorEmbed('O canal do jornal configurado nao existe mais. Avise um administrador.')],
      ...ephemeral,
    });
  }

  const scoreA = Number(score[1]);
  const scoreB = Number(score[2]);
  const embed = buildArticle({
    guild: interaction.guild,
    member: interaction.member,
    image: input.manchete,
    a: input.a,
    b: input.b,
    scoreA,
    scoreB,
  });
  const winnerName = scoreA === scoreB ? null : scoreA > scoreB ? input.a : input.b;
  const winnerGang = winnerName ? store.findByName(interaction.guildId, winnerName) : null;
  const winnerRole = winnerGang?.roleId
    ? await interaction.guild.roles.fetch(winnerGang.roleId).catch(() => null)
    : null;

  let sent;
  try {
    sent = await channel.send({
      content: `@everyone${winnerRole ? ` <@&${winnerRole.id}>` : ''}`,
      embeds: [embed],
      allowedMentions: { parse: ['everyone'], roles: winnerRole ? [winnerRole.id] : [] },
    });
  } catch (err) {
    console.error('[jornal] falha ao publicar:', err);
    return interaction.reply({
      embeds: [errorEmbed(`Nao consegui publicar em ${channel}. Confira as permissoes do bot nesse canal.`)],
      ...ephemeral,
    });
  }

  return interaction.reply({
    embeds: [
      successEmbed(
        `Materia publicada em ${channel}: [ver mensagem](${sent.url})` +
          (winnerName && !winnerRole ? '\nNão consegui marcar a gangue vencedora: não encontrei seu cargo afiliado pelo nome informado.' : ''),
      ),
    ],
    ...ephemeral,
  });
}

module.exports = {
  prefix: 'jornal',

  async handle(interaction) {
    if (interaction.isModalSubmit() && interaction.customId === 'jornal:modal') return publish(interaction);
    return undefined;
  },
};
