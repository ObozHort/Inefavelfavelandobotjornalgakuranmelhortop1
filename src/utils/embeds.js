const { EmbedBuilder } = require('discord.js');
const { COLORS } = require('../config');

// Toda mensagem do bot sai em embed, entao tudo passa por aqui.
function baseEmbed({ title, description, color = COLORS.main } = {}) {
  const embed = new EmbedBuilder().setColor(color).setTimestamp();
  if (title) embed.setTitle(title);
  if (description) embed.setDescription(description);
  return embed;
}

const successEmbed = (description) =>
  baseEmbed({ description: `✅ ${description}`, color: COLORS.success });

const errorEmbed = (description) =>
  baseEmbed({ description: `❌ ${description}`, color: COLORS.error });

const warnEmbed = (description) =>
  baseEmbed({ description: `⚠️ ${description}`, color: COLORS.warning });

module.exports = { baseEmbed, successEmbed, errorEmbed, warnEmbed };
