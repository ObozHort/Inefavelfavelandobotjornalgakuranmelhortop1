const pendingWelcomeUploads = new Map();

const uploadKey = (guildId, userId) => `${guildId}:${userId}`;

module.exports = { pendingWelcomeUploads, uploadKey };
