// Botoes, menus e formularios do canal da partida (1v1, 2v2 e Glad).
// customId: pm:<acao>:<idDaPartida>[:<lado>]
const {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const elo = require('../eloStore');
const svc = require('../utils/matchService');
const { isRankManager, isStaff } = require('../utils/permissions');
const { errorEmbed, successEmbed, warnEmbed } = require('../utils/embeds');
const { fmt, fmtDelta, modeInfo, isWar } = require('../utils/ranks');
const { msg, panel } = require('../utils/ui');
const { staffDecisionPanel, foundPanel, inviteResultPanel } = require('../utils/matchPanels');
const { canDeleteTicket, canWorkTickets } = require('../utils/ticketPermissions');
const { logAudit } = require('../utils/audit');

const ephemeral = { flags: MessageFlags.Ephemeral };
const noMentions = { parse: [] };
const MAX_SCORE = 999;
const MAX_CLIP_LENGTH = 300;

// Responde (ou edita a resposta adiada) so para quem clicou.
const say = (interaction, embed) => {
  const payload = { embeds: [embed], allowedMentions: noMentions };
  return interaction.deferred || interaction.replied
    ? interaction.editReply(payload)
    : interaction.reply({ ...payload, ...ephemeral });
};
const fail = (interaction, text) => say(interaction, errorEmbed(text));

// Carrega a partida e confere quem clica. Devolve null (ja respondendo o erro) se nao puder.
async function load(interaction, matchId, { needRankManager = false, phases = null } = {}) {
  const match = elo.getMatch(matchId);
  if (!match || match.guildId !== interaction.guildId) {
    await fail(interaction, 'Essa partida nao existe mais.');
    return null;
  }
  if (match.status !== 'open') {
    await fail(interaction, 'Essa partida ja foi encerrada.');
    return null;
  }
  if (needRankManager) {
    if (!isStaff(interaction.member) && !isRankManager(interaction.member)) {
      await fail(interaction, 'Apenas a staff ou o Rank Manager podem decidir o resultado e aplicar Elo.');
      return null;
    }
  } else if (!svc.sideOf(match, interaction.user.id)) {
    await fail(interaction, match.mode === 'solo' ? 'So os dois jogadores dessa partida podem usar esse botao.' : 'So os dois representantes dessa partida podem usar esse botao.');
    return null;
  }
  if (phases && !phases.includes(match.phase)) {
    await fail(interaction, 'Essa etapa da partida ja passou. Olhe o painel para ver em que fase ela esta.');
    return null;
  }
  return match;
}

function scoreModal(matchId) {
  const input = (id, label, placeholder) =>
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId(id)
        .setLabel(label)
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(3)
        .setPlaceholder(placeholder),
    );
  return new ModalBuilder()
    .setCustomId(`pm:repm:${matchId}`)
    .setTitle('Reportar resultado')
    .addComponents(
      input('self', 'Os SEUS pontos', 'Ex.: 10'),
      input('opp', 'Os pontos do ADVERSARIO', 'Ex.: 7'),
    );
}

function clipModal(matchId) {
  return new ModalBuilder()
    .setCustomId(`pm:clipm:${matchId}`)
    .setTitle('Enviar clipe da partida')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('url')
          .setLabel('Link do clipe da partida COMPLETA')
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(MAX_CLIP_LENGTH)
          .setPlaceholder('https://...  (Medal, YouTube, Streamable, link do Discord...)'),
      ),
    );
}

const parseScore = (raw) => (/^\d{1,3}$/.test(raw.trim()) ? Number(raw.trim()) : null);

async function ready(interaction, matchId) {
  await interaction.deferReply(ephemeral);
  const match = await load(interaction, matchId, { phases: ['ready'] });
  if (!match) return undefined;
  const side = svc.sideOf(match, interaction.user.id);
  if (side === 'a' ? match.aReady : match.bReady) return say(interaction, warnEmbed('Voce ja confirmou presenca.'));

  const fresh = await svc.confirmReady(interaction.guild, match, interaction.user.id);
  if (!fresh) return fail(interaction, 'Essa etapa da partida ja passou.');
  return say(
    interaction,
    successEmbed(
      fresh.phase === 'playing'
        ? 'Presenca confirmada. Os dois estao prontos: **partida liberada**!'
        : 'Presenca confirmada. Falta o seu adversario confirmar.',
    ),
  );
}

