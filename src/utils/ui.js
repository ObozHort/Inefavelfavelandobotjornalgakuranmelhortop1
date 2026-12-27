// Painel visual com botoes DENTRO da "embed".
//
// O Discord nao permite botoes dentro de uma embed classica: os botoes sempre
// aparecem abaixo dela. A solucao oficial e o Container (Components V2): um
// quadro com barra de cor lateral, igual a uma embed, que aceita texto,
// imagem e botoes dentro dele. Use panel() para montar e msg() para enviar.
//
// Regras do Discord para mensagens Components V2:
//  - nao pode ter `content` nem `embeds` na mesma mensagem (use text() para
//    texto solto, como uma mencao que precisa notificar alguem);
//  - ao editar/atualizar uma mensagem assim, mande o flag de novo (msg() faz isso).
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const { COLORS } = require('../config');

const clip = (value, max) => {
  const s = String(value);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

// Botao. Com `url` vira botao de link (nao precisa de id).
function btn({ id, label, emoji, style = ButtonStyle.Secondary, disabled = false, url }) {
  const b = new ButtonBuilder()
    .setLabel(label)
    .setStyle(url ? ButtonStyle.Link : style)
    .setDisabled(disabled);
  if (emoji) b.setEmoji(emoji);
  if (url) b.setURL(url);
  else b.setCustomId(id);
  return b;
}

// Texto solto fora do container (ex.: mencao que precisa notificar).
const text = (content) => new TextDisplayBuilder().setContent(clip(content, 1000));

function panel({
  title,
  description,
  color = COLORS.main,
  fields = [],
  image,
  images = [],
  imageGroups = [],
  profiles = [], // [{ text, thumbnail }]: linhas de pessoas com avatar
  thumbnail, // miniatura ao lado do titulo/descricao
  sections = [], // [{ text, button }]: texto com um botao ao lado (ex.: menu do hub)
  blocks = [], // [texto]: cada bloco vem depois de uma linha divisoria (telas com varias secoes)
  footer,
  buttons = [],
  rows = [], // outras linhas interativas (ex.: menu de selecao)
} = {}) {
  const container = new ContainerBuilder().setAccentColor(color);

  const head = [title ? `## ${title}` : null, description].filter(Boolean).join('\n');
  if (head && thumbnail) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(head, 1500)))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail)),
    );
  } else if (head) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(head, 1500)));
  }

  for (const b of blocks) {
    if (!b) continue;
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    );
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(b, 1800)));
  }

  for (const s of sections) {
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small),
    );
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(s.text, 600)))
        .setButtonAccessory(s.button),
    );
  }

  for (const profile of profiles) {
    if (!profile?.text || !profile.thumbnail) continue;
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(profile.text, 600)))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(profile.thumbnail)),
    );
  }

  if (fields.length) {
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small),
    );
    const body = fields.map((f) => `**${f.name}**\n${clip(f.value, 900)}`).join('\n\n');
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
  }

  const galleryImages = [...new Set([image, ...images].filter(Boolean))].slice(0, 10);
  if (galleryImages.length) {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(...galleryImages.map((url) => (item) => item.setURL(url))),
    );
  }
  for (const group of imageGroups) {
    const groupImages = [...new Set((Array.isArray(group) ? group : [group]).filter(Boolean))].slice(0, 10);
    if (groupImages.length) {
      container.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(...groupImages.map((url) => (item) => item.setURL(url))),
      );
    }
  }

  if (footer) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${clip(footer, 200)}`));
  }

  if (buttons.length || rows.length) {
    container.addSeparatorComponents(
      new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small),
    );
    for (const row of rows) container.addActionRowComponents(row);
    if (buttons.length) {
      container.addActionRowComponents(new ActionRowBuilder().addComponents(...buttons));
    }
  }

  return container;
}

// Monta o payload de envio/edicao com o flag de Components V2.
function msg(components, { ephemeral = false, ...rest } = {}) {
  return {
    components: Array.isArray(components) ? components : [components],
    flags: ephemeral
      ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
      : MessageFlags.IsComponentsV2,
    ...rest,
  };
}

module.exports = { panel, btn, text, msg };
