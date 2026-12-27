// Ranks e regras de calculo do Elo (funcoes puras, sem banco e sem Discord).
//
// Cada MODO tem a sua tabela de ranks. Cada rank tem:
//   min   Elo minimo para estar nele
//   gain  Elo que o jogador GANHA numa vitoria
//   loss  Elo que o jogador PERDE numa derrota
// O ganho e a perda dependem so do rank em que o proprio jogador esta (nunca do adversario
// nem do placar). Ao mudar de rank, passam a valer os valores do rank novo.
// O Elo nunca fica abaixo do piso (padrao 0).
//
// Os valores abaixo sao os PADROES. A administracao altera qualquer rank no Discord com
// /elo tabela editar (fica salvo por servidor) e volta ao padrao com /elo tabela resetar.
// Os prazos das partidas continuam em /elo config.

// ---------- tabelas padrao ----------

// familia -> emoji
const EMOJI = {
  bronze: '🥉',
  prata: '🥈',
  ouro: '🥇',
  platina: '💠',
  diamante: '💎',
  mestre: '🔱',
  grao: '👑',
  conqueror: '⚔️',
  champion: '🏆',
  overlord: '🌌',
  apex: '🔝',
  emperor: '🐉',
  legend: '🌟',
  transcendente: '✨',
};

// monta a tabela: ranks = [id, nome, familia, min]; gains = { familia: [ganho, perda] }
function build(ranks, gains) {
  return ranks.map(([id, name, family, min]) => {
    const g = gains[family];
    if (!g) throw new Error(`Sem ganho/perda para a familia ${family}`);
    return { id, name, emoji: EMOJI[family], family, min, gain: g[0], loss: g[1] };
  });
}

// Bronze I..Ouro III sao iguais em todos os modos
const LOW = [
  ['bronze-1', 'Bronze I', 'bronze', 0],
  ['bronze-2', 'Bronze II', 'bronze', 10_000],
  ['bronze-3', 'Bronze III', 'bronze', 25_000],
  ['prata-1', 'Prata I', 'prata', 50_000],
  ['prata-2', 'Prata II', 'prata', 75_000],
  ['prata-3', 'Prata III', 'prata', 100_000],
  ['ouro-1', 'Ouro I', 'ouro', 150_000],
  ['ouro-2', 'Ouro II', 'ouro', 200_000],
  ['ouro-3', 'Ouro III', 'ouro', 250_000],
];

const SOLO = build(
  [
    ...LOW,
    ['platina-1', 'Platina I', 'platina', 300_000],
    ['platina-2', 'Platina II', 'platina', 400_000],
    ['platina-3', 'Platina III', 'platina', 500_000],
    ['diamante-1', 'Diamante I', 'diamante', 600_000],
    ['diamante-2', 'Diamante II', 'diamante', 750_000],
    ['diamante-3', 'Diamante III', 'diamante', 900_000],
    ['mestre', 'Mestre', 'mestre', 1_050_000],
    ['grao-mestre', 'Grão-Mestre', 'grao', 1_300_000],
    ['conqueror', 'Conqueror', 'conqueror', 1_600_000],
    ['champion', 'Champion', 'champion', 2_000_000],
  ],
  {
    bronze: [1_000, 500],
    prata: [2_000, 1_000],
    ouro: [3_500, 1_750],
    platina: [5_000, 2_500],
    diamante: [7_500, 3_750],
    mestre: [10_000, 6_000],
    grao: [15_000, 9_000],
    conqueror: [15_000, 9_000], // PROVISORIO: o cliente nao informou ganho/perda do Conqueror no 1v1
    champion: [40_000, 30_000],
  },
);

