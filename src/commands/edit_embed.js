const {
  ActionRowBuilder,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { isAdmin } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const {
  resolveMessage,
  isV2,
  componentsJson,
  readContainer,
  findAttachment,
  colorToHex,
} = require('../utils/messages');

const clip = (value, max) => String(value ?? '').slice(0, max);

function editModal(message, current) {
  const isContainer = current.kind === 'container';
  const limits = {
    title: 256,
    description: isContainer ? 2000 : 4000,
    footer: isContainer ? 200 : 2048,
  };

  const input = ({ id, label, style = TextInputStyle.Short, value, placeholder, maxLength }) => {
    const t = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(style)
      .setRequired(false)
      .setMaxLength(maxLength);
    if (placeholder) t.setPlaceholder(placeholder);
    if (value) t.setValue(clip(value, maxLength));
    return new ActionRowBuilder().addComponents(t);
  };

  return new ModalBuilder()
    .setCustomId(`editembed:modal:${message.channelId}:${message.id}`)
    .setTitle('Editar mensagem do bot')
    .addComponents(
      input({ id: 'titulo', label: 'Titulo', value: current.title, maxLength: limits.title }),
      input({
        id: 'descricao',
        label: 'Texto (descricao)',
        style: TextInputStyle.Paragraph,
        value: current.description,
        maxLength: limits.description,
      }),
      input({
        id: 'cor',
        label: 'Cor em hexadecimal (vazio = manter)',
        value: colorToHex(current.color),
        placeholder: '#5865F2',
        maxLength: 7,
      }),
      input({
        id: 'imagem',
        label: 'URL da imagem (link direto)',
        value: current.image,
        placeholder: current.imageIsAttachment
          ? 'Vazio = manter a imagem atual, ou cole um novo link'
          : 'Vazio = sem imagem',
        maxLength: 500,
      }),
      input({ id: 'rodape', label: 'Rodape', value: current.footer, maxLength: limits.footer }),
    );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('edit_embed')
    .setDescription('Edita uma mensagem ja enviada pelo bot (titulo, texto, cor, imagem e rodape)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((o) =>
      o
        .setName('mensagem')
        .setDescription('ID ou link da mensagem (botao direito > Copiar link da mensagem)')
        .setRequired(true),
    )
    .addChannelOption((o) =>
      o
        .setName('canal')
        .setDescription('Canal da mensagem, se voce informou so o ID (vazio = canal atual)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false),
    ),

  async execute(interaction) {
    const fail = (text) =>
      interaction.reply({ embeds: [errorEmbed(text)], flags: MessageFlags.Ephemeral });

    if (!isAdmin(interaction.member)) return fail('Apenas administradores podem editar mensagens do bot.');

    const found = await resolveMessage(
      interaction,
      interaction.options.getString('mensagem'),
      interaction.options.getChannel('canal'),
    );
    if (found.error) return fail(found.error);
    const { message } = found;

    let current;
    if (isV2(message)) {
      const c = readContainer(componentsJson(message));
      if (!c) return fail('Nao consegui ler essa mensagem para edicao.');
      current = { kind: 'container', ...c };
    } else if (message.embeds[0]) {
      const e = message.embeds[0];
      current = {
        kind: 'embed',
        color: e.color ?? null,
        title: e.title ?? '',
        description: e.description ?? '',
        image: e.image?.url ?? '',
        footer: e.footer?.text ?? '',
      };
    } else {
      return fail('Essa mensagem do bot nao tem embed nem painel para editar.');
    }

    // imagem anexada (ex.: leaderboard) ou link maior que o campo do modal (500):
    // o campo comeca vazio e vazio = manter (evita salvar um link cortado)
    if (current.image && (findAttachment(current.image, message) || current.image.length > 500)) {
      current.image = '';
      current.imageIsAttachment = true;
    }

    return interaction.showModal(editModal(message, current));
  },
};
