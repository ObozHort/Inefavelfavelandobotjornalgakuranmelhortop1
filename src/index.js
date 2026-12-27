require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  Client,
  Collection,
  Events,
  GatewayIntentBits,
  MessageFlags,
  Partials,
} = require('discord.js');
const { errorEmbed } = require('./utils/embeds');
const { logCommandUsage } = require('./utils/audit');
const { sanitize } = require('./utils/safeLog');
const { startBotPresence } = require('./utils/botPresence');

if (!process.env.DISCORD_TOKEN) {
  console.error('[startup] DISCORD_TOKEN não configurado. Copie .env.example para .env e configure o token.');
  process.exit(1);
}

const allowedGuildIds = new Set(
  String(process.env.ALLOWED_GUILD_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean),
);
const guildAllowed = (guildId) => !allowedGuildIds.size || allowedGuildIds.has(guildId);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers, // privilegiado: ative no Developer Portal
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent, // privilegiado: cadastro de jogadores dos eventos
    GatewayIntentBits.GuildMessageReactions, // reaction role
  ],
  // permite receber reacoes em mensagens antigas (fora do cache, ex.: apos reiniciar)
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

// ---- carrega comandos (src/commands/*.js) ----
client.commands = new Collection();
const commandsDir = path.join(__dirname, 'commands');
for (const file of fs.readdirSync(commandsDir).filter((f) => f.endsWith('.js'))) {
  const command = require(path.join(commandsDir, file));
  client.commands.set(command.data.name, command);
}

// ---- carrega handlers de botoes/modais/menus (src/interactions/*.js) ----
// O customId das interacoes segue o formato  prefixo:acao:argumento
client.componentHandlers = new Collection();
const interactionsDir = path.join(__dirname, 'interactions');
for (const file of fs.readdirSync(interactionsDir).filter((f) => f.endsWith('.js'))) {
  const handler = require(path.join(interactionsDir, file));
  client.componentHandlers.set(handler.prefix, handler.handle);
}

// ---- carrega eventos (src/events/*.js) ----
// Cada arquivo exporta register(client) ou { name, once?, execute } (ou uma lista assim).
const eventsDir = path.join(__dirname, 'events');
if (fs.existsSync(eventsDir)) {
  for (const file of fs.readdirSync(eventsDir).filter((f) => f.endsWith('.js'))) {
    const mod = require(path.join(eventsDir, file));
    if (typeof mod.register === 'function') {
      mod.register(client);
      continue;
    }
    for (const event of [].concat(mod)) {
      client[event.once ? 'once' : 'on'](event.name, (...args) =>
        event.execute(...args).catch((err) => logError('event', err, `nome=${event.name}`)),
      );
    }
  }
}

client.on(Events.GuildCreate, async (guild) => {
  if (!guildAllowed(guild.id)) {
    console.warn(`[startup] Servidor não autorizado removido: ${guild.id}`);
    await guild.leave().catch(() => {});
  }
});

client.once(Events.ClientReady, (c) => {
  if (allowedGuildIds.size) {
    for (const guild of c.guilds.cache.values()) {
      if (!guildAllowed(guild.id)) guild.leave().catch(() => {});
    }
  }
  console.log(`Bot online como ${c.user.tag}`);
  try {
    startBotPresence(c);
  } catch (error) {
    console.error(`[presence] ${sanitize(error?.stack || error?.message || error)}`);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.guildId && !guildAllowed(interaction.guildId)) {
      return interaction.reply({
        embeds: [errorEmbed('Este servidor não está autorizado a usar o bot.')],
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
    }

    if (interaction.isAutocomplete()) {
      const command = client.commands.get(interaction.commandName);
      if (command?.autocomplete) await command.autocomplete(interaction);
      return;
    }

    if (interaction.isChatInputCommand()) {
      if (!interaction.inGuild()) {
        return interaction.reply({
          embeds: [errorEmbed('Use este comando dentro de um servidor.')],
          flags: MessageFlags.Ephemeral,
        });
      }
      const command = client.commands.get(interaction.commandName);
      if (command) {
        logCommandUsage(interaction).catch((err) =>
          logError('command-log', err, `comando=${interaction.commandName}`),
        );
        await command.execute(interaction);
      }
      return;
    }

    if (interaction.isButton() || interaction.isModalSubmit() || interaction.isAnySelectMenu()) {
      const [prefix] = interaction.customId.split(':');
      const handle = client.componentHandlers.get(prefix);
      if (handle) await handle(interaction);
    }
  } catch (err) {
    logError('interaction', err, `comando=${interaction.commandName || interaction.customId || 'desconhecido'}`);
    const payload = {
      embeds: [errorEmbed('Ocorreu um erro ao executar essa acao. Tente novamente.')],
      flags: MessageFlags.Ephemeral,
    };
    try {
      if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
      else await interaction.reply(payload);
    } catch {
      /* interacao expirou */
    }
  }
});

process.on('unhandledRejection', (reason) => {
  console.error(`[process] rejeição não tratada: ${sanitize(reason?.stack || reason?.message || 'erro desconhecido')}`);
});
process.on('uncaughtException', (err) => {
  console.error(`[process] exceção não tratada: ${sanitize(err?.stack || err?.message || 'erro desconhecido')}`);
});

client.login(process.env.DISCORD_TOKEN).catch((err) => {
  logError('startup', err, `Falha ao conectar ao Discord; código=${err?.code || 'desconhecido'}`);
  process.exit(1);
});
