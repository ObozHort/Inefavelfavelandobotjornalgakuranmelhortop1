const { Events } = require('discord.js');
const leaderboard = require('../utils/leaderboardService');

function register(client) {
  client.once(Events.ClientReady, () => {
    const run = () => leaderboard.tick(client).catch((error) => console.error('[leaderboard] agendador:', error));
    run();
    const timer = setInterval(run, 60_000);
    timer.unref?.();
  });
}

module.exports = { register };