async function inviteResponse(interaction, matchId, accepted) {
  const match = elo.getMatch(matchId);
  if (!match || !['solo', 'duo'].includes(match.mode)) {
    if (!interaction.inGuild()) return interaction.update(msg(inviteResultPanel('Convite inválido', 'Essa partida não está mais disponível.')));
    return fail(interaction, 'Essa partida não está mais disponível.');
  }
  if (!svc.sideOf(match, interaction.user.id)) {
    if (!interaction.inGuild()) return interaction.update(msg(inviteResultPanel('Convite inválido', 'Esse convite não é seu.')));
    return fail(interaction, 'Só quem está nessa partida pode responder ao convite.');
  }
  if (interaction.inGuild() && interaction.guildId !== match.guildId) {
    return fail(interaction, 'Esse convite pertence a outro servidor.');
  }
  if (interaction.inGuild()) await interaction.deferReply(ephemeral);
  else await interaction.deferUpdate();

  const guild = interaction.inGuild()
    ? interaction.guild
    : await interaction.client.guilds.fetch(match.guildId).catch(() => null);
  if (!guild) {
    const payload = msg(inviteResultPanel('Servidor indisponível', 'Não consegui acessar o servidor da partida. Tente novamente.'));
    return interaction.inGuild()
      ? interaction.editReply({ embeds: [errorEmbed('Não consegui acessar o servidor da partida.')] })
      : interaction.editReply(payload);
  }

  const response = await svc.respondInvite(guild, match, interaction.user.id, accepted);
  if (response.outcome === 'unauthorized') {
    return interaction.inGuild()
      ? interaction.editReply({ embeds: [errorEmbed('Só quem está nessa partida pode responder ao convite.')] })
      : interaction.editReply(msg(inviteResultPanel('Convite inválido', 'Esse convite não é seu.')));
  }
  if (response.outcome === 'stale' || response.outcome === 'already_responded') {
    return interaction.inGuild()
      ? interaction.editReply({ embeds: [errorEmbed('Esse convite já foi respondido ou não está mais disponível.')] })
      : interaction.editReply(msg(inviteResultPanel('Convite encerrado', 'Esse convite já foi respondido ou não está mais disponível.')));
  }
  if (response.outcome === 'unsupported') {
    return interaction.inGuild()
      ? interaction.editReply({ embeds: [errorEmbed('O aceite pelo privado está disponível apenas para 1v1 e 2v2.')] })
      : interaction.editReply(msg(inviteResultPanel('Convite inválido', 'O aceite pelo privado está disponível apenas para 1v1 e 2v2.')));
  }
  if (response.outcome === 'refusal_limit') {
    const text = 'Você já usou suas 3 recusas de hoje. O botão de recusar está bloqueado até meia-noite de Brasília.';
    return interaction.inGuild()
      ? interaction.editReply({ embeds: [errorEmbed(text)] })
      : interaction.editReply(msg(inviteResultPanel('🚫 Recusas esgotadas', text)));
  }

  if (!interaction.inGuild()) {
    if (response.outcome === 'declined') {
      return interaction.editReply(
        msg(inviteResultPanel('❌ Partida recusada', `Você recusou a partida e perdeu ${fmt(response.penalty)} Elo (metade da perda de uma derrota). O outro jogador voltou para a fila.`)),
      );
    }
    return interaction.editReply(
      msg(
        foundPanel(
          response.match,
          response.match.guildId,
          interaction.user.id === response.match.aId ? response.match.bId : response.match.aId,
          interaction.user.id,
        ),
        { allowedMentions: noMentions },
      ),
    );
  }

  const text =
    response.outcome === 'declined'
      ? `Partida recusada. Você perdeu ${fmt(response.penalty)} Elo (metade da perda de uma derrota); o outro jogador voltou para a fila.`
      : response.outcome === 'ready'
        ? 'Ambos aceitaram. A partida foi liberada; confirmem presença no canal.'
        : 'Você aceitou a partida. Aguardando a resposta do outro jogador.';
  return say(interaction, response.outcome === 'declined' ? warnEmbed(text) : successEmbed(text));
}

