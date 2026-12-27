// Registra os slash commands no Discord. Rode com:  npm run deploy
// (sempre que criar ou alterar um comando)
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { REST, Routes } = require('discord.js');

const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !CLIENT_ID) {
  console.error('Preencha DISCORD_TOKEN e CLIENT_ID no arquivo .env');
  process.exit(1);
}

const commandsDir = path.join(__dirname, 'commands');
const body = fs
  .readdirSync(commandsDir)
  .filter((f) => f.endsWith('.js'))
  .map((f) => require(path.join(commandsDir, f)).data.toJSON());

const rest = new REST().setToken(DISCORD_TOKEN);

(async () => {
  const route = GUILD_ID
    ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID)
    : Routes.applicationCommands(CLIENT_ID);
  const result = await rest.put(route, { body });
  console.log(`${result.length} comandos registrados (${GUILD_ID ? 'servidor' : 'global'}).`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
