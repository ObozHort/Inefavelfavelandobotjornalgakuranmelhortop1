const { sql, transaction } = require('./store');

sql.exec(`
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  panel_message_id TEXT,
  organizer_id TEXT NOT NULL,
  winners_count INTEGER NOT NULL,
  prize TEXT NOT NULL,
  status TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'solo',
  max_points INTEGER NOT NULL DEFAULT 10,
  team_size INTEGER NOT NULL DEFAULT 2,
  round INTEGER NOT NULL DEFAULT 0,
  playoff_slots INTEGER,
  playoff_fixed TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_events_guild_status ON events (guild_id, status);

CREATE TABLE IF NOT EXISTS event_players (
  event_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  nickname TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  byes INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE IF NOT EXISTS event_matches (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  round INTEGER NOT NULL,
  player_a TEXT NOT NULL,
  player_b TEXT,
  winner_id TEXT,
  status TEXT NOT NULL,
  is_playoff INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_event_matches_round ON event_matches (event_id, round, is_playoff);

CREATE TABLE IF NOT EXISTS event_teams (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  member_ids TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_teams_event ON event_teams (event_id);

CREATE TABLE IF NOT EXISTS event_roster_drafts (
  event_id TEXT PRIMARY KEY,
  user_ids TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS event_prize_tickets (
  event_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  panel_message_id TEXT,
  dm_sent INTEGER NOT NULL DEFAULT 0,
  closed_at INTEGER,
  added_members TEXT NOT NULL DEFAULT '[]',
  deleted_at INTEGER,
  deleted_by TEXT,
  claimed_by TEXT,
  PRIMARY KEY (event_id, user_id)
);
`);
const eventColumns = new Set(sql.prepare('PRAGMA table_info(events)').all().map((column) => column.name));
if (!eventColumns.has('mode')) sql.exec("ALTER TABLE events ADD COLUMN mode TEXT NOT NULL DEFAULT 'solo'");
if (!eventColumns.has('max_points')) sql.exec('ALTER TABLE events ADD COLUMN max_points INTEGER NOT NULL DEFAULT 10');
if (!eventColumns.has('team_size')) sql.exec('ALTER TABLE events ADD COLUMN team_size INTEGER NOT NULL DEFAULT 2');
const playerColumns = new Set(sql.prepare('PRAGMA table_info(event_players)').all().map((column) => column.name));
if (!playerColumns.has('wins')) sql.exec('ALTER TABLE event_players ADD COLUMN wins INTEGER NOT NULL DEFAULT 0');
if (!playerColumns.has('losses')) sql.exec('ALTER TABLE event_players ADD COLUMN losses INTEGER NOT NULL DEFAULT 0');
const prizeTicketColumns = new Set(sql.prepare('PRAGMA table_info(event_prize_tickets)').all().map((column) => column.name));
if (!prizeTicketColumns.has('dm_sent')) sql.exec('ALTER TABLE event_prize_tickets ADD COLUMN dm_sent INTEGER NOT NULL DEFAULT 0');
if (!prizeTicketColumns.has('added_members')) sql.exec("ALTER TABLE event_prize_tickets ADD COLUMN added_members TEXT NOT NULL DEFAULT '[]'");
if (!prizeTicketColumns.has('deleted_at')) sql.exec('ALTER TABLE event_prize_tickets ADD COLUMN deleted_at INTEGER');
if (!prizeTicketColumns.has('deleted_by')) sql.exec('ALTER TABLE event_prize_tickets ADD COLUMN deleted_by TEXT');
if (!prizeTicketColumns.has('claimed_by')) sql.exec('ALTER TABLE event_prize_tickets ADD COLUMN claimed_by TEXT');
if (!prizeTicketColumns.has('panel_message_id')) sql.exec('ALTER TABLE event_prize_tickets ADD COLUMN panel_message_id TEXT');

function toEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    panelMessageId: row.panel_message_id,
    organizerId: row.organizer_id,
    winnersCount: row.winners_count,
    prize: row.prize,
    status: row.status,
    mode: row.mode ?? 'solo',
    maxPoints: row.max_points ?? 10,
    teamSize: row.team_size ?? 2,
    round: row.round,
    playoffSlots: row.playoff_slots,
    playoffFixed: row.playoff_fixed ? JSON.parse(row.playoff_fixed) : [],
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

