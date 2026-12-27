const { SlashCommandBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');
const { isStaff } = require('../utils/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('painel_telagem')
    .setDescription('Envia o painel para solicitar uma telagem por suspeita de hack')
    .setDefaultMemberPermissions(null),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem enviar painéis.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const container = panel({
      title: '🖥️ Solicitar telagem',
      description:
        'Suspeita de hack em uma partida de **Glad, 1v1 ou 2v2**? Abra um canal privado para chamar um telador.\n\n' +
        'Clique no botão abaixo e aguarde o atendimento.',
      buttons: [
        btn({
          id: 'ticket:open:telagem',
          label: 'Chamar um telador',
          emoji: '🖥️',
          style: ButtonStyle.Danger,
        }),
      ],
    });

    await interaction.channel.send(msg(container));
    return interaction.reply({
      embeds: [successEmbed('Painel de telagem enviado neste canal.')],
      flags: MessageFlags.Ephemeral,
    });
  },
};