async function rosterSubmit(interaction, matchId) {
  await interaction.deferReply(ephemeral);
  const match = await load(interaction, matchId, { phases: ['roster'] });
  if (!match) return undefined;
  if (match.mode === 'solo') return fail(interaction, 'O 1v1 nao tem lista de jogadores.');

  const size = modeInfo(match.mode).size;
  const picked = [...interaction.users.values()];
  if (picked.some((u) => u.bot)) return fail(interaction, 'Bots nao jogam o competitivo. Escolha so pessoas.');
  if (picked.length !== size) return fail(interaction, `Selecione exatamente ${size} jogadores.`);

  const out = await svc.submitRoster(interaction.guild, match, interaction.user.id, picked.map((u) => u.id));
  if (out.outcome === 'stale') return fail(interaction, 'Essa etapa da partida ja passou.');
  if (out.outcome === 'error') {
    const msgs = {
      SIZE: `Selecione exatamente ${size} jogadores diferentes.`,
      BOTH_SIDES: 'Um jogador nao pode estar nos dois times.',
      BUSY: `<@${out.userId}> ja esta em outra partida ${modeInfo(match.mode).label} em aberto.`,
      NOT_MEMBER: `<@${out.userId}> nao e membro da sua guilda. Na guerra so jogam membros (lider, vice e elenco).`,
    };
    return fail(interaction, msgs[out.code] ?? 'Nao consegui registrar a lista.');
  }
  return say(
    interaction,
    successEmbed(
      out.outcome === 'started'
        ? 'Lista registrada. Os dois times estao prontos: **partida liberada**!'
        : 'Lista registrada. Falta o outro representante informar o time dele. Voce pode trocar a lista ate la.',
    ),
  );
}

async function reportSubmit(interaction, matchId) {
  await interaction.deferReply(ephemeral);
  const match = await load(interaction, matchId, { phases: ['playing', 'reporting'] });
  if (!match) return undefined;

  const self = parseScore(interaction.fields.getTextInputValue('self'));
  const opp = parseScore(interaction.fields.getTextInputValue('opp'));
  if (self === null || opp === null || self > MAX_SCORE || opp > MAX_SCORE) {
    return fail(interaction, `Use apenas numeros inteiros de 0 a ${MAX_SCORE} nos dois campos.`);
  }
  if (self === opp) return fail(interaction, 'Nao existe empate: alguem precisa ter mais pontos.');

  const out = await svc.submitReport(interaction.guild, match, interaction.user.id, self, opp);
  if (out.outcome === 'stale') return fail(interaction, 'Essa etapa da partida ja passou.');
  if (out.outcome === 'waiting') {
    return say(interaction, successEmbed(`Placar \`${self}x${opp}\` registrado. Agora o seu adversario precisa reportar.`));
  }
  if (out.outcome === 'confirmed') {
    const r = out.result;
    const mine = interaction.user.id === out.match.winnerId ? r?.winnerDelta : r?.loserDelta;
    return say(
      interaction,
      successEmbed(`Os placares conferem! Resultado confirmado${mine != null ? ` (${fmtDelta(mine)} Elo para voce)` : ''}.`),
    );
  }
  return say(
    interaction,
    warnEmbed(
      'Os placares **divergem**. Cada um envia o clipe da partida completa no botao **Enviar clipe**; ' +
        'sem clipe, a partida e anulada. O Rank Manager decide o resultado.',
    ),
  );
}

async function clipSubmit(interaction, matchId) {
  await interaction.deferReply(ephemeral);
  const match = await load(interaction, matchId, { phases: ['dispute'] });
  if (!match) return undefined;

  const url = interaction.fields.getTextInputValue('url').trim();
  if (!/^https?:\/\/\S+\.\S+$/i.test(url)) {
    return fail(interaction, 'Isso nao parece um link. Cole o endereco completo do clipe (comeca com https://).');
  }
  if (!(await svc.submitClip(interaction.guild, match, interaction.user.id, url))) {
    return fail(interaction, 'O prazo para enviar clipe acabou.');
  }
  return say(interaction, successEmbed('Clipe enviado. A staff vai conferir.'));
}

