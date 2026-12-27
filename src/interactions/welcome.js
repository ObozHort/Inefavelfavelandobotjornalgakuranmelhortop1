const {
  ActionRowBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const db = require('../db');
const { isAdmin } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { panel, btn, msg } = require('../utils/ui');
const { getWelcomeSettings, welcomePanel } = require('../commands/mensagem');
const { removeImage } = require('../utils/welcomeAssets');

const ephemeral = { flags: MessageFlags.Ephemeral };

function appendWelcomeToken(text, token) {
  const current = String(text ?? '').trimEnd();
  const updated = `${current}${current ? ' ' : ''}${token}`;
  if (updated.length > 4000) return null;
  return updated;
}

function editModal(settings) {
  return new ModalBuilder()
    .setCustomId('welcome:save')
    .setTitle('Mensagem de entrada')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('text')
          .setLabel('Texto ({user}, {server}, {count})')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Use os menus do painel para inserir emojis e canais clicáveis.')
          .setMaxLength(4000)
          .setValue(settings.text)
          .setRequired(true),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('color')
          .setLabel('Cor hexadecimal (#RRGGBB)')
          .setStyle(TextInputStyle.Short)
          .setMaxLength(7)
          .setValue(settings.color)
          .setRequired(true),
      ),
    );
}

function uploadPrompt(kind) {
  const isBanner = kind === 'banner';
  return panel({
    title: isBanner ? '🌄 Banner da mensagem de entrada' : '🖼️ Imagem da mensagem de entrada',
    description: 'Envie PNG, JPG, GIF, WEBP ou AVIF neste canal como anexo nos próximos 2 minutos. Tamanho máximo: 8 MB.',
    buttons: [
      btn({
        id: isBanner ? 'welcome:clear_banner' : 'welcome:clear',
        label: isBanner ? 'Remover banner' : 'Cancelar/remover imagem',
        emoji: '🗑️',
        style: ButtonStyle.Danger,
      }),
    ],
  });
}

module.exports = {
  prefix: 'welcome',
  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ embeds: [errorEmbed('Apenas administradores podem configurar a mensagem de entrada.')], ...ephemeral });
    }
    const [, action, argument] = interaction.customId.split(':');
    const settings = getWelcomeSettings(interaction.guildId);

    if (action === 'edit') return interaction.showModal(editModal(settings));
    if (action === 'emoji' && interaction.isStringSelectMenu()) {
      const emoji = interaction.guild.emojis.cache.get(interaction.values[0]);
      if (!emoji) {
        return interaction.reply({ embeds: [errorEmbed('Esse emoji não está mais disponível neste servidor.')], ...ephemeral });
      }
      const token = `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
      const text = appendWelcomeToken(settings.text, token);
      if (text == null) {
        return interaction.reply({ embeds: [errorEmbed('O texto já atingiu o limite de 4000 caracteres.')], ...ephemeral });
      }
      settings.text = text;
      db.save();
      return interaction.update(msg(welcomePanel(interaction.guildId, interaction.guild, Number(argument))));
    }
    if (action === 'channel' && interaction.isChannelSelectMenu()) {
      const channelId = interaction.values[0];
      const channel = interaction.guild.channels.cache.get(channelId);
      if (!channel || channel.guildId !== interaction.guildId ||
          ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
        return interaction.reply({ embeds: [errorEmbed('Selecione um canal de texto deste servidor.')], ...ephemeral });
      }
      const text = appendWelcomeToken(settings.text, `<#${channel.id}>`);
      if (text == null) {
        return interaction.reply({ embeds: [errorEmbed('O texto já atingiu o limite de 4000 caracteres.')], ...ephemeral });
      }
      settings.text = text;
      db.save();
      return interaction.update(msg(welcomePanel(interaction.guildId, interaction.guild)));
    }
    if (action === 'emoji_page') {
      return interaction.update(msg(welcomePanel(interaction.guildId, interaction.guild, Number(argument))));
    }
    if (action === 'image' || action === 'banner') {
      const { pendingWelcomeUploads, uploadKey } = require('../utils/welcomeUploads');
      const uploadKeyForUser = uploadKey(interaction.guildId, interaction.user.id);
      pendingWelcomeUploads.set(uploadKeyForUser, {
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        kind: action,
        expiresAt: Date.now() + 2 * 60_000,
      });
      setTimeout(() => {
        const pending = pendingWelcomeUploads.get(uploadKeyForUser);
        if (pending?.expiresAt <= Date.now()) {
          pendingWelcomeUploads.delete(uploadKeyForUser);
        }
      }, 2 * 60_000).unref?.();
      return interaction.reply({ ...msg(uploadPrompt(action), { ephemeral: true }) });
    }
    if (action === 'avatar_size' && interaction.isStringSelectMenu()) {
      if (!['small', 'large'].includes(interaction.values[0])) {
        return interaction.reply({ embeds: [errorEmbed('Escolha um tamanho válido para o avatar.')], ...ephemeral });
      }
      settings.avatarSize = interaction.values[0];
      db.save();
      return interaction.update(msg(welcomePanel(interaction.guildId, interaction.guild)));
    }
    if (action === 'position') {
      settings.imagePosition = settings.imagePosition === 'large' ? 'thumbnail' : 'large';
      db.save();
      return interaction.update(msg(welcomePanel(interaction.guildId, interaction.guild)));
    }
    if (action === 'clear') {
      await removeImage(interaction.guildId, 'image', settings.imageAsset);
      settings.imageUrl = null;
      settings.imageAsset = null;
      db.save();
      return interaction.update(msg(welcomePanel(interaction.guildId, interaction.guild)));
    }
    if (action === 'clear_banner') {
      await removeImage(interaction.guildId, 'banner', settings.bannerAsset);
      settings.bannerUrl = null;
      settings.bannerAsset = null;
      db.save();
      return interaction.update(msg(welcomePanel(interaction.guildId, interaction.guild)));
    }
    if (action === 'save' && interaction.isModalSubmit()) {
      const text = interaction.fields.getTextInputValue('text').trim();
      const color = interaction.fields.getTextInputValue('color').trim();
      if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
        return interaction.reply({ embeds: [errorEmbed('A cor deve estar no formato hexadecimal #RRGGBB.')], ...ephemeral });
      }
      settings.text = text;
      settings.color = color.toUpperCase();
      db.save();
      return interaction.reply({
        embeds: [successEmbed('Texto e cor da mensagem de entrada foram salvos. Use `/mensagem entrada` para abrir o painel atualizado.')],
        ...ephemeral,
      });
    }
    return undefined;
  },
};
