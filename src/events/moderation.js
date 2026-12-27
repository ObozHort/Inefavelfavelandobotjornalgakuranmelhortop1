const { Events } = require('discord.js');
const moderationService = require('../utils/moderationService');

function register(client) {
  client.on(Events.MessageCreate, (message) => {
    moderationService.handleAutomodMessage(message).catch((error) =>
      console.error(`[automod] falha ao processar mensagem ${message.id}:`, error),
    );
  });

  client.on(Events.MessageDelete, (message) => {
    moderationService.logDeletedMessage(message).catch((error) =>
      console.error(`[moderation] falha ao registrar mensagem deletada ${message.id}:`, error),
    );
  });

  client.on(Events.MessageBulkDelete, (messages) => {
    for (const message of messages.values()) {
      moderationService.logDeletedMessage(message).catch((error) =>
        console.error(`[moderation] falha ao registrar mensagem deletada ${message.id}:`, error),
      );
    }
  });

  client.once(Events.ClientReady, () => {
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        await moderationService.expireDuePunishments(client);
      } catch (error) {
        console.error('[moderation] falha ao processar expirações:', error);
      } finally {
        running = false;
      }
    };
    void run();
    const timer = setInterval(run, 30_000);
    timer.unref?.();
  });
}

module.exports = { register };
