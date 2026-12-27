// Navegacao do modo competitivo 1v1: perfil, ranks, regras, ranking, historico e partidas.
// customId: elo:<acao>[:<arg>]
const { MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const { warnEmbed, errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const P = require('../utils/eloPanels');
const svc = require('../utils/matchService');

const noMentions = { parse: [] };
const isEphemeral = (interaction) => interaction.message?.flags?.has(MessageFlags.Ephemeral);

// Navega dentro da mensagem so sua; se o clique veio de uma mensagem publica, abre uma nova so sua.
function show(interaction, container) {
  const payload = msg(container, { allowedMentions: noMentions });
  if (isEphemeral(interaction)) return interaction.update(payload);
  return interaction.reply(msg(container, { ephemeral: true, allowedMentions: noMentions }));
}

const fail = (interaction, text) =>
  interaction.reply({ embeds: [errorEmbed(text)], flags: MessageFlags.Ephemeral });

async function join(interaction) {
  const { guild, user } = interaction;
  if (svc.queuesPaused(guild.id)) return fail(interaction, 'A fila 1v1 está pausada no momento. Aguarde a staff liberar as filas.');
  const player = elo.getPlayer(guild.id, user.id);
  if (!player) return show(interaction, P.noProfilePanel());

  if (!svc.setup(guild.id).ready) {
    return interaction.reply({
      embeds: [
        warnEmbed(
          'As partidas ainda nao foram configuradas. Avise um administrador: ' +
            'precisa de `/select_channel` (categoria das partidas 1v1) e `/select_cargo` (staff).',
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
  }

  const open = elo.openMatchesOf(guild.id, user.id)[0];
  if (open) {
    return fail(interaction, `Voce ja esta em uma partida${open.channelId ? `: <#${open.channelId}>` : ''}. Termine ela antes de entrar na fila.`);
  }

  const entered = svc.enterQueue(interaction.client, guild.id, user.id, 'solo');
  if (entered.paused) return fail(interaction, 'A fila 1v1 foi pausada antes de concluir sua entrada. Aguarde a staff liberar as filas.');
  await show(interaction, P.soloPanel(guild, user, player));
  // tenta casar na hora, sem esperar o relogio de 10s (nao trava a resposta)
  svc.tryMatch(interaction.client, guild.id).catch((err) => console.error('[elo] pareamento:', err));
  return undefined;
}

module.exports = {
  prefix: 'elo',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const { guild, user } = interaction;
    const [, action, arg] = interaction.customId.split(':');

    switch (action) {
      case 'solo':
        return show(interaction, P.soloPanel(guild, user, elo.getPlayer(guild.id, user.id)));

      case 'create': {
        if (elo.getPlayer(guild.id, user.id)) {
          return show(interaction, P.soloPanel(guild, user, elo.getPlayer(guild.id, user.id)));
        }
        return show(interaction, P.createdPanel(elo.createPlayer(guild.id, user.id)));
      }

      case 'ranks':
        return show(interaction, P.ranksPanel(guild, elo.getPlayer(guild.id, user.id)));

      case 'how':
        return show(interaction, P.howPanel(elo.getConfig(guild.id)));

      case 'rank':
        return show(interaction, P.rankingPanel(guild, user.id, arg));

      case 'hist':
        return show(interaction, P.historyPanel(guild, user.id, arg));

      case 'mine':
        return show(interaction, P.minePanel(guild, user.id));

      case 'join':
        return join(interaction);

      case 'leave': {
        elo.leaveQueue(guild.id, user.id);
        await svc.refreshQueuePanel(interaction.client, guild.id, 'solo');
        return show(interaction, P.soloPanel(guild, user, elo.getPlayer(guild.id, user.id)));
      }

      default:
        return undefined;
    }
  },
};
