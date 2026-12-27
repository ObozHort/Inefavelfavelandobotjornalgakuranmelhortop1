const { ButtonStyle } = require('discord.js');
const db = require('../db');
const elo = require('../eloStore');
const { panel, btn, msg } = require('./ui');
const { fmt } = require('./ranks');

const PANEL_KEYS = { solo: 'fila_solo', duo: 'fila_duo' };
const PAGE_SIZE = 10;

function panelPayload(guildId, mode) {
  const channelKey = PANEL_KEYS[mode];
  if (!channelKey) throw new Error(`UNKNOWN_QUEUE_MODE:${mode}`);
  const hasPlayers = elo.queueEntries(guildId, mode).length > 0;
  const paused = Boolean(db.peekGuild(guildId)?.settings?.matchmaking_paused);
  return msg(panel({
    title: `Fila ${paused ? '⏸️ pausada' : ''}`,
    description: paused ? 'A fila está temporariamente pausada pela staff.' : undefined,
    buttons: hasPlayers && !paused
      ? [btn({ id: `fila:open:${mode}:0`, label: 'Abrir', emoji: '🔎', style: ButtonStyle.Success })]
      : [],
  }), { allowedMentions: { parse: [] } });
}

async function publishQueuePanel(guild, mode) {
  const channelKey = PANEL_KEYS[mode];
  const settings = db.getGuild(guild.id).settings;
  const channelId = settings.channels[channelKey];
  const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
  if (!channel?.send || !channel.messages?.fetch) {
    return { error: `Selecione um canal de texto válido em /select_channel → ${channelKey}.` };
  }
  settings.queue_status_panel_message_ids ??= {};
  const existingId = settings.queue_status_panel_message_ids[channelKey];
  if (existingId) {
    const existing = await channel.messages.fetch(existingId).catch((error) => {
      if (error?.code !== 10008) console.error(`[fila] falha ao buscar painel ${channelKey}:`, error);
      return null;
    });
    if (existing) {
      try {
        await existing.edit(panelPayload(guild.id, mode));
        db.save();
        return { message: existing, updated: true };
      } catch (error) {
        console.error(`[fila] falha ao atualizar painel ${channelKey}:`, error);
        return { error: 'Não consegui atualizar o painel anterior. Confira as permissões do bot no canal.' };
      }
    }
    delete settings.queue_status_panel_message_ids[channelKey];
  }
  const message = await channel.send(panelPayload(guild.id, mode));
  settings.queue_status_panel_message_ids[channelKey] = message.id;
  db.save();
  return { message, updated: false };
}

async function refreshQueuePanel(client, guildId, mode) {
  const channelKey = PANEL_KEYS[mode];
  const settings = db.peekGuild(guildId)?.settings;
  const messageId = settings?.queue_status_panel_message_ids?.[channelKey];
  const channelId = settings?.channels?.[channelKey];
  if (!messageId || !channelId) return false;
  const guild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return false;
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel?.messages?.fetch) {
    console.error(`[fila] canal configurado para o painel ${channelKey} não está acessível.`);
    return false;
  }
  const message = await channel.messages.fetch(messageId).catch((error) => {
    if (error?.code !== 10008) console.error(`[fila] falha ao buscar painel ${channelKey}:`, error);
    return null;
  });
  if (!message) return false;
  try {
    await message.edit(panelPayload(guildId, mode));
    return true;
  } catch (error) {
    console.error(`[fila] falha ao atualizar o painel ${channelKey}:`, error);
    return false;
  }
}

async function listPanel(guild, mode, page = 0) {
  const queue = elo.queueEntries(guild.id, mode);
  const paused = Boolean(db.peekGuild(guild.id)?.settings?.matchmaking_paused);
  const pageCount = Math.max(1, Math.ceil(queue.length / PAGE_SIZE));
  const currentPage = Math.max(0, Math.min(Number(page) || 0, pageCount - 1));
  const entries = queue.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  if (!entries.length) {
    return panel({
      title: 'Fila',
      description: 'Não há ninguém na fila deste modo agora.',
    });
  }
  const profiles = await Promise.all(entries.map(async (entry) => {
    const [member, player] = await Promise.all([
      guild.members.fetch(entry.userId).catch(() => null),
      Promise.resolve(elo.getPlayer(guild.id, entry.userId, mode)),
    ]);
    return {
      text: `**${member?.displayName ?? 'Membro indisponível'}**\nW: ${fmt(player?.wins ?? 0)} · L: ${fmt(player?.losses ?? 0)}`,
      thumbnail: member?.displayAvatarURL({ extension: 'png', size: 128 }) ??
        'https://cdn.discordapp.com/embed/avatars/0.png',
    };
  }));
  return panel({
    title: 'Fila',
    description: `${paused ? '⏸️ Fila pausada · ' : ''}${mode === 'solo' ? '1v1' : '2v2'} · ${queue.length} pessoa(s) aguardando · página ${currentPage + 1}/${pageCount}`,
    profiles,
    buttons: [
      btn({ id: `fila:open:${mode}:${currentPage - 1}`, label: 'Anterior', disabled: currentPage === 0 }),
      btn({ id: `fila:open:${mode}:${currentPage + 1}`, label: 'Próxima', disabled: currentPage >= pageCount - 1 }),
      btn({ id: `fila:open:${mode}:${currentPage}`, label: 'Atualizar', emoji: '🔄', style: ButtonStyle.Primary }),
    ],
  });
}

module.exports = { PANEL_KEYS, PAGE_SIZE, panelPayload, publishQueuePanel, refreshQueuePanel, listPanel };
