const { ActionRowBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const db = require('../db');
const elo = require('../eloStore');
const store = require('../store');
const challenges = require('./gangRankChallengeService');
const { fmt, rankOf } = require('./ranks');
const { panel, btn, msg } = require('./ui');

const PAGE_SIZE = 8;
const EDIT_POSITIONS_PER_PAGE = 4;
const EDIT_GANGS_PER_PAGE = 24;
const REMOVE_FROM_TOP_OPTION = '__remove_from_forced_top__';
const medals = ['🥇', '🥈', '🥉'];

function leaderboardPanel(guild, viewer) {
  const ranking = challenges.forcedRanking(guild.id, 11);
  const rows = ranking.slice(0, 10);
  const table = elo.getTable(guild.id, 'guild');
  const gang = viewer ? store.gangOfUser(guild.id, viewer.id) : null;
  const position = gang?.parentId ? null : gang ? challenges.forcedPosition(guild.id, gang.id) : null;
  const lines = rows.map((entry) => {
    const place = entry.pos <= 3 ? medals[entry.pos - 1] : `**#${entry.pos}**`;
    const rank = rankOf(table, entry.elo);
    return `${place} **${entry.name}** — ${rank.emoji} ${rank.name} · \`${fmt(entry.elo)} Elo\` · **W ${entry.wins} / L ${entry.losses}**`;
  });
  const entryTarget = ranking[ranking.length - 1] ?? null;
  const eligibility = !gang
    ? 'Você não está em uma gangue aprovada.'
    : gang.parentId
      ? 'Divisões não participam da disputa pelo Top.'
      : !position
        ? entryTarget
          ? `**${gang.name}** ainda não aparece no ranking Forced e pode desafiar a gangue da posição **#${entryTarget.pos}**.`
          : `**${gang.name}** ainda não aparece no ranking Forced. Ainda não há gangues classificadas no Top para desafiar.`
        : position === 1
          ? `**${gang.name}** está em **#1** e não tem uma posição acima para desafiar.`
          : position <= 11
            ? `**${gang.name}** está em **#${position}** e pode desafiar a gangue em **#${position - 1}**.`
            : `**${gang.name}** está em **#${position}**. Gangues classificadas podem disputar das posições **#2 a #11**; gangues sem classificação podem desafiar a última posição disponível (até a **#11**).`;

  return panel({
    title: '🏆 Disputa pelo Top · Forced',
    description: 'Classificação própria da Forced, iniciada com os dados atuais da Glad. Só partidas Forced alteram estes pontos e W/L. Gangues classificadas desafiam a posição acima; gangues sem classificação podem desafiar a última posição disponível (até a #11). Após cada Forced concluída, ambas as gangues aguardam 24 horas antes de iniciar ou aceitar outra.',
    color: 0xed4245,
    blocks: [
      lines.length ? lines.join('\n') : 'Ainda não há gangues classificadas na Glad.',
      eligibility,
    ],
    buttons: [
      btn({ id: 'forced:challenge', label: 'Disputa pelo top', emoji: '⚔️', style: ButtonStyle.Danger }),
      btn({ id: 'forced:view:0', label: 'Ver disputas', emoji: '📜' }),
      btn({ id: 'forced:refresh', label: 'Atualizar Top', emoji: '🔄' }),
    ],
  });
}

function editForcedPositionsPanel(guildId, topPage = 0, gangPage = 0) {
  const ranking = challenges.forcedRanking(guildId, 10);
  const approved = store.listApproved(guildId);
  const topPageCount = Math.ceil(10 / EDIT_POSITIONS_PER_PAGE);
  const gangPageCount = Math.max(1, Math.ceil(approved.length / EDIT_GANGS_PER_PAGE));
  const selectedTopPage = Math.max(0, Math.min(Number(topPage) || 0, topPageCount - 1));
  const selectedGangPage = Math.max(0, Math.min(Number(gangPage) || 0, gangPageCount - 1));
  const options = approved
    .slice(selectedGangPage * EDIT_GANGS_PER_PAGE, (selectedGangPage + 1) * EDIT_GANGS_PER_PAGE)
    .map((gang) => {
      const rating = elo.getForcedGangRating(guildId, gang.id);
      const position = challenges.forcedPosition(guildId, gang.id);
      const description = challenges.isExcludedFromForcedTop(guildId, gang.id)
        ? 'Removida manualmente do Top'
        : position && position <= 10
          ? `Atual Top #${position}`
          : position
            ? `Fora do Top · #${position}`
            : 'Sem partidas Forced';
      return {
        label: gang.name.slice(0, 100),
        value: gang.id,
        description: `${description} · ${fmt(rating?.elo ?? 0)} pontos`.slice(0, 100),
      };
    });
  options.push({
    label: '🗑️ Remover do Top',
    value: REMOVE_FROM_TOP_OPTION,
    description: 'Remove a gangue da posição sem apagar cadastro, pontos ou histórico.',
  });

  const rows = [];
  const firstPosition = selectedTopPage * EDIT_POSITIONS_PER_PAGE + 1;
  const lastPosition = Math.min(10, firstPosition + EDIT_POSITIONS_PER_PAGE - 1);
  for (let position = firstPosition; position <= lastPosition; position += 1) {
    const current = ranking.find((entry) => entry.pos === position);
    const selector = new StringSelectMenuBuilder()
      .setCustomId(`forced:assign_slot:${position}:${selectedTopPage}:${selectedGangPage}`)
      .setPlaceholder(`Top #${position} · ${current?.name ?? 'sem gangue'}`)
      .addOptions(options.map((option) => ({
        ...option,
        default: option.value === current?.gangId,
      })));
    rows.push(new ActionRowBuilder().addComponents(selector));
  }
  rows.push(new ActionRowBuilder().addComponents(
    btn({
      id: `forced:edit_top_page:${selectedTopPage - 1}:${selectedGangPage}`,
      label: 'Posições anteriores',
      emoji: '⬅️',
      disabled: selectedTopPage === 0,
    }),
    btn({
      id: `forced:edit_top_page:${selectedTopPage + 1}:${selectedGangPage}`,
      label: 'Próximas posições',
      emoji: '➡️',
      disabled: selectedTopPage >= topPageCount - 1,
    }),
    btn({
      id: `forced:edit_gangs_page:${selectedTopPage}:${selectedGangPage - 1}`,
      label: 'Gangues anteriores',
      emoji: '⬅️',
      disabled: selectedGangPage === 0,
    }),
    btn({
      id: `forced:edit_gangs_page:${selectedTopPage}:${selectedGangPage + 1}`,
      label: 'Mais gangues',
      emoji: '➡️',
      disabled: selectedGangPage >= gangPageCount - 1,
    }),
  ));
  return panel({
    title: `🛠️ Editar Forced · Top #${firstPosition}–#${lastPosition}`,
    description:
      `Cada menu altera diretamente aquela posição. Selecione uma gangue para movê-la ao lugar escolhido; as demais serão reposicionadas. ` +
      `“Remover do Top” não apaga a gangue nem seus pontos. Gangues ${selectedGangPage + 1}/${gangPageCount}.`,
    color: 0xed4245,
    blocks: [
      ranking.length
        ? ranking.map((entry) => `**#${entry.pos}** ${entry.name} · \`${fmt(entry.elo)} pontos\` · W ${entry.wins} / L ${entry.losses}`).join('\n')
        : 'Ainda não há gangues classificadas.',
    ],
    rows,
  });
}

function editForcedGangPanel(guildId, position, page = 0) {
  const approved = store.listApproved(guildId);
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(approved.length / pageSize));
  const selectedPage = Math.max(0, Math.min(Number(page) || 0, pageCount - 1));
  const ranking = challenges.forcedRanking(guildId, 10);
  const current = ranking.find((entry) => entry.pos === position);
  const options = approved
    .slice(selectedPage * pageSize, (selectedPage + 1) * pageSize)
    .map((gang) => {
      const rating = elo.getForcedGangRating(guildId, gang.id);
      const rank = challenges.forcedPosition(guildId, gang.id);
      const currentPosition = rank && rank <= 10
        ? `Atual Top #${rank}`
        : rank
          ? `Fora do Top Forced · #${rank}`
          : 'Sem partidas Forced';
      const initialElo = Math.max(elo.getConfig(guildId).elo_inicial, elo.getConfig(guildId).piso);
      return {
        label: gang.name.slice(0, 100),
        value: gang.id,
        description: `${currentPosition} · ${fmt(rating?.elo ?? initialElo)} pontos`.slice(0, 100),
        default: gang.id === current?.gangId,
      };
    });
  const rows = [];
  if (options.length) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`forced:assign:${position}:${selectedPage}`)
        .setPlaceholder(`Selecione a gangue para o Top #${position}`)
        .addOptions(options),
    ));
  }
  rows.push(new ActionRowBuilder().addComponents(
    btn({
      id: `forced:edit_page:${position}:${selectedPage - 1}`,
      label: 'Gangues anteriores',
      emoji: '⬅️',
      disabled: selectedPage === 0,
    }),
    btn({
      id: `forced:edit_page:${position}:${selectedPage + 1}`,
      label: 'Mais gangues',
      emoji: '➡️',
      disabled: selectedPage >= pageCount - 1,
    }),
    btn({ id: 'forced:edit_positions', label: 'Escolher posição', emoji: '↩️' }),
  ));
  return panel({
    title: `🛠️ Editar Forced · Top #${position}`,
    description:
      `**Gangue atual:** ${current?.name ?? 'sem gangue'}\n` +
      `Selecione qualquer gangue aprovada — inclusive fora do Top. A gangue será movida para esta posição e as demais serão reposicionadas · página ${selectedPage + 1} de ${pageCount}.`,
    color: 0xed4245,
    rows,
  });
}

