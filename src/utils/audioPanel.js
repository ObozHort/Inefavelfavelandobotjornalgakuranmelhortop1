const { ButtonStyle } = require('discord.js');
const audioService = require('./audioService');
const { btn, panel } = require('./ui');

async function buildAudioPanel(guildId, ownerId, notice = null) {
  const settings = audioService.getSettings(guildId);
  const hasAudio = await audioService.hasAudio(guildId);
  const autoPlay = audioService.autoPlayEnabled(guildId);
  const description = notice || (hasAudio
    ? `Áudio salvo: **${settings.fileName || 'MP3 selecionado'}**. Este painel é privado e só você pode controlá-lo.`
    : 'Anexe um arquivo MP3 ao comando para salvar o áudio deste servidor. O arquivo fica privado em data/audio.');

  return panel({
    title: 'Painel de áudio',
    description,
    blocks: [
      `**Reprodução automática ao entrar em call:** ${autoPlay ? 'ativada' : 'desativada'}`,
      'O áudio e a opção automática são independentes para cada servidor. O arquivo precisa ser MP3 e ter até 20 MB.',
    ],
    buttons: [
      btn({
        id: `audio:play:${ownerId}`,
        label: 'Tocar agora',
        emoji: '▶️',
        style: ButtonStyle.Success,
        disabled: !hasAudio,
      }),
      btn({
        id: `audio:autoplay:${ownerId}`,
        label: autoPlay ? 'Desativar automático' : 'Ativar automático',
        emoji: autoPlay ? '🔕' : '🔔',
        style: autoPlay ? ButtonStyle.Secondary : ButtonStyle.Primary,
        disabled: !hasAudio,
      }),
      btn({
        id: `audio:stop:${ownerId}`,
        label: 'Parar áudio',
        emoji: '⏹️',
        disabled: !hasAudio,
      }),
      btn({
        id: `audio:delete:${ownerId}`,
        label: 'Remover MP3',
        emoji: '🗑️',
        style: ButtonStyle.Danger,
        disabled: !hasAudio,
      }),
    ],
  });
}

module.exports = { buildAudioPanel };
