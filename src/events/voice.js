const { Events, GatewayIntentBits } = require('discord.js');
const audioService = require('../utils/audioService');
const voiceService = require('../utils/voiceService');

module.exports = {
  register(client) {
    client.options.intents = client.options.intents.add(GatewayIntentBits.GuildVoiceStates);
    client.on(Events.VoiceStateUpdate, (previousState, nextState) => {
      if (
        nextState.id !== client.user?.id ||
        !nextState.channelId ||
        previousState.channelId === nextState.channelId ||
        !audioService.autoPlayEnabled(nextState.guild.id) ||
        audioService.isAutoPlaySuppressed(nextState.guild.id)
      ) return;

      const channel = nextState.channel;
      if (!channel) return;
      voiceService.join(nextState.guild, channel).catch((error) => {
        console.error(`[audio] reprodução automática falhou ao entrar em ${channel.id}:`, error);
      });
    });
  },
};
