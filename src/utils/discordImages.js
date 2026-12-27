const { loadImage } = require('@napi-rs/canvas');

const DISCORD_IMAGE_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function stableDiscordAttachmentUrl(imageUrl) {
  const url = new URL(imageUrl);
  if (DISCORD_IMAGE_HOSTS.has(url.hostname) && url.pathname.startsWith('/attachments/')) {
    url.search = '';
    url.hash = '';
  }
  return url.toString();
}

async function loadDiscordImage(imageUrl) {
  const url = new URL(imageUrl);
  if (url.protocol !== 'https:' || !DISCORD_IMAGE_HOSTS.has(url.hostname)) {
    throw new Error('URL de imagem fora dos domínios de mídia do Discord.');
  }

  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Falha ao carregar imagem do Discord: HTTP ${response.status}.`);
  if (!response.headers.get('content-type')?.startsWith('image/')) {
    throw new Error('A URL de imagem do Discord não retornou um arquivo de imagem.');
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('A imagem do Discord excede o limite de tamanho.');
  return loadImage(bytes);
}

module.exports = { loadDiscordImage, stableDiscordAttachmentUrl };
