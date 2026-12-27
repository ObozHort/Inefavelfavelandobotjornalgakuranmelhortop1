const {
  AttachmentBuilder,
  AuditLogEvent,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const db = require('../db');
const moderation = require('./moderationStore');
const { renderDeletedMessageImage } = require('./deletedMessageImage');
const { panel, msg } = require('./ui');
const { logAudit } = require('./audit');

const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
const MAX_LOG_MEDIA_FILE_BYTES = 8 * 1024 * 1024;
const MAX_LOG_MEDIA_TOTAL_BYTES = 20 * 1024 * 1024;
const DELETED_MEDIA_HOSTS = new Set([
  'cdn.discordapp.com',
  'media.discordapp.net',
  'media.tenor.com',
  'media.giphy.com',
  'i.giphy.com',
]);
const MEDIA_EXTENSIONS = {
  'image/avif': 'avif',
  'image/apng': 'apng',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};
const suppressedAutomodDeletes = new Set();
const warnedMissingPunishmentReportChannels = new Set();

function chooseTierRole(settings, tier) {
  return tier.role_id || settings.trigger_role_id || null;
}

async function addTemporaryRole(member, roleId, durationMs, reason) {
  if (!roleId) return { error: 'Nenhum cargo foi configurado para esta punição.' };
  const guild = member.guild;
  if (guild.roles?.cache && guild.members) {
    const role = guild.roles.cache.get(roleId) ??
      (typeof guild.roles.fetch === 'function' ? await guild.roles.fetch(roleId) : null);
    if (!role) throw new Error(`O cargo ${roleId} não existe mais no servidor.`);
    if (role.managed) throw new Error(`O cargo <@&${roleId}> é gerenciado por integração e não pode ser aplicado manualmente.`);

    const botMember = guild.members.me ??
      (typeof guild.members.fetchMe === 'function' ? await guild.members.fetchMe() : null);
    if (!botMember) throw new Error('Não consegui verificar as permissões e a hierarquia do bot no servidor.');
    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      throw new Error('O bot não tem a permissão **Gerenciar cargos**.');
    }
    if (botMember.roles.highest.comparePositionTo(role) <= 0) {
      throw new Error(`O cargo <@&${roleId}> está acima ou na mesma posição do cargo mais alto do bot. Mova o cargo do bot acima dele.`);
    }
    if (member.id === guild.ownerId ||
      member.roles?.highest?.comparePositionTo(botMember.roles.highest) >= 0) {
      throw new Error('O bot não pode aplicar cargos ao dono do servidor nem a um membro com cargo igual ou superior ao dele.');
    }
  }
  const alreadyHadRole = member.roles.cache.has(roleId);
  try {
    await member.roles.add(roleId, reason);
  } catch (error) {
    if (Number(error.code) === 50013) {
      throw new Error('O Discord recusou a aplicação do cargo (Missing Permissions). Confira **Gerenciar cargos** e se o cargo do bot está acima do cargo de punição e do membro.');
    }
    throw error;
  }
  if (durationMs > 0) {
    moderation.scheduleExpiration({
      guildId: member.guild.id,
      userId: member.id,
      kind: 'role',
      roleId,
      expiresAt: Date.now() + durationMs,
      removeOnExpiry: !alreadyHadRole ||
        moderation.hasManagedRoleGrant(member.guild.id, member.id, roleId),
    });
  } else {
    moderation.scheduleExpiration({
      guildId: member.guild.id,
      userId: member.id,
      kind: 'role',
      roleId,
      expiresAt: null,
      removeOnExpiry: false,
    });
  }
  return { roleId };
}

function timeoutForOccurrence(baseDurationMs, occurrence) {
  if (!baseDurationMs) return 0;
  const multiplier = 2 ** Math.min(Math.max(occurrence - 1, 0), 30);
  return Math.min(baseDurationMs * multiplier, MAX_TIMEOUT_MS);
}

function roleDurationForOccurrence(baseDurationMs, occurrence) {
  if (!baseDurationMs) return 0;
  const multiplier = 2 ** Math.min(Math.max(occurrence - 1, 0), 30);
  return Math.min(baseDurationMs * multiplier, Number.MAX_SAFE_INTEGER - Date.now());
}

