// Armazenamento simples em arquivo JSON (data/db.json).
// Bom para comecar sem instalar nada. Se o bot crescer muito, da para trocar
// por SQLite ou MongoDB mantendo as mesmas funcoes abaixo.
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.BOT_DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

let state = { guilds: {}, botSettings: {} };

function load() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    if (fs.existsSync(DB_FILE)) {
      const loaded = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (!loaded || typeof loaded !== 'object' || !loaded.guilds || typeof loaded.guilds !== 'object' || Array.isArray(loaded.guilds)) {
        throw new Error('Estrutura de db.json inválida');
      }
      state = loaded;
    }
    if (!state.botSettings || typeof state.botSettings !== 'object' || Array.isArray(state.botSettings)) {
      state.botSettings = {};
    }
  } catch (err) {
    console.error('[db] erro ao carregar db.json; dados preservados e inicializacao interrompida:', err);
    throw err;
  }
}

let saveTimer = null;
function save() {
  // agrupa varias gravacoes seguidas em uma so
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = DB_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600, flag: 'w' });
      const fd = fs.openSync(tmp, 'r+');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fs.renameSync(tmp, DB_FILE);
      fs.chmodSync(DB_FILE, 0o600);
    } catch (err) {
      console.error('[db] erro ao salvar:', err);
    }
  }, 200);
}

function getGuild(guildId) {
  if (!state.guilds[guildId]) {
    state.guilds[guildId] = {
      settings: { channels: {}, roles: {} },
      points: {},
      tickets: {},
      gangs: {},
      reactionRoles: {},
    };
  }
  const g = state.guilds[guildId];
  g.settings ??= { channels: {}, roles: {} };
  g.settings.channels ??= {};
  g.settings.roles ??= {};
  g.points ??= {};
  g.tickets ??= {};
  g.gangs ??= {};
  g.reactionRoles ??= {};
  return g;
}

// Le o servidor SEM criar registro (usado em eventos frequentes, como reacoes).
function peekGuild(guildId) {
  return state.guilds[guildId];
}

function getBotSettings() {
  if (!state.botSettings || typeof state.botSettings !== 'object' || Array.isArray(state.botSettings)) {
    state.botSettings = {};
  }
  return state.botSettings;
}

const guildIds = () => Object.keys(state.guilds);

load();

module.exports = { getGuild, peekGuild, getBotSettings, save, guildIds };
