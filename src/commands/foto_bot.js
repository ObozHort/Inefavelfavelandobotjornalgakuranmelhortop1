const { SlashCommandBuilder } = require('discord.js');
const { startBotProfileUpload } = require('../utils/botProfileUploads');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('foto_bot')
    .setDescription('Altera a foto do bot somente neste servidor'),
  execute(interaction) {
    return startBotProfileUpload(interaction, 'avatar');
  },
};
