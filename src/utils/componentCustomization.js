const { ButtonBuilder } = require('discord.js');

const CUSTOM_EMOJI_PATTERN = /^<a?:[A-Za-z0-9_]{2,32}:\d{17,20}>$/;
const UNICODE_EMOJI_PATTERN = /\p{Extended_Pictographic}/u;

function isValidComponentEmoji(value) {
  const emoji = String(value ?? '').trim();
  if (!emoji || emoji.length > 100) return false;
  if (CUSTOM_EMOJI_PATTERN.test(emoji)) return true;
  if (!UNICODE_EMOJI_PATTERN.test(emoji)
    && !/\p{Regional_Indicator}{2}/u.test(emoji)
    && !/[#*0-9]\uFE0F?\u20E3/u.test(emoji)) return false;
  try {
    new ButtonBuilder().setEmoji(emoji);
    return true;
  } catch {
    return false;
  }
}

function isValidHexColor(value) {
  return /^#[0-9a-fA-F]{6}$/.test(String(value ?? '').trim());
}

function parseHexColor(value) {
  if (!isValidHexColor(value)) throw new TypeError('A cor deve estar no formato hexadecimal #RRGGBB.');
  return Number.parseInt(String(value).trim().slice(1), 16);
}

function isValidHttpsUrl(value) {
  try {
    const url = new URL(String(value ?? '').trim());
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch {
    return false;
  }
}

module.exports = {
  isValidComponentEmoji,
  isValidHexColor,
  parseHexColor,
  isValidHttpsUrl,
};