function challengePanel(challenge, confirmedBy = []) {
  const challenger = store.getGang(challenge.challengerGangId);
  const defender = store.getGang(challenge.defenderGangId);
  const ready = new Set(confirmedBy);
  const confirmedChallenger = ready.has('challenger');
  const confirmedDefender = ready.has('defender');
  const deadline = challenge.deadlineAt
    ? `\n**Prazo Forced:** <t:${Math.floor(challenge.deadlineAt / 1000)}:F> (<t:${Math.floor(challenge.deadlineAt / 1000)}:R>)`
    : '';
  const dodge = challenges.dodgeStatus(challenge.guildId, challenge.defenderGangId);
  const statusDescription = challenge.status === 'pending'
    ? 'A gangue desafiada precisa aceitar ou usar o Dodge antes do prazo. Se o prazo acabar, a vitória será por W.O.'
    : challenge.status === 'playing'
    ? 'As regras foram confirmadas pelos dois lados. Reportem o resultado da partida neste ticket.'
    : challenge.status === 'cancelled'
      ? 'Esta disputa foi cancelada antes de iniciar a partida.'
      : challenge.status === 'confirmed'
        ? 'Partida encerrada: o resultado da disputa foi confirmado.'
        : challenge.status === 'annulled'
          ? 'Partida encerrada sem resultado confirmado.'
        : challenge.status === 'resolving'
          ? 'Prazo encerrado. O resultado por W.O. está sendo registrado.'
          : 'A Forced foi aceita. Os dois lados precisam confirmar as regras antes de iniciar.';
  return panel({
    title: '⚔️ Disputa de posição na Glad',
    description:
      `**Desafiante:** ${challenger?.name ?? 'Gangue'} · <@${challenge.challengerUserId}>\n` +
      `**Defesa:** ${defender?.name ?? 'Gangue'} · <@${challenge.defenderUserId}>\n` +
      statusDescription + deadline,
    color: 0xed4245,
    blocks: [
      `**Regras propostas**\n${challenge.rules}\n\n` +
      `**Pessoas por lado:** ${challenge.size} · **Melhor de:** ${challenge.rounds}\n` +
      `**Horário:** ${challenge.scheduled}`,
      `**Confirmações**\nDesafiante: ${confirmedChallenger ? '✅ confirmado' : '⏳ aguardando'}\n` +
      `Defesa: ${confirmedDefender ? '✅ confirmado' : '⏳ aguardando'}`,
    ],
    buttons: challenge.status === 'pending'
      ? [
          btn({ id: `forced:accept:${challenge.id}`, label: 'Aceitar Forced', emoji: '✅', style: ButtonStyle.Success }),
          btn({
            id: `forced:dodge:${challenge.id}`,
            label: dodge.available ? 'Dodge (+24h)' : 'Dodge indisponível',
            emoji: '⏭️',
            disabled: !dodge.available,
          }),
        ]
      : challenge.status === 'negotiating'
        ? [
          btn({ id: `forced:confirm:${challenge.id}`, label: 'Confirmar regras', emoji: '✅', style: ButtonStyle.Success }),
          btn({ id: `forced:edit:${challenge.id}`, label: 'Propor outras regras', emoji: '📝' }),
          btn({
            id: `forced:dodge:${challenge.id}`,
            label: dodge.available ? 'Dodge (+24h)' : 'Dodge indisponível',
            emoji: '⏭️',
            disabled: !dodge.available,
          }),
        ]
        : [],
  });
}