async function staffWin(interaction, matchId, side) {
  await interaction.deferReply(ephemeral);
  const match = await load(interaction, matchId, { needRankManager: true });
  if (!match) return undefined;
  if (side !== 'a' && side !== 'b') return fail(interaction, 'Lado invalido.');
  const roster = elo.roster(match.id);
  if (
    match.mode !== 'solo' &&
    !isWar(match.mode) &&
    (roster.a.length !== modeInfo(match.mode).size || roster.b.length !== modeInfo(match.mode).size)
  ) {
    return fail(interaction, 'Nao e possivel definir vencedor sem as duas escalações completas.');
  }

  const done = await svc.staffDecide(interaction.guild, match, interaction.user.id, side);
  if (!done) return fail(interaction, 'Essa partida ja foi encerrada.');
  return say(interaction, successEmbed('Decisao registrada e Elo aplicado. O canal foi arquivado.'));
}

async function staffDecision(interaction, matchId) {
  const match = await load(interaction, matchId, { needRankManager: true });
  if (!match) return undefined;
  return interaction.reply(
    msg(staffDecisionPanel(match), { ephemeral: true, allowedMentions: noMentions }),
  );
}

async function staffAnnul(interaction, matchId) {
  await interaction.deferReply(ephemeral);
  const match = await load(interaction, matchId, { needRankManager: true });
  if (!match) return undefined;
  const done = await svc.staffAnnul(interaction.guild, match, interaction.user.id);
  if (!done) return fail(interaction, 'Essa partida ja foi encerrada.');
  return say(interaction, successEmbed('Partida anulada. O Elo nao mudou e o canal foi arquivado.'));
}

async function staffRematch(interaction, matchId) {
  await interaction.deferReply(ephemeral);
  const match = await load(interaction, matchId, { needRankManager: true });
  if (!match) return undefined;
  try {
    const result = await svc.staffRematch(interaction.guild, match, interaction.user.id);
    if (!result) return fail(interaction, 'Essa partida ja foi encerrada.');
    return say(
      interaction,
      successEmbed(
        `Partida anterior anulada e mantida no histórico. A nova partida com os mesmos participantes está em <#${result.match.channelId}>.`,
      ),
    );
  } catch (error) {
    if (error.message.startsWith('REMATCH_MEMBER_MISSING:')) {
      return fail(
        interaction,
        `A partida anterior foi anulada e mantida no histórico, mas não foi possível refazê-la porque o participante ${error.message.split(':')[1]} não está mais no servidor.`,
      );
    }
    if (error.message.startsWith('REMATCH_CHANNEL_')) {
      console.error('[partida] falha ao criar rematch:', error);
      return fail(
        interaction,
        'A partida anterior foi anulada e mantida no histórico, mas não foi possível criar o novo canal. Confira as permissões e tente novamente.',
      );
    }
    throw error;
  }
}

async function cancelDecision(interaction) {
  return interaction.update(
    msg(
      panel({
        title: 'Decisão cancelada',
        description: 'Nenhuma alteração foi feita na partida.',
        color: 0x95a5a6,
      }),
      { allowedMentions: noMentions },
    ),
  );
}

