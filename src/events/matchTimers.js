// Relogio das partidas: a cada 10 segundos confere prazos vencidos e forma novos pares da fila.
// Os prazos ficam no banco, entao sobrevivem a reinicios do bot.
const { Events } = require('discord.js');
const svc = require('../utils/matchService');
const season = require('../utils/seasonService');
const glad = require('../utils/gladService');

const EVERY_MS = 10_000;

function register(client) {
  let running = false;
  const run = async () => {
    if (running) return; // rodada anterior ainda nao terminou
    running = true;
    try {
      await svc.tick(client);
      await season.tick(client);
      await glad.tick(client);
    } catch (err) {
      console.error('[matchTimers]', err);
    } finally {
      running = false;
    }
  };

  client.once(Events.ClientReady, () => {
    run();
    const timer = setInterval(run, EVERY_MS);
    timer.unref?.();
  });
}

module.exports = { register };
