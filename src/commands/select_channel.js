const {
  ActionRowBuilder,
  ChannelSelectMenuBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { CHANNEL_FUNCTIONS } = require('../config');
const db = require('../db');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { canUseConfiguredCommand } = require('../utils/permissions');
const gangService = require('../utils/gangService');
const headlineRequestService = require('../utils/headlineRequestService');
const { logAudit } = require('../utils/audit');
const { btn, msg, panel } = require('../utils/ui');

const PAGE_SIZE = 20;
const SEARCH_RESULT_LIMIT = 25;

function sortedChannelFunctions() {
  return Object.entries(CHANNEL_FUNCTIONS)
    .sort(([left], [right]) => left.localeCompare(right));
}

function normalizeSearch(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .trim();
}

function buildPanel(page = 0, selectedKey = null, guildId = null, searchQuery = '') {
  const allFunctions = sortedChannelFunctions();
  const query = normalizeSearch(searchQuery);
  const matchingFunctions = query
    ? allFunctions.filter(([key, definition]) =>
      normalizeSearch(`${key} ${definition.label}`).includes(query))
    : allFunctions;
  const functions = query ? matchingFunctions.slice(0, SEARCH_RESULT_LIMIT) : matchingFunctions;
  const pageSize = query ? SEARCH_RESULT_LIMIT : PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(functions.length / pageSize));
  const currentPage = Math.max(0, Math.min(pageCount - 1, Number(page) || 0));
  const pageFunctions = functions.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const select = new StringSelectMenuBuilder()
    .setCustomId(`select_channel:function:${currentPage}`)
    .setPlaceholder(query ? `Resultados: ${query}`.slice(0, 150) : 'Selecione a função do canal');
  if (pageFunctions.length) {
    select.addOptions(pageFunctions.map(([value, definition]) => ({
      label: definition.label.slice(0, 100),
      value,
      description: definition.type === 'category' ? 'Configurar uma categoria' : 'Configurar um canal de texto',
    })));
  } else {
    select.addOptions({
      label: 'Nenhuma função encontrada',
      value: '__no_results__',
      description: 'Pesquise outro nome ou trecho.',
    }).setDisabled(true);
  }
  const rows = [new ActionRowBuilder().addComponents(select)];
  const blocks = [];

  const definition = CHANNEL_FUNCTIONS[selectedKey];
  if (definition) {
    const currentChannelId = guildId
      ? db.getGuild(guildId).settings.channels[selectedKey]
      : null;
    blocks.push(
      `**Selecionada:** ${definition.label}\n` +
      `Atual: ${currentChannelId ? `<#${currentChannelId}>` : 'não configurado'}\n` +
      `Escolha ${definition.type === 'category' ? 'a categoria' : 'o canal de texto'} abaixo para salvar.`,
    );
  } else {
    blocks.push(query
      ? `Resultados da busca por **${searchQuery}**${matchingFunctions.length > SEARCH_RESULT_LIMIT ? ' (mostrando os primeiros 25; refine a busca para ver menos resultados)' : ''}. Selecione uma função e depois escolha o canal abaixo.`
      : 'Selecione uma função acima; depois escolha o canal ou categoria no seletor abaixo.');
  }

  rows.push(new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId(`select_channel:target:${definition ? selectedKey : 'none'}`)
      .setPlaceholder(definition
        ? (definition.type === 'category' ? 'Selecione uma categoria' : 'Selecione um canal de texto')
        : 'Selecione primeiro uma função acima')
      .addChannelTypes(...(definition
        ? [definition.type === 'category' ? ChannelType.GuildCategory : ChannelType.GuildText]
        : [ChannelType.GuildText, ChannelType.GuildCategory]))
      .setMinValues(1)
      .setMaxValues(1)
      .setDisabled(!definition),
  ));

  return panel({
    title: 'Configurar canais do bot',
    description: 'Escolha a função na lista, pesquise pelo nome ou use os botões para percorrer as opções.',
    blocks,
    rows,
    buttons: [
      btn({ id: `select_channel:page:${currentPage - 1}`, label: 'Anterior', emoji: '⬅️', disabled: currentPage === 0 }),
      btn({ id: `select_channel:page:${currentPage + 1}`, label: 'Próxima', emoji: '➡️', disabled: currentPage >= pageCount - 1 }),
      btn({ id: 'select_channel:search', label: 'Pesquisar função', emoji: '🔎' }),
    ],
    footer: query
      ? `${functions.length} resultado(s) · use Pesquisar função para alterar a busca`
      : `Página ${currentPage + 1}/${pageCount} · ${functions.length} funções`,
  });
}

