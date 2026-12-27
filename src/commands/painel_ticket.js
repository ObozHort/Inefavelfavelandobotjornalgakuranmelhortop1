const { SlashCommandBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');
const { isStaff } = require('../utils/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('painel_ticket')
    .setDescription('Envia neste canal o painel para abrir tickets')
    .setDefaultMemberPermissions(null),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem enviar painéis.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const container = panel({
      title: '🎫 Central de Atendimento',
      description:
        'Escolha uma das opcoes abaixo para abrir um ticket.\n\n' +
        '🛠️ **Suporte** — duvidas, denuncias e problemas.\n' +
        '📰 **Quero ser jornalista** — preencha o formulario de recrutamento.\n' +
        '🤝 **Parceria** — fale com a equipe sobre uma parceria.',
      buttons: [
        btn({ id: 'ticket:open:suporte', label: 'Suporte', emoji: '🛠️', style: ButtonStyle.Primary }),
        btn({
          id: 'ticket:open:recrutamento',
          label: 'Quero ser jornalista',
          emoji: '📰',
          style: ButtonStyle.Success,
        }),
        btn({
          id: 'ticket:open:parceria',
          label: 'Parceria',
          emoji: '🤝',
          style: ButtonStyle.Secondary,
        }),
      ],
    });

    await interaction.channel.send(msg(container));
    return interaction.reply({
      embeds: [successEmbed('Painel enviado neste canal.')],
      flags: MessageFlags.Ephemeral,
    });
  },
};
