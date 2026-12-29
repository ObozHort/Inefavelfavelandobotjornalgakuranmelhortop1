const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jornal-glad-journalist-'));
process.env.BOT_DATA_DIR = dataDir;

const db = require('../src/db');
const elo = require('../src/eloStore');
const store = require('../src/store');
const gladService = require('../src/utils/gladService');

test.after(async () => {
  await new Promise((resolve) => setTimeout(resolve, 250));
  store.sql.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function createSummaryFixture(guildId, gladId, send) {
  const settings = db.getGuild(guildId).settings;
  settings.channels.glad_jornalistas = 'news-channel';

  const match = elo.createGladMatch({
    guildId,
    aId: 'winner',
    bId: 'loser',
    aGang: 'winner-gang',
    bGang: 'loser-gang',
    deadlineAt: Date.now() + 60_000,
  });
  elo.applyTeamResult({ matchId: match.id, winnerSide: 'a' });
  const glad = elo.insertGlad({
    id: gladId,
    guildId,
    gangId: 'winner-gang',
    requestedBy: 'winner',
    rules: 'Rules',
    size: 5,
    rounds: 3,
    scheduled: 'Today',
  });
  elo.updateGlad(glad.id, { status: 'played', matchId: match.id });

  const channel = {
    id: 'news-channel',
    send,
  };
  const guild = {
    id: guildId,
    channels: { fetch: async (id) => (id === channel.id ? channel : null) },
  };
  return { guild, glad: elo.getGlad(glad.id) };
}

test('Glad summary sends mentions and allowedMentions for every configured journalist role', async () => {
  const guildId = 'glad-multiple-journalist-roles';
  const roleIds = ['journalist-role-one', 'journalist-role-two'];
  db.getGuild(guildId).settings.roles.jornalista = roleIds;
  let sentPayload;
  const fixture = createSummaryFixture(guildId, 'glad-journalist-role-test', async (payload) => {
    sentPayload = payload;
    return { id: 'news-message' };
  });

  const result = await gladService.submitSummary(fixture.guild, fixture.glad, {
    userId: 'winner',
    notes: 'Close match',
    taunt: 'Good game',
    mvps: 'Player A',
  });

  assert.equal(result.error, undefined);
  assert.deepEqual(sentPayload.allowedMentions.roles, roleIds);
  assert.match(JSON.stringify(sentPayload.components), /<@&journalist-role-one> <@&journalist-role-two>/);
});

test('Glad summary reports Discord permission failures instead of blaming invalid roles', async () => {
  const guildId = 'glad-journalist-permission-failure';
  db.getGuild(guildId).settings.roles.jornalista = ['journalist-role'];
  const fixture = createSummaryFixture(guildId, 'glad-journalist-permission-test', async () => {
    const error = new Error('Missing Permissions');
    error.code = 50013;
    throw error;
  });

  const result = await gladService.submitSummary(fixture.guild, fixture.glad, {
    userId: 'winner',
    notes: 'Close match',
    taunt: 'Good game',
    mvps: 'Player A',
  });

  assert.match(result.error, /Discord negou o envio.*Ver canal e Enviar mensagens/);
  assert.equal(elo.getGlad(fixture.glad.id).status, 'played');
});
