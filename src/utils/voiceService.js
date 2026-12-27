const { PermissionFlagsBits } = require('discord.js');
const voiceApi = require('@discordjs/voice');
const { sanitize } = require('./safeLog');
const audioService = require('./audioService');

const JOIN_READY_TIMEOUT_MS = 20_000;

function createVoiceService(api = voiceApi, playback = audioService) {
  const {
    entersState,
    getVoiceConnection,
    joinVoiceChannel,
    VoiceConnectionStatus,
  } = api;

  function observeConnection(connection, guildId) {
    connection.on('stateChange', (oldState, newState) => {
      console.info(`[VOICE][state] servidor=${guildId}; ${oldState.status}->${newState.status}`);
    });
    connection.on('error', (error) => {
      console.error(`[VOICE][error] servidor=${guildId}; ${sanitize(error?.stack || error?.message || error)}`);
    });
  }

  async function join(guild, voiceChannel, { autoPlay = true, requireSpeak = false } = {}) {
    if (!guild?.id || !voiceChannel?.id || voiceChannel.guild?.id !== guild.id) {
      throw new Error('Entre em um canal de voz válido antes de usar este comando.');
    }
    if (typeof voiceChannel.isVoiceBased === 'function' && !voiceChannel.isVoiceBased()) {
      throw new Error('O canal escolhido não é um canal de voz.');
    }
    if (!guild.voiceAdapterCreator) {
      throw new Error('Não consegui acessar o adaptador de voz deste servidor.');
    }

    const botMember = guild.members?.me
      || (typeof guild.members?.fetchMe === 'function' ? await guild.members.fetchMe() : null);
    const permissions = botMember && voiceChannel.permissionsFor(botMember);
    if (
      !permissions
      || !permissions.has(PermissionFlagsBits.ViewChannel)
      || !permissions.has(PermissionFlagsBits.Connect)
    ) {
      throw new Error('Preciso das permissões Ver canal e Conectar nesse canal de voz.');
    }
    if (
      (requireSpeak || (autoPlay && playback.autoPlayEnabled?.(guild.id))) &&
      !permissions.has(PermissionFlagsBits.Speak)
    ) {
      throw new Error('Preciso da permissão Falar nesse canal de voz para reproduzir o MP3.');
    }

    let connection = getVoiceConnection(guild.id);
    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
      if (connection.joinConfig.channelId !== voiceChannel.id) {
        connection.destroy();
        connection = null;
      } else {
        await entersState(connection, VoiceConnectionStatus.Ready, JOIN_READY_TIMEOUT_MS);
        if (autoPlay) await playback.playOnJoin(guild.id, connection);
        return connection;
      }
    }

    const releaseAutoPlaySuppression = autoPlay
      ? null
      : playback.suppressAutoPlay?.(guild.id);
    try {
      connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: guild.id,
        adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: true,
        selfMute: false,
      });
      observeConnection(connection, guild.id);
      await entersState(connection, VoiceConnectionStatus.Ready, JOIN_READY_TIMEOUT_MS);
    } catch (error) {
      connection?.destroy();
      const reason = sanitize(error?.message || 'tempo limite ao conectar');
      throw new Error(`Não consegui estabelecer a conexão de voz: ${reason}`);
    } finally {
      releaseAutoPlaySuppression?.();
    }
    console.info(`[VOICE][ready] conectado; servidor=${guild.id}; canal=${voiceChannel.id}`);
    if (autoPlay) await playback.playOnJoin(guild.id, connection);
    return connection;
  }

  async function leave(guild) {
    if (!guild?.id) return false;
    const connection = getVoiceConnection(guild.id);
    if (!connection || connection.state.status === VoiceConnectionStatus.Destroyed) return false;
    playback.stop(guild.id);
    connection.destroy();
    console.info(`[VOICE][left] desconectado; servidor=${guild.id}`);
    return true;
  }

  return { join, leave };
}

module.exports = { ...createVoiceService(), createVoiceService };
