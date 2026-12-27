const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { loadDiscordImage } = require('./discordImages');

const WIDTH = 1100;

function roundedRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function fitText(ctx, value, maxWidth) {
  let text = String(value ?? '');
  if (ctx.measureText(text).width <= maxWidth) return text;
  while (text.length && ctx.measureText(`${text}…`).width > maxWidth) text = text.slice(0, -1);
  return `${text}…`;
}

function wrapText(ctx, value, maxWidth, maxLines) {
  const words = String(value || '[sem conteúdo de texto]')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else {
      line = candidate;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  const hasMore = lines.length === maxLines && words.join(' ').length > lines.join(' ').length;
  if (hasMore && lines.length) lines[lines.length - 1] = fitText(ctx, `${lines[lines.length - 1]}…`, maxWidth);
  return lines;
}

async function optionalDiscordImage(url) {
  if (!url) return null;
  try {
    return await loadDiscordImage(url);
  } catch (error) {
    console.warn('[moderation] imagem do log de mensagem indisponível:', error.message);
    return null;
  }
}

async function renderDeletedMessageImage({
  author,
  content,
  channelName,
  deleter,
  createdTimestamp,
  attachmentUrl,
  attachmentImage,
}) {
  let preview = null;
  try {
    preview = attachmentImage
      ? await loadImage(attachmentImage)
      : await optionalDiscordImage(attachmentUrl);
  } catch (error) {
    console.warn('[moderation] prévia da imagem anexada indisponível:', error.message);
  }
  const avatarUrl = author?.displayAvatarURL?.({ extension: 'png', size: 128 });
  const avatar = await optionalDiscordImage(avatarUrl);
  const height = preview ? 570 : 430;
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext('2d');

  const background = ctx.createLinearGradient(0, 0, WIDTH, height);
  background.addColorStop(0, '#232638');
  background.addColorStop(1, '#11131d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, WIDTH, height);

  ctx.fillStyle = '#ed4245';
  ctx.fillRect(0, 0, WIDTH, 8);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('MENSAGEM EXCLUÍDA', 48, 62);

  const avatarX = 48;
  const avatarY = 92;
  const avatarSize = 76;
  ctx.save();
  ctx.beginPath();
  ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
  ctx.clip();
  if (avatar) {
    ctx.drawImage(avatar, avatarX, avatarY, avatarSize, avatarSize);
  } else {
    ctx.fillStyle = '#5865f2';
    ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize);
  }
  ctx.restore();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 25px sans-serif';
  ctx.fillText(fitText(ctx, author?.tag || author?.username || 'Usuário desconhecido', 850), 146, 124);
  ctx.fillStyle = '#aeb4c8';
  ctx.font = '18px sans-serif';
  ctx.fillText(`ID: ${author?.id || 'indisponível'}`, 146, 155);

  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  roundedRect(ctx, 48, 192, WIDTH - 96, 142, 16);
  ctx.fill();
  ctx.fillStyle = '#b7bdd3';
  ctx.font = '16px sans-serif';
  ctx.fillText('CONTEÚDO', 70, 222);
  ctx.fillStyle = '#ffffff';
  ctx.font = '22px sans-serif';
  wrapText(ctx, String(content || '').slice(0, 700), WIDTH - 140, 4)
    .forEach((line, index) => ctx.fillText(line, 70, 258 + index * 27));

  if (preview) {
    const maxWidth = WIDTH - 96;
    const maxHeight = 150;
    const scale = Math.min(maxWidth / preview.width, maxHeight / preview.height);
    const imageWidth = preview.width * scale;
    const imageHeight = preview.height * scale;
    const imageX = (WIDTH - imageWidth) / 2;
    const imageY = 350 + (maxHeight - imageHeight) / 2;
    ctx.save();
    roundedRect(ctx, 48, 342, WIDTH - 96, 166, 12);
    ctx.clip();
    ctx.drawImage(preview, imageX, imageY, imageWidth, imageHeight);
    ctx.restore();
  }

  const footerY = preview ? 536 : 378;
  const deletedAt = new Date(createdTimestamp || Date.now()).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  });
  ctx.fillStyle = '#aeb4c8';
  ctx.font = '17px sans-serif';
  ctx.fillText(fitText(ctx, `Canal: #${channelName || 'desconhecido'}`, 500), 50, footerY);
  ctx.fillText(fitText(ctx, `Excluída por: ${deleter?.tag || deleter?.username || 'não identificado'}`, 500), 565, footerY);
  ctx.fillStyle = '#777f98';
  ctx.font = '15px sans-serif';
  ctx.fillText(`Data da mensagem: ${deletedAt}`, 50, footerY + 28);

  return canvas.toBuffer('image/png');
}

module.exports = { renderDeletedMessageImage };
