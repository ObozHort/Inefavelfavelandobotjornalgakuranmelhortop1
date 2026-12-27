const { Events } = require('discord.js');
const pollService = require('../utils/scheduledPollService');

function register(client) {
  client.once(Events.ClientReady, () => {
    pollService.recoverInterrupted();
    const run = () => pollService.tick(client).catch((error) =>
      console.error('[scheduled-polls] agendador:', error),
    );
    run();
    const timer = setInterval(run, 30_000);
    timer.unref?.();
  });
}

module.exports = { register };
