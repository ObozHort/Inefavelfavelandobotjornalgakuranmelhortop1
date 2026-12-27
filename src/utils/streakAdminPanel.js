const {
  ActionRowBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const elo = require('../eloStore');
const { panel, btn, msg } = require('./ui');

function streakPanel(guildId, notice = null) {
  const cfg = elo.getConfig(guildId);
  const active = cfg.streak_bonus_ativo !== 0;
  const bonus = cfg.streak_bonus ?? 100;
  const start = Math.max(1, cfg.streak_bonus_inicio ?? 2);
  return msg(panel({
    title: '🔥 Configuração de Winstreak',
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Estado: **${active ? 'ATIVADO' : 'DESATIVADO'}**\n` +
      `Bônus: **${bonus} Elo** por vitória consecutiva elegível.\n` +
      `Começa a partir da **${start}ª vitória seguida**.`,
    fields: [
      { name: 'Exemplo', value: active
        ? `Na ${start}ª vitória seguida ganha bônus; da ${start + 1}ª em diante o bônus aumenta a cada vitória.`
        : 'O bônus de sequência está desligado e não aumenta o Elo.' },
    ],
    buttons: [
      btn({ id: 'streak:edit', label: 'Editar bônus e início', emoji: '✏️', style: ButtonStyle.Primary }),
      btn({
        id: 'streak:toggle',
        label: active ? 'Desativar streak' : 'Ativar streak',
        emoji: active ? '⏸️' : '▶️',
        style: active ? ButtonStyle.Danger : ButtonStyle.Success,
      }),
    ],
  }), { ephemeral: true, allowedMentions: { parse: [] } });
}

function streakModal(guildId) {
  const cfg = elo.getConfig(guildId);
  const input = (id, label, value) => new ActionRowBuilder().addComponents(
    new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMinLength(1)
      .setMaxLength(8)
      .setValue(String(value)),
  );
  return new ModalBuilder()
    .setCustomId('streak:save')
    .setTitle('Configurar winstreak')
    .addComponents(
      input('bonus', 'Elo extra por vitória elegível', cfg.streak_bonus ?? 100),
      input('start', 'A partir de qual vitória seguida', Math.max(1, cfg.streak_bonus_inicio ?? 2)),
    );
}

module.exports = { streakPanel, streakModal };
