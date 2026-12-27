// Reaction role: reagir na mensagem configurada com /reaction_role da o cargo;
// tirar a reacao remove o cargo.
const { Events } = require('discord.js');
const db = require('../db');
const { emojiKey } = require('../utils/emoji');

async function handleReaction(client, reaction, user, add) {
  if (user.bot) return;
  try {
    // so precisamos do ID da mensagem, do emoji e do usuario (funciona mesmo sem cache)
    const guildId = reaction.message.guildId;
    if (!guildId) return;
    const entry = db.peekGuild(guildId)?.reactionRoles?.[reaction.message.id];
    if (!entry || entry.mode === 'button') return;
    if (emojiKey(reaction.emoji) !== entry.emojiKey) return;

    const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
    const member = await guild.members.fetch(user.id);
    if (add) await member.roles.add(entry.roleId, 'Reaction role');
    else await member.roles.remove(entry.roleId, 'Reaction role');
  } catch (err) {
    console.error('[reaction-role]', err);
  }
}

function register(client) {
  client.on(Events.MessageReactionAdd, (reaction, user) => handleReaction(client, reaction, user, true));
  client.on(Events.MessageReactionRemove, (reaction, user) => handleReaction(client, reaction, user, false));
}

module.exports = { register, handleReaction };
