// Apoio para editar mensagens que o bot ja enviou (/edit_embed e /edit_botoes).
const { EmbedBuilder, MessageFlags } = require('discord.js');

const LINK = /discord(?:app)?\.com\/channels\/(\d+)\/(\d+)\/(\d+)/;
const baseUrl = (u) => String(u).split('?')[0];

// Acha a mensagem a partir de um ID ou link. Retorna { message } ou { error }.
async function resolveMessage(interaction, ref, fallbackChannel) {
  const value = String(ref).trim();
  let channel = fallbackChannel ?? interaction.channel;
  let messageId;

  const link = value.match(LINK);
  if (link) {
    if (link[1] !== interaction.guildId) return { error: 'Esse link e de outro servidor.' };
    channel = await interaction.guild.channels.fetch(link[2]).catch(() => null);
    messageId = link[3];
  } else if (/^\d{15,25}$/.test(value)) {
    messageId = value;
  } else {
    return {
      error:
        'Informe o ID da mensagem ou o link dela (botao direito na mensagem > Copiar link da mensagem).',
    };
  }

  if (!channel?.messages) return { error: 'Nao encontrei esse canal.' };
  const message = await channel.messages.fetch(messageId).catch(() => null);
  if (!message) {
    return {
      error: `Nao encontrei essa mensagem em ${channel}. Se ela esta em outro canal, informe o canal ou use o link da mensagem.`,
    };
  }
  if (message.author.id !== interaction.client.user.id) {
    return { error: 'So e possivel editar mensagens enviadas pelo proprio bot.' };
  }
  return { message };
}

const isV2 = (message) => message.flags?.has(MessageFlags.IsComponentsV2) ?? false;
const componentsJson = (message) => message.components.map((c) => c.toJSON());

// Procura, entre os anexos da mensagem, o que corresponde a uma URL do CDN.
const findAttachment = (url, message) =>
  message.attachments?.find((a) => baseUrl(a.url) === baseUrl(url) || baseUrl(a.proxyURL ?? '') === baseUrl(url)) ??
  null;

// Prepara o JSON lido da API para ser reenviado numa edicao.
function cleanComponents(json, message) {
  const clone = structuredClone(json);
  const visit = (nodes) => {
    for (const n of nodes ?? []) {
      delete n.id;
      if (n.type === 12) {
        n.items = n.items.map((item) => {
          const att = findAttachment(item.media.url, message);
          const out = { media: { url: att ? `attachment://${att.name}` : item.media.url } };
          if (item.description) out.description = item.description;
          if (item.spoiler) out.spoiler = true;
          return out;
        });
      }
      if (n.accessory) visit([n.accessory]);
      if (n.components) visit(n.components);
    }
  };
  visit(clone);
  return clone;
}

// Percorre todos os botoes, em ordem, chamando cb(botao, indice).
function forEachButton(nodes, cb, state = { i: 0 }) {
  for (const n of nodes ?? []) {
    if (n.type === 2) {
      cb(n, state.i++);
      continue;
    }
    if (n.accessory?.type === 2) cb(n.accessory, state.i++);
    if (n.components) forEachButton(n.components, cb, state);
  }
}

function findButton(json, index) {
  let found = null;
  forEachButton(json, (b, i) => {
    if (i === index) found = b;
  });
  return found;
}

// ---------- Container (paineis com botoes) ----------
// Estrutura criada por panel(): [## titulo\ndescricao] [campos] [imagem] [-# rodape] [botoes]

const isFooter = (k) => k.type === 10 && k.content.startsWith('-# ');
const findLastIndex = (arr, fn) => {
  for (let i = arr.length - 1; i >= 0; i--) if (fn(arr[i])) return i;
  return -1;
};

