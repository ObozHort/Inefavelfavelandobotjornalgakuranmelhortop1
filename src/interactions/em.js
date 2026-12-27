// Navegacao dos modos de time (2v2): perfil, fila dos representantes, ranks, ranking e historico.
// customId: em:<modo>:<acao>[:<arg>]
const { MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const { warnEmbed, errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const P = require('../utils/teamPanels');
const svc = require('../utils/matchService');
const { TEAM_MODES, MODES } = require('../utils/ranks');

const noMentions = { parse: [] };
const isEphemeral = (interaction) => interaction.message?.flags?.has(MessageFlags.Ephemeral);

function show(interaction, container) {
  if (isEphemeral(interaction)) return interaction.update(msg(container, { allowedMentions: noMentions }));
  return interaction.reply(msg(container, { ephemeral: true, allowedMentions: noMentions }));
}
const fail = (interaction, text) => interaction.reply({ embeds: [errorEmbed(text)], flags: MessageFlags.Ephemeral });

async function join(interaction, mode) {
  const { guild, user } = interaction;
  if (svc.queuesPaused(guild.id)) return fail(interaction, `A fila ${MODES[mode].label} está pausada no momento. Aguarde a staff liberar as filas.`);
  const player = elo.getPlayer(guild.id, user.id, mode);
  if (!player) return show(interaction, P.noProfilePanel(mode));

  if (!svc.setup(guild.id, mode).ready) {
    return interaction.reply({
      embeds: [warnEmbed('As partidas ainda nao foram configuradas. Avise um administrador: precisa de `/select_channel` (categoria das partidas) e `/select_cargo` (staff).')],
      flags: MessageFlags.Ephemeral,
    });
  }
  const open = elo.openMatchesOf(guild.id, user.id, mode)[0];
  if (open) return fail(interaction, `Voce ja esta em uma partida ${MODES[mode].label}${open.channelId ? `: <#${open.channelId}>` : ''}. Termine ela antes de entrar na fila.`);
  const queued = elo.queueEntry(guild.id, user.id);
  if (queued && queued.mode !== mode) return fail(interaction, `Voce ja esta na fila de outro modo (${MODES[queued.mode]?.label ?? queued.mode}). Saia dela primeiro.`);

  const entered = svc.enterQueue(interaction.client, guild.id, user.id, mode);
  if (entered.paused) return fail(interaction, `A fila ${MODES[mode].label} foi pausada antes de concluir sua entrada. Aguarde a staff liberar as filas.`);
  await show(interaction, P.homePanel(guild, user, mode, player));
  svc.tryMatch(interaction.client, guild.id, mode).catch((err) => console.error('[elo] pareamento:', err));
  return undefined;
}

module.exports = {
  prefix: 'em',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const { guild, user } = interaction;
    const [, mode, action, arg] = interaction.customId.split(':');
    if (!TEAM_MODES.includes(mode)) return undefined;
    const mine = () => elo.getPlayer(guild.id, user.id, mode);

    switch (action) {
      case 'home':
        return show(interaction, P.homePanel(guild, user, mode, mine()));
      case 'create':
        return show(interaction, mine() ? P.homePanel(guild, user, mode, mine()) : P.createdPanel(mode, elo.createPlayer(guild.id, user.id, mode)));
      case 'ranks':
        return show(interaction, P.ranksPanel(guild, mode, mine()));
      case 'rank':
        return show(interaction, P.rankingPanel(guild, user.id, mode, arg));
      case 'hist':
        return show(interaction, P.historyPanel(guild, user.id, mode, arg));
      case 'join':
        return join(interaction, mode);
      case 'leave': {
        const q = elo.queueEntry(guild.id, user.id);
        if (q?.mode === mode) {
          elo.leaveQueue(guild.id, user.id);
          await svc.refreshQueuePanel(interaction.client, guild.id, mode);
        }
        return show(interaction, P.homePanel(guild, user, mode, mine()));
      }
      default:
        return undefined;
    }
  },
};
