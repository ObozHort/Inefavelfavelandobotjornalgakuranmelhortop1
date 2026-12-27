const drafts = new Map();

const keyOf = (guildId, userId, namespace) => `${guildId}:${userId}:${namespace}`;

function get(guildId, userId, namespace) {
  return drafts.get(keyOf(guildId, userId, namespace)) ?? {};
}

function set(guildId, userId, namespace, value) {
  drafts.set(keyOf(guildId, userId, namespace), value);
}

function reset(guildId, userId, namespace) {
  drafts.delete(keyOf(guildId, userId, namespace));
}

module.exports = { get, set, reset };
