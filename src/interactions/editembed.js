const { MessageFlags } = require('discord.js');
const { isAdmin } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { isImageUrl } = require('../utils/gangs');
const {
  isV2,
  componentsJson,
  cleanComponents,
  readContainer,
  applyContainer,
  applyEmbed,
  findAttachment,
  parseColor,
} = require('../utils/messages');
const { logAudit } = require('../utils/audit');

const ephemeral = { flags: MessageFlags.Ephemeral };
const fail = (interaction, text) => interaction.reply({ embeds: [errorEmbed(text)], ...ephemeral });

async function submit(interaction, channelId, messageId) {
  if (!isAdmin(interaction.member)) return fail(interaction, 'Apenas administradores podem editar mensagens do bot.');

  const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
  const message = channel?.messages ? await channel.messages.fetch(messageId).catch(() => null) : null;
  if (!message) return fail(interaction, 'Nao encontrei mais essa mensagem. Ela foi apagada?');

  const f = (id) => interaction.fields.getTextInputValue(id).trim();
  const title = f('titulo');
  const description = f('descricao');
  const footer = f('rodape');
  const imageInput = f('imagem');

  const color = parseColor(f('cor'));
  if (color === false) return fail(interaction, 'Cor invalida. Use hexadecimal, como `#5865F2`.');
  if (imageInput && !isImageUrl(imageInput)) {
    return fail(interaction, 'A imagem precisa ser um **link direto** (termina em .png, .jpg, .jpeg, .gif ou .webp).');
  }

  const v2 = isV2(message);
  const currentContainer = v2 ? readContainer(componentsJson(message)) : null;
  const currentImage = v2 ? currentContainer?.image : (message.embeds[0]?.image?.url ?? '');
  // anexo, ou link longo demais para o campo do modal: campo vazio = manter
  const imageIsAttachment = Boolean(
    currentImage && (findAttachment(currentImage, message) || currentImage.length > 500),
  );

  // undefined = manter; '' = remover; texto = trocar
  let image;
  if (imageInput === '') image = imageIsAttachment ? undefined : '';
  else if (imageInput !== currentImage) image = imageInput;

  try {
    if (v2) {
      if (!currentContainer) return fail(interaction, 'Nao consegui ler essa mensagem para edicao.');
      if (!title && !description) return fail(interaction, 'Informe pelo menos o titulo ou o texto.');
      const edited = applyContainer(componentsJson(message), { title, description, color, image, footer });
      await message.edit({
        components: cleanComponents(edited, message),
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] },
      });
    } else {
      const embed = message.embeds[0];
      if (!embed) return fail(interaction, 'Essa mensagem nao tem mais embed para editar.');
      const rebuilt = applyEmbed(embed, { title, description, color, image, footer }, message);
      await message.edit({
        embeds: [rebuilt, ...message.embeds.slice(1)],
        allowedMentions: { parse: [] },
      });
    }
  } catch (err) {
    console.error('[edit_embed]', err);
    return fail(
      interaction,
      `O Discord recusou a edicao: ${err.rawError?.message ?? err.message}\n` +
        'Confira se a imagem e um link valido e se a mensagem nao ficou vazia.',
    );
  }

  await logAudit(interaction, 'mensagem_editada', {
    target: message.id,
    details: { canal: message.channelId, tipo: v2 ? 'components_v2' : 'embed' },
  });

  logAudit({
    guildId: interaction.guild.id,
    channelId: channelId,
    messageId: messageId,
    userId: interaction.user.id,
    changes: { title, description, color, image, footer },
  });

  return interaction.reply({
    embeds: [successEmbed(`Mensagem atualizada: [ver mensagem](${message.url})`)],
    ...ephemeral,
  });
}

module.exports = {
  prefix: 'editembed',

  async handle(interaction) {
    const [, action, channelId, messageId] = interaction.customId.split(':');
    if (action === 'modal' && interaction.isModalSubmit()) return submit(interaction, channelId, messageId);
    return undefined;
  },
};
