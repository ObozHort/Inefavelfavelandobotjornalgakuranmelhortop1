const { btn, msg, panel } = require('./ui');

const SECTORS = [
  {
    name: 'Competitivo, Elo e partidas',
    commands: [
      '1v1', '2v2', 'duracao_temporada', 'elo', 'evento', 'fila_competitivo',
      'forced', 'hub', 'leaderboard', 'painel_glad', 'zerar_elo',
    ],
  },
  {
    name: 'Gangues e alianças',
    commands: ['gangue', 'gangues', 'painel_gangue', 'set', 'timeout_gangue'],
  },
  {
    name: 'Moderação e punições · staff',
    commands: ['automod', 'ban', 'ban_temp', 'crg', 'punish', 'warn'],
  },
  {
    name: 'Configuração e administração · staff',
    commands: [
      'alterar', 'banner_bot', 'cargo', 'cfg', 'edit', 'edit_botoes', 'edit_embed', 'foto_bot',
      'select', 'select_cargo', 'select_channel',
    ],
  },
  {
    name: 'Painéis, tickets e mensagens',
    commands: [
      'adicionar', 'embed', 'enviar', 'mensagem', 'painel', 'painel_hub', 'remover',
      'painel_ticket', 'painel_telagem', 'reaction_role', 'msg',
    ],
  },
  {
    name: 'Jornal e comunidade',
    commands: ['alianca', 'embed_jornal', 'jornalista', 'manchete', 'membros', 'visualizar'],
  },
  {
    name: 'Voz e utilitários',
    commands: ['audio', 'elevador', 'help', 'join', 'sorry'],
  },
];

const PAGE_CHARACTER_LIMIT = 4400;
const BLOCK_CHARACTER_LIMIT = 1600;
const PAGE_BLOCK_LIMIT = 3;
const shorten = (value, limit) => {
  const text = String(value || '').trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};

function commandData(command) {
  return typeof command?.data?.toJSON === 'function'
    ? command.data.toJSON()
    : command?.data || command;
}

function formatEntry(data, route, description, options) {
  const args = options.map((option) => (
    option.required ? `<${option.name}>` : `[${option.name}]`
  ));
  const usage = `/${[data.name, ...route].join(' ')}${args.length ? ` ${args.join(' ')}` : ''}`;
  const optionDetails = options.map((option) => {
    const requirement = option.required ? 'obrigatório' : 'opcional';
    const choices = option.choices?.length
      ? ` Valores: ${shorten(option.choices.map(({ name }) => name).join(', '), 250)}.`
      : '';
    return `\`${option.name}\` (${requirement}): ${shorten(option.description, 100)}${choices}`;
  });
  const details = optionDetails.length
    ? `\n-# Parâmetros:\n${optionDetails.map((detail) => `- ${detail}`).join('\n')}`
    : '';
  return [
    `**${usage}**`,
    shorten(description || data.description, 180),
    details,
  ].filter(Boolean).join('\n');
}

function commandEntries(data) {
  const options = data.options || [];
  const hasSubcommands = options.some((option) => option.type === 1 || option.type === 2);
  if (!hasSubcommands) {
    return [formatEntry(data, [], data.description, options)];
  }

  const entries = [];
  const visit = (nestedOptions, route) => {
    for (const option of nestedOptions) {
      if (option.type === 2) {
        visit(option.options || [], [...route, option.name]);
      } else if (option.type === 1) {
        entries.push(formatEntry(
          data,
          [...route, option.name],
          option.description,
          option.options || [],
        ));
      }
    }
  };
  visit(options, []);
  return entries;
}

function splitBlocks(entries) {
  const blocks = [];
  let current = '';
  const lines = entries.flatMap((entry, index) => [
    ...(index ? [''] : []),
    ...entry.split('\n'),
  ]);
  for (const line of lines) {
    if (line.length > BLOCK_CHARACTER_LIMIT) {
      throw new Error('Uma linha do /help excedeu o limite de texto do container.');
    }
    const next = current ? `${current}\n${line}` : line;
    if (current && next.length > BLOCK_CHARACTER_LIMIT) {
      blocks.push(current);
      current = line;
    } else {
      current = next;
    }
  }
  if (current) blocks.push(current);
  return blocks;
}

function buildHelpPages(commands) {
  const items = Array.from(commands || [])
    .map(commandData)
    .filter((data) => data?.name)
    .sort((left, right) => left.name.localeCompare(right.name));
  const sectorByCommand = new Map(
    SECTORS.flatMap((sector) => sector.commands.map((name) => [name, sector.name])),
  );
  const grouped = new Map();
  for (const data of items) {
    const sector = sectorByCommand.get(data.name) || 'Outros comandos';
    if (!grouped.has(sector)) grouped.set(sector, []);
    grouped.get(sector).push(...commandEntries(data));
  }

  const orderedSectors = [
    ...SECTORS.map(({ name }) => name),
    ...Array.from(grouped.keys()).filter((name) => !SECTORS.some((sector) => sector.name === name)),
  ];
  const pages = [];
  for (const sector of orderedSectors) {
    const entries = grouped.get(sector) || [];
    if (!entries.length) continue;

    let pageEntries = [];
    const savePage = () => {
      if (!pageEntries.length) return;
      pages.push({ sector, entries: pageEntries, blocks: splitBlocks(pageEntries) });
      pageEntries = [];
    };

    for (const entry of entries) {
      const candidate = [...pageEntries, entry];
      const candidateTextLength = candidate.join('\n\n').length;
      const candidateBlocks = splitBlocks(candidate);
      if (pageEntries.length && (
        candidateTextLength > PAGE_CHARACTER_LIMIT
        || !candidateBlocks
        || candidateBlocks.length > PAGE_BLOCK_LIMIT
      )) {
        savePage();
      }
      pageEntries.push(entry);
    }
    savePage();
  }
  return pages;
}

function helpPayload(commands, requestedPage = 0, { ephemeral = false } = {}) {
  const pages = buildHelpPages(commands);
  const pageIndex = Math.max(0, Math.min(pages.length - 1, Number(requestedPage) || 0));
  const currentPage = pages[pageIndex];
  if (!currentPage) {
    return msg(panel({
      title: 'Ajuda do bot',
      description: 'Não há comandos carregados para exibir.',
    }), { ephemeral });
  }

  return msg(panel({
    title: `Ajuda do bot · ${currentPage.sector}`,
    description: 'Comandos e opções. Itens entre `< >` são obrigatórios; entre `[ ]`, opcionais.',
    blocks: currentPage.blocks,
    footer: `Página ${pageIndex + 1}/${pages.length} · Alguns comandos exigem cargo ou permissão específica.`,
    buttons: [
      btn({
        id: `help:page:${pageIndex - 1}`,
        label: 'Anterior',
        disabled: pageIndex === 0,
      }),
      btn({
        id: `help:page:${pageIndex + 1}`,
        label: 'Próxima',
        disabled: pageIndex >= pages.length - 1,
      }),
    ],
  }), {
    ephemeral,
    allowedMentions: { parse: [] },
  });
}

module.exports = { buildHelpPages, helpPayload };
