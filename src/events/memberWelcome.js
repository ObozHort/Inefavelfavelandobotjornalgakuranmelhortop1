const { AttachmentBuilder, Events } = require('discord.js');
const db = require('../db');
const { panel, msg } = require('../utils/ui');
const { getWelcomeSettings, welcomeTextBlocks } = require('../commands/mensagem');
const { resolveImage } = require('../utils/welcomeAssets');

module.exports = {
  name: Events.GuildMemberAdd,
  async execute(member) {
    const guild = db.getGuild(member.guild.id);
    const channelId = guild.settings.channels.entrada;
    if (!channelId) return;
    const channel = await member.guild.channels.fetch(channelId).catch((err) => {
      console.error(`[entrada] não consegui localizar o canal ${channelId}:`, err);
      return null;
    });
    if (!channel?.send) {
      console.error(`[entrada] o canal configurado ${channelId} não permite envio.`);
      return;
    }

    const previousWelcomeSettings = guild.settings.welcome;
    const settings = getWelcomeSettings(member.guild.id);
    if (!previousWelcomeSettings || previousWelcomeSettings.avatarSizeVersion !== 1) db.save();
    const resolveConfiguredImage = async (kind, asset, url) => {
      try {
        const resolved = await resolveImage(member.guild.id, kind, asset, url);
        if (resolved && !asset) {
          if (kind === 'image') settings.imageAsset = { name: resolved.name, contentType: resolved.contentType };
          else settings.bannerAsset = { name: resolved.name, contentType: resolved.contentType };
          db.save();
        }
        return resolved;
      } catch (error) {
        console.error(`[entrada] não consegui carregar a imagem ${kind} para ${member.guild.id}:`, error);
        return null;
      }
    };
    const [mainImage, banner] = await Promise.all([
      resolveConfiguredImage('image', settings.imageAsset, settings.imageUrl),
      resolveConfiguredImage('banner', settings.bannerAsset, settings.bannerUrl),
    ]);
    const mainImageUrl = mainImage ? `attachment://${mainImage.name}` : settings.imageUrl;
    const bannerUrl = banner ? `attachment://${banner.name}` : settings.bannerUrl;
    const description = String(settings.text)
      .replaceAll('{user}', `<@${member.id}>`)
      .replaceAll('{server}', member.guild.name)
      .replaceAll('{count}', String(member.guild.memberCount));
    const avatarSize = settings.avatarSize === 'small' ? 'small' : 'large';
    const avatarUrl = member.user.displayAvatarURL({
      extension: 'png',
      size: avatarSize === 'small' ? 128 : 512,
    });
    const headerImage = avatarSize === 'small'
      ? avatarUrl
      : mainImageUrl && settings.imagePosition !== 'large'
        ? mainImageUrl
        : undefined;
    const imageGroups = [
      ...(mainImageUrl && (settings.imagePosition === 'large' || avatarSize === 'small') ? [[mainImageUrl]] : []),
      ...(avatarSize === 'large' ? [[avatarUrl]] : []),
      ...(bannerUrl ? [[bannerUrl]] : []),
    ];
    const files = [mainImage, banner]
      .filter(Boolean)
      .map((image) => new AttachmentBuilder(image.buffer, { name: image.name }));
    try {
      await channel.send(msg(panel({
        title: `👋 Bem-vindo(a) a ${member.guild.name}!`,
        blocks: welcomeTextBlocks(description),
        color: Number.parseInt(String(settings.color).replace('#', ''), 16),
        thumbnail: headerImage,
        imageGroups,
      }), {
        allowedMentions: { users: [member.id] },
        files,
      }));
    } catch (err) {
      console.error(`[entrada] não consegui enviar boas-vindas para ${member.id}:`, err);
    }
  },
};
