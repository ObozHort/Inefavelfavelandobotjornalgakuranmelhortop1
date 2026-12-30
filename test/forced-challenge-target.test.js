const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'discord.js') {
    return {
      ChannelType: { GuildText: 0 },
      PermissionFlagsBits: {
        ViewChannel: 1n,
        SendMessages: 2n,
        ReadMessageHistory: 4n,
        AttachFiles: 8n,
        EmbedLinks: 16n,
        ManageChannels: 32n,
        ManageRoles: 64n,
        Administrator: 128n,
      },
      ActionRowBuilder: class {},
      ButtonStyle: { Primary: 1, Secondary: 2, Success: 3, Danger: 4 },
      StringSelectMenuBuilder: class {},
      ButtonBuilder: class {},
      ContainerBuilder: class {},
      SectionBuilder: class {},
      SeparatorBuilder: class {},
      TextDisplayBuilder: class {},
      ThumbnailBuilder: class {},
      MediaGalleryBuilder: class {},
      MediaGalleryItemBuilder: class {},
      MessageFlags: { IsComponentsV2: 32768 },
      SeparatorSpacingSize: { Small: 1 },
      EmbedBuilder: class {},
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

const store = require('../src/store');
const elo = require('../src/eloStore');
const challenges = require('../src/utils/gangRankChallengeService');
const forcedChallengeService = require('../src/utils/forcedChallengeService');

function makeRanking(count) {
  return Array.from({ length: count }, (_, idx) => ({
    pos: idx + 1,
    gangId: `gang-${idx + 1}`,
    name: `Gang ${idx + 1}`,
    elo: (count - idx) * 1000,
    wins: 1,
    losses: 0,
  }));
}

function withStubs(stubs, fn) {
  const originals = stubs.map(([obj, key]) => [obj, key, obj[key]]);
  try {
    for (const [obj, key, value] of stubs) obj[key] = value;
    return fn();
  } finally {
    for (const [obj, key, original] of originals) obj[key] = original;
  }
}

test('challengeTarget targets #9 when there are 9 gangs in the top', () => {
  const challenger = { id: 'gang-new', name: 'Nova', status: 'approved', ownerId: 'u1' };
  const targetGang = { id: 'gang-9', name: 'Gang 9', status: 'approved', ownerId: 'u9' };

  const result = withStubs(
    [
      [store, 'gangOfUser', () => challenger],
      [store, 'getGang', (id) => (id === 'gang-9' ? targetGang : null)],
      [elo, 'canRepresent', () => true],
      [challenges, 'cooldownUntil', () => null],
      [challenges, 'forcedRanking', () => makeRanking(9)],
    ],
    () => forcedChallengeService.challengeTarget('guild-1', 'u1'),
  );

  assert.equal(result.error, undefined);
  assert.equal(result.target.id, 'gang-9');
  assert.equal(result.targetPosition, 9);
  assert.equal(result.position, 10);
  assert.equal(result.unranked, true);
});

test('challengeTarget targets #10 when there are 10 gangs in the top', () => {
  const challenger = { id: 'gang-new', name: 'Nova', status: 'approved', ownerId: 'u1' };
  const targetGang = { id: 'gang-10', name: 'Gang 10', status: 'approved', ownerId: 'u10' };

  const result = withStubs(
    [
      [store, 'gangOfUser', () => challenger],
      [store, 'getGang', (id) => (id === 'gang-10' ? targetGang : null)],
      [elo, 'canRepresent', () => true],
      [challenges, 'cooldownUntil', () => null],
      [challenges, 'forcedRanking', () => makeRanking(10)],
    ],
    () => forcedChallengeService.challengeTarget('guild-1', 'u1'),
  );

  assert.equal(result.error, undefined);
  assert.equal(result.target.id, 'gang-10');
  assert.equal(result.targetPosition, 10);
  assert.equal(result.position, 11);
  assert.equal(result.unranked, true);
});

test('challengeTarget targets #11 when there are 11 gangs in the top', () => {
  const challenger = { id: 'gang-new', name: 'Nova', status: 'approved', ownerId: 'u1' };
  const targetGang = { id: 'gang-11', name: 'Gang 11', status: 'approved', ownerId: 'u11' };

  const result = withStubs(
    [
      [store, 'gangOfUser', () => challenger],
      [store, 'getGang', (id) => (id === 'gang-11' ? targetGang : null)],
      [elo, 'canRepresent', () => true],
      [challenges, 'cooldownUntil', () => null],
      [challenges, 'forcedRanking', () => makeRanking(11)],
    ],
    () => forcedChallengeService.challengeTarget('guild-1', 'u1'),
  );

  assert.equal(result.error, undefined);
  assert.equal(result.target.id, 'gang-11');
  assert.equal(result.targetPosition, 11);
  assert.equal(result.position, 12);
  assert.equal(result.unranked, true);
});

test('challengeTarget returns friendly error when top is empty', () => {
  const challenger = { id: 'gang-new', name: 'Nova', status: 'approved', ownerId: 'u1' };

  const result = withStubs(
    [
      [store, 'gangOfUser', () => challenger],
      [elo, 'canRepresent', () => true],
      [challenges, 'cooldownUntil', () => null],
      [challenges, 'forcedRanking', () => []],
    ],
    () => forcedChallengeService.challengeTarget('guild-1', 'u1'),
  );

  assert.equal(result.error, 'Ainda não há nenhuma gangue classificada no Top para receber esse desafio.');
});
