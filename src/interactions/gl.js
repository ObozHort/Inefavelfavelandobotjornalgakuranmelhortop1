// Glad: chamar (modal), aceitar, cancelar, resumo do vencedor (modal) e claim da manchete.
// customId: gl:<acao>[:<id>]
const { ActionRowBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const elo = require('../eloStore');
const store = require('../store');
const db = require('../db');
const { isStaff, isJournalist } = require('../utils/permissions');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const svc = require('../utils/gladService');
const P = require('../utils/gladPanels');
const { msg } = require('../utils/ui');
const { canDeleteTicket, canWorkTickets } = require('../utils/ticketPermissions');
const { logAudit } = require('../utils/audit');

const ephemeral = { flags: MessageFlags.Ephemeral };
const noMentions = { parse: [] };
const fail = (interaction, text) => interaction.reply({ embeds: [errorEmbed(text)], ...ephemeral });

const input = (id, label, { style = TextInputStyle.Short, placeholder, max, min = 1, required = true } = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max).setMinLength(min);
  if (placeholder) t.setPlaceholder(placeholder);
  return new ActionRowBuilder().addComponents(t);
};

const SETUP_HELP =
  'A Glad ainda não foi configurada. Avise um administrador: `/select_channel` para **glad_pedidos**, **glad_jornalistas** e a categoria das partidas, e `/select_cargo` para a staff, o cargo de ajuda no resumo e, se quiser marcar a liderança, **líderes e vices**.';

// gangue que o usuario representa (lider/vice), ou o motivo de nao poder
function representedGang(guild, userId, gangId, options = {}) {
  const gangs = gangId
    ? null
    : store
        .listApproved(guild.id)
        .flatMap((gang) => [gang, ...store.divisionsOf(gang.id)]);
  const acceptRoleIds = (() => {
    const configured = db.getGuild(guild.id).settings.roles.glad_accept;
    return [...new Set((Array.isArray(configured) ? configured : configured ? [configured] : []).filter(Boolean))];
  })();
  const hasAcceptRole = Boolean(options.member) &&
    acceptRoleIds.some((roleId) => options.member.roles?.cache?.has(roleId));
  const mayUseGang = (candidate) =>
    elo.canRepresent(candidate, userId) ||
    (options.allowAcceptRole && hasAcceptRole &&
      (candidate.ownerId === userId || candidate.viceId === userId || store.isMember(candidate.id, userId)));
  const gang =
    (gangId ? store.getGang(gangId) : gangs.find(mayUseGang)) ??
    (!gangId ? store.gangOfUser(guild.id, userId) : null);
  if (!gang || gang.guildId !== guild.id || gang.status !== 'approved') {
    return { error: 'Essa gangue ou divisão não existe mais ou não está aprovada.' };
  }
  if (!mayUseGang(gang)) {
    return {
      error: gang.parentId
        ? 'Só a liderança pode chamar Glad, e a divisão precisa estar habilitada pela liderança da gangue.'
        : 'Só o **líder** ou o **vice** da gangue chama e aceita Glad.',
    };
  }
  return { gang };
}

// ---------- chamar ----------