function historyPanel(guild, page = 0) {
  const total = challenges.count(guild.id);
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const selectedPage = Math.max(0, Math.min(Number(page) || 0, pageCount - 1));
  const entries = challenges.list(guild.id, PAGE_SIZE, selectedPage * PAGE_SIZE);
  const blocks = entries.map((entry, index) => {
    const match = entry.matchId ? elo.getMatch(entry.matchId) : null;
    const challenger = store.getGang(entry.challengerGangId);
    const defender = store.getGang(entry.defenderGangId);
    const when = `<t:${Math.floor((match?.finishedAt ?? entry.finishedAt ?? entry.createdAt) / 1000)}:R>`;
    const status = match?.status === 'confirmed'
      ? `🏆 venceu **${store.labelOf(match.winnerId === match.aId ? match.aGang : match.bGang) ?? 'Gangue'}**`
      : match?.status === 'annulled' || entry.status === 'annulled'
        ? '🚫 anulada'
        : entry.status === 'cancelled'
          ? '✖️ cancelada antes de iniciar'
          : entry.status === 'pending'
            ? `⏳ aguardando aceite até <t:${Math.floor((entry.deadlineAt ?? entry.createdAt) / 1000)}:R>`
            : entry.status === 'playing'
            ? '⚔️ em andamento'
              : '🕓 aguardando confirmação das regras';
    const score = match?.scoreA != null && match?.scoreB != null
      ? ` · placar \`${match.scoreA} × ${match.scoreB}\``
      : '';
    return `**${selectedPage * PAGE_SIZE + index + 1}. ${challenger?.name ?? 'Gangue'}** (#${elo.gangPositionOf(guild.id, entry.challengerGangId) ?? '—'}) × **${defender?.name ?? 'Gangue'}**${score}\n${status} · ${when}`;
  });
  return panel({
    title: '📜 Histórico · Disputas pelo Top',
    description: `${total} disputa(s) registrada(s) · página ${selectedPage + 1} de ${pageCount}`,
    color: 0xed4245,
    blocks: blocks.length ? blocks : ['Nenhuma disputa pelo Top foi registrada ainda.'],
    buttons: [
      btn({ id: `forced:view:${selectedPage - 1}`, label: 'Anterior', emoji: '⬅️', disabled: selectedPage === 0 }),
      btn({ id: `forced:view:${selectedPage + 1}`, label: 'Próxima', emoji: '➡️', disabled: selectedPage >= pageCount - 1 }),
      btn({ id: 'forced:home', label: 'Leaderboard', emoji: '🏆' }),
    ],
  });
}

