const { Events } = require('discord.js');
const { tick } = require('../utils/eloDouble');
const forcedChallenges = require('../utils/forcedChallengeService');

function register(client) {
  client.once(Events.ClientReady, () => {
    const run = () => {
      tick(client).catch((error) => console.error('[evento Elo] erro no agendador:', error));
      forcedChallenges.tick(client).catch((error) => console.error('[forced] erro ao verificar prazos:', error));
    };
    run();
    const timer = setInterval(run, 30_000);
    timer.unref();
  });
}

module.exports = { register };
