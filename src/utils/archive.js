// Arquiva um canal em vez de apagar: quem participou perde o acesso, a staff continua
// vendo (so leitura) e os administradores veem sempre. O canal fica como registro.
const { PermissionFlagsBits } = require('discord.js');

// userIds: quem perde o acesso | viewerRoleIds: cargos que ficam so lendo
// name: novo nome do canal | categoryId: categoria de arquivo (opcional)
// Devolve a lista de problemas (vazia = tudo certo). Nunca lanca erro.
async function archiveChannel(channel, { userIds = [], viewerRoleIds = [], name, categoryId, reason } = {}) {
  const problems = [];
  const attempt = async (label, fn) => {
    try {
      await fn();
    } catch (err) {
      problems.push(`${label}: ${err.rawError?.message ?? err.message}`);
    }
  };

  for (const id of userIds) {
    await attempt(`remover acesso de ${id}`, () => channel.permissionOverwrites.delete(id, reason));
  }
  for (const id of viewerRoleIds.filter(Boolean)) {
    await attempt('deixar a staff so lendo', () =>
      channel.permissionOverwrites.edit(
        id,
        {
          ViewChannel: true,
          ReadMessageHistory: true,
          SendMessages: false,
          AddReactions: false,
          AttachFiles: false,
        },
        { reason },
      ),
    );
  }
  if (name && channel.name !== name) {
    await attempt('renomear', () => channel.setName(name.slice(0, 100), reason));
  }
  if (categoryId && channel.parentId !== categoryId) {
    await attempt('mover para o arquivo', () => channel.setParent(categoryId, { lockPermissions: false, reason }));
  }
  return problems;
}

// nome valido de canal (minusculo, so letras/numeros/hifen)
const slug = (value, max = 20) => String(value).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, max) || 'user';

module.exports = { archiveChannel, slug, PermissionFlagsBits };