function statusPanel(challenge, match, finished = false) {
  const challenger = store.getGang(challenge.challengerGangId);
  const defender = store.getGang(challenge.defenderGangId);
  const names = {
    challenger: challenger?.name ?? 'Gangue desafiante',
    defender: defender?.name ?? 'Gangue defensora',
  };
  if (!finished) {
    return panel({
      title: '⚔️ Disputa pelo Top em andamento',
      description:
        `**Desafiante:** ${names.challenger} (#${challenges.forcedPosition(challenge.guildId, challenge.challengerGangId) ?? '—'})\n` +
        `**Defesa:** ${names.defender} (#${challenges.forcedPosition(challenge.guildId, challenge.defenderGangId) ?? '—'})\n` +
        `A partida está acontecendo em <#${challenge.ticketChannelId}>.`,
      color: 0xed4245,
      blocks: [
        `**Regras**\n${challenge.rules}\n\n` +
        `**Pessoas por lado:** ${challenge.size} · **Melhor de:** ${challenge.rounds}\n` +
        `**Horário combinado:** ${challenge.scheduled}`,
      ],
    });
  }

  if (match.status !== 'confirmed') {
    return panel({
      title: '🚫 Disputa pelo Top encerrada sem resultado',
      description:
        `**Desafiante:** ${names.challenger}\n**Defesa:** ${names.defender}\n` +
        'A partida foi anulada e nenhuma gangue foi declarada vencedora.',
      color: 0xfee75c,
    });
  }

  const challengerWon = match.winnerId === match.aId;
  const winnerGangId = challengerWon ? match.aGang : match.bGang;
  const loserGangId = challengerWon ? match.bGang : match.aGang;
  const winner = store.labelOf(winnerGangId) ?? 'Gangue vencedora';
  const loser = store.labelOf(loserGangId) ?? 'Gangue adversária';
  const score = match.scoreA == null || match.scoreB == null
    ? 'placar não informado'
    : `${challengerWon ? match.scoreA : match.scoreB} × ${challengerWon ? match.scoreB : match.scoreA}`;
  const currentPosition = challenges.forcedPosition(challenge.guildId, winnerGangId);
  const winnerRating = elo.getForcedGangRating(challenge.guildId, winnerGangId);
  const loserRating = elo.getForcedGangRating(challenge.guildId, loserGangId);
  return panel({
    title: challenge.walkover ? '🏁 Resultado da disputa pelo Top · W.O.' : '🏁 Resultado da disputa pelo Top',
    description:
      `🏆 **Vencedora:** ${winner} · ${challenge.walkover ? 'vitória por W.O.' : `placar **${score}**`}\n` +
      `**Adversária:** ${loser}\n` +
      `**Nova posição:** ${currentPosition ? `#${currentPosition}` : 'fora do ranking'}`,
    color: 0x57f287,
    blocks: [
      `**Pontos Forced atuais**\n${winner}: ${winnerRating ? fmt(winnerRating.elo) : '—'} · ` +
      `${loser}: ${loserRating ? fmt(loserRating.elo) : '—'}`,
    ],
  });
}