function searchModal() {
  return new ModalBuilder()
    .setCustomId('select_channel:search')
    .setTitle('Pesquisar função de canal')
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('query')
        .setLabel('Digite o nome ou trecho da função')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(100),
    ));
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('select_channel')
    .setDescription('Abre um painel paginado para configurar canais e categorias do bot')
    .setDefaultMemberPermissions(null)
    .addStringOption((o) =>
      o
        .setName('funcao')
        .setDescription('Digite para pesquisar a funcao que sera ligada ao canal')
        .setRequired(false)
        .setAutocomplete(true),
    )
    .addChannelOption((o) =>
      o
        .setName('canal')
        .setDescription('Categoria para [CATEGORIA], canal de texto para [CANAL]')
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildCategory),
    ),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused().toLowerCase();
    const matching = Object.entries(CHANNEL_FUNCTIONS)
      .sort(([left], [right]) => left.localeCompare(right))
      .filter(([value, fn]) => `${value} ${fn.label}`.toLowerCase().includes(focused))
      .map(([value, fn]) => ({ name: fn.label.slice(0, 100), value }));
    const pinned = focused
      ? []
      : ['mensagem_publica', 'mensagem_anonima_logs']
        .map((key) => matching.find((choice) => choice.value === key))
        .filter(Boolean);
    const choices = [...pinned, ...matching.filter((choice) => !pinned.includes(choice))].slice(0, 25);
    return interaction.respond(choices);
  },

  async execute(interaction, panelSelection = null) {
    if (!canUseConfiguredCommand(interaction.member, 'command_select_channel')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas administradores ou cargos autorizados em `/select_cargo` podem configurar canais do bot.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const funcao = panelSelection?.funcao || interaction.options.getString('funcao');
    const canal = panelSelection?.canal || interaction.options.getChannel('canal');
    if (!funcao || !canal) {
      const selectedPage = funcao
        ? Math.floor(sortedChannelFunctions().findIndex(([value]) => value === funcao) / PAGE_SIZE)
        : 0;
      return interaction.reply(msg(buildPanel(selectedPage, funcao, interaction.guildId)));
    }
    const def = CHANNEL_FUNCTIONS[funcao];
    if (!def) {
      return interaction.reply({
        embeds: [errorEmbed('Essa função não existe. Abra o painel do `/select_channel` e escolha uma opção válida.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const wantsCategory = def.type === 'category';
    const isCategory = canal.type === ChannelType.GuildCategory;
    if (wantsCategory !== isCategory) {
      return interaction.reply({
        embeds: [
          errorEmbed(
            wantsCategory
              ? `A funcao **${def.label}** precisa de uma **categoria** (a pasta que agrupa canais), e voce escolheu um canal de texto.`
              : `A funcao **${def.label}** precisa de um **canal de texto**, e voce escolheu uma categoria.`,
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    const isGladRequestsChannel = funcao === 'glad_pedidos';
    const isManualHeadlineChannel = funcao === 'glad_manchete_avulsa';
    if (isGladRequestsChannel || isManualHeadlineChannel) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    }

    const g = db.getGuild(interaction.guildId);
    g.settings.channels[funcao] = canal.id;
    db.save();
    await logAudit(interaction, 'configuracao_canal', {
      target: canal.id,
      details: { funcao, canal: canal.name },
    });

    if (isGladRequestsChannel) {
      const { granted, failed } = await gangService.syncGladRequestChannelAccess(interaction.guild, canal);
      const description = granted.length
        ? `**${def.label}** agora e ${canal}. Acesso liberado imediatamente aos cargos personalizados de lider e vice de **${granted.length}** gangue(s)/divisao(oes).`
        : `**${def.label}** agora e ${canal}. Gangues aprovadas receberao acesso ao serem aprovadas.`;
      const embeds = [successEmbed(description)];
      if (failed.length) {
        embeds.push(
          errorEmbed(
            `O canal foi configurado, mas nao consegui liberar o acesso em ${failed.length} gangue(s)/divisao(oes). Confira se os cargos ainda existem e se o bot pode gerenciar as permissoes do canal.`,
          ),
        );
      }
      return interaction.editReply({ embeds });
    }

    if (isManualHeadlineChannel) {
      try {
        await headlineRequestService.syncRequestPanel(interaction.guild, canal);
      } catch (error) {
        console.error('[jornal] falha ao publicar painel de pedido avulso:', error);
        return interaction.editReply({
          embeds: [
            successEmbed(`**${def.label}** foi configurado como ${canal}.`),
            errorEmbed('Não consegui publicar o painel de pedido de manchete. Confira as permissões do bot nesse canal e tente selecionar o canal novamente.'),
          ],
        });
      }
      return interaction.editReply({
        embeds: [successEmbed(`**${def.label}** agora é ${canal}. O painel para pedir manchetes avulsas foi publicado/atualizado.`)],
        allowedMentions: { parse: [] },
      });
    }

    return interaction.reply({
      embeds: [successEmbed(`**${def.label}** agora e ${canal}.`)],
      flags: MessageFlags.Ephemeral,
    });
  },
  buildPanel,
  searchModal,
};
