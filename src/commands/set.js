const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const store = require('../store');
const { isStaff } = require('../utils/permissions');
const { errorEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('set')
    .setDescription('Altera configurações de uma gangue')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('imgang')
        .setDescription('Altera a foto ou GIF de uma gangue')
        .addStringOption((option) =>
          option
            .setName('gangue')
            .setDescription('Gangue que terá a imagem alterada')
            .setRequired(true)
            .setAutocomplete(true),
        ),
    ),

  async autocomplete(interaction) {
    if (!isStaff(interaction.member)) return interaction.respond([]);
    const focused = interaction.options.getFocused().toLowerCase();
    const choices = store.listApproved(interaction.guildId)
      .filter((gang) => gang.name.toLowerCase().includes(focused))
      .slice(0, 25)
      .map((gang) => ({ name: gang.name.slice(0, 100), value: gang.id }));
    return interaction.respond(choices);
  },

  async execute(interaction) {
    if (!isStaff(interaction.member)) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas a staff pode alterar a imagem de uma gangue.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (interaction.options.getSubcommand() !== 'imgang') return undefined;
    const gangId = interaction.options.getString('gangue');
    const gang = store.getGang(gangId);
    if (!gang || gang.guildId !== interaction.guildId || gang.status !== 'approved') {
      return interaction.reply({
        embeds: [errorEmbed('Selecione uma gangue aprovada deste servidor.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    return interaction.reply(msg(panel({
      title: `🖼️ Imagem da gangue ${gang.name}`,
      description: 'O painel é privado. Clique no botão e depois envie uma imagem ou GIF anexado no chat deste canal.',
      thumbnail: gang.photoUrl || undefined,
      buttons: [
        btn({ id: `imgang:upload:${gang.id}`, label: 'Enviar imagem no chat', emoji: '📤' }),
      ],
    }), { ephemeral: true, allowedMentions: { parse: [] } }));
  },
};
