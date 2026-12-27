const {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  ActionRowBuilder,
} = require('discord.js');
const { isAdmin } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { panel, msg } = require('../utils/ui');
const { resolveMessage, componentsJson, forEachButton } = require('../utils/messages');
const { STYLE_NAMES } = require('../interactions/editbtn');

const clip = (value, max) => String(value ?? '').slice(0, max);

// Primeira linha de texto da mensagem, para identificar de qual painel e o botao.
function snippet(message) {
  let text = '';
  const walk = (nodes) => {
    for (const n of nodes ?? []) {
      if (!text && n.type === 10) text = n.content;
      if (n.components) walk(n.components);
    }
  };
  walk(componentsJson(message));
  if (!text) text = message.embeds[0]?.title ?? message.content ?? '';
  return clip(text.split('\n')[0].replace(/^#+\s*/, '').replace(/[*_`]/g, ''), 40);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('edit_botoes')
    .setDescription('Edita os botoes (texto, emoji e cor) das mensagens do bot em um canal')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption((o) =>
      o
        .setName('canal')
        .setDescription('Canal onde estao os botoes (vazio = canal atual)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false),
    )
    .addStringOption((o) =>
      o
        .setName('mensagem')
        .setDescription('ID ou link de uma mensagem especifica (vazio = todas as mensagens do bot no canal)')
        .setRequired(false),
    ),

  async execute(interaction) {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas administradores podem editar botoes.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channel = interaction.options.getChannel('canal') ?? interaction.channel;
    const ref = interaction.options.getString('mensagem');

    let messages;
    if (ref) {
      const found = await resolveMessage(interaction, ref, channel);
      if (found.error) return interaction.editReply({ embeds: [errorEmbed(found.error)] });
      messages = [found.message];
    } else {
      const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
      if (!recent) {
        return interaction.editReply({
          embeds: [errorEmbed(`Nao consegui ler as mensagens de ${channel}. Confira as permissoes do bot.`)],
        });
      }
      messages = [...recent.values()].filter((m) => m.author.id === interaction.client.user.id);
    }

    // um item de menu por botao
    const options = [];
    for (const message of messages) {
      const label = snippet(message);
      forEachButton(componentsJson(message), (button, index) => {
        const name = button.label || button.emoji?.name || 'Botao';
        options.push({
          label: clip(name, 100),
          description: clip(`${STYLE_NAMES[button.style] ?? 'link'} • ${label || 'mensagem'} • id ${message.id}`, 100),
          value: `${message.id}:${index}`,
        });
      });
    }

    if (options.length === 0) {
      return interaction.editReply({
        embeds: [errorEmbed(`Nenhum botao do bot encontrado em ${channel}.`)],
      });
    }

    const shown = options.slice(0, 25);
    const select = new StringSelectMenuBuilder()
      .setCustomId(`editbtn:pick:${channel.id}`)
      .setPlaceholder('Escolha o botao que quer editar')
      .addOptions(shown);

    const container = panel({
      title: '🔘 Editar botoes',
      description:
        `Botoes encontrados em ${channel}: **${options.length}**.\n` +
        (options.length > 25
          ? 'Mostrando os 25 mais recentes. Para os outros, informe o ID da mensagem no comando.\n'
          : '') +
        'Escolha um botao abaixo para mudar o texto, o emoji e a cor.',
      rows: [new ActionRowBuilder().addComponents(select)],
    });
    return interaction.editReply(msg(container));
  },
};
