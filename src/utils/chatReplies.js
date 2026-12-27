const db = require('../db');

const MAX_REPLIES = 50;

function getSettings(guildId) {
  const guild = db.getGuild(guildId);
  guild.settings.chatReplies ??= { enabled: false, messages: [] };
  if (!Array.isArray(guild.settings.chatReplies.messages)) {
    guild.settings.chatReplies.messages = [];
  }
  guild.settings.chatReplies.enabled = Boolean(guild.settings.chatReplies.enabled);
  return guild.settings.chatReplies;
}

function selectReply(settings, random = Math.random) {
  const available = settings.messages.filter((entry) => entry.enabled !== false);
  if (!settings.enabled || !available.length) return null;
  return available[Math.floor(random() * available.length)];
}

module.exports = { MAX_REPLIES, getSettings, selectReply };