// 2v2: as faixas foram propostas por nos (o cliente so mandou ganho/perda); confirmar com ele
const DUO = build(
  [
    ['bronze-1', 'Bronze I', 'bronze', 0],
    ['bronze-2', 'Bronze II', 'bronze', 7_500],
    ['bronze-3', 'Bronze III', 'bronze', 20_000],
    ['prata-1', 'Prata I', 'prata', 40_000],
    ['prata-2', 'Prata II', 'prata', 60_000],
    ['prata-3', 'Prata III', 'prata', 80_000],
    ['ouro-1', 'Ouro I', 'ouro', 115_000],
    ['ouro-2', 'Ouro II', 'ouro', 150_000],
    ['ouro-3', 'Ouro III', 'ouro', 190_000],
    ['platina-1', 'Platina I', 'platina', 230_000],
    ['platina-2', 'Platina II', 'platina', 300_000],
    ['platina-3', 'Platina III', 'platina', 375_000],
    ['diamante-1', 'Diamante I', 'diamante', 450_000],
    ['diamante-2', 'Diamante II', 'diamante', 550_000],
    ['diamante-3', 'Diamante III', 'diamante', 650_000],
    ['mestre', 'Mestre', 'mestre', 750_000],
    ['grao-mestre', 'Grão-Mestre', 'grao', 950_000],
    ['overlord', 'Overlord', 'overlord', 1_200_000],
    ['apex', 'Apex', 'apex', 1_500_000],
  ],
  {
    bronze: [750, 375],
    prata: [1_500, 750],
    ouro: [2_500, 1_250],
    platina: [3_500, 1_750],
    diamante: [5_000, 2_500],
    mestre: [7_500, 4_500],
    grao: [10_000, 6_000],
    overlord: [20_000, 14_000],
    apex: [35_000, 25_000],
  },
);

// faixas de Platina ate Grao-Mestre da guilda (Glad)
const MID = [
  ['platina-1', 'Platina I', 'platina', 300_000],
  ['platina-2', 'Platina II', 'platina', 350_000],
  ['platina-3', 'Platina III', 'platina', 400_000],
  ['diamante-1', 'Diamante I', 'diamante', 450_000],
  ['diamante-2', 'Diamante II', 'diamante', 500_000],
  ['diamante-3', 'Diamante III', 'diamante', 550_000],
  ['mestre', 'Mestre', 'mestre', 600_000],
  ['grao-mestre', 'Grão-Mestre', 'grao', 700_000],
];

// Glad (Elo da guilda)
const GUILD = build(
  [
    ...LOW,
    ...MID,
    ['conqueror-1', 'Conqueror ⭐', 'conqueror', 850_000],
    ['conqueror-2', 'Conqueror ⭐⭐', 'conqueror', 950_000],
    ['conqueror-3', 'Conqueror ⭐⭐⭐', 'conqueror', 1_050_000],
    ['conqueror-4', 'Conqueror ⭐⭐⭐⭐', 'conqueror', 1_150_000],
    ['transcendente-1', 'Transcendente ⭐', 'transcendente', 1_300_000],
    ['transcendente-2', 'Transcendente ⭐⭐', 'transcendente', 1_450_000],
    ['transcendente-3', 'Transcendente ⭐⭐⭐', 'transcendente', 1_600_000],
    ['emperor-1', 'Emperor ⭐', 'emperor', 2_000_000],
    ['emperor-2', 'Emperor ⭐⭐', 'emperor', 2_400_000],
    ['champion', 'Champion', 'champion', 2_800_000],
  ],
  {
    bronze: [5_000, 2_500],
    prata: [8_000, 4_000],
    ouro: [12_000, 6_000],
    platina: [16_000, 8_000],
    diamante: [22_000, 11_000],
    mestre: [30_000, 20_000],
    grao: [40_000, 28_000],
    conqueror: [50_000, 35_000],
    transcendente: [60_000, 42_000],
    emperor: [75_000, 55_000],
    champion: [90_000, 70_000],
  },
);

// modos: o 1v1 ja esta em uso; os outros entram nas proximas etapas
const MODES = {
  solo: { label: '1v1', emoji: '🥊', size: 1, table: SOLO },
  duo: { label: '2v2', emoji: '🤝', size: 2, table: DUO },
  guild: { label: 'Glad', emoji: '🏴', size: null, table: GUILD },
};
const MODE_IDS = Object.keys(MODES);
// modos de Elo individual (o da guilda e da gangue, nas proximas etapas)
const PLAYER_MODES = ['solo', 'duo'];
const TEAM_MODES = ['duo'];

