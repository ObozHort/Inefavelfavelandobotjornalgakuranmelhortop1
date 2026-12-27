const { MessageFlags } = require('discord.js');
const db = require('../db');
const eventStore = require('../eventStore');
const elo = require('../eloStore');
const { canManageTicketMembers } = require('../utils/ticketPermissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { getTicketContext } = require('../utils/ticketContext');

const ephemeral = { flags: MessageFlags.Ephemeral };

module.exports = {
  prefix: 'ticketmember',

  async handle(interaction) {
    if (!interaction.inGuild() || !canManageTicketMembers(interaction.member, interaction.guildId)) {
      return interaction.reply({ embeds: [errorEmbed('Apenas a staff ou os cargos configurados podem gerenciar membros de tickets.')], ...ephemeral });
    }
    const context = getTicketContext(interaction.guildId, interaction.channelId);
    if (!context) return interaction.reply({ embeds: [errorEmbed('Este canal não é um ticket válido.')], ...ephemeral });

    const userId = interaction.values[0];
    if (interaction.customId === 'ticketmember:remove') {
      let removed = false;
      if (context.kind === 'support') {
        context.ticket.addedMembers ??= [];
        if (context.ticket.addedMembers.includes(userId)) {
          context.ticket.addedMembers = context.ticket.addedMembers.filter((id) => id !== userId);
          db.save();
          removed = true;
        }
      } else if (context.kind === 'prize') {
        removed = eventStore.removeTicketMember(
          context.event.id,
          context.ticket.userId,
          context.ticket.channelId,
          userId,
        );
      } else {
        removed = elo.removeMatchChannelMember(context.match.id, userId);
      }
      if (!removed) {
        return interaction.reply({ embeds: [errorEmbed('Essa pessoa não foi adicionada a este ticket.')], ...ephemeral });
      }
      try {
        await interaction.channel.permissionOverwrites.delete(
          userId,
          `Removido do ticket por ${interaction.user.tag} (${interaction.user.id})`,
        );
      } catch (error) {
        console.error(`[ticket] falha ao remover acesso de ${userId} em ${interaction.channelId}:`, error);
        if (context.kind === 'support') {
          context.ticket.addedMembers = [...new Set([...context.ticket.addedMembers, userId])];
          db.save();
        } else if (context.kind === 'prize') {
          eventStore.addTicketMember(context.event.id, context.ticket.userId, context.ticket.channelId, userId);
        } else {
          elo.addMatchChannelMember(context.match.id, userId);
        }
        return interaction.reply({
          embeds: [errorEmbed('Não consegui remover o acesso. Confira as permissões de canais do bot.')],
          ...ephemeral,
        });
      }
      return interaction.reply({
        embeds: [successEmbed(`<@${userId}> foi removido do ticket.`)],
        allowedMentions: { parse: [] },
        ...ephemeral,
      });
    }

    const member = await interaction.guild.members.fetch(userId).catch(() => null);
    if (!member || member.user.bot) {
      return interaction.reply({ embeds: [errorEmbed('Selecione uma pessoa válida do servidor, não um bot.')], ...ephemeral });
    }

    if (context.kind === 'support') {
      context.ticket.addedMembers ??= [];
      context.ticket.addedMembers = [...new Set([...context.ticket.addedMembers, userId])];
      db.save();
    } else if (context.kind === 'prize') {
      if (!eventStore.addTicketMember(context.event.id, context.ticket.userId, context.ticket.channelId, userId)) {
        return interaction.reply({ embeds: [errorEmbed('O ticket de premiação foi fechado antes de adicionar a pessoa.')], ...ephemeral });
      }
    } else if (!elo.addMatchChannelMember(context.match.id, userId)) {
      return interaction.reply({ embeds: [errorEmbed('A partida foi encerrada antes de adicionar a pessoa.')], ...ephemeral });
    }

    const permissions = context.open
      ? {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
          AttachFiles: true,
        }
      : {
          ViewChannel: true,
          SendMessages: false,
          ReadMessageHistory: true,
          AttachFiles: false,
        };
    try {
      await interaction.channel.permissionOverwrites.edit(
        userId,
        permissions,
        { reason: `Adicionado ao ticket por ${interaction.user.tag} (${interaction.user.id})` },
      );
    } catch (error) {
      console.error(`[ticket] falha ao liberar ${userId} em ${interaction.channelId}:`, error);
      return interaction.reply({
        embeds: [errorEmbed('Não consegui liberar o acesso. Confira as permissões de canais do bot.')],
        ...ephemeral,
      });
    }

    const latest = getTicketContext(interaction.guildId, interaction.channelId);
    if (!latest || (context.open && !latest.open)) {
      await interaction.channel.permissionOverwrites.delete(userId, 'Ticket fechado durante a inclusão').catch((error) =>
        console.error(`[ticket] falha ao remover acesso de ${userId} após fechamento:`, error),
      );
      return interaction.reply({ embeds: [errorEmbed('O ticket foi fechado durante a inclusão; o acesso foi removido.')], ...ephemeral });
    }

    return interaction.reply({
      embeds: [
        successEmbed(
          `${member} agora pode ver ${context.open ? 'e conversar' : 'o histórico deste ticket fechado'}.`,
        ),
      ],
      allowedMentions: { parse: [] },
      ...ephemeral,
    });
  },
};
