// Quem sai do servidor sai da gangue; se for o lider, a lideranca passa adiante.
const { Events } = require('discord.js');
const store = require('../store');
const service = require('../utils/gangService');

function register(client) {
  client.once(Events.ClientReady, async (readyClient) => {
    for (const guild of readyClient.guilds.cache.values()) {
      const gangs = store
        .listApproved(guild.id)
        .flatMap((gang) => [gang, ...store.divisionsOf(gang.id)]);
      for (const gang of gangs) {
        try {
          await service.syncLeadershipRoles(guild, gang);
        } catch (err) {
          console.error(`[gangMembers] falha ao sincronizar cargos de liderança de "${gang.name}":`, err);
        }
      }
    }
  });

  client.on(Events.GuildMemberRemove, async (member) => {
    try {
      store.removeAllyEverywhere(member.guild.id, member.id);
      for (const gang of store.gangsOfUser(member.guild.id, member.id)) {
        if (gang.ownerId === member.id) {
          await service.succession(member.guild, gang, member.id);
        } else {
          store.removeMember(gang.id, member.id);
          if (gang.viceId === member.id) store.updateGang(gang.id, { viceId: null });
          await service.leftGang(member.guild, gang, member.id, 'Saiu do servidor');
        }
      }
    } catch (err) {
      console.error('[gangMembers]', err);
    }
  });
}

module.exports = { register };