async function applyConfiguredPunishment(
  guild,
  member,
  severity,
  reason,
  { totalCount = 0 } = {},
) {
  const config = moderation.punishmentSettings(guild.id);
  if (!config.enabled) {
    return { applied: false, reason: 'sistema de punições desativado', severityCounted: false };
  }

  const occurrence = severity === 'tempban'
    ? 1
    : moderation.incrementSeverityCount(guild.id, member.id, severity);
  const severityList = [severity];
  if (severity !== 'tempban' && totalCount >= 4) severityList.push('tempban');
  const rules = severityList.flatMap((ruleSeverity) =>
    moderation.punishmentRoles(guild.id).filter((rule) => rule.severity === ruleSeverity),
  );
  if (!rules.length) {
    return {
      error: `Nenhum cargo foi configurado para a punição ${severity}.`,
      occurrence,
      severityCounted: severity !== 'tempban',
    };
  }

  const appliedRoles = [];
  const activePunishmentRoles = [];
  const errors = [];
  const durationOccurrence = Math.max(occurrence, totalCount);
  let roleDurationMs = 0;
  let timeoutDurationMs = 0;
  for (const rule of rules) {
    const isTempban = rule.severity === 'tempban';
    const effectiveRoleDurationMs = isTempban
      ? 0
      : roleDurationForOccurrence(rule.role_duration_ms, durationOccurrence);
    roleDurationMs = Math.max(roleDurationMs, effectiveRoleDurationMs);
    try {
      const alreadyHadRole = member.roles.cache.has(rule.role_id);
      await addTemporaryRole(member, rule.role_id, effectiveRoleDurationMs, reason);
      if (!alreadyHadRole) appliedRoles.push(rule.role_id);
      activePunishmentRoles.push(rule.role_id);
      if (!isTempban && rule.timeout_duration_ms) {
        timeoutDurationMs = Math.max(
          timeoutDurationMs,
          timeoutForOccurrence(rule.timeout_duration_ms, durationOccurrence),
        );
      }
    } catch (error) {
      errors.push(`${rule.role_id}: ${error.message}`);
      console.error(`[moderation] falha ao aplicar cargo ${rule.role_id} em ${member.id}:`, error);
    }
  }

  if (timeoutDurationMs) {
    try {
      await member.timeout(timeoutDurationMs, reason);
    } catch (error) {
      errors.push(`timeout: ${error.message}`);
      console.error(`[moderation] falha ao aplicar timeout em ${member.id}:`, error);
    }
  }

  const bonusRoleId = config.bonus_role_id;
  if (bonusRoleId) {
    const configuredRoles = moderation.punishmentRoles(guild.id)
      .filter((rule) => rule.severity !== 'tempban')
      .map((rule) => rule.role_id);
    const heldPunishmentRoles = new Set(
      configuredRoles.filter((roleId) => member.roles.cache.has(roleId)),
    );
    for (const roleId of activePunishmentRoles) {
      if (configuredRoles.includes(roleId)) heldPunishmentRoles.add(roleId);
    }
    if (heldPunishmentRoles.size >= 3 && !member.roles.cache.has(bonusRoleId)) {
      try {
        await addTemporaryRole(
          member,
          bonusRoleId,
          config.bonus_role_duration_ms,
          'Bônus por acumular três cargos de punição',
        );
        appliedRoles.push(bonusRoleId);
        activePunishmentRoles.push(bonusRoleId);
      } catch (error) {
        errors.push(`cargo bônus: ${error.message}`);
        console.error(`[moderation] falha ao aplicar cargo bônus ${bonusRoleId} em ${member.id}:`, error);
      }
    }
  }

  const summary = errors.length
    ? `Punição parcial. Cargos ativos: ${activePunishmentRoles.map((roleId) => `<@&${roleId}>`).join(', ') || 'nenhum'}. Erros: ${errors.join('; ')}`
    : `Cargos ativos: ${activePunishmentRoles.map((roleId) => `<@&${roleId}>`).join(', ') || 'nenhum'}${timeoutDurationMs ? ` · timeout de ${Math.ceil(timeoutDurationMs / 60_000)} minuto(s)` : ''}.`;

  try {
    await member.send({
      ...msg(panel({
        title: '⚠️ Punição aplicada',
        description: summary,
        fields: [{ name: 'Servidor', value: guild.name }],
      })),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.warn(`[moderation] não consegui enviar a mensagem privada para ${member.id}:`, error.message);
  }
  return {
    applied: activePunishmentRoles.length > 0 || timeoutDurationMs > 0,
    severity,
    occurrence,
    severityCounted: severity !== 'tempban',
    roles: activePunishmentRoles,
    roleDurationMs,
    timeoutDurationMs,
    errors,
  };
}

const DEFAULT_PUNISHMENT_REPORT_TEMPLATE =
  '**Punição:** {punishment}\n**Advertências:** {count}\n**Motivo:** {reason}\n**Cargos aplicados:** {roles}\n**Duração:** {duration}\n**Aplicado por:** {staff}';

function reportTemplate(guildId) {
  const config = db.getGuild(guildId).settings.punishmentReport;
  return config?.template?.trim() || DEFAULT_PUNISHMENT_REPORT_TEMPLATE;
}

function applyReportTemplate(template, values) {
  return String(template).replace(/\{(user|user_id|server|punishment|severity|count|reason|proof|roles|duration|staff|errors)\}/gi, (match, key) =>
    values[key.toLowerCase()] ?? match);
}

function textBlocks(text, maxLength = 1800) {
  const chars = Array.from(String(text || ''));
  const blocks = [];
  for (let index = 0; index < chars.length; index += maxLength) {
    blocks.push(chars.slice(index, index + maxLength).join(''));
  }
  return blocks.length ? blocks : ['—'];
}

async function sendPunishmentReport(guild, {
  member = null,
  user = null,
  actor = 'Moderação',
  kind,
  severity = '',
  count = null,
  reason = '',
  proof = '',
  roles = [],
  durationMs = 0,
  errors = [],
} = {}) {
  const settings = db.getGuild(guild.id).settings;
  const channelId = settings.channels.punishment_report;
  if (!channelId) {
    if (!warnedMissingPunishmentReportChannels.has(guild.id)) {
      warnedMissingPunishmentReportChannels.add(guild.id);
      console.warn(`[moderation] canal de relatórios de punição não configurado no servidor ${guild.id}`);
    }
    return false;
  }

  const channel = await guild.channels.fetch(channelId).catch((error) => {
    console.error(`[moderation] não consegui buscar canal de relatórios ${channelId}:`, error);
    return null;
  });
  if (!channel?.isTextBased()) {
    console.error(`[moderation] canal de relatórios ${channelId} não é um canal de texto.`);
    return false;
  }

  const targetUser = user ?? member?.user ?? member;
  const displayName = member?.displayName ?? targetUser?.globalName ?? targetUser?.username ?? 'Membro';
  const avatar = targetUser?.displayAvatarURL?.({ size: 128 }) ?? null;
  const roleMentions = roles.length ? roles.map((roleId) => `<@&${roleId}>`).join(', ') : 'nenhum';
  const safeReason = String(reason || 'Não informado').slice(0, 1000);
  const safeProof = String(proof || 'Não informadas').slice(0, 3000);
  const values = {
    user: displayName,
    user_id: targetUser?.id ?? member?.id ?? 'desconhecido',
    server: guild.name,
    punishment: kind || 'Punição',
    severity: severity || '—',
    count: count == null ? '—' : String(count),
    reason: safeReason,
    proof: safeProof,
    roles: roleMentions,
    duration: durationMs > 0 ? formatReportDuration(durationMs) : 'Permanente/não configurada',
    staff: actor || 'Moderação',
    errors: errors.length ? errors.join('; ').slice(0, 1000) : 'sem erros informados',
  };
  const body = applyReportTemplate(reportTemplate(guild.id), values);
  const proofDetails = [
    `**Motivo:** ${safeReason}`,
    `**Provas:** ${safeProof}`,
    `**Resultado:** ${values.errors}`,
  ].join('\n');
  try {
    await channel.send({
      ...msg(panel({
        title: `📋 Relatório de punição · ${displayName}`,
        description: `<@${values.user_id}> · ${kind || 'Punição'}${severity ? ` · ${severity}` : ''}`,
        thumbnail: avatar,
        blocks: [...textBlocks(body), ...textBlocks(proofDetails)],
      })),
      allowedMentions: { parse: [] },
    });
    return true;
  } catch (error) {
    console.error(`[moderation] não consegui enviar relatório da punição de ${values.user_id}:`, error);
    return false;
  }
}

function formatReportDuration(durationMs) {
  if (durationMs % moderation.TIME_UNITS.days === 0) {
    return `${durationMs / moderation.TIME_UNITS.days} dia(s)`;
  }
  if (durationMs % moderation.TIME_UNITS.hours === 0) {
    return `${durationMs / moderation.TIME_UNITS.hours} hora(s)`;
  }
  if (durationMs % moderation.TIME_UNITS.minutes === 0) {
    return `${durationMs / moderation.TIME_UNITS.minutes} minuto(s)`;
  }
  return `${Math.ceil(durationMs / moderation.TIME_UNITS.seconds)} segundo(s)`;
}

async function applyPermanentTempbanRole(guild, member, reason) {
  const rules = moderation.punishmentRoles(guild.id)
    .filter(({ severity }) => severity === 'tempban');
  if (!rules.length) return { error: 'Configure ao menos um cargo com gravidade “Ban temp permanente” no painel `/crg pn`.' };

  const roles = [];
  const errors = [];
  for (const rule of rules) {
    try {
      await addTemporaryRole(member, rule.role_id, 0, reason);
      roles.push(rule.role_id);
    } catch (error) {
      errors.push(`<@&${rule.role_id}>: ${error.message}`);
      console.error(`[ban_temp] falha ao aplicar cargo ${rule.role_id} em ${member.id}:`, error);
    }
  }
  if (!roles.length) {
    return { error: `Não consegui aplicar nenhum cargo de ban temp. ${errors.join('; ')}` };
  }
  return { applied: true, roleId: roles[0], roles, errors };
}

async function applyTier(guild, member, tier, reason, { roleAlreadyGranted = false } = {}) {
  if (!tier) return { error: 'Não há nível de punição configurado para esta quantidade de infrações.' };
  const durationMs = tier.duration_ms;
  const roleId = chooseTierRole(moderation.settings(guild.id), tier);

  if (tier.action === 'role') {
    if (!roleAlreadyGranted) {
      const result = await addTemporaryRole(member, roleId, durationMs, reason);
      if (result.error) return result;
    }
  } else if (tier.action === 'timeout') {
    if (!durationMs || durationMs > MAX_TIMEOUT_MS) {
      return { error: 'Timeout precisa ter duração de 1 segundo a 28 dias.' };
    }
    await member.timeout(durationMs, reason);
  } else if (tier.action === 'kick') {
    await member.kick(reason);
  } else if (tier.action === 'ban') {
    await guild.members.ban(member.id, { reason });
    moderation.scheduleExpiration({
      guildId: guild.id,
      userId: member.id,
      kind: 'ban',
      expiresAt: durationMs > 0 ? Date.now() + durationMs : null,
    });
  } else {
    return { error: 'A ação configurada para esse nível não é válida.' };
  }

  try {
    await member.send({
      ...msg(panel({
        title: '⚠️ Punição aplicada',
        description: tier.message,
        fields: [
          { name: 'Servidor', value: guild.name },
          { name: 'Ação', value: tier.action },
        ],
      })),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.warn(`[moderation] não consegui enviar a mensagem privada para ${member.id}:`, error.message);
  }
  return { applied: true, action: tier.action, roleId };
}

function matchesWord(content, word) {
  return moderation.normalizeText(content).includes(moderation.normalizeText(word));
}

async function handleAutomodMessage(message) {
  if (!message.guild || message.author?.bot || !message.content) return false;
  const settings = moderation.settings(message.guild.id);
  if (!settings.enabled) return false;
  const word = moderation.findMatchingWord(message.guild.id, message.content);
  if (!word) return false;

  suppressedAutomodDeletes.add(message.id);
  const suppressTimer = setTimeout(() => suppressedAutomodDeletes.delete(message.id), 60_000);
  suppressTimer.unref?.();
  try {
    await message.delete();
  } catch (error) {
    console.error(`[automod] não consegui apagar mensagem ${message.id}:`, error);
  }

  const count = moderation.incrementInfractions(message.guild.id, message.author.id);
  const member = message.member ?? await message.guild.members.fetch(message.author.id).catch((error) => {
    console.error(`[automod] não consegui buscar ${message.author.id} para aplicar punição:`, error);
    return null;
  });

  const reason = `AutoMod ${word.severity}: palavra detectada (${word.word}); infração ${count}`;
  const proof = [
    message.content,
    ...[...(message.attachments?.values?.() ?? [])].map((attachment) =>
      `${attachment.name || 'Anexo'}: ${attachment.url}`),
  ].filter(Boolean).join('\n');
  let punishment = null;
  if (!member) {
    await sendPunishmentReport(message.guild, {
      user: message.author,
      actor: 'AutoMod',
      kind: 'AutoMod',
      severity: word.severity,
      count,
      reason,
      proof,
    });
  } else if (moderation.punishmentSettings(message.guild.id).enabled) {
    try {
      punishment = await applyConfiguredPunishment(message.guild, member, word.severity, reason, { totalCount: count });
      if (punishment.error) console.error(`[automod] punição não aplicada em ${member.id}: ${punishment.error}`);
    } catch (error) {
      console.error(`[automod] falha ao aplicar punição em ${member.id}:`, error);
      punishment = { error: error.message };
    }
  } else {
    punishment = { error: 'Sistema de punições desativado.' };
  }
  if (member) await sendPunishmentReport(message.guild, {
    member,
    user: message.author,
    actor: 'AutoMod',
    kind: 'AutoMod',
    severity: word.severity,
    count,
    reason,
    proof,
    roles: punishment?.roles ?? [],
    durationMs: Math.max(punishment?.roleDurationMs ?? 0, punishment?.timeoutDurationMs ?? 0),
    errors: punishment?.errors ?? (punishment?.error ? [punishment.error] : []),
  });
  await logAudit({
    guildId: message.guild.id,
    guild: message.guild,
    user: message.author,
  }, 'automod_palavra_detectada', {
    target: message.author.id,
    details: { palavra: word.word, gravidade: word.severity, infracao: count, cargos: punishment?.roles ?? [] },
  });
  await logDeletedMessage(message, {
    automodReport: {
      severity: word.severity,
      word: word.word,
      infraction: count,
      roles: punishment?.roles ?? [],
      timeoutDurationMs: punishment?.timeoutDurationMs ?? 0,
      error: punishment?.error ??
        (punishment?.errors?.length ? punishment.errors.join('; ') : null) ??
        (member ? null : 'Membro não encontrado para aplicar punição.'),
    },
  });
  return true;
}

async function deletedBy(message) {
  const me = message.guild.members.me;
  if (!me?.permissions?.has(PermissionFlagsBits.ViewAuditLog)) return null;
  const logs = await message.guild.fetchAuditLogs({ type: AuditLogEvent.MessageDelete, limit: 6 }).catch((error) => {
    console.error(`[moderation] não consegui consultar auditoria de exclusão em ${message.guild.id}:`, error);
    return null;
  });
  const entry = logs?.entries.find((candidate) =>
    candidate.target?.id === message.author?.id &&
    candidate.extra?.channel?.id === message.channelId &&
    Date.now() - candidate.createdTimestamp < 15_000,
  );
  return entry?.executor ?? null;
}

async function downloadDeletedMedia(attachment) {
  let url;
  try {
    url = new URL(attachment.url);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !DELETED_MEDIA_HOSTS.has(url.hostname)) return null;

  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const extension = MEDIA_EXTENSIONS[contentType];
  if (!extension) return null;
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_LOG_MEDIA_FILE_BYTES) {
    throw new Error('Arquivo acima do limite para encaminhamento');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Resposta sem conteúdo legível');
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_LOG_MEDIA_FILE_BYTES) {
      await reader.cancel();
      throw new Error('Arquivo acima do limite para encaminhamento');
    }
    chunks.push(Buffer.from(value));
  }
  return { buffer: Buffer.concat(chunks, size), contentType, extension };
}

function extractLinks(content) {
  const found = String(content || '').match(/https?:\/\/[^\s<>]+/gi) || [];
  return [...new Set(found.map((url) => url.replace(/[.,!?;:)]+$/g, '')))].slice(0, 10);
}

async function logDeletedMessage(message, { automodReport = null } = {}) {
  if (!message.guild || message.author?.bot) return false;
  if (suppressedAutomodDeletes.has(message.id) && !automodReport) return false;
  const channelId = db.getGuild(message.guild.id).settings.channels.automod_deleted;
  if (!channelId) return false;
  if (message.partial) {
    try {
      await message.fetch();
    } catch (error) {
      console.warn(`[moderation] mensagem parcial ${message.id} não pôde ser recuperada:`, error.message);
    }
  }
  const channel = await message.guild.channels.fetch(channelId).catch((error) => {
    console.error(`[moderation] canal de logs ${channelId} indisponível:`, error);
    return null;
  });
  if (!channel?.isTextBased()) {
    console.error(`[moderation] o canal de logs ${channelId} não é um canal de texto.`);
    return false;
  }
  const deleter = await deletedBy(message);
  const content = String(message.content || '[conteúdo não disponível]').slice(0, 1500);
  const attachments = [...(message.attachments?.values() ?? [])].slice(0, 5);
  const stickers = [...(message.stickers?.values() ?? [])].slice(0, 5);
  const stickerSources = stickers.map((sticker) => ({
    name: sticker.name || `figurinha-${sticker.id}`,
    url: sticker.url,
    contentType: 'application/octet-stream',
    sourceType: 'figurinha',
  }));
  const embeddedGifs = [...(message.embeds ?? [])]
    .flatMap((embed) => [embed.image?.url, embed.thumbnail?.url, embed.video?.url])
    .filter((url, index, urls) => {
      if (!url || urls.indexOf(url) !== index) return false;
      try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' &&
          DELETED_MEDIA_HOSTS.has(parsed.hostname) &&
          (/\.gif$/i.test(parsed.pathname) || parsed.hostname === 'media.tenor.com' ||
            parsed.hostname === 'media.giphy.com' || parsed.hostname === 'i.giphy.com');
      } catch {
        return false;
      }
    })
    .slice(0, 5)
    .map((url, index) => ({
      name: `GIF incorporado ${index + 1}`,
      url,
      contentType: 'image/gif',
      sourceType: 'GIF',
    }));
  const mediaSources = [
    ...attachments.map((attachment) => ({ ...attachment, sourceType: 'anexo' })),
    ...stickerSources,
    ...embeddedGifs,
  ];
  const mediaFiles = [];
  let mediaBytes = 0;
  for (let index = 0; index < mediaSources.length; index += 1) {
    const attachment = mediaSources[index];
    if (!['figurinha', 'GIF'].includes(attachment.sourceType) &&
      !attachment.contentType?.startsWith('image/') &&
      !attachment.contentType?.startsWith('video/')) continue;
    try {
      const downloaded = await downloadDeletedMedia(attachment);
      if (!downloaded) continue;
      if (mediaBytes + downloaded.buffer.length > MAX_LOG_MEDIA_TOTAL_BYTES) {
        console.warn(`[moderation] limite total de anexos atingido ao registrar ${message.id}`);
        break;
      }
      const name = `deleted-media-${index + 1}.${downloaded.extension}`;
      mediaFiles.push({ ...downloaded, name, url: attachment.url, sourceType: attachment.sourceType });
      mediaBytes += downloaded.buffer.length;
    } catch (error) {
      console.warn(`[moderation] não consegui encaminhar anexo da mensagem ${message.id}: ${error.message}`);
    }
  }
  const imageAttachment = mediaFiles.find((attachment) => attachment.contentType.startsWith('image/'));
  const image = await renderDeletedMessageImage({
    author: message.author,
    content,
    channelName: message.channel?.name,
    deleter,
    createdTimestamp: message.createdTimestamp,
    attachmentUrl: imageAttachment?.url,
    attachmentImage: imageAttachment?.buffer,
  });
  const links = extractLinks(content);
  const reportText = automodReport
    ? `\n**AutoMod:** gravidade **${automodReport.severity}** · palavra/categoria: **${automodReport.word}** · infração **${automodReport.infraction}**\n` +
      `Punição: ${automodReport.roles?.length ? automodReport.roles.map((roleId) => `<@&${roleId}>`).join(', ') : 'nenhum cargo aplicado'}` +
      `${automodReport.timeoutDurationMs ? ` · timeout de ${Math.ceil(automodReport.timeoutDurationMs / 60_000)} minuto(s)` : ''}` +
      `${automodReport.error ? `\nFalha: ${automodReport.error}` : ''}`
    : '';
  const attachmentDetails = mediaSources.map((attachment, index) => {
    const sent = mediaFiles.find((file) => file.url === attachment.url);
    const label = attachment.sourceType === 'figurinha'
      ? `Figurinha: ${attachment.name}`
      : attachment.sourceType === 'GIF'
        ? attachment.name
        : attachment.name || 'anexo';
    return `• ${label}: ${attachment.url ? `<${attachment.url}>` : 'link indisponível'}` +
      (sent ? ` · encaminhado como \`${sent.name}\`` : ' · link original');
  }).filter((detail) => !detail.endsWith('link indisponível'));
  const files = [new AttachmentBuilder(image, { name: 'deleted-message.png' })];
  for (const media of mediaFiles) {
    files.push(new AttachmentBuilder(media.buffer, { name: media.name }));
  }
  const mediaGallery = mediaFiles.map((media) => `attachment://${media.name}`);
  const payload = msg(panel({
    title: automodReport ? '🛡️ Relatório AutoMod · mensagem removida' : '🗑️ Mensagem deletada',
    description:
      `Canal de texto: <#${message.channelId}>\n` +
      `Autor: ${message.author ? `${message.author} (${message.author.tag ?? message.author.username})` : 'desconhecido'}\n` +
      `ID do usuário: ${message.author?.id ?? 'indisponível'}\n` +
      `Deletada por: ${deleter ? `${deleter} (${deleter.id})` : 'não identificado pelo log de auditoria'}\n` +
      `ID da mensagem: ${message.id}\n` +
      `Data: <t:${Math.floor((message.createdTimestamp ?? Date.now()) / 1000)}:F>${reportText}`,
    fields: [{ name: 'Mensagem', value: content }],
    blocks: [
      ...(attachmentDetails.length ? [`Anexos:\n${attachmentDetails.join('\n')}`] : []),
      ...(links.length ? [`Links encontrados:\n${links.map((url) => `<${url}>`).join('\n')}`] : []),
    ],
    image: 'attachment://deleted-message.png',
    images: mediaGallery,
  }), {
    allowedMentions: { parse: [] },
    files,
  });
  payload.flags |= MessageFlags.SuppressNotifications;
  await channel.send(payload).catch((error) => {
    console.error(`[moderation] não consegui registrar a mensagem ${message.id}:`, error);
  });
  return true;
}