// Glad: gangue contra gangue, marcada pelos representantes (sem fila). O Elo e da guilda (tabela `guild`).
const WARS = {
  glad: { label: 'Glad', emoji: '⚔️', size: null },
};
const WAR_MODES = Object.keys(WARS);
// modos de partida (a Glad nao tem fila: so o 1v1 e o 2v2 passam pelo pareamento)
const MATCH_MODES = ['solo', ...TEAM_MODES, ...WAR_MODES];
const QUEUE_MODES = ['solo', ...TEAM_MODES];
const isWar = (mode) => WAR_MODES.includes(mode);
// rotulo/emoji/tamanho de qualquer modo de partida
const modeInfo = (mode) => MODES[mode] ?? WARS[mode] ?? MODES.solo;
// chave da tabela de ranks de um modo de partida (as guerras usam a tabela da guilda)
const tableKey = (mode) => (isWar(mode) ? 'guild' : mode);

const DEFAULT_TABLES = Object.fromEntries(MODE_IDS.map((m) => [m, MODES[m].table]));

// ---------- valores gerais (por servidor, editaveis com /elo config) ----------

const ELO_DEFAULTS = {
  elo_inicial: 0,
  piso: 0,
  streak_bonus: 100,
  streak_bonus_ativo: 1,
  streak_bonus_inicio: 2,
  // reducao de Elo aplicada ao final de cada temporada
  reducao_ativa: 1, // 1 = aplica no fim da temporada, 0 = desligada
  reducao_pct: 10, // % do Elo (de cada jogador e guilda) que sai no fim da temporada
  aviso_dias: 3, // quantos dias antes do fim da temporada avisar os jogadores
  temporada_meses: 1, // meses entre as reducoes e a troca de temporada
  // prazos das partidas, em minutos
  prazo_resposta: 8, // os dois confirmarem presenca depois do pareamento
  prazo_reporte: 8, // o outro reportar o placar depois que um reportou
  prazo_clipe: 15, // enviar o clipe quando os placares divergem
  prazo_partida: 60, // tempo maximo da luta ate alguem reportar
  prazo_glad: 1440, // Glad: tempo maximo (min) entre aceitar e alguem reportar (ha horario marcado)
};

const ELO_LABELS = {
  elo_inicial: 'Elo inicial de quem cria o perfil',
  piso: 'Elo mínimo (ninguém fica abaixo disso)',
  streak_bonus: 'Elo extra por vitória consecutiva após a primeira',
  streak_bonus_ativo: 'Bônus de streak ativo (1 = sim, 0 = não)',
  streak_bonus_inicio: 'Quantidade mínima de vitórias seguidas para começar o bônus',
  reducao_ativa: 'Redução de Elo ligada (1 = sim, 0 = não)',
  reducao_pct: 'Redução de Elo: % que sai no fim da temporada (0 a 100)',
  aviso_dias: 'Avisar os jogadores quantos dias antes do fim da temporada (0 a 15)',
  prazo_resposta: 'Prazo (min) para os dois confirmarem presença na partida',
  prazo_reporte: 'Prazo (min) para o outro reportar o placar depois do primeiro',
  prazo_clipe: 'Prazo (min) para enviar o clipe quando os placares divergem',
  prazo_partida: 'Tempo máximo (min) da luta até alguém reportar',
  prazo_glad: 'Glad: tempo máximo (min) entre aceitar e alguém reportar o placar',
};

const MAX_ELO_VALUE = 10_000_000;

// ---------- tabela com ajustes do servidor ----------

// overrides: [{ rankId, min, gain, loss }] (campos nulos mantem o padrao)
function applyOverrides(base, overrides = []) {
  const by = new Map(overrides.map((o) => [o.rankId, o]));
  return base.map((r) => {
    const o = by.get(r.id);
    if (!o) return r;
    return {
      ...r,
      min: o.min ?? r.min,
      gain: o.gain ?? r.gain,
      loss: o.loss ?? r.loss,
    };
  });
}

