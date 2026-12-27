const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const voiceApi = require('@discordjs/voice');
const db = require('../db');

const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const suppressedAutoPlayGuilds = new Set();
const AUDIO_DIRECTORY = path.join(
  process.env.BOT_DATA_DIR || path.join(__dirname, '..', '..', 'data'),
  'audio',
);

function getAudioPath(guildId) {
  const safeGuildId = Buffer.from(String(guildId)).toString('hex');
  return path.join(AUDIO_DIRECTORY, `${safeGuildId}.mp3`);
}

function getSettings(guildId) {
  const settings = db.getGuild(guildId).settings;
  settings.audio ??= { fileName: null, autoPlay: false };
  return settings.audio;
}

async function hasAudio(guildId) {
  try {
    const stat = await fs.stat(getAudioPath(guildId));
    return stat.isFile() && stat.size > 0;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function isMp3(buffer) {
  return buffer.length >= 3 && (
    buffer.subarray(0, 3).toString('ascii') === 'ID3' ||
    (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)
  );
}

async function saveUpload(guildId, attachment) {
  if (!attachment?.name || path.extname(attachment.name).toLowerCase() !== '.mp3') {
    throw new Error('Envie um arquivo com extensão `.mp3`.');
  }
  if (Number(attachment.size) > MAX_AUDIO_BYTES) {
    throw new Error('O MP3 precisa ter no máximo 20 MB.');
  }
  if (!/^https:\/\//i.test(String(attachment.url ?? ''))) {
    throw new Error('Não consegui validar o arquivo enviado pelo Discord.');
  }

  const response = await fetch(attachment.url);
  if (!response.ok) throw new Error(`Não consegui baixar o MP3 enviado (HTTP ${response.status}).`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > MAX_AUDIO_BYTES) {
    throw new Error('O MP3 está vazio ou ultrapassa o limite de 20 MB.');
  }
  if (!isMp3(buffer)) throw new Error('O arquivo enviado não parece ser um MP3 válido.');

  await fs.mkdir(AUDIO_DIRECTORY, { recursive: true, mode: 0o700 });
  const destination = getAudioPath(guildId);
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, buffer, { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, destination);
  } catch (error) {
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }

  const settings = getSettings(guildId);
  settings.fileName = path.basename(attachment.name);
  settings.updatedAt = Date.now();
  db.save();
  return settings;
}

function autoPlayEnabled(guildId) {
  return getSettings(guildId).autoPlay === true;
}

function setAutoPlay(guildId, enabled) {
  const settings = getSettings(guildId);
  settings.autoPlay = Boolean(enabled);
  db.save();
  return settings.autoPlay;
}

function suppressAutoPlay(guildId) {
  suppressedAutoPlayGuilds.add(guildId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    suppressedAutoPlayGuilds.delete(guildId);
  };
}

function isAutoPlaySuppressed(guildId) {
  return suppressedAutoPlayGuilds.has(guildId);
}

function createAudioService(api = voiceApi) {
  const { AudioPlayerStatus, createAudioPlayer, createAudioResource, entersState } = api;
  const players = new Map();
  const pendingAutoPlays = new Map();

  async function play(guildId, connection) {
    if (!(await hasAudio(guildId))) {
      throw new Error('Envie um MP3 pelo comando `/audio` antes de iniciar a reprodução.');
    }
    if (!connection?.subscribe) throw new Error('O bot não está conectado a um canal de voz.');

    let player = players.get(guildId);
    if (!player) {
      player = createAudioPlayer();
      player.on('error', (error) => {
        console.error(`[audio] falha na reprodução em ${guildId}:`, error);
      });
      players.set(guildId, player);
    } else if (player.state.status !== AudioPlayerStatus.Idle) {
      player.stop(true);
    }

    const resource = createAudioResource(getAudioPath(guildId), {
      metadata: { guildId },
    });
    connection.subscribe(player);
    player.audioChannelId = connection.joinConfig?.channelId ?? null;
    player.play(resource);
    try {
      await entersState(player, AudioPlayerStatus.Playing, 10_000);
    } catch (error) {
      player.stop(true);
      throw new Error(`Não consegui iniciar a reprodução do MP3: ${error.message}`);
    }
    return player;
  }

  function stop(guildId) {
    const player = players.get(guildId);
    if (!player || player.state.status === AudioPlayerStatus.Idle) return false;
    player.stop(true);
    return true;
  }

  async function playOnJoin(guildId, connection) {
    if (!autoPlayEnabled(guildId) || isAutoPlaySuppressed(guildId)) return false;
    const player = players.get(guildId);
    if (
      player &&
      player.state.status !== AudioPlayerStatus.Idle &&
      player.audioChannelId === (connection.joinConfig?.channelId ?? null)
    ) return true;
    const pending = pendingAutoPlays.get(guildId);
    if (pending) return pending;

    const start = play(guildId, connection)
      .then(() => true)
      .finally(() => {
        if (pendingAutoPlays.get(guildId) === start) pendingAutoPlays.delete(guildId);
      });
    pendingAutoPlays.set(guildId, start);
    return start;
  }

  return { play, stop, playOnJoin };
}

const playback = createAudioService();

async function deleteAudio(guildId) {
  const destination = getAudioPath(guildId);
  await fs.unlink(destination).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  const settings = getSettings(guildId);
  settings.fileName = null;
  settings.autoPlay = false;
  settings.updatedAt = Date.now();
  db.save();
}

module.exports = {
  MAX_AUDIO_BYTES,
  getAudioPath,
  getSettings,
  hasAudio,
  saveUpload,
  autoPlayEnabled,
  setAutoPlay,
  suppressAutoPlay,
  isAutoPlaySuppressed,
  deleteAudio,
  ...playback,
  createAudioService,
};
