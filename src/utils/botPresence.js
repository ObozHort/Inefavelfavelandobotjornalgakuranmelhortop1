const { ActivityType } = require('discord.js');
const db = require('../db');
const { sanitize } = require('./safeLog');

const TWITCH_ACTIVITY_URL = 'https://www.twitch.tv/';
const MESSAGE_COUNT = 5;
const DEFAULT_INTERVAL_SECONDS = 5;
const MIN_INTERVAL_SECONDS = 5;
const MAX_INTERVAL_SECONDS = 3600;
const DEFAULT_MESSAGES = Object.freeze([
  'Disponível para ajudar',
  'Use /help para ver os comandos',
  'Pronto para ajudar no servidor',
  'Precisa de ajuda? Use /help',
  'Atendimento do servidor',
]);

let presenceTimer = null;
let activeClient = null;

function isValidTwitchChannelUrl(value) {
  try {
    const url = new URL(String(value).trim());
    return ['twitch.tv', 'www.twitch.tv'].includes(url.hostname.toLowerCase())
      && url.protocol === 'https:'
      && /^\/[a-zA-Z0-9_]+\/?$/.test(url.pathname)
      && !url.search
      && !url.hash;
  } catch {
    return false;
  }
}

function getPresenceSettings() {
  const saved = db.getBotSettings().streamPresence || {};
  const messages = Array.isArray(saved.messages)
    && saved.messages.length === MESSAGE_COUNT
    && saved.messages.every((message) => typeof message === 'string' && message.trim())
    ? saved.messages.map((message) => message.trim().slice(0, 128))
    : [...DEFAULT_MESSAGES];
  const intervalSeconds = Number.isInteger(saved.intervalSeconds)
    && saved.intervalSeconds >= MIN_INTERVAL_SECONDS
    && saved.intervalSeconds <= MAX_INTERVAL_SECONDS
    ? saved.intervalSeconds
    : DEFAULT_INTERVAL_SECONDS;

  return {
    messages,
    intervalSeconds,
    streamUrl: typeof saved.streamUrl === 'string' && isValidTwitchChannelUrl(saved.streamUrl)
      ? saved.streamUrl.trim()
      : '',
  };
}

function botPresence(messageIndex = 0, settings = getPresenceSettings()) {
  const messages = Array.isArray(settings.messages) && settings.messages.length
    ? settings.messages
    : DEFAULT_MESSAGES;
  const index = ((messageIndex % messages.length) + messages.length) % messages.length;
  return {
    status: 'online',
    activities: [{
      name: messages[index],
      type: ActivityType.Streaming,
      url: settings.streamUrl || TWITCH_ACTIVITY_URL,
    }],
  };
}

function publishPresence(client, messageIndex) {
  if (!client?.user) return;
  try {
    const result = client.user.setPresence(botPresence(messageIndex));
    if (result && typeof result.catch === 'function') {
      result.catch((error) => {
        console.error(`[presence] ${sanitize(error?.stack || error?.message || error)}`);
      });
    }
  } catch (error) {
    console.error(`[presence] ${sanitize(error?.stack || error?.message || error)}`);
  }
}

function stopBotPresence() {
  if (presenceTimer) clearInterval(presenceTimer);
  presenceTimer = null;
  activeClient = null;
}

function startBotPresence(client) {
  stopBotPresence();
  activeClient = client;
  let messageIndex = 0;
  publishPresence(activeClient, messageIndex);

  const settings = getPresenceSettings();
  presenceTimer = setInterval(() => {
    const current = getPresenceSettings();
    messageIndex = (messageIndex + 1) % current.messages.length;
    publishPresence(activeClient, messageIndex);
  }, settings.intervalSeconds * 1000);
  presenceTimer.unref?.();
}

function updatePresenceSettings(settings, client = activeClient) {
  if (!Array.isArray(settings.messages)
    || settings.messages.length !== MESSAGE_COUNT
    || settings.messages.some((message) => typeof message !== 'string'
      || !message.trim()
      || message.trim().length > 128)) {
    throw new Error('Informe exatamente cinco mensagens, cada uma com até 128 caracteres.');
  }
  if (!Number.isInteger(settings.intervalSeconds)
    || settings.intervalSeconds < MIN_INTERVAL_SECONDS
    || settings.intervalSeconds > MAX_INTERVAL_SECONDS) {
    throw new Error(`O intervalo deve ficar entre ${MIN_INTERVAL_SECONDS} e ${MAX_INTERVAL_SECONDS} segundos.`);
  }
  if (settings.streamUrl && !isValidTwitchChannelUrl(settings.streamUrl)) {
    throw new Error('Use o link HTTPS de um canal Twitch, como https://www.twitch.tv/seucanal.');
  }

  const updated = {
    messages: settings.messages.map((message) => message.trim()),
    intervalSeconds: settings.intervalSeconds,
    streamUrl: settings.streamUrl?.trim() || '',
  };
  db.getBotSettings().streamPresence = updated;
  db.save();
  if (client) startBotPresence(client);
  return updated;
}

module.exports = {
  TWITCH_ACTIVITY_URL,
  MESSAGE_COUNT,
  MIN_INTERVAL_SECONDS,
  MAX_INTERVAL_SECONDS,
  DEFAULT_INTERVAL_SECONDS,
  DEFAULT_MESSAGES,
  isValidTwitchChannelUrl,
  getPresenceSettings,
  botPresence,
  startBotPresence,
  stopBotPresence,
  updatePresenceSettings,
};