function toMatch(row) {
  if (!row) return null;
  return {
    id: row.id,
    eventId: row.event_id,
    round: row.round,
    playerA: row.player_a,
    playerB: row.player_b,
    winnerId: row.winner_id,
    status: row.status,
    isPlayoff: Boolean(row.is_playoff),
  };
}

function createEvent({ id, guildId, channelId, organizerId, winnersCount, prize }) {
  return transaction(() => {
    sql.prepare(
      `INSERT INTO events
        (id, guild_id, channel_id, organizer_id, winners_count, prize, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'collecting', ?)`,
    ).run(id, guildId, channelId, organizerId, winnersCount, prize, Date.now());
    return getEvent(id);
  });
}

const getEvent = (id) => toEvent(sql.prepare('SELECT * FROM events WHERE id = ?').get(id));

const openEventOfGuild = (guildId) =>
  toEvent(
    sql
      .prepare(`SELECT * FROM events WHERE guild_id = ? AND status NOT IN ('finished', 'cancelled') ORDER BY created_at DESC, rowid DESC LIMIT 1`)
      .get(guildId),
  );

function setPanelMessage(id, messageId) {
  sql.prepare('UPDATE events SET panel_message_id = ? WHERE id = ?').run(messageId, id);
  return getEvent(id);
}

function updateEvent(id, fields) {
  const columns = {
    status: 'status',
    mode: 'mode',
    maxPoints: 'max_points',
    teamSize: 'team_size',
    winnersCount: 'winners_count',
    prize: 'prize',
    round: 'round',
    playoffSlots: 'playoff_slots',
    playoffFixed: 'playoff_fixed',
    finishedAt: 'finished_at',
  };
  const entries = Object.entries(fields).filter(([key]) => columns[key]);
  if (!entries.length) return getEvent(id);
  const values = entries.map(([key, value]) => (key === 'playoffFixed' ? JSON.stringify(value) : value));
  sql
    .prepare(`UPDATE events SET ${entries.map(([key]) => `${columns[key]} = ?`).join(', ')} WHERE id = ?`)
    .run(...values, id);
  return getEvent(id);
}

function participants(eventId) {
  return sql
    .prepare('SELECT * FROM event_players WHERE event_id = ? ORDER BY points DESC, joined_at, nickname COLLATE NOCASE')
    .all(eventId)
    .map((row) => ({
      eventId: row.event_id,
      userId: row.user_id,
      nickname: row.nickname,
      points: row.points,
      wins: row.wins ?? 0,
      losses: row.losses ?? 0,
      byes: row.byes,
      joinedAt: row.joined_at,
    }));
}

function participantCount(eventId) {
  return sql.prepare('SELECT COUNT(*) AS count FROM event_players WHERE event_id = ?').get(eventId).count;
}

function replaceParticipants(eventId, players) {
  return transaction(() => {
    const event = getEvent(eventId);
    if (!event || !['collecting', 'ready'].includes(event.status)) throw new Error('EVENT_CLOSED');
    sql.prepare('DELETE FROM event_players WHERE event_id = ?').run(eventId);
    sql.prepare('DELETE FROM event_teams WHERE event_id = ?').run(eventId);
    const insert = sql.prepare(
      'INSERT INTO event_players (event_id, user_id, nickname, joined_at) VALUES (?, ?, ?, ?)',
    );
    for (const player of players) insert.run(eventId, player.userId, player.nickname, Date.now());
    sql.prepare('DELETE FROM event_roster_drafts WHERE event_id = ?').run(eventId);
    return participants(eventId);
  });
}

function addParticipants(eventId, players) {
  return transaction(() => {
    const event = getEvent(eventId);
    if (!event || event.status !== 'active' || event.mode !== 'solo') return { error: 'EVENT_CLOSED' };
    const insert = sql.prepare(
      'INSERT OR IGNORE INTO event_players (event_id, user_id, nickname, joined_at) VALUES (?, ?, ?, ?)',
    );
    let added = 0;
    for (const player of players) {
      added += insert.run(eventId, player.userId, player.nickname, Date.now()).changes;
    }
    return { added };
  });
}