async function expirePunishment(client, expiration) {
  const guild = client.guilds.cache.get(expiration.guild_id) ??
    await client.guilds.fetch(expiration.guild_id).catch((error) => {
      console.error(`[moderation] servidor ${expiration.guild_id} indisponível para expiração:`, error);
      return null;
    });
  if (!guild) return false;

  if (expiration.kind === 'ban') {
    if (moderation.hasPermanentBan(expiration.guild_id, expiration.user_id, expiration.id)) {
      moderation.removeExpiration(expiration.id);
      return true;
    }
    try {
      await guild.members.unban(expiration.user_id, 'Fim do período de ban configurado pela moderação');
    } catch (error) {
      if (error.code !== 10026 && error.code !== 10013) {
        console.error(`[moderation] não consegui remover ban expirado de ${expiration.user_id}:`, error);
        return false;
      }
    }
  } else if (expiration.kind === 'role' && expiration.remove_on_expiry) {
    if (!moderation.hasActiveGrant(
      expiration.guild_id,
      expiration.user_id,
      expiration.role_id,
      expiration.id,
    )) {
      const member = await guild.members.fetch(expiration.user_id).catch((error) => {
        if (error.code !== 10007) console.error(`[moderation] não consegui buscar ${expiration.user_id} para remover cargo:`, error);
        return null;
      });
      if (member?.roles.cache.has(expiration.role_id)) {
        try {
          await member.roles.remove(expiration.role_id, 'Fim do período de punição configurado pela moderação');
        } catch (error) {
          console.error(`[moderation] não consegui remover o cargo ${expiration.role_id} de ${expiration.user_id}:`, error);
          return false;
        }
      }
    }
  }
  moderation.removeExpiration(expiration.id);
  return true;
}

async function expireDuePunishments(client, now = Date.now()) {
  let completed = 0;
  for (const expiration of moderation.dueExpirations(now)) {
    if (await expirePunishment(client, expiration)) completed += 1;
  }
  return completed;
}

module.exports = {
  MAX_TIMEOUT_MS,
  applyTier,
  applyConfiguredPunishment,
  applyPermanentTempbanRole,
  sendPunishmentReport,
  DEFAULT_PUNISHMENT_REPORT_TEMPLATE,
  handleAutomodMessage,
  logDeletedMessage,
  expireDuePunishments,
  matchesWord,
};
