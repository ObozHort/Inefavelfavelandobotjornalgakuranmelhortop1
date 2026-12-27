// Funcoes de apoio do sistema de gangues: validacao dos campos do modal,
// consulta de convites e contagem de membros/bots.
const { Routes } = require('discord.js');

const INVITE_REGEX =
  /^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]{2,32})\/?(?:\?.*)?$/i;

// "https://discord.gg/abc123" -> "abc123" (ou null se nao for um convite)
function parseInviteCode(input) {
  const match = String(input).trim().match(INVITE_REGEX);
  return match ? match[1] : null;
}

// Aceita apenas link direto para imagem (o Discord so mostra assim).
function isImageUrl(input) {
  try {
    const url = new URL(String(input).trim());
    if (url.protocol !== 'https:' || url.username || url.password) return false;
    if (url.port && url.port !== '443') return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false;
    if (/^(?:10\.|127\.|169\.254\.|0\.)/.test(host) || /^192\.168\./.test(host) || /^172\.(?:1[6-9]|2\d|3[01])\./.test(host)) return false;
    if (host.includes(':') && (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe8'))) return false;
    return /\.(png|jpe?g|gif|webp)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

function isOptionalImageUrl(input) {
  const value = String(input ?? '').trim();
  return value === '' || isImageUrl(value);
}

// "1.500", "1,500", "25" -> numero. Retorna null se invalido.
function parseMemberCount(input) {
  const clean = String(input).trim().replace(/[.,\s]/g, '');
  if (!/^\d{1,7}$/.test(clean)) return null;
  const n = Number(clean);
  return n >= 1 ? n : null;
}

// Conta membros, humanos e bots de um servidor onde o bot esta.
async function guildCounts(guild) {
  await guild.members.fetch(); // precisa do intent "Server Members"
  const total = guild.members.cache.size;
  const bots = guild.members.cache.filter((m) => m.user.bot).size;
  return { total, bots, humans: total - bots };
}

// Consulta um convite. Vai direto na API porque o fetchInvite do discord.js
// nao pede a data de expiracao (necessaria para saber se e permanente).
async function inspectInvite(client, code) {
  let data;
  try {
    data = await client.rest.get(Routes.invite(code), {
      query: new URLSearchParams({ with_counts: 'true', with_expiration: 'true' }),
    });
  } catch (err) {
    if (err?.status === 404 || err?.code === 10006) return { state: 'invalid' };
    return { state: 'error', error: err };
  }

  if (!data.guild) return { state: 'invalid' }; // convite de grupo/DM, nao de servidor

  const info = {
    state: 'ok',
    guildId: data.guild.id,
    guildName: data.guild.name ?? 'Desconhecido',
    permanent: data.expires_at == null,
    expiresAt: data.expires_at ? new Date(data.expires_at) : null,
    approxMembers: data.approximate_member_count ?? null,
    approxOnline: data.approximate_presence_count ?? null,
    exact: null,
  };

  // Se o bot tambem estiver no servidor da gangue, a contagem e exata (com bots).
  const guild = client.guilds.cache.get(info.guildId);
  if (guild) {
    try {
      info.exact = await guildCounts(guild);
    } catch {
      /* segue com a contagem aproximada */
    }
  }
  return info;
}

// Texto da verificacao automatica mostrado para a administracao.
function describeVerification(info, declared) {
  if (info.state === 'invalid') return '❌ Convite invalido ou expirado.';
  if (info.state === 'error') {
    return '⚠️ Nao foi possivel consultar o convite agora. Confira manualmente.';
  }

  const lines = [`Servidor: **${info.guildName}**`];
  lines.push(
    info.permanent
      ? '✅ Convite permanente'
      : `⚠️ Convite expira <t:${Math.floor(info.expiresAt.getTime() / 1000)}:R>`,
  );

  const actual = info.exact?.total ?? info.approxMembers;
  if (info.exact) {
    lines.push(
      `Membros: **${info.exact.total}** (${info.exact.humans} humanos + **${info.exact.bots} bots**) — informado: ${declared}`,
    );
  } else if (info.approxMembers != null) {
    lines.push(`Membros (aprox., segundo o Discord): **${info.approxMembers}** — informado: ${declared}`);
    lines.push('Bots: indisponivel (o bot nao esta nesse servidor)');
  }

  if (actual != null && (declared > actual * 1.25 + 5 || declared < actual * 0.75 - 5)) {
    lines.push('⚠️ O numero informado difere bastante do real.');
  }
  return lines.join('\n');
}

module.exports = {
  parseInviteCode,
  isImageUrl,
  isOptionalImageUrl,
  parseMemberCount,
  guildCounts,
  inspectInvite,
  describeVerification,
};
