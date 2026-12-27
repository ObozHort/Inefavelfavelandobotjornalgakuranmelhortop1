const { SlashCommandBuilder } = require('discord.js');
const { startBotProfileUpload } = require('../utils/botProfileUploads');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('banner_bot')
    .setDescription('Altera o banner do bot somente neste servidor'),
  execute(interaction) {
    return startBotProfileUpload(interaction, 'banner');
  },
};
