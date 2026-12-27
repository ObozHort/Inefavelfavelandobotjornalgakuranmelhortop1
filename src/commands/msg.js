const {
  ActionRowBuilder,
  MessageFlags,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
} = require('discord.js');
const { canUseConfiguredCommand } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { btn, msg, panel } = require('../utils/ui');
const { MAX_REPLIES, getSettings } = require('../utils/chatReplies');

const PAGE_SIZE = 25;

function buildPanel(guildId, selectedId = null, page = 0) {
  const settings = getSettings(guildId);
  const pageCount = Math.max(1, Math.ceil(settings.messages.length / PAGE_SIZE));
  const currentPage = Math.max(0, Math.min(pageCount - 1, Number(page) || 0));
  const pageMessages = settings.messages.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const selected = settings.messages.find((entry) => entry.id === selectedId);
  const rows = [];

  if (pageMessages.length) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`msg_chat:select:${currentPage}`)
        .setPlaceholder('Selecione uma resposta para editar, visualizar ou remover')
        .addOptions(pageMessages.map((entry, index) => ({
          label: `${currentPage * PAGE_SIZE + index + 1}. ${entry.text.replace(/\s+/g, ' ').slice(0, 85) || 'Resposta'}`,
          value: entry.id,
          default: entry.id === selectedId,
        }))),
    ));
  }
  if (pageCount > 1) {
    rows.push(new ActionRowBuilder().addComponents(
      btn({ id: `msg_chat:page:${currentPage - 1}`, label: 'Anterior', disabled: currentPage === 0 }),
      btn({ id: `msg_chat:page:${currentPage + 1}`, label: 'Próxima', disabled: currentPage >= pageCount - 1 }),
    ));
  }

  const actions = [
    btn({ id: 'msg_chat:add', label: 'Adicionar', disabled: settings.messages.length >= MAX_REPLIES }),
    btn({ id: `msg_chat:edit:${selectedId || 'none'}`, label: 'Editar', disabled: !selected }),
    btn({ id: `msg_chat:delete:${selectedId || 'none'}`, label: 'Remover', disabled: !selected }),
    btn({ id: `msg_chat:preview:${selectedId || 'none'}`, label: 'Prévia', disabled: !selected }),
    btn({ id: 'msg_chat:toggle', label: settings.enabled ? 'Desativar respostas' : 'Ativar respostas' }),
  ];

  const description = selected
    ? `**Resposta selecionada:** ${selected.text.replace(/\s+/g, ' ').slice(0, 240)}\n**Reação:** ${selected.emoji}\n**Mídia:** ${selected.stickerId ? 'figurinha do servidor' : selected.mediaUrl || 'nenhuma'}`
    : 'Adicione várias respostas para que o bot escolha uma aleatoriamente quando alguém o mencionar.';

  return msg(panel({
    title: 'Respostas ao mencionar o bot',
    description:
      `**Estado:** ${settings.enabled ? 'ativado' : 'desativado'} · **Respostas:** ${settings.messages.length}/${MAX_REPLIES}\n` +
      `${description}\n` +
      'Cada resposta pode incluir texto, um GIF/imagem por URL ou uma figurinha do servidor, e uma reação à mensagem original.',
    rows,
    buttons: actions,
    footer: `Página ${currentPage + 1}/${pageCount} · As respostas e o estado são separados por servidor.`,
  }), {
    ephemeral: true,
    allowedMentions: { parse: [] },
  });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('msg')
    .setDescription('Configura respostas do bot quando alguém o menciona')
    .setDefaultMemberPermissions(null)
    .addSubcommand((subcommand) =>
      subcommand.setName('chat').setDescription('Abre o painel de respostas aleatórias no chat'),
    ),

  buildPanel,

  async execute(interaction) {
    if (!canUseConfiguredCommand(interaction.member, 'command_msg_chat')) {
      return interaction.reply({
        embeds: [errorEmbed('Você não tem um cargo autorizado a configurar `/msg chat`.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (interaction.options.getSubcommand() !== 'chat') return undefined;
    return interaction.reply(buildPanel(interaction.guildId));
  },
};
