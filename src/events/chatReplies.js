const { Events } = require('discord.js');
const db = require('../db');
const { selectReply } = require('../utils/chatReplies');

function reactionIdentifier(value) {
  const customEmoji = value.match(/^<a?:([a-zA-Z0-9_]+):(\d+)>$/);
  return customEmoji ? `${customEmoji[1]}:${customEmoji[2]}` : value;
}

module.exports = {
  name: Events.MessageCreate,
  async execute(message) {
    if (!message.guild || message.author.bot || !message.client.user) return;
    if (!message.mentions.users.has(message.client.user.id)) return;

    const config = db.peekGuild(message.guild.id)?.settings?.chatReplies;
    if (!config) return;
    const entry = selectReply(config);
    if (!entry) return;

    try {
      await message.react(reactionIdentifier(entry.emoji));
    } catch (error) {
      console.error(`[msg-chat] falha ao reagir à mensagem ${message.id} no servidor ${message.guild.id}:`, error);
    }

    const content = entry.mediaUrl ? `${entry.text}\n${entry.mediaUrl}` : entry.text;
    try {
      await message.channel.send({
        content,
        ...(entry.stickerId ? { stickers: [entry.stickerId] } : {}),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error(`[msg-chat] falha ao responder à mensagem ${message.id} no servidor ${message.guild.id}:`, error);
    }
  },
};

module.exports.reactionIdentifier = reactionIdentifier;
