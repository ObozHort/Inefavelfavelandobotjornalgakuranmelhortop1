const { SlashCommandBuilder } = require('discord.js');
const { baseEmbed, errorEmbed } = require('../utils/embeds');
const gangs = require('../utils/gangs');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('membros')
    .setDescription('Mostra quantos membros e quantos bots um servidor tem')
    .addStringOption((o) =>
      o
        .setName('convite')
        .setDescription('Link de convite de outro servidor (vazio = este servidor)')
        .setRequired(false),
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const invite = interaction.options.getString('convite');

    // ---- este servidor ----
    if (!invite) {
      const c = await gangs.guildCounts(interaction.guild);
      const embed = baseEmbed({ title: `👥 ${interaction.guild.name}` }).addFields(
        { name: 'Total', value: `${c.total}`, inline: true },
        { name: 'Humanos', value: `${c.humans}`, inline: true },
        { name: 'Bots', value: `${c.bots}`, inline: true },
      );
      return interaction.editReply({ embeds: [embed] });
    }

    // ---- outro servidor, por convite ----
    const code = gangs.parseInviteCode(invite);
    if (!code) {
      return interaction.editReply({
        embeds: [errorEmbed('Convite invalido. Use um link como `https://discord.gg/abc123`.')],
      });
    }

    const info = await gangs.inspectInvite(interaction.client, code);
    if (info.state === 'invalid') {
      return interaction.editReply({ embeds: [errorEmbed('Esse convite nao existe ou expirou.')] });
    }
    if (info.state === 'error') {
      return interaction.editReply({
        embeds: [errorEmbed('Nao consegui consultar o convite agora. Tente de novo em instantes.')],
      });
    }

    const embed = baseEmbed({ title: `👥 ${info.guildName}` });
    if (info.exact) {
      embed.addFields(
        { name: 'Total', value: `${info.exact.total}`, inline: true },
        { name: 'Humanos', value: `${info.exact.humans}`, inline: true },
        { name: 'Bots', value: `${info.exact.bots}`, inline: true },
      );
    } else {
      embed.addFields(
        { name: 'Total (aprox.)', value: `${info.approxMembers ?? 'indisponivel'}`, inline: true },
        { name: 'Online (aprox.)', value: `${info.approxOnline ?? 'indisponivel'}`, inline: true },
        { name: 'Bots', value: 'indisponivel', inline: true },
      );
      embed.setFooter({
        text: 'O Discord so informa o total aproximado. Para contar bots, o bot precisa estar no servidor.',
      });
    }
    embed.addFields({
      name: 'Convite',
      value: info.permanent ? '✅ Permanente' : '⚠️ Expira em breve',
    });
    return interaction.editReply({ embeds: [embed] });
  },
};
