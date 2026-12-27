// Interpreta emojis digitados pelo usuario: unicode (📰) ou personalizado (<:nome:123...>).
const CUSTOM = /^<(a?):(\w{2,32}):(\d{17,20})>$/;
const KEYCAP = /^[#*0-9]️?⃣$/u;
const UNICODE = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}‍️]{1,16}$/u;
const HAS_PICTO = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

// Retorna { name, id?, animated? } ou null se nao for um emoji valido.
function parseEmoji(input) {
  const s = String(input ?? '').trim();
  if (!s) return null;
  const custom = s.match(CUSTOM);
  if (custom) return { animated: custom[1] === 'a', name: custom[2], id: custom[3] };
  if (KEYCAP.test(s)) return { name: s };
  if (UNICODE.test(s) && HAS_PICTO.test(s)) return { name: s };
  return null;
}

// Emoji da API -> texto editavel (o inverso de parseEmoji)
function emojiToText(emoji) {
  if (!emoji) return '';
  return emoji.id ? `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>` : (emoji.name ?? '');
}

// Chave usada para comparar emojis de reacao (ignora o seletor de variacao).
function emojiKey(emoji) {
  return emoji.id ?? String(emoji.name ?? '').replace(/️/g, '');
}

module.exports = { parseEmoji, emojiToText, emojiKey };
