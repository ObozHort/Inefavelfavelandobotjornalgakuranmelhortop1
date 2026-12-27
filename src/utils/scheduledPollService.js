const pollStore = require('./pollStore');

const TIME_ZONE = 'America/Sao_Paulo';
const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000;
const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function parseScheduledAt(value, now = Date.now()) {
  const input = String(value ?? '').trim();
  let timestamp;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(input)) {
    const [date, time] = input.replace('T', ' ').split(' ');
    const [year, month, day] = date.split('-').map(Number);
    const [hour, minute] = time.split(':').map(Number);
    const desired = Date.UTC(year, month - 1, day, hour, minute);
    const check = new Date(desired);
    if (
      check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day || hour > 23 || minute > 59
    ) return { error: 'INVALID_DATE' };

    timestamp = desired;
    for (let attempt = 0; attempt < 4; attempt++) {
      const parts = Object.fromEntries(
        dateFormatter.formatToParts(new Date(timestamp))
          .filter((part) => part.type !== 'literal')
          .map((part) => [part.type, Number(part.value)]),
      );
      const represented = Date.UTC(
        parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second,
      );
      const difference = desired - represented;
      if (!difference) break;
      timestamp += difference;
    }
    const actual = Object.fromEntries(
      dateFormatter.formatToParts(new Date(timestamp))
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, Number(part.value)]),
    );
    if (
      actual.year !== year || actual.month !== month || actual.day !== day ||
      actual.hour !== hour || actual.minute !== minute
    ) return { error: 'INVALID_DATE' };
  } else {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(input)) {
      return { error: 'INVALID_DATE' };
    }
    timestamp = Date.parse(input);
    if (!Number.isFinite(timestamp)) return { error: 'INVALID_DATE' };
  }

  if (!Number.isSafeInteger(timestamp) || timestamp <= now) return { error: 'DATE_IN_PAST' };
  if (timestamp > now + MAX_SCHEDULE_AHEAD_MS) return { error: 'DATE_TOO_FAR' };
  return { scheduledAt: timestamp };
}

function validatePoll({ question, options }) {
  const normalizedQuestion = String(question ?? '').trim();
  const normalizedOptions = String(options ?? '')
    .split(/\r?\n/)
    .map((option) => option.trim())
    .filter(Boolean);
  if (!normalizedQuestion || normalizedQuestion.length > 300) return { error: 'INVALID_QUESTION' };
  if (
    normalizedOptions.length < 2 || normalizedOptions.length > 10 ||
    normalizedOptions.some((option) => option.length > 55) ||
    new Set(normalizedOptions.map((option) => option.toLocaleLowerCase('pt-BR'))).size !== normalizedOptions.length
  ) return { error: 'INVALID_OPTIONS' };
  return { question: normalizedQuestion, options: normalizedOptions };
}

async function dispatchPoll(client, poll) {
  const guild = client.guilds.cache.get(poll.guildId) ??
    await client.guilds.fetch(poll.guildId).catch(() => null);
  const channel = guild && (
    guild.channels.cache.get(poll.channelId) ??
    await guild.channels.fetch(poll.channelId).catch(() => null)
  );
  if (!channel || !channel.isTextBased() || typeof channel.send !== 'function') {
    throw new Error('O canal configurado não existe ou não aceita mensagens.');
  }
  return channel.send({
    poll: {
      question: { text: poll.question },
      answers: poll.options.map((text) => ({ text })),
      duration: 24,
      allowMultiselect: false,
    },
    allowedMentions: { parse: [] },
  });
}

async function tick(client, { now = Date.now(), dispatch = dispatchPoll } = {}) {
  const claimed = pollStore.claimDue(now);
  const results = await Promise.all(claimed.map(async (poll) => {
    try {
      const message = await dispatch(client, poll);
      pollStore.markSent(poll.id, message.id, Date.now());
      return { id: poll.id, sent: true };
    } catch (error) {
      pollStore.markFailed(poll.id, error?.message ?? error, Date.now());
      console.error(`[scheduled-polls] falha ao publicar enquete ${poll.id}:`, error);
      return { id: poll.id, sent: false, error };
    }
  }));
  return results;
}

function recoverInterrupted(now = Date.now()) {
  return pollStore.recoverInterrupted(now);
}

module.exports = {
  TIME_ZONE,
  parseScheduledAt,
  validatePoll,
  dispatchPoll,
  tick,
  recoverInterrupted,
};