function setRosterDraft(eventId, userIds) {
  const event = getEvent(eventId);
  if (!event || event.status !== 'collecting') return false;
  const uniqueIds = [...new Set(userIds)].slice(0, 500);
  sql.prepare(
    `INSERT INTO event_roster_drafts (event_id, user_ids) VALUES (?, ?)
     ON CONFLICT(event_id) DO UPDATE SET user_ids = excluded.user_ids`,
  ).run(eventId, JSON.stringify(uniqueIds));
  return true;
}

function toggleRosterDraft(eventId, userIds) {
  const event = getEvent(eventId);
  if (!event || event.status !== 'collecting') return false;
  const draft = new Set(rosterDraft(eventId));
  for (const userId of userIds) {
    if (draft.has(userId)) draft.delete(userId);
    else if (draft.size < 500) draft.add(userId);
  }
  return setRosterDraft(eventId, [...draft]);
}

function rosterDraft(eventId) {
  const row = sql.prepare('SELECT user_ids FROM event_roster_drafts WHERE event_id = ?').get(eventId);
  return row ? JSON.parse(row.user_ids) : [];
}

function setTeams(eventId, teams) {
  return transaction(() => {
    const event = getEvent(eventId);
    if (!event || !['collecting', 'ready'].includes(event.status)) throw new Error('EVENT_CLOSED');
    sql.prepare('DELETE FROM event_teams WHERE event_id = ?').run(eventId);
    const insert = sql.prepare(
      'INSERT INTO event_teams (id, event_id, member_ids, joined_at) VALUES (?, ?, ?, ?)',
    );
    for (const team of teams) insert.run(team.id, eventId, JSON.stringify(team.memberIds), Date.now());
  });
}

function setOptions(eventId, { mode, maxPoints, teamSize }) {
  const event = getEvent(eventId);
  if (!event || !['collecting', 'ready', 'active', 'playoff'].includes(event.status)) throw new Error('EVENT_CLOSED');
  if (['active', 'playoff'].includes(event.status) && (mode !== event.mode || teamSize !== event.teamSize)) {
    throw new Error('ACTIVE_EVENT_MODE_LOCKED');
  }
  if (!['solo', 'teams'].includes(mode)) throw new RangeError('INVALID_EVENT_MODE');
  if (!Number.isInteger(maxPoints) || maxPoints < 1 || maxPoints > 1000) throw new RangeError('INVALID_MAX_POINTS');
  if (!Number.isInteger(teamSize) || teamSize < 2 || teamSize > 25) throw new RangeError('INVALID_TEAM_SIZE');
  sql.prepare('UPDATE events SET mode = ?, max_points = ?, team_size = ? WHERE id = ?')
    .run(mode, maxPoints, teamSize, eventId);
  return getEvent(eventId);
}

function teamForMember(eventId, userId) {
  const rows = sql.prepare('SELECT id, member_ids FROM event_teams WHERE event_id = ?').all(eventId);
  const row = rows.find((team) => JSON.parse(team.member_ids).includes(userId));
  return row?.id ?? null;
}

function competitors(eventId) {
  const event = getEvent(eventId);
  const players = participants(eventId);
  const byId = new Map(players.map((player) => [player.userId, player]));
  if (event?.mode !== 'teams') {
    return players.map((player) => ({
      id: player.userId,
      nickname: player.nickname,
      points: player.points,
      wins: player.wins,
      losses: player.losses,
      memberIds: [player.userId],
      members: [{ userId: player.userId, nickname: player.nickname, wins: player.wins, losses: player.losses }],
    }));
  }
  return sql.prepare('SELECT * FROM event_teams WHERE event_id = ? ORDER BY points DESC, joined_at')
    .all(eventId)
    .map((team) => {
      const memberIds = JSON.parse(team.member_ids);
      return {
        id: team.id,
        nickname: memberIds.map((id) => byId.get(id)?.nickname ?? id).join(' + '),
        points: team.points,
        wins: team.wins,
        losses: team.losses,
        memberIds,
        members: memberIds.map((id) => {
          const player = byId.get(id);
          return {
            userId: id,
            nickname: player?.nickname ?? id,
            wins: player?.wins ?? 0,
            losses: player?.losses ?? 0,
          };
        }),
      };
    });
}