function readContainer(json) {
  const container = json.find((c) => c.type === 17);
  if (!container) return null;
  const kids = container.components;

  let title = '';
  let description = '';
  const head = kids[0]?.type === 10 && !isFooter(kids[0]) ? kids[0] : null;
  if (head) {
    if (head.content.startsWith('## ')) {
      const nl = head.content.indexOf('\n');
      title = nl === -1 ? head.content.slice(3) : head.content.slice(3, nl);
      description = nl === -1 ? '' : head.content.slice(nl + 1);
    } else {
      description = head.content;
    }
  }

  const gallery = kids.find((k) => k.type === 12);
  const footer = kids.find(isFooter);
  return {
    color: container.accent_color ?? null,
    title,
    description,
    image: gallery?.items?.[0]?.media?.url ?? '',
    footer: footer ? footer.content.slice(3) : '',
  };
}

// Posicao para inserir imagem/rodape: antes do separador que precede os botoes.
function insertIndex(kids) {
  const row = kids.findIndex((k) => k.type === 1);
  if (row === -1) return kids.length;
  return kids[row - 1]?.type === 14 ? row - 1 : row;
}

// values: { title, description, color (numero|null=manter), image (undefined=manter, ''=remover), footer ('' = remover) }
function applyContainer(json, values) {
  const clone = structuredClone(json);
  const container = clone.find((c) => c.type === 17);
  const kids = container.components;

  if (values.color != null) container.accent_color = values.color;

  // cabecalho
  const hasHead = kids[0]?.type === 10 && !isFooter(kids[0]);
  const headText = [values.title ? `## ${values.title}` : null, values.description || null]
    .filter(Boolean)
    .join('\n');
  if (hasHead && headText) kids[0].content = headText;
  else if (hasHead) kids.splice(0, 1);
  else if (headText) kids.unshift({ type: 10, content: headText });

  // imagem
  if (values.image !== undefined) {
    const gi = kids.findIndex((k) => k.type === 12);
    const gallery = { type: 12, items: [{ media: { url: values.image } }] };
    if (values.image === '') {
      if (gi !== -1) kids.splice(gi, 1);
    } else if (gi !== -1) {
      kids[gi] = gallery;
    } else {
      const fi = findLastIndex(kids, isFooter);
      kids.splice(fi !== -1 ? fi : insertIndex(kids), 0, gallery);
    }
  }

  // rodape
  const fi = findLastIndex(kids, isFooter);
  if (values.footer === '') {
    if (fi !== -1) kids.splice(fi, 1);
  } else if (fi !== -1) {
    kids[fi].content = `-# ${values.footer}`;
  } else {
    kids.splice(insertIndex(kids), 0, { type: 10, content: `-# ${values.footer}` });
  }

  return clone;
}

// ---------- Embed classica ----------

function applyEmbed(embed, values, message) {
  const b = EmbedBuilder.from(embed);
  b.setTitle(values.title || null);
  b.setDescription(values.description || null);
  if (values.color != null) b.setColor(values.color);

  const current = embed.image?.url;
  const att = current ? findAttachment(current, message) : null;
  if (values.image !== undefined) b.setImage(values.image || null);
  else if (att) b.setImage(`attachment://${att.name}`); // mantem a imagem anexada

  b.setFooter(values.footer ? { text: values.footer, iconURL: embed.footer?.iconURL } : null);
  return b;
}

// "#5865F2" -> numero; vazio -> null (manter); invalido -> false
function parseColor(input) {
  const s = String(input ?? '').trim();
  if (!s) return null;
  const m = s.match(/^#?([0-9a-f]{6})$/i);
  return m ? parseInt(m[1], 16) : false;
}

const colorToHex = (n) => (typeof n === 'number' ? `#${n.toString(16).padStart(6, '0')}` : '');

module.exports = {
  resolveMessage,
  isV2,
  componentsJson,
  cleanComponents,
  findAttachment,
  forEachButton,
  findButton,
  readContainer,
  applyContainer,
  applyEmbed,
  parseColor,
  colorToHex,
};