async function deleteMatchTicket(interaction, matchId) {
  const match = elo.getMatch(matchId);
  if (!match || match.guildId !== interaction.guildId || match.channelId !== interaction.channelId) {
    return fail(interaction, 'Este botão só pode apagar o canal de histórico da partida correspondente.');
  }

  async function claimMatchTicket(interaction, matchId) {
    const match = elo.getMatch(matchId);
    if (!match || match.guildId !== interaction.guildId || match.status !== 'open' || match.channelId !== interaction.channelId) {
      return fail(interaction, 'Esse ticket de partida não está aberto.');
    }
    if (!canWorkTickets(interaction.member, interaction.guildId)) {
      return fail(interaction, 'Apenas a staff ou os cargos configurados para atender tickets podem reivindicar este ticket.');
    }
    if (!elo.claimMatchTicket(match.id, interaction.user.id)) {
      const updated = elo.getMatch(match.id);
      return fail(interaction, updated?.ticketClaimedBy
        ? `Esse ticket já foi assumido por <@${updated.ticketClaimedBy}>.`
        : 'Não foi possível reivindicar esse ticket.');
    }
    await interaction.deferUpdate();
    await svc.refreshPanel(interaction.guild, elo.getMatch(match.id));
  }
  if (match.status === 'open') return fail(interaction, 'Feche a partida antes de apagar o canal.');
  if (!canDeleteTicket(interaction.member, interaction.guildId)) {
    return fail(interaction, 'Apenas a staff ou o cargo configurado para apagar tickets pode apagá-los.');
  }

  await interaction.deferReply(ephemeral);
  try {
    await interaction.channel.delete(`Partida apagada por ${interaction.user.tag} (${interaction.user.id})`);
  } catch (error) {
    console.error(`[partida] falha ao apagar canal encerrado ${match.channelId}:`, error);
    return interaction.editReply({ embeds: [errorEmbed('Não consegui apagar o canal. Confira as permissões do bot.')] });
  }
  await logAudit(interaction, 'ticket_partida_apagado', {
    target: match.channelId,
    details: { partida: match.id, modo: match.mode, status: match.status },
  });
  return interaction.editReply({ embeds: [successEmbed('Canal da partida apagado; o resultado permanece no histórico.')] });
}

module.exports = {
  prefix: 'pm',

  async handle(interaction) {
    const [, action, matchId, side] = interaction.customId.split(':');
    if (action === 'inviteAccept') return inviteResponse(interaction, matchId, true);
    if (action === 'inviteDecline') return inviteResponse(interaction, matchId, false);
    if (!interaction.inGuild()) return undefined;

    switch (action) {
      case 'claim_ticket': return claimMatchTicket(interaction, matchId);
      case 'ready': return ready(interaction, matchId);
      case 'rep': {
        const match = elo.getMatch(matchId);
        if (!match || match.guildId !== interaction.guildId) return fail(interaction, 'Essa partida nao existe mais.');
        if (match.status !== 'open') return fail(interaction, 'Essa partida ja foi encerrada.');
        if (!svc.sideOf(match, interaction.user.id)) {
          return fail(interaction, match.mode === 'solo' ? 'So os dois jogadores dessa partida podem reportar.' : 'So os dois representantes podem reportar o resultado.');
        }
        if (match.phase === 'ready') return fail(interaction, 'Ainda nao da para reportar: confirmem presenca primeiro.');
        if (match.phase === 'roster') return fail(interaction, 'Ainda nao da para reportar: os dois representantes precisam informar os jogadores primeiro.');
        if (!['playing', 'reporting'].includes(match.phase)) {
          return fail(interaction, 'Os dois placares ja foram enviados e divergem. Agora vale o clipe da partida completa e a decisao da staff.');
        }
        return interaction.showModal(scoreModal(matchId));
      }
      case 'roster': return rosterSubmit(interaction, matchId);
      case 'repm': return reportSubmit(interaction, matchId);
      case 'clip': {
        const match = elo.getMatch(matchId);
        if (!match || match.guildId !== interaction.guildId) return fail(interaction, 'Essa partida nao existe mais.');
        if (match.status !== 'open') return fail(interaction, 'Essa partida ja foi encerrada.');
        if (!svc.sideOf(match, interaction.user.id)) {
          return fail(interaction, match.mode === 'solo' ? 'So os dois jogadores dessa partida podem enviar clipe.' : 'So os dois representantes podem enviar clipe.');
        }
        if (match.phase !== 'dispute') {
          return fail(
            interaction,
            match.phase === 'staff' ? 'O prazo para enviar clipe acabou. Agora e com a staff.' : 'So da para enviar clipe quando os placares divergem.',
          );
        }
        return interaction.showModal(clipModal(matchId));
      }
      case 'clipm': return clipSubmit(interaction, matchId);
      case 'win':
      case 'decidewin': return staffWin(interaction, matchId, side);
      case 'annul': return staffDecision(interaction, matchId);
      case 'decideannul': return staffAnnul(interaction, matchId);
      case 'rematch': return staffRematch(interaction, matchId);
      case 'canceldecision': return cancelDecision(interaction);
      case 'deleteTicket': return deleteMatchTicket(interaction, matchId);
      default: return undefined;
    }
  },
};
