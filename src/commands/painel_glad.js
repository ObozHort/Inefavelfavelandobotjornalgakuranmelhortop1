const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const { callPanel } = require('../utils/gladPanels');
const { isStaff } = require('../utils/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('painel_glad')
    .setDescription('Envia neste canal o painel "Chamar Glad"')
    .setDefaultMemberPermissions(null),

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff ou administradores podem enviar painéis.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.channel.send(msg(callPanel()));
    return interaction.reply({
      embeds: [successEmbed('Painel da Glad enviado neste canal.')],
      flags: MessageFlags.Ephemeral,
    });
  },
};
