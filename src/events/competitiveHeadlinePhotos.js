const { Events } = require('discord.js');
const { submitCompetitivePhoto } = require('../utils/competitiveHeadlineService');

module.exports = {
  name: Events.MessageCreate,

  async execute(message) {
    if (message.guild || message.author.bot) return;
    const result = await submitCompetitivePhoto(message);
    if (!result) return;
    if (result.error) {
      return message.reply(result.error);
    }
    return message.reply(`✅ Sua manchete foi enviada para <#${result.channelId}> para os jornalistas.`);
  },
};