// confere uma tabela: primeiro rank em 0 e faixas sempre crescentes. Devolve texto do erro ou null.
function validateTable(table) {
  if (table[0].min !== 0) return `${table[0].name} precisa começar em 0.`;
  for (let i = 1; i < table.length; i += 1) {
    if (table[i].min <= table[i - 1].min) {
      return `${table[i].name} (${table[i].min}) precisa começar acima de ${table[i - 1].name} (${table[i - 1].min}).`;
    }
  }
  return null;
}

// acha um rank por id ou nome ("bronze 2", "Grão-Mestre", "conqueror 3"...)
const norm = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/⭐/g, '*')
    .toLowerCase()
    .replace(/[^a-z0-9*]+/g, '');
function findRank(table, query) {
  const q = norm(query);
  if (!q) return null;
  const roman = { i: '1', ii: '2', iii: '3', iv: '4' };
  const alt = q.replace(/(i{1,3}|iv)$/, (m) => roman[m]);
  const stars = q.replace(/\*+$/, (m) => String(m.length));
  return (
    table.find((r) => norm(r.id) === q || norm(r.name) === q) ??
    table.find((r) => norm(r.id) === alt || norm(r.id) === stars || norm(r.name.replace(/ ⭐+$/u, '')) + (r.name.match(/⭐/g)?.length ?? '') === stars) ??
    null
  );
}

// ---------- consultas (todas recebem a tabela do modo) ----------

// indice do rank de um Elo (0 = menor)
function rankIndex(table, elo) {
  let idx = 0;
  for (let i = 0; i < table.length; i += 1) if (elo >= table[i].min) idx = i;
  return idx;
}
const rankOf = (table, elo) => table[rankIndex(table, elo)];
const nextRank = (table, elo) => table[rankIndex(table, elo) + 1] ?? null;

// faixa "0 - 9.999" / "2.000.000+"
const fmt = (n) => Number(n).toLocaleString('pt-BR');
function rankRange(table, i) {
  const next = table[i + 1];
  return next ? `${fmt(table[i].min)} - ${fmt(next.min - 1)}` : `${fmt(table[i].min)}+`;
}

// barra de progresso ate o proximo rank (12 quadrados)
function progressBar(table, elo, size = 12) {
  const next = nextRank(table, elo);
  if (!next) return '■'.repeat(size);
  const cur = rankOf(table, elo);
  const filled = Math.max(0, Math.min(size, Math.floor(((elo - cur.min) / (next.min - cur.min)) * size)));
  return '■'.repeat(filled) + '□'.repeat(size - filled);
}

// Quanto cada lado ganha/perde, pelo rank de CADA um. Nunca depende do adversario nem do placar.
function calcElo(table, winnerElo, loserElo, floor = 0) {
  const w = rankOf(table, winnerElo);
  const l = rankOf(table, loserElo);
  const loserAfter = Math.max(floor, loserElo - l.loss);
  return {
    winnerDelta: w.gain,
    winnerAfter: winnerElo + w.gain,
    winnerRankId: w.id,
    loserDelta: loserAfter - loserElo,
    loserAfter,
    loserRankId: l.id,
  };
}

// "+1.000" / "−500" / "±0"
function fmtDelta(n) {
  if (n > 0) return `+${fmt(n)}`;
  if (n < 0) return `−${fmt(Math.abs(n))}`;
  return '±0';
}

module.exports = {
  MODES,
  MODE_IDS,
  PLAYER_MODES,
  TEAM_MODES,
  WARS,
  WAR_MODES,
  QUEUE_MODES,
  MATCH_MODES,
  isWar,
  modeInfo,
  tableKey,
  DEFAULT_TABLES,
  ELO_DEFAULTS,
  ELO_LABELS,
  MAX_ELO_VALUE,
  applyOverrides,
  validateTable,
  findRank,
  rankIndex,
  rankOf,
  nextRank,
  rankRange,
  progressBar,
  calcElo,
  fmtDelta,
  fmt,
};