async function call(interaction, gangId) {
  const { guild, user } = interaction;
  if (!svc.setup(guild.id).ready) return fail(interaction, SETUP_HELP);
  const { gang, error } = representedGang(guild, user.id, gangId);
  if (error) return fail(interaction, error);
  const open = elo.openGladOfGang(guild.id, gang.id);
  if (open) return fail(interaction, `Sua gangue já tem um pedido de Glad aberto: <#${open.requestChannelId}>. Cancele-o antes de fazer outro.`);
  const war = elo.openWarOfGang(guild.id, gang.id);
  if (war) return fail(interaction, `Sua gangue já está em uma Glad${war.channelId ? `: <#${war.channelId}>` : ''}. Termine antes de chamar outra.`);

  return interaction.showModal(
    new ModalBuilder()
      .setCustomId(`gl:callmodal:${gang.id}`)
      .setTitle(`Chamar Glad · ${gang.name}`.slice(0, 45))
      .addComponents(
        input('regras', 'Regras da Glad', { style: TextInputStyle.Paragraph, placeholder: 'Ex.: sem armas de fogo, sem relíquia...', max: 600, min: 3 }),
        input('pessoas', 'Quantidade de pessoas (de cada lado)', { placeholder: 'Ex.: 5', max: 3 }),
        input('rounds', 'Quantidade de rounds', { placeholder: 'Ex.: 3', max: 3 }),
        input('horario', 'Horário marcado', { placeholder: 'Ex.: hoje às 21h (Brasília)', max: 80, min: 2 }),
      ),
  );
}

const toInt = (v, min, max) => {
  const n = Number(String(v).trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

async function callSubmit(interaction, gangId) {
  const { guild, user } = interaction;
  if (!svc.setup(guild.id).ready) return fail(interaction, SETUP_HELP);
  const { gang, error } = representedGang(guild, user.id, gangId);
  if (error) return fail(interaction, error);

  const f = (id) => interaction.fields.getTextInputValue(id).trim();
  const size = toInt(f('pessoas'), 1, 50);
  const rounds = toInt(f('rounds'), 1, 99);
  const errors = [];
  if (size === null) errors.push('Quantidade de pessoas inválida (use um número de 1 a 50).');
  if (rounds === null) errors.push('Quantidade de rounds inválida (use um número de 1 a 99).');
  if (errors.length) return fail(interaction, errors.map((e) => `• ${e}`).join('\n'));
  if (elo.openGladOfGang(guild.id, gang.id)) return fail(interaction, 'Sua gangue já tem um pedido de Glad aberto.');
  if (elo.openWarOfGang(guild.id, gang.id)) return fail(interaction, 'Sua gangue já está em uma Glad.');

  await interaction.deferReply(ephemeral);
  const { glad, error: publishError } = await svc.publish(guild, {
    gangId: gang.id,
    requestedBy: user.id,
    rules: f('regras'),
    size,
    rounds,
    scheduled: f('horario'),
  });
  if (publishError) return interaction.editReply({ embeds: [errorEmbed(publishError)] });
  return interaction.editReply({
    embeds: [successEmbed(`Pedido de Glad enviado em <#${glad.requestChannelId}>. Quando uma gangue aceitar, vocês recebem o canal da luta.`)],
  });
}

// ---------- aceitar / cancelar ----------

async function accept(interaction, gladId) {
  const { guild, user } = interaction;
  const glad = elo.getGlad(gladId);
  if (!glad || glad.guildId !== guild.id) return fail(interaction, 'Esse pedido não existe mais.');
  if (glad.status !== 'open') return fail(interaction, 'Esse pedido já foi aceito, cancelado ou expirou.');
  if (!svc.setup(guild.id).ready) return fail(interaction, SETUP_HELP);

  const { gang, error } = representedGang(guild, user.id, null, {
    allowAcceptRole: true,
    member: interaction.member,
  });
  if (error) return fail(interaction, error);
  const requester = store.getGang(glad.gangId);
  if (!requester || requester.status !== 'approved') return fail(interaction, 'A gangue que chamou não existe mais.');
  if (store.rootId(gang) === store.rootId(requester)) return fail(interaction, 'Você não pode aceitar o pedido da sua própria gangue (nem de uma divisão dela).');
  const busy = elo.openWarOfGang(guild.id, gang.id);
  if (busy) return fail(interaction, `Sua gangue já está em uma Glad${busy.channelId ? `: <#${busy.channelId}>` : ''}.`);
  if (elo.openWarOfGang(guild.id, requester.id)) return fail(interaction, 'A gangue que chamou já está em outra Glad.');

  await interaction.deferReply(ephemeral);
  const out = await svc.start(guild, glad, { acceptorId: user.id, acceptorGangId: gang.id });
  if (out.error) return interaction.editReply({ embeds: [errorEmbed(out.error)] });
  return interaction.editReply({ embeds: [successEmbed(`Glad aceita! Conversem em ${out.channel}.`)] });
}

async function cancel(interaction, gladId) {
  const glad = elo.getGlad(gladId);
  if (!glad || glad.guildId !== interaction.guildId) return fail(interaction, 'Esse pedido não existe mais.');
  if (glad.status !== 'open') return fail(interaction, 'Esse pedido já foi aceito, cancelado ou expirou.');
  if (glad.requestedBy !== interaction.user.id && !isStaff(interaction.member)) {
    return fail(interaction, 'Só quem chamou a Glad (ou a staff) pode cancelar o pedido.');
  }
  const updated = elo.updateGlad(glad.id, { status: 'cancelled' });
  await svc.refreshRequest(interaction.guild, updated);
  return interaction.reply({ embeds: [successEmbed('Pedido cancelado.')], ...ephemeral });
}

// ---------- resumo do vencedor ----------

async function summaryModal(interaction, gladId) {
  const glad = elo.getGlad(gladId);
  if (!glad || glad.guildId !== interaction.guildId) return fail(interaction, 'Essa Glad não existe mais.');
  if (glad.status !== 'played') {
    return fail(
      interaction,
      ['summarized', 'claimed', 'posted'].includes(glad.status)
        ? 'O resumo dessa Glad já foi enviado.'
        : 'Essa Glad ainda não tem resultado.',
    );
  }
  if (!svc.canSubmitSummary(glad, interaction.user.id, interaction.member)) {
    return fail(interaction, 'Só a gangue vencedora, a staff ou o cargo configurado para ajudar no resumo pode enviar.');
  }
  return interaction.showModal(
    new ModalBuilder()
      .setCustomId(`gl:summodal:${glad.id}`)
      .setTitle('Resumo da vitória')
      .addComponents(
        input('obs', 'Observação (como foi a Glad)', { style: TextInputStyle.Paragraph, max: 800, min: 2 }),
        input('farpa', 'Farpa', { style: TextInputStyle.Paragraph, max: 400, min: 1 }),
        input('mvps', 'Nome dos MVPs', { placeholder: 'Ex.: Fulano, Ciclano', max: 200, min: 1 }),
      ),
  );
}

async function summarySubmit(interaction, gladId) {
  const glad = elo.getGlad(gladId);
  if (!glad || glad.guildId !== interaction.guildId) return fail(interaction, 'Essa Glad não existe mais.');
  if (glad.status !== 'played') return fail(interaction, 'O resumo dessa Glad já foi enviado ou ela ainda não tem resultado.');
  if (!svc.canSubmitSummary(glad, interaction.user.id, interaction.member)) {
    return fail(interaction, 'Só a gangue vencedora, a staff ou o cargo configurado para ajudar no resumo pode enviar.');
  }

  const f = (id) => interaction.fields.getTextInputValue(id).trim();
  await interaction.deferReply(ephemeral);
  const out = await svc.submitSummary(interaction.guild, glad, {
    userId: interaction.user.id,
    notes: f('obs'),
    taunt: f('farpa'),
    mvps: f('mvps'),
  });
  if (out.error) return interaction.editReply({ embeds: [errorEmbed(out.error)] });
  const message = out.winnerPanelUpdated
    ? 'Resumo enviado para os jornalistas. A foto é opcional: use **Enviar foto** para anexá-la e encerrar o ticket; a staff também pode fechar.'
    : 'Resumo enviado para os jornalistas. Não consegui atualizar os botões do ticket; a staff ainda pode fechá-lo pelo botão **Fechar** existente.';
  return interaction.editReply({ embeds: [successEmbed(message)] });
}

async function requestPhoto(interaction, gladId) {
  const glad = elo.getGlad(gladId);
  if (!glad || glad.guildId !== interaction.guildId || glad.winnerChannelId !== interaction.channelId) {
    return fail(interaction, 'Esse ticket da Glad não existe mais.');
  }
  if (!['summarized', 'claimed', 'posted'].includes(glad.status) || glad.summaryClosedAt || glad.sumImage) {
    return fail(interaction, 'Envie primeiro o resumo escrito. A foto já foi enviada ou o ticket foi encerrado.');
  }
  if (!svc.canSubmitSummary(glad, interaction.user.id, interaction.member)) {
    return fail(interaction, 'Só a gangue vencedora, a staff ou o cargo configurado para ajudar pode enviar a foto.');
  }
  await interaction.deferReply(ephemeral);
  const result = await svc.requestPhoto(interaction.guild, glad, interaction.user.id);
  if (result.error) return interaction.editReply({ embeds: [errorEmbed(result.error)] });
  return interaction.editReply({ embeds: [successEmbed('Pedido de foto publicado no canal. Anexe a imagem nesta conversa; o ticket será encerrado após o envio.')] });
}

async function closeSummary(interaction, gladId) {
  const glad = elo.getGlad(gladId);
  if (!glad || glad.guildId !== interaction.guildId || glad.winnerChannelId !== interaction.channelId) {
    return fail(interaction, 'Esse ticket da Glad não existe mais.');
  }
  if (!svc.canHelpSummary(interaction.member, interaction.guildId)) {
    return fail(interaction, 'Só a staff ou o cargo configurado para ajudar no resumo pode fechar este ticket.');
  }
  await interaction.deferReply(ephemeral);
  const result = await svc.closeSummaryChannel(interaction.guild, glad, interaction.user.id);
  if (result.error) return interaction.editReply({ embeds: [errorEmbed(result.error)] });
  return interaction.editReply({ embeds: [successEmbed('Ticket de resumo encerrado e arquivado.')] });
}

async function deleteSummaryTicket(interaction, gladId) {
  const glad = elo.getGlad(gladId);
  if (!glad || glad.guildId !== interaction.guildId || glad.winnerChannelId !== interaction.channelId) {
    return fail(interaction, 'Esse ticket da Glad não existe mais.');
  }
  if (!glad.summaryClosedAt && glad.status !== 'summary_closed') {
    return fail(interaction, 'Só é possível apagar o ticket depois que a staff o fechar.');
  }
  if (!canDeleteTicket(interaction.member, interaction.guildId)) {
    return fail(interaction, 'Só a staff ou o cargo configurado para apagar tickets pode apagar este canal.');
  }
  await interaction.deferReply(ephemeral);
  try {
    await logAudit(interaction, 'ticket_glad_apagado', {
      target: glad.winnerChannelId,
      details: { glad_id: glad.id },
    });
    await interaction.channel.delete(`Ticket da Glad ${glad.id} apagado por ${interaction.user.id}`);
  } catch (err) {
    console.error(`[glad] falha ao apagar o ticket ${glad.id}:`, err);
    return interaction.editReply({ embeds: [errorEmbed('Não consegui apagar o ticket. Confira as permissões do bot.')] });
  }
  return interaction.editReply({ embeds: [successEmbed('Ticket da Glad apagado.')] });
}

// ---------- jornalistas ----------

async function syncClaimedGladMessage(interaction, glad) {
  if (!glad || !interaction.message?.edit) return;
  const match = elo.getMatch(glad.matchId);
  if (!match) return;
  try {
    await interaction.message.edit({
      ...msg([P.newsPanel(glad, match, { claimed: true, claimedBy: glad.postedBy })]),
      allowedMentions: noMentions,
    });
  } catch (err) {
    console.error(`[glad] não consegui sincronizar a manchete ${glad.id}:`, err);
  }
}

async function claimHeadline(interaction, gladId) {
  const glad = elo.getGlad(gladId);
  if (!glad || glad.guildId !== interaction.guildId) return fail(interaction, 'Essa Glad não existe mais.');
  if (!isJournalist(interaction.member)) return fail(interaction, 'Só os **jornalistas** (ou a staff) podem resgatar uma manchete.');
  if (glad.status !== 'summarized') {
    await syncClaimedGladMessage(interaction, glad);
    return interaction.reply({
      embeds: [errorEmbed(glad.postedBy
        ? `Essa manchete já foi resgatada por <@${glad.postedBy}>.`
        : 'Essa manchete já foi resgatada.')],
      allowedMentions: noMentions,
      ...ephemeral,
    });
  }
  await interaction.deferReply(ephemeral);
  const result = await svc.claimHeadline(interaction.guild, glad, interaction.user.id);
  if (!result.ok) {
    if (result.reason === 'already_claimed' && result.glad) {
      await syncClaimedGladMessage(interaction, result.glad);
    }
    const description =
      result.reason === 'cooldown'
        ? `Você já resgatou uma manchete. Aguarde mais **${result.remaining}** resumo(s) antes de resgatar outra.`
        : result.reason === 'already_claimed'
          ? (result.claimedBy
            ? `Essa manchete já foi resgatada por <@${result.claimedBy}>.`
            : 'Essa manchete já foi resgatada por outro jornalista.')
          : 'Não foi possível resgatar essa manchete.';
    return interaction.editReply({ embeds: [errorEmbed(description)], allowedMentions: noMentions });
  }
  return interaction.editReply({ embeds: [successEmbed('Manchete resgatada. Seu nome agora aparece no container do jornal.')] });
}

async function claimSummaryTicket(interaction, gladId) {
  const glad = elo.getGlad(gladId);
  if (!glad || glad.guildId !== interaction.guildId || glad.winnerChannelId !== interaction.channelId) {
    return fail(interaction, 'Esse ticket de Glad não existe mais.');
  }
  if (glad.summaryClosedAt || glad.status === 'summary_closed') return fail(interaction, 'Esse ticket já foi encerrado.');
  if (!canWorkTickets(interaction.member, interaction.guildId)) {
    return fail(interaction, 'Apenas a staff ou os cargos configurados para atender tickets podem reivindicar este ticket.');
  }
  if (!elo.claimGladSummaryTicket(glad.id, interaction.user.id)) {
    const updated = elo.getGlad(glad.id);
    return fail(interaction, updated?.ticketClaimedBy
      ? `Esse ticket já foi assumido por <@${updated.ticketClaimedBy}>.`
      : 'Não foi possível reivindicar esse ticket.');
  }
  const updated = elo.getGlad(glad.id);
  const match = elo.getMatch(updated.matchId);
  return interaction.update(msg(P.winnerPanel(updated, match), { allowedMentions: noMentions }));
}

module.exports = {
  prefix: 'gl',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, arg] = interaction.customId.split(':');
    switch (action) {
      case 'call': return call(interaction, arg);
      case 'callmodal': return callSubmit(interaction, arg);
      case 'accept': return accept(interaction, arg);
      case 'cancel': return cancel(interaction, arg);
      case 'sum': return summaryModal(interaction, arg);
      case 'summodal': return summarySubmit(interaction, arg);
      case 'photo': return requestPhoto(interaction, arg);
      case 'close': return closeSummary(interaction, arg);
      case 'ticket_claim': return claimSummaryTicket(interaction, arg);
      case 'delete': return deleteSummaryTicket(interaction, arg);
      case 'claim':
      case 'posted': return claimHeadline(interaction, arg);
      default: return undefined;
    }
  },
};
