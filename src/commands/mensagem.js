const {
  ActionRowBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  SlashCommandBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
} = require('discord.js');
const db = require('../db');
const { isAdmin } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');

function getWelcomeSettings(guildId) {
  const guild = db.getGuild(guildId);
  guild.settings.welcome ??= {
    text: 'Boas-vindas, {user}! Você é o membro {count} de {server}.',
    color: '#5865F2',
    imageUrl: null,
    imagePosition: 'thumbnail',
    bannerUrl: null,
    avatarSize: 'small',
    avatarSizeVersion: 1,
  };
  const settings = guild.settings.welcome;
  settings.bannerUrl ??= null;
  if (settings.avatarSizeVersion !== 1) {
    settings.avatarSize = 'small';
    settings.avatarSizeVersion = 1;
  }
  if (!['small', 'large'].includes(settings.avatarSize)) settings.avatarSize = 'small';
  return settings;
}

function welcomeTextBlocks(text) {
  const characters = Array.from(String(text));
  const blocks = [];
  for (let index = 0; index < characters.length; index += 1800) {
    blocks.push(characters.slice(index, index + 1800).join(''));
  }
  return blocks.length ? blocks : [''];
}

const EMOJIS_PER_PAGE = 25;

function welcomePanel(guildId, guild, requestedEmojiPage = 0) {
  const settings = getWelcomeSettings(guildId);
  const position = settings.imagePosition === 'large' ? 'Imagem grande' : 'Miniatura';
  const emojis = [...(guild?.emojis?.cache?.values?.() ?? [])];
  const emojiPageCount = Math.max(1, Math.ceil(emojis.length / EMOJIS_PER_PAGE));
  const emojiPage = Math.max(0, Math.min(Number(requestedEmojiPage) || 0, emojiPageCount - 1));
  const emojiOptions = emojis
    .slice(emojiPage * EMOJIS_PER_PAGE, (emojiPage + 1) * EMOJIS_PER_PAGE)
    .map((emoji) => ({
      label: emoji.name.slice(0, 100),
      value: emoji.id,
      emoji: { id: emoji.id, name: emoji.name, animated: emoji.animated },
    }));
  if (!emojiOptions.length) {
    emojiOptions.push({ label: 'Nenhum emoji personalizado disponível', value: 'none', description: 'Adicione emojis ao servidor para usá-los aqui.', emoji: 'ℹ️' });
  }
  const rows = [];
  if (guild) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`welcome:emoji:${emojiPage}`)
        .setPlaceholder('Adicionar emoji personalizado do servidor')
        .addOptions(emojiOptions)
        .setDisabled(!emojis.length),
    ));
    rows.push(new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('welcome:channel')
        .setPlaceholder('Adicionar link clicável para um canal')
        .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
    ));
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('welcome:avatar_size')
        .setPlaceholder(`Tamanho do avatar: ${settings.avatarSize === 'small' ? 'pequeno' : 'grande'}`)
        .addOptions(
          { label: 'Avatar pequeno', value: 'small', description: 'Exibe o avatar como miniatura.' },
          { label: 'Avatar grande', value: 'large', description: 'Exibe o avatar em tamanho grande.' },
        ),
    ));
    if (emojiPageCount > 1) {
      rows.push(new ActionRowBuilder().addComponents(
        btn({
          id: `welcome:emoji_page:${emojiPage - 1}`,
          label: 'Emojis anteriores',
          emoji: '⬅️',
          disabled: emojiPage === 0,
        }),
        btn({
          id: `welcome:emoji_page:${emojiPage + 1}`,
          label: 'Mais emojis',
          emoji: '➡️',
          disabled: emojiPage >= emojiPageCount - 1,
        }),
      ));
    }
  }
  return panel({
    title: '⚙️ Mensagem de entrada',
    description:
      `**Cor:** \`${settings.color}\`\n` +
      `**Imagem:** ${settings.imageUrl ? `${position} configurada` : 'não configurada'}\n` +
      `**Banner abaixo do avatar:** ${settings.bannerUrl ? 'configurado' : 'não configurado'}\n` +
      `**Tamanho do avatar:** ${settings.avatarSize === 'small' ? 'pequeno' : 'grande'}\n` +
      (guild
        ? 'Use os menus para inserir emojis personalizados e menções clicáveis de canais no fim do texto. O painel do Discord permite mover esses códigos para qualquer lugar ao editar o texto.'
        : ''),
    blocks: welcomeTextBlocks(settings.text),
    color: Number.parseInt(settings.color.slice(1), 16),
    thumbnail: settings.imageUrl && settings.imagePosition !== 'large' ? settings.imageUrl : undefined,
    images: settings.imageUrl && settings.imagePosition === 'large' ? [settings.imageUrl] : [],
    rows,
    buttons: [
      btn({ id: 'welcome:edit', label: 'Editar texto e cor', emoji: '✏️', style: ButtonStyle.Primary }),
      btn({ id: 'welcome:image', label: 'Enviar imagem', emoji: '🖼️', style: ButtonStyle.Primary }),
      btn({ id: 'welcome:banner', label: 'Enviar banner', emoji: '🌄', style: ButtonStyle.Primary }),
      btn({ id: 'welcome:position', label: 'Alternar tamanho', emoji: '↔️' }),
      btn({ id: 'welcome:clear', label: 'Remover imagem', emoji: '🗑️', style: ButtonStyle.Danger }),
    ],
  });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('mensagem')
    .setDescription('Configura as mensagens do servidor')
    .addSubcommand((subcommand) =>
      subcommand.setName('entrada').setDescription('Abre o painel de configuração da mensagem de boas-vindas'),
    ),

  getWelcomeSettings,
  welcomePanel,
  welcomeTextBlocks,

  async execute(interaction) {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas administradores podem configurar a mensagem de entrada.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (interaction.options.getSubcommand() !== 'entrada') return undefined;
    getWelcomeSettings(interaction.guildId);
    db.save();
    return interaction.reply({
      ...msg(welcomePanel(interaction.guildId, interaction.guild), { ephemeral: true }),
    });
  },
};
