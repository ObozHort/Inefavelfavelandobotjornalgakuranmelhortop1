const { MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const store = require('../store');
const { isStaff } = require('../utils/permissions');
const { ROLE_LABEL, roleOf } = require('../utils/gangPanels');
const { rankOf, fmt } = require('../utils/ranks');
const { panel, msg } = require('../utils/ui');

const streakLabel = (value) => !value ? '—' : value > 0 ? `${value} vitórias` : `${Math.abs(value)} derrotas`;
const playerLine = (guildId, userId, mode, label) => {
  const player = elo.getPlayer(guildId, userId, mode);
  if (!player) return `**${label}:** sem perfil`;
  const table = elo.getTable(guildId, mode);
  const position = elo.positionOf(guildId, userId, mode);
  return `**${label}:** ${rankOf(table, player.elo).emoji} ${rankOf(table, player.elo).name} · ${fmt(player.elo)} Elo · #${position ?? '—'} · ${player.wins}V/${player.losses}D · sequência: ${streakLabel(player.streak)}`;
};

async function profilePanel(guild, user, member) {
  const guildId = guild.id;
  const gang = store.gangOfUser(guildId, user.id);
  const gangRole = gang ? ROLE_LABEL[roleOf(gang, user.id)] ?? 'membro' : null;
  const lines = [
    `**Membro:** ${user} · \`${user.id}\``,
    `**Gangue:** ${gang ? `${gang.name} · ${gangRole}` : 'sem gangue'}`,
    playerLine(guildId, user.id, 'solo', '1v1'),
    playerLine(guildId, user.id, 'duo', '2v2'),
  ];
  if (gang) {
    const rating = elo.getGangRating(guildId, gang.id);
    if (rating) {
      const table = elo.getTable(guildId, 'guild');
      lines.push(`**Glad da gangue:** ${rankOf(table, rating.elo).emoji} ${rankOf(table, rating.elo).name} · ${fmt(rating.elo)} Elo · ${rating.wins}V/${rating.losses}D`);
    }
  }
  const teammate = elo.mostPlayedTeammate(guildId, user.id, 'duo');
  if (teammate) {
    const partner = await guild.members.fetch(teammate.userId).catch(() => null);
    lines.push(`**Dupla mais frequente:** ${partner ? partner.displayName : `<@${teammate.userId}>`} · ${teammate.games} partida(s)`);
  }
  const queue = elo.queueEntry(guildId, user.id);
  lines.push(`**Fila:** ${queue ? (queue.mode === 'solo' ? '1v1' : '2v2') : 'fora da fila'}`);
  const activeMatches = ['solo', 'duo', 'war']
    .flatMap((mode) => elo.openMatchesOf(guildId, user.id, mode))
    .filter((match, index, matches) => matches.findIndex((entry) => entry.id === match.id) === index);
  lines.push(`**Partidas abertas:** ${activeMatches.length ? activeMatches.map((match) => `${match.mode === 'solo' ? '1v1' : match.mode === 'duo' ? '2v2' : 'Glad'} · ${match.phase}${match.channelId ? ` · <#${match.channelId}>` : ''}`).join('\n') : 'nenhuma'}`);
  return panel({
    title: `👁️ Perfil completo · ${member?.displayName ?? user.username}`,
    description: lines.join('\n'),
    thumbnail: user.displayAvatarURL({ extension: 'png', size: 256 }),
  });
}

module.exports = {
  prefix: 'visualizar',
  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        content: 'Apenas a staff pode visualizar o perfil completo de outro membro.',
        flags: MessageFlags.Ephemeral,
      });
    }
    const [, action] = interaction.customId.split(':');
    if (action !== 'select') return undefined;
    const user = interaction.users.first();
    if (!user || user.bot) {
      return interaction.reply({ content: 'Selecione uma pessoa, não um bot.', flags: MessageFlags.Ephemeral });
    }
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) {
      return interaction.reply({ content: 'Não encontrei esse membro neste servidor.', flags: MessageFlags.Ephemeral });
    }
    const payload = msg(await profilePanel(interaction.guild, user, member), { allowedMentions: { parse: [] } });
    if (interaction.message?.flags?.has(MessageFlags.Ephemeral)) return interaction.update(payload);
    return interaction.reply({ ...payload, flags: payload.flags | MessageFlags.Ephemeral });
  },
};