function adjustPlayerResult(eventId, userId, result) {
  return transaction(() => {
    const event = getEvent(eventId);
    if (!event || !['active', 'playoff'].includes(event.status)) return { error: 'EVENT_CLOSED' };
    if (!['win', 'loss'].includes(result)) return { error: 'INVALID_RESULT' };
    const player = sql.prepare('SELECT 1 FROM event_players WHERE event_id = ? AND user_id = ?').get(eventId, userId);
    if (!player) return { error: 'PLAYER_NOT_FOUND' };
    if (event.mode === 'teams') {
      const teamId = teamForMember(eventId, userId);
      if (!teamId) return { error: 'TEAM_NOT_FOUND' };
      sql.prepare(result === 'win'
        ? 'UPDATE event_teams SET points = points + 1, wins = wins + 1 WHERE id = ?'
        : 'UPDATE event_teams SET points = MAX(points - 1, 0), losses = losses + 1 WHERE id = ?').run(teamId);
    } else {
      sql.prepare(result === 'win'
        ? 'UPDATE event_players SET points = points + 1, wins = wins + 1 WHERE event_id = ? AND user_id = ?'
        : 'UPDATE event_players SET points = MAX(points - 1, 0), losses = losses + 1 WHERE event_id = ? AND user_id = ?')
        .run(eventId, userId);
      return { player: participants(eventId).find((entry) => entry.userId === userId) };
    }
    sql.prepare(result === 'win'
      ? 'UPDATE event_players SET wins = wins + 1 WHERE event_id = ? AND user_id = ?'
      : 'UPDATE event_players SET losses = losses + 1 WHERE event_id = ? AND user_id = ?')
      .run(eventId, userId);
    return { player: participants(eventId).find((entry) => entry.userId === userId), teamId };
  });
}

function toggleParticipant(eventId, userId, nickname) {
  return transaction(() => {
    const event = getEvent(eventId);
    if (!event || !['collecting', 'ready'].includes(event.status)) return { error: 'EVENT_CLOSED' };
    const existing = sql
      .prepare('SELECT 1 FROM event_players WHERE event_id = ? AND user_id = ?')
      .get(eventId, userId);
    if (existing) {
      sql.prepare('DELETE FROM event_players WHERE event_id = ? AND user_id = ?').run(eventId, userId);
      return { removed: true };
    }
    sql
      .prepare('INSERT INTO event_players (event_id, user_id, nickname, joined_at) VALUES (?, ?, ?, ?)')
      .run(eventId, userId, nickname, Date.now());
    return { added: true };
  });
}

function setRegistrationStatus(eventId, status) {
  if (!['collecting', 'ready'].includes(status)) throw new Error('Invalid registration status.');
  sql
    .prepare(`UPDATE events SET status = ? WHERE id = ? AND status IN ('collecting', 'ready')`)
    .run(status, eventId);
  return getEvent(eventId);
}

function matchesForRound(eventId, round, isPlayoff = false) {
  return sql
    .prepare('SELECT * FROM event_matches WHERE event_id = ? AND round = ? AND is_playoff = ? ORDER BY rowid')
    .all(eventId, round, isPlayoff ? 1 : 0)
    .map(toMatch);
}

function playoffRoundCount(eventId) {
  return sql
    .prepare('SELECT COUNT(DISTINCT round) AS count FROM event_matches WHERE event_id = ? AND is_playoff = 1')
    .get(eventId).count;
}

const getMatch = (id) => toMatch(sql.prepare('SELECT * FROM event_matches WHERE id = ?').get(id));

function hasPlayed(eventId, userA, userB) {
  return Boolean(
    sql
      .prepare(
        `SELECT 1 FROM event_matches WHERE event_id = ? AND player_b IS NOT NULL AND
         ((player_a = ? AND player_b = ?) OR (player_a = ? AND player_b = ?)) LIMIT 1`,
      )
      .get(eventId, userA, userB, userB, userA),
  );
}

