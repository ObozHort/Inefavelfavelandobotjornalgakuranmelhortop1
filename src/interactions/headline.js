const {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const db = require('../db');
const { errorEmbed } = require('../utils/embeds');
const { msg, panel } = require('../utils/ui');
const headlineRequestService = require('../utils/headlineRequestService');

const ephemeral = { flags: MessageFlags.Ephemeral };
const noMentions = { parse: [] };
const SCORE = /^(\d{1,3})\s*(?:x|×|:)\s*(\d{1,3})$/i;

function input(id, label, style, placeholder, maxLength) {
  return new ActionRowBuilder().addComponents(
    new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setPlaceholder(placeholder)
      .setRequired(true)
      .setMaxLength(maxLength),
  );
}

function fail(interaction, message) {
  return interaction.reply({ embeds: [errorEmbed(message)], ...ephemeral });
}

function requestModal() {
  return new ModalBuilder()
    .setCustomId('headline:submit')
    .setTitle('Relatar resultado da Glad')
    .addComponents(
      input('gangs', 'Gangues (equipe A vs equipe B)', TextInputStyle.Short, 'Ex.: Vagos vs Ballas', 110),
      input('score', 'Placar (equipe A x equipe B)', TextInputStyle.Short, 'Ex.: 3x1', 20),
      input('notes', 'Observação (como foi a Glad)', TextInputStyle.Paragraph, 'Resumo da partida', 800),
      input('taunt', 'Farpa', TextInputStyle.Paragraph, 'Farpa da partida', 400),
      input('mvps', 'Nome dos MVPs', TextInputStyle.Short, 'Ex.: Fulano, Ciclano', 200),
    );
}

async function openRequest(interaction) {
  const channelId = db.getGuild(interaction.guildId).settings.channels.glad_manchete_avulsa;
  if (!channelId || interaction.channelId !== channelId) {
    return fail(interaction, 'Use o painel no canal configurado para pedidos avulsos de manchete.');
  }
  return interaction.showModal(requestModal());
}

async function submitRequest(interaction) {
  const channelId = db.getGuild(interaction.guildId).settings.channels.glad_manchete_avulsa;
  if (!channelId || interaction.channelId !== channelId) {
    return fail(interaction, 'Este painel não está mais no canal configurado para pedidos avulsos.');
  }

  const get = (id) => interaction.fields.getTextInputValue(id).trim();
  const gangs = get('gangs').split(/\s+vs\.?\s+/i).map((name) => name.trim());
  const score = get('score').match(SCORE);
  const request = {
    gangA: gangs[0] ?? '',
    gangB: gangs[1] ?? '',
    score: get('score'),
    notes: get('notes'),
    taunt: get('taunt'),
    mvps: get('mvps'),
  };
  const errors = [];
  if (gangs.length !== 2 || !request.gangA || !request.gangB) {
    errors.push('Informe as duas gangues no formato `Gangue A vs Gangue B`.');
  } else if (request.gangA.toLocaleLowerCase() === request.gangB.toLocaleLowerCase()) {
    errors.push('As duas gangues precisam ser diferentes.');
  }
  if (!score) errors.push('Placar inválido. Use o formato `3x1`.');
  else if (Number(score[1]) === Number(score[2])) errors.push('O placar precisa indicar uma gangue vencedora.');
  if (errors.length) return fail(interaction, errors.join('\n'));

  const winnerFirst = Number(score[1]) > Number(score[2]);
  request.winner = winnerFirst ? request.gangA : request.gangB;
  request.opponent = winnerFirst ? request.gangB : request.gangA;
  request.score = `${Math.max(Number(score[1]), Number(score[2]))}x${Math.min(Number(score[1]), Number(score[2]))}`;

  await interaction.deferReply(ephemeral);
  const result = await headlineRequestService.publishRequest(interaction.guild, interaction.member, request);
  if (result.error) return interaction.editReply({ embeds: [errorEmbed(result.error)] });
  return interaction.editReply(msg(
    panel({
      title: '✅ Resultado relatado',
      description: `O resumo foi encaminhado aos jornalistas em <#${result.channelId}>: [ver mensagem](${result.message.url}).\nO botão **Enviar foto** foi liberado no painel; use-o para anexar a imagem.`,
    }),
    { ephemeral: true, allowedMentions: noMentions },
  ));
}

async function requestPhoto(interaction, issueId) {
  await interaction.deferReply(ephemeral);
  const result = await headlineRequestService.requestPhoto(interaction.guild, issueId, interaction.user.id);
  if (result.error) return interaction.editReply({ embeds: [errorEmbed(result.error)] });
  return interaction.editReply(msg(
    panel({
      title: '📸 Envie sua foto',
      description: `Agora anexe uma imagem no canal <#${result.channelId}>. Depois que ela for carregada para os jornalistas, o bot apagará o upload deste canal.`,
    }),
    { ephemeral: true, allowedMentions: noMentions },
  ));
}

module.exports = {
  prefix: 'headline',
  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, issueId] = interaction.customId.split(':');
    if (action === 'request' && interaction.isButton()) return openRequest(interaction);
    if (action === 'submit' && interaction.isModalSubmit()) return submitRequest(interaction);
    if (action === 'photo' && interaction.isButton()) return requestPhoto(interaction, issueId);
    return undefined;
  },
};