async function announce(guild, challenge, match, finished = false) {
  const channelId = db.peekGuild(guild.id)?.settings?.channels?.forced_partidas;
  if (!channelId) return false;
  const channel = await guild.channels.fetch(channelId).catch((error) => {
    console.error(`[forced] não consegui encontrar o canal de avisos ${channelId}:`, error);
    return null;
  });
  if (!channel?.isTextBased?.() || !channel.send) {
    console.error(`[forced] canal de avisos ${channelId} ausente ou não é um canal de texto.`);
    return false;
  }
  try {
    await channel.send({
      ...msg(statusPanel(challenge, match, finished)),
      allowedMentions: { parse: [] },
    });
    return true;
  } catch (error) {
    console.error(`[forced] não consegui publicar o ${finished ? 'resultado' : 'início'} da disputa ${challenge.id}:`, error);
    return false;
  }
}

async function refreshLeaderboard(guild) {
  const saved = db.peekGuild(guild.id)?.settings?.forced_leaderboard;
  if (!saved?.channelId || !saved?.messageId) return false;
  const channel = await guild.channels.fetch(saved.channelId).catch(() => null);
  if (!channel?.messages?.fetch) return false;
  const message = await channel.messages.fetch(saved.messageId).catch((error) => {
    if (error?.code !== 10008 && error?.status !== 404) {
      console.error(`[forced] não consegui buscar o painel de leaderboard ${saved.messageId}:`, error);
    }
    return null;
  });
  if (!message) return false;
  try {
    await message.edit(msg(leaderboardPanel(guild), { allowedMentions: { parse: [] } }));
    return true;
  } catch (error) {
    console.error(`[forced] não consegui atualizar o leaderboard ${saved.messageId}:`, error);
    return false;
  }
}

module.exports = {
  REMOVE_FROM_TOP_OPTION,
  leaderboardPanel,
  editForcedPositionsPanel,
  editForcedGangPanel,
  challengePanel,
  historyPanel,
  statusPanel,
  announce,
  refreshLeaderboard,
};
