const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');

const DATA_DIR = process.env.BOT_DATA_DIR || path.join(__dirname, '..', '..', 'data');
const IMAGE_DIR = path.join(DATA_DIR, 'welcome-assets');
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const EXTENSIONS = {
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const VALID_KINDS = new Set(['image', 'banner']);

function assetPrefix(guildId, kind) {
  if (!VALID_KINDS.has(kind)) throw new Error('Tipo de imagem de boas-vindas inválido.');
  const guildHash = crypto.createHash('sha256').update(String(guildId)).digest('hex');
  return `welcome-${guildHash}-${kind}`;
}

function validateSourceUrl(imageUrl) {
  let url;
  try {
    url = new URL(imageUrl);
  } catch {
    throw new Error('O anexo de imagem possui uma URL inválida.');
  }
  if (url.protocol !== 'https:' || !IMAGE_HOSTS.has(url.hostname)) {
    throw new Error('A imagem precisa estar hospedada no CDN do Discord.');
  }
  return url;
}

async function downloadImage(imageUrl) {
  const response = await fetch(validateSourceUrl(imageUrl), {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Não consegui baixar a imagem de boas-vindas (HTTP ${response.status}).`);
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const extension = EXTENSIONS[contentType];
  if (!extension) throw new Error('Formato de imagem não suportado. Use PNG, JPG, GIF, WEBP ou AVIF.');

  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
    throw new Error('A imagem de boas-vindas deve ter no máximo 8 MB.');
  }

  const chunks = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Não consegui ler o arquivo de imagem enviado.');
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_IMAGE_BYTES) {
      await reader.cancel();
      throw new Error('A imagem de boas-vindas deve ter no máximo 8 MB.');
    }
    chunks.push(Buffer.from(value));
  }
  return { buffer: Buffer.concat(chunks, size), extension, contentType };
}

async function saveImage(guildId, kind, imageUrl) {
  const prefix = assetPrefix(guildId, kind);
  const { buffer, extension, contentType } = await downloadImage(imageUrl);
  await fs.mkdir(IMAGE_DIR, { recursive: true, mode: 0o700 });
  const name = `${prefix}.${extension}`;
  const destination = path.join(IMAGE_DIR, name);
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, buffer, { mode: 0o600, flag: 'wx' });
    await fs.rename(temporary, destination);
  } catch (error) {
    await fs.unlink(temporary).catch((cleanupError) => {
      if (cleanupError.code !== 'ENOENT') {
        console.error(`[entrada] não consegui limpar o arquivo temporário ${temporary}:`, cleanupError);
      }
    });
    throw error;
  }

  for (const oldExtension of Object.values(EXTENSIONS)) {
    if (oldExtension === extension) continue;
    await fs.unlink(path.join(IMAGE_DIR, `${prefix}.${oldExtension}`)).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  return { name, contentType };
}

function assetNameIsValid(guildId, kind, name) {
  const prefix = assetPrefix(guildId, kind);
  return typeof name === 'string' &&
    path.basename(name) === name &&
    Object.values(EXTENSIONS).some((extension) => name === `${prefix}.${extension}`);
}

async function readImage(guildId, kind, asset) {
  if (!assetNameIsValid(guildId, kind, asset?.name)) {
    throw new Error(`O arquivo salvo para a imagem ${kind} da mensagem de entrada é inválido.`);
  }
  const filePath = path.join(IMAGE_DIR, asset.name);
  const buffer = await fs.readFile(filePath);
  return { name: asset.name, contentType: asset.contentType, buffer };
}

async function removeImage(guildId, kind, asset) {
  if (!asset?.name) return;
  if (!assetNameIsValid(guildId, kind, asset.name)) {
    throw new Error(`O arquivo salvo para a imagem ${kind} da mensagem de entrada é inválido.`);
  }
  await fs.unlink(path.join(IMAGE_DIR, asset.name)).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

async function resolveImage(guildId, kind, asset, legacyUrl) {
  if (asset) return readImage(guildId, kind, asset);
  if (!legacyUrl) return null;
  const saved = await saveImage(guildId, kind, legacyUrl);
  return readImage(guildId, kind, saved);
}

module.exports = { saveImage, readImage, removeImage, resolveImage };
