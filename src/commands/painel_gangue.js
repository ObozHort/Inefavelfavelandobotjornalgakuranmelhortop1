const { SlashCommandBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');
const { isStaff } = require('../utils/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('painel_gangue')
    .setDescription('Envia neste canal o painel para adicionar ou remover gangue')
    .setDefaultMemberPermissions(null),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem enviar painéis.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const container = panel({
      title: '🏴 Gangues',
      description:
        'Registre ou remova a sua gangue por aqui.\n\n' +
        '➕ **Adicionar gangue** — o bot vai te chamar no privado para iniciar o alistamento. ' +
        'Depois de preenchido, a administracao analisa o pedido.\n' +
        '➖ **Remover gangue** — apaga o cargo e o anuncio da sua gangue.',
      buttons: [
        btn({ id: 'gang:add', label: 'Adicionar gangue', emoji: '➕', style: ButtonStyle.Success }),
        btn({ id: 'gang:remove', label: 'Remover gangue', emoji: '➖', style: ButtonStyle.Danger }),
      ],
    });

    await interaction.channel.send(msg(container));
    return interaction.reply({
      embeds: [successEmbed('Painel de gangues enviado neste canal.')],
      flags: MessageFlags.Ephemeral,
    });
  },
};
