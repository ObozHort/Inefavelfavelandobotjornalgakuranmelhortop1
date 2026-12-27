const { EmbedBuilder, MessageFlags } = require('discord.js');
const store = require('../store');
const db = require('../db');

store.sql.exec(`
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_tag TEXT,
  action TEXT NOT NULL,
  target TEXT,
  details TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_guild ON audit_logs (guild_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_id, created_at);
`);

const safeDetails = (details) => {
  if (!details || typeof details !== 'object') return null;
  return JSON.stringify(details).slice(0, 4000);
};

async function logAudit(context, action, { target = null, details = null } = {}) {
  const guildId = context.guildId;
  if (!guildId) return null;

  const actorId = context.user?.id || context.member?.id || 'desconhecido';
  const actorTag = context.user?.tag || context.member?.user?.tag || null;
  const createdAt = Date.now();

  const result = store.sql.prepare(`
    INSERT INTO audit_logs (guild_id, actor_id, actor_tag, action, target, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(guildId, actorId, actorTag, action, target, safeDetails(details), createdAt);

  const guild = context.guild;
  if (guild) {
    const g = db.getGuild(guildId);
    const channelId = g.settings.channels.audit_log || g.settings.channels.ticket_logs;
    if (channelId) {
      const channel = await guild.channels.fetch(channelId).catch(() => null);
      if (channel?.isTextBased()) {
        const detailLines = details
          ? Object.entries(details).map(([key, value]) => `**${key}:** ${String(value).slice(0, 500)}`).join('\n')
          : null;
        const embed = new EmbedBuilder()
          .setColor(0xf1c40f)
          .setTitle(`🔒 Auditoria · ${action}`)
          .setDescription(detailLines || 'Ação administrativa registrada.')
          .addFields(
            { name: 'Ator', value: `<@${actorId}> (${actorId})`, inline: true },
            ...(target ? [{ name: 'Alvo', value: String(target).slice(0, 1024), inline: true }] : []),
          )
          .setTimestamp(new Date(createdAt));
        await channel.send({ embeds: [embed], flags: MessageFlags.SuppressNotifications }).catch(() => {});
      }
    }
  }

  return result.lastInsertRowid;
}

async function logCommandUsage(interaction) {
  const channelId = db.getGuild(interaction.guildId).settings.channels.bot_command_logs;
  if (!channelId) return false;

  const channel = await interaction.guild.channels.fetch(channelId);
  if (!channel?.isTextBased()) {
    throw new Error(`O canal de logs de comandos ${channelId} não existe ou não é um canal de texto.`);
  }

  const options = interaction.options;
  const path = [
    `/${interaction.commandName}`,
    options.getSubcommandGroup?.(false),
    options.getSubcommand?.(false),
  ].filter(Boolean).join(' ');
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🧾 Comando utilizado')
    .addFields(
      { name: 'Comando', value: `\`${path}\``, inline: true },
      { name: 'Usuário', value: `<@${interaction.user.id}> (\`${interaction.user.id}\`)`, inline: true },
      { name: 'Canal', value: `<#${interaction.channelId}>`, inline: true },
    )
    .setTimestamp(new Date(interaction.createdTimestamp ?? Date.now()));

  await channel.send({
    embeds: [embed],
    allowedMentions: { parse: [] },
    flags: MessageFlags.SuppressNotifications,
  });
  return true;
}

module.exports = { logAudit, logCommandUsage };
