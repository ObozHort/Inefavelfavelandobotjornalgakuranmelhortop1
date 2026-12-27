const {
  ActionRowBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { isAdmin } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { parseEmoji, emojiToText } = require('../utils/emoji');
const {
  isV2,
  componentsJson,
  cleanComponents,
  forEachButton,
  findButton,
} = require('../utils/messages');
const { logAudit } = require('../utils/audit');

const ephemeral = { flags: MessageFlags.Ephemeral };
const fail = (interaction, text) => interaction.reply({ embeds: [errorEmbed(text)], ...ephemeral });

// numero do estilo -> nome mostrado ao usuario
const STYLE_NAMES = {
  [ButtonStyle.Primary]: 'azul',
  [ButtonStyle.Secondary]: 'cinza',
  [ButtonStyle.Success]: 'verde',
  [ButtonStyle.Danger]: 'vermelho',
};

// o que o usuario pode digitar -> estilo
const STYLE_BY_NAME = {
  azul: ButtonStyle.Primary,
  primary: ButtonStyle.Primary,
  cinza: ButtonStyle.Secondary,
  secondary: ButtonStyle.Secondary,
  verde: ButtonStyle.Success,
  success: ButtonStyle.Success,
  vermelho: ButtonStyle.Danger,
  danger: ButtonStyle.Danger,
};

const normalize = (s) =>
  String(s)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

function buttonModal(channelId, messageId, index, button) {
  const isLink = button.style === ButtonStyle.Link;

  const input = ({ id, label, value, placeholder, maxLength, required }) => {
    const t = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setRequired(required)
      .setMaxLength(maxLength);
    if (placeholder) t.setPlaceholder(placeholder);
    if (value) t.setValue(String(value).slice(0, maxLength));
    return new ActionRowBuilder().addComponents(t);
  };

  const rows = [
    input({ id: 'label', label: 'Texto do botao', value: button.label, maxLength: 80, required: true }),
    input({
      id: 'emoji',
      label: 'Emoji (vazio = sem emoji)',
      value: emojiToText(button.emoji),
      placeholder: '✅ ou <:nome:123456789012345678>',
      maxLength: 64,
      required: false,
    }),
  ];
  rows.push(
    isLink
      ? input({ id: 'url', label: 'Link do botao', value: button.url, placeholder: 'https://...', maxLength: 512, required: true })
      : input({
          id: 'estilo',
          label: 'Cor do botao',
          value: STYLE_NAMES[button.style],
          placeholder: 'azul, verde, cinza ou vermelho',
          maxLength: 20,
          required: true,
        }),
  );

  return new ModalBuilder()
    .setCustomId(`editbtn:modal:${channelId}:${messageId}:${index}`)
    .setTitle('Editar botao')
    .addComponents(...rows);
}

async function fetchMessage(interaction, channelId, messageId) {
  const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
  return channel?.messages ? channel.messages.fetch(messageId).catch(() => null) : null;
}

// Menu: o admin escolheu um botao -> abre o modal com os valores atuais.
async function pick(interaction, channelId) {
  if (!isAdmin(interaction.member)) return fail(interaction, 'Apenas administradores podem editar botoes.');

  const [messageId, indexText] = interaction.values[0].split(':');
  const index = Number(indexText);
  const message = await fetchMessage(interaction, channelId, messageId);
  if (!message) return fail(interaction, 'Nao encontrei mais essa mensagem. Rode o comando de novo.');

  const button = findButton(componentsJson(message), index);
  if (!button) return fail(interaction, 'Esse botao nao existe mais. Rode o comando de novo.');

  return interaction.showModal(buttonModal(channelId, messageId, index, button));
}

// Modal enviado -> aplica a mudanca na mensagem.
async function submit(interaction, channelId, messageId, index) {
  if (!isAdmin(interaction.member)) return fail(interaction, 'Apenas administradores podem editar botoes.');

  const message = await fetchMessage(interaction, channelId, messageId);
  if (!message) return fail(interaction, 'Nao encontrei mais essa mensagem. Ela foi apagada?');

  const json = componentsJson(message);
  const target = findButton(json, index);
  if (!target) return fail(interaction, 'Esse botao nao existe mais.');
  const isLink = target.style === ButtonStyle.Link;

  const f = (id) => interaction.fields.getTextInputValue(id).trim();
  const label = f('label');
  if (!label) return fail(interaction, 'O texto do botao nao pode ficar vazio.');

  const emojiInput = f('emoji');
  const emoji = emojiInput ? parseEmoji(emojiInput) : null;
  if (emojiInput && !emoji) {
    return fail(interaction, 'Emoji invalido. Use um emoji normal (✅) ou um emoji do servidor.');
  }

  let style;
  let url;
  if (isLink) {
    url = f('url');
    try {
      if (!['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('protocolo');
    } catch {
      return fail(interaction, 'Link invalido. Use um endereco completo, como `https://discord.gg/abc`.');
    }
  } else {
    style = STYLE_BY_NAME[normalize(f('estilo'))];
    if (style === undefined) return fail(interaction, 'Cor invalida. Use: azul, verde, cinza ou vermelho.');
  }

  forEachButton(json, (button, i) => {
    if (i !== index) return;
    button.label = label;
    if (emoji) button.emoji = emoji;
    else delete button.emoji;
    if (isLink) button.url = url;
    else button.style = style;
  });

  try {
    await message.edit({
      components: cleanComponents(json, message),
      ...(isV2(message) ? { flags: MessageFlags.IsComponentsV2 } : {}),
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    console.error('[edit_botoes]', err);
    return fail(interaction, `O Discord recusou a edicao: ${err.rawError?.message ?? err.message}`);
  }

  await logAudit(interaction, 'botao_editado', {
    target: message.id,
    details: { canal: message.channelId, indice: index },
  });

  return interaction.reply({
    embeds: [successEmbed(`Botao atualizado: [ver mensagem](${message.url})`)],
    ...ephemeral,
  });
}

module.exports = {
  prefix: 'editbtn',
  STYLE_NAMES,

  async handle(interaction) {
    const [, action, channelId, messageId, index] = interaction.customId.split(':');
    if (action === 'pick' && interaction.isStringSelectMenu()) return pick(interaction, channelId);
    if (action === 'modal' && interaction.isModalSubmit()) {
      return submit(interaction, channelId, messageId, Number(index));
    }
    return undefined;
  },
};
