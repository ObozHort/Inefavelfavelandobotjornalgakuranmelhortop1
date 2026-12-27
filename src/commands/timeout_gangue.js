const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const store = require('../store');
const { isStaff, isAdmin } = require('../utils/permissions');
const { errorEmbed, successEmbed, baseEmbed } = require('../utils/embeds');
const { COLORS } = require('../config');
const { logAudit } = require('../utils/audit');

const ephemeral = { flags: MessageFlags.Ephemeral };
const MAX_HOURS = 720;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('timeout_gangue')
    .setDescription('Tempo de espera depois de sair de uma gangue ou de uma vaga de aliado oficial')
    .setDefaultMemberPermissions(null)
    .addSubcommand((s) => s.setName('ver').setDescription('Mostra o tempo de espera que está valendo'))
    .addSubcommand((s) =>
      s
        .setName('definir')
        .setDescription('Define o tempo de espera em horas (somente administradores; 0 desliga)')
        .addIntegerOption((o) => o.setName('horas').setDescription(`0 a ${MAX_HOURS}`).setMinValue(0).setMaxValue(MAX_HOURS).setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('liberar')
        .setDescription('Libera um jogador da espera, para ele entrar em outra gangue agora (staff)')
        .addUserOption((o) => o.setName('usuario').setDescription('Quem será liberado').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('consultar')
        .setDescription('Vê se um jogador está em espera (staff)')
        .addUserOption((o) => o.setName('usuario').setDescription('Quem consultar').setRequired(true)),
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;
    const fail = (text) => interaction.reply({ embeds: [errorEmbed(text)], ...ephemeral });

    if (sub === 'ver') {
      const h = store.timeoutHours(guildId);
      return interaction.reply({
        embeds: [successEmbed(h ? `Quem sai de uma gangue (ou de uma vaga de aliado oficial) espera **${h} h** para entrar em outra.` : 'O tempo de espera está **desligado**.')],
        ...ephemeral,
      });
    }

    if (sub === 'definir') {
      if (!isAdmin(interaction.member)) return fail('Apenas administradores podem mudar o tempo de espera.');
      const h = interaction.options.getInteger('horas');
      store.setTimeoutHours(guildId, h);
      await logAudit(interaction, 'timeout_definido', { target: guildId, details: { horas: h } });
      return interaction.reply({ embeds: [successEmbed(h ? `Tempo de espera agora é de **${h} h**. Vale para quem sair daqui em diante.` : 'Tempo de espera **desligado**.')], ...ephemeral });
    }

    if (!isStaff(interaction.member)) return fail('Apenas a staff pode usar esse comando.');
    const target = interaction.options.getUser('usuario');

    if (sub === 'liberar') {
      store.clearCooldown(guildId, target.id);
      await logAudit(interaction, 'timeout_liberado', { target: target.id, details: { usuario: target.tag } });
      return interaction.reply({ embeds: [successEmbed(`${target} foi liberado e já pode entrar em outra gangue (ou vaga de aliado).`)], ...ephemeral, allowedMentions: { parse: [] } });
    }

    const m = store.cooldownUntil(guildId, target.id, 'member');
    const a = store.cooldownUntil(guildId, target.id, 'ally');
    const fmt = (t) => (t ? `em espera até <t:${Math.floor(t / 1000)}:f>` : 'livre');
    return interaction.reply({
      embeds: [baseEmbed({ title: 'Tempo de espera', color: COLORS.main, description: `${target}\n• Vaga de membro: ${fmt(m)}\n• Vaga de aliado oficial: ${fmt(a)}` })],
      ...ephemeral,
      allowedMentions: { parse: [] },
    });
  },
};
