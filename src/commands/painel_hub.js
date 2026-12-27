const { SlashCommandBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');
const { isStaff } = require('../utils/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('painel_hub')
    .setDescription('Envia neste canal o painel com o botao que abre o hub')
    .setDefaultMemberPermissions(null),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem enviar painéis.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const container = panel({
      title: `🏯 ${interaction.guild.name.toUpperCase()}`,
      description: 'Clique abaixo para abrir o seu hub: seu status, sua gangue, o ranking e as partidas. Só você vê o que abrir.',
      buttons: [btn({ id: 'hub:new', label: 'Abrir hub', emoji: '🏯', style: ButtonStyle.Primary })],
    });
    await interaction.channel.send(msg(container));
    return interaction.reply({ embeds: [successEmbed('Painel do hub enviado neste canal.')], flags: MessageFlags.Ephemeral });
  },
};
