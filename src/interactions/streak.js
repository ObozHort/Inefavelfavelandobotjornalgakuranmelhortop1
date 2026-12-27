const { MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const { isStaff, isRankManager } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { logAudit } = require('../utils/audit');
const { streakPanel, streakModal } = require('../utils/streakAdminPanel');
const { msg } = require('../utils/ui');

const fail = (interaction, description) =>
  interaction.reply({ embeds: [errorEmbed(description)], flags: MessageFlags.Ephemeral });

module.exports = {
  prefix: 'streak',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    if (!isStaff(interaction.member) && !isRankManager(interaction.member)) {
      return fail(interaction, 'Apenas a staff ou o Rank Manager podem configurar o winstreak.');
    }

    const [, action] = interaction.customId.split(':');
    if (action === 'edit' && interaction.isButton()) {
      return interaction.showModal(streakModal(interaction.guildId));
    }

    if (action === 'toggle' && interaction.isButton()) {
      const previous = elo.getConfig(interaction.guildId).streak_bonus_ativo !== 0;
      elo.setConfig(interaction.guildId, 'streak_bonus_ativo', previous ? 0 : 1);
      await logAudit(interaction, 'elo_bonus_streak_estado', {
        target: interaction.guildId,
        details: { ativo: previous ? 0 : 1 },
      });
      return interaction.update(streakPanel(
        interaction.guildId,
        previous ? 'Winstreak desativado.' : 'Winstreak ativado.',
      ));
    }

    if (action === 'save' && interaction.isModalSubmit()) {
      const bonusRaw = interaction.fields.getTextInputValue('bonus').trim();
      const startRaw = interaction.fields.getTextInputValue('start').trim();
      if (!/^\d+$/.test(bonusRaw) || !/^\d+$/.test(startRaw)) {
        return fail(interaction, 'Informe números inteiros válidos.');
      }
      const bonus = Number(bonusRaw);
      const start = Number(startRaw);
      if (!Number.isSafeInteger(bonus) || bonus < 0 || bonus > 10_000_000) {
        return fail(interaction, 'O bônus deve estar entre 0 e 10.000.000 Elo.');
      }
      if (!Number.isSafeInteger(start) || start < 1 || start > 1000) {
        return fail(interaction, 'A streak deve começar entre a 1ª e a 1000ª vitória seguida.');
      }

      const before = elo.getConfig(interaction.guildId);
      elo.setConfig(interaction.guildId, 'streak_bonus', bonus);
      elo.setConfig(interaction.guildId, 'streak_bonus_inicio', start);
      await logAudit(interaction, 'elo_bonus_streak_configurado', {
        target: interaction.guildId,
        details: {
          bonus_anterior: before.streak_bonus,
          bonus_novo: bonus,
          inicio_anterior: before.streak_bonus_inicio,
          inicio_novo: start,
        },
      });
      return interaction.update(streakPanel(
        interaction.guildId,
        `Configuração atualizada: **${bonus} Elo** a partir da **${start}ª vitória seguida**.`,
      ));
    }

    return undefined;
  },
};