function playedPairs(eventId) {
  return sql
    .prepare("SELECT player_a, player_b FROM event_matches WHERE event_id = ? AND player_b IS NOT NULL AND status IN ('pending', 'done')")
    .all(eventId)
    .map((row) => [row.player_a, row.player_b]);
}

function createRound(eventId, round, pairings, isPlayoff = false) {
  return transaction(() => {
    const event = getEvent(eventId);
    if (!event || !['ready', 'active', 'playoff'].includes(event.status)) {
      throw new Error('EVENT_CLOSED');
    }
    for (const pairing of pairings) {
      const bye = !pairing.playerB;
      sql.prepare(
        `INSERT INTO event_matches
          (id, event_id, round, player_a, player_b, winner_id, status, is_playoff)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        pairing.id,
        eventId,
        round,
        pairing.playerA,
        pairing.playerB ?? null,
        bye ? pairing.playerA : null,
        bye ? 'bye' : 'pending',
        isPlayoff ? 1 : 0,
      );
      if (bye && !isPlayoff) {
        sql.prepare('UPDATE event_players SET byes = byes + 1 WHERE event_id = ? AND user_id = ?').run(eventId, pairing.playerA);
      }
    }
    sql.prepare('UPDATE events SET status = ?, round = ? WHERE id = ?').run(isPlayoff ? 'playoff' : 'active', round, eventId);
    return getEvent(eventId);
  });
}

function recordWinner(eventId, matchId, winnerId) {
  return transaction(() => {
    const event = getEvent(eventId);
    const match = getMatch(matchId);
    if (!event || !match || match.eventId !== eventId || match.status !== 'pending') return { error: 'STALE' };
    if ((match.isPlayoff && event.status !== 'playoff') || (!match.isPlayoff && event.status !== 'active')) {
      return { error: 'STALE' };
    }
    if (![match.playerA, match.playerB].includes(winnerId)) return { error: 'NOT_PLAYER' };
    sql.prepare('UPDATE event_matches SET winner_id = ?, status = ? WHERE id = ?').run(winnerId, 'done', matchId);
    const loserId = winnerId === match.playerA ? match.playerB : match.playerA;
    if (event.mode === 'teams') {
      sql.prepare('UPDATE event_teams SET points = points + ?, wins = wins + 1 WHERE id = ?')
        .run(match.isPlayoff ? 0 : 1, winnerId);
      sql.prepare('UPDATE event_teams SET losses = losses + 1 WHERE id = ?').run(loserId);
      for (const id of JSON.parse(sql.prepare('SELECT member_ids FROM event_teams WHERE id = ?').get(winnerId).member_ids)) {
        sql.prepare('UPDATE event_players SET wins = wins + 1 WHERE event_id = ? AND user_id = ?').run(eventId, id);
      }
      for (const id of JSON.parse(sql.prepare('SELECT member_ids FROM event_teams WHERE id = ?').get(loserId).member_ids)) {
        sql.prepare('UPDATE event_players SET losses = losses + 1 WHERE event_id = ? AND user_id = ?').run(eventId, id);
      }
    } else {
      sql.prepare('UPDATE event_players SET points = points + ?, wins = wins + 1 WHERE event_id = ? AND user_id = ?')
        .run(match.isPlayoff ? 0 : 1, eventId, winnerId);
      sql.prepare('UPDATE event_players SET losses = losses + 1 WHERE event_id = ? AND user_id = ?').run(eventId, loserId);
    }
    return { match: getMatch(matchId) };
  });
}

function skipMatch(eventId, matchId) {
  return transaction(() => {
    const event = getEvent(eventId);
    const match = getMatch(matchId);
    if (!event || event.status !== 'active' || !match || match.eventId !== eventId || match.isPlayoff) {
      return { error: 'EVENT_CLOSED' };
    }
    if (match.status !== 'pending') return { error: 'STALE' };
    const currentMatch = matchesForRound(eventId, event.round).find((roundMatch) => roundMatch.status === 'pending');
    if (currentMatch?.id !== matchId) return { error: 'NOT_CURRENT' };
    sql.prepare("UPDATE event_matches SET status = 'skipped' WHERE id = ?").run(matchId);
    return { match: getMatch(matchId) };
  });
}

function rescheduleUnfinishedMatches(eventId, round, pairings) {
  return transaction(() => {
    const event = getEvent(eventId);
    if (!event || event.status !== 'active' || event.round !== round) return { error: 'EVENT_CLOSED' };
    const unfinished = matchesForRound(eventId, round)
      .filter((match) => ['pending', 'skipped'].includes(match.status));
    if (!unfinished.length) return { error: 'NO_UNFINISHED_MATCHES' };

    const expected = new Set(unfinished.flatMap((match) => [match.playerA, match.playerB].filter(Boolean)));
    const proposedIds = pairings.flatMap((pairing) => [pairing.playerA, pairing.playerB].filter(Boolean));
    if (
      proposedIds.length !== expected.size ||
      new Set(proposedIds).size !== expected.size ||
      proposedIds.some((id) => !expected.has(id))
    ) {
      return { error: 'INVALID_PAIRINGS' };
    }

    sql.prepare(
      "UPDATE event_matches SET status = 'rescheduled' WHERE event_id = ? AND round = ? AND is_playoff = 0 AND status IN ('pending', 'skipped')",
    ).run(eventId, round);

    const insert = sql.prepare(
      `INSERT INTO event_matches
        (id, event_id, round, player_a, player_b, winner_id, status, is_playoff)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
    );
    for (const pairing of pairings) {
      const bye = !pairing.playerB;
      insert.run(
        pairing.id,
        eventId,
        round,
        pairing.playerA,
        pairing.playerB ?? null,
        bye ? pairing.playerA : null,
        bye ? 'bye' : 'pending',
      );
      if (bye) {
        sql.prepare('UPDATE event_players SET byes = byes + 1 WHERE event_id = ? AND user_id = ?')
          .run(eventId, pairing.playerA);
      }
    }
    return { event: getEvent(eventId) };
  });
}

function tickets(eventId) {
  return sql
    .prepare('SELECT * FROM event_prize_tickets WHERE event_id = ? ORDER BY rowid')
    .all(eventId)
    .map((row) => ({
      eventId: row.event_id,
      userId: row.user_id,
      channelId: row.channel_id,
      panelMessageId: row.panel_message_id,
      dmSent: Boolean(row.dm_sent),
      closedAt: row.closed_at,
      addedMembers: JSON.parse(row.added_members || '[]'),
      deletedAt: row.deleted_at,
      deletedBy: row.deleted_by,
      claimedBy: row.claimed_by,
    }));
}

function closedTicketsForGuild(guildId) {
  return sql
    .prepare(
      `SELECT t.event_id AS eventId, t.user_id AS userId, t.channel_id AS channelId
       FROM event_prize_tickets t
       JOIN events e ON e.id = t.event_id
       WHERE e.guild_id = ? AND t.closed_at IS NOT NULL AND t.deleted_at IS NULL`,
    )
    .all(guildId);
}

function addTicket(eventId, userId, channelId, panelMessageId = null) {
  sql
    .prepare('INSERT OR REPLACE INTO event_prize_tickets (event_id, user_id, channel_id, panel_message_id) VALUES (?, ?, ?, ?)')
    .run(eventId, userId, channelId, panelMessageId);
}

function removeTicket(eventId, userId, channelId) {
  sql
    .prepare('DELETE FROM event_prize_tickets WHERE event_id = ? AND user_id = ? AND channel_id = ?')
    .run(eventId, userId, channelId);
}

function updateTicketPanelMessage(eventId, userId, channelId, panelMessageId) {
  return sql
    .prepare('UPDATE event_prize_tickets SET panel_message_id = ? WHERE event_id = ? AND user_id = ? AND channel_id = ?')
    .run(panelMessageId, eventId, userId, channelId).changes > 0;
}

function getTicket(channelId) {
  const row = sql.prepare('SELECT * FROM event_prize_tickets WHERE channel_id = ?').get(channelId);
  return row
    ? {
        eventId: row.event_id,
        userId: row.user_id,
        channelId: row.channel_id,
        panelMessageId: row.panel_message_id,
        dmSent: Boolean(row.dm_sent),
        closedAt: row.closed_at,
        addedMembers: JSON.parse(row.added_members || '[]'),
        deletedAt: row.deleted_at,
        deletedBy: row.deleted_by,
        claimedBy: row.claimed_by,
      }
    : null;
}

function ticketsForGuild(guildId) {
  return sql
    .prepare(
      `SELECT t.* FROM event_prize_tickets t
       JOIN events e ON e.id = t.event_id
       WHERE e.guild_id = ? AND t.deleted_at IS NULL`,
    )
    .all(guildId)
    .map((row) => ({
      eventId: row.event_id,
      userId: row.user_id,
      channelId: row.channel_id,
      panelMessageId: row.panel_message_id,
      dmSent: Boolean(row.dm_sent),
      closedAt: row.closed_at,
      addedMembers: JSON.parse(row.added_members || '[]'),
      deletedAt: row.deleted_at,
      deletedBy: row.deleted_by,
      claimedBy: row.claimed_by,
    }));
}

function markTicketDmSent(eventId, userId) {
  sql.prepare('UPDATE event_prize_tickets SET dm_sent = 1 WHERE event_id = ? AND user_id = ?').run(eventId, userId);
}

function closeTicket(eventId, userId, channelId) {
  sql
    .prepare('UPDATE event_prize_tickets SET closed_at = ? WHERE event_id = ? AND user_id = ? AND channel_id = ?')
    .run(Date.now(), eventId, userId, channelId);
}

function claimTicket(channelId, staffId) {
  const result = sql
    .prepare('UPDATE event_prize_tickets SET claimed_by = ? WHERE channel_id = ? AND closed_at IS NULL AND claimed_by IS NULL')
    .run(staffId, channelId);
  return result.changes > 0;
}

function addTicketMember(eventId, userId, channelId, memberId) {
  return transaction(() => {
    const ticket = getTicket(channelId);
    if (!ticket || ticket.eventId !== eventId || ticket.userId !== userId || ticket.deletedAt) return false;
    const members = new Set(ticket.addedMembers);
    members.add(memberId);
    sql
      .prepare('UPDATE event_prize_tickets SET added_members = ? WHERE event_id = ? AND user_id = ? AND channel_id = ?')
      .run(JSON.stringify([...members]), eventId, userId, channelId);
    return true;
  });
}

function removeTicketMember(eventId, userId, channelId, memberId) {
  return transaction(() => {
    const ticket = getTicket(channelId);
    if (!ticket || ticket.eventId !== eventId || ticket.userId !== userId || ticket.deletedAt) return false;
    if (!ticket.addedMembers.includes(memberId)) return false;
    const members = ticket.addedMembers.filter((id) => id !== memberId);
    sql
      .prepare('UPDATE event_prize_tickets SET added_members = ? WHERE event_id = ? AND user_id = ? AND channel_id = ?')
      .run(JSON.stringify(members), eventId, userId, channelId);
    return true;
  });
}

function markTicketDeleted(eventId, userId, channelId, deletedBy) {
  return sql
    .prepare(
      'UPDATE event_prize_tickets SET deleted_at = ?, deleted_by = ? WHERE event_id = ? AND user_id = ? AND channel_id = ? AND closed_at IS NOT NULL',
    )
    .run(Date.now(), deletedBy, eventId, userId, channelId).changes > 0;
}

module.exports = {
  createEvent,
  getEvent,
  openEventOfGuild,
  setPanelMessage,
  updateEvent,
  participants,
  participantCount,
  toggleParticipant,
  replaceParticipants,
  addParticipants,
  setRosterDraft,
  toggleRosterDraft,
  rosterDraft,
  setTeams,
  setOptions,
  competitors,
  adjustPlayerResult,
  teamForMember,
  setRegistrationStatus,
  matchesForRound,
  playoffRoundCount,
  getMatch,
  hasPlayed,
  playedPairs,
  createRound,
  recordWinner,
  skipMatch,
  rescheduleUnfinishedMatches,
  tickets,
  closedTicketsForGuild,
  addTicket,
  removeTicket,
  updateTicketPanelMessage,
  getTicket,
  ticketsForGuild,
  closeTicket,
  claimTicket,
  addTicketMember,
  removeTicketMember,
  markTicketDeleted,
  markTicketDmSent,
};
