// Divisoes de gangue: lista, criar, perfil e gerenciar (elenco, lider, vice, nome, dissolver).
// customId: dv:<acao>:<arg>
const {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const store = require('../store');
const { errorEmbed } = require('../utils/embeds');
const { msg } = require('../utils/ui');
const { parseColor, colorToHex } = require('../utils/messages');
const { isImageUrl } = require('../utils/gangs');
const gangService = require('../utils/gangService');
const svc = require('../utils/divisionService');
const P = require('../utils/divisionPanels');

const ephemeral = { flags: MessageFlags.Ephemeral };
const noMentions = { parse: [] };
const fail = (interaction, text) => interaction.reply({ embeds: [errorEmbed(text)], ...ephemeral });
const show = (interaction, container) => interaction.update(msg(container, { allowedMentions: noMentions }));
const edit = (interaction, container) => interaction.editReply(msg(container, { allowedMentions: noMentions }));

// Carrega a divisao e confere quem age. who: 'any' | 'manage' (lider/vice da divisao ou da gangue) | 'leader' (lider da divisao ou da gangue) | 'gang'
function load(interaction, divisionId, who = 'any') {
  const division = store.getGang(divisionId);
  if (!division || !division.parentId || division.status !== 'approved' || division.guildId !== interaction.guildId) {
    fail(interaction, 'Essa divisão não existe mais.');
    return null;
  }
  const uid = interaction.user.id;
  const auth = P.authority(division, uid);
  if (who === 'manage' && !auth) {
    fail(interaction, 'Só o **líder** ou o **vice** (da divisão ou da gangue) podem fazer isso.');
    return null;
  }
  if (who === 'leader' && !(auth === 'gang' || division.ownerId === uid)) {
    fail(interaction, 'Só o **líder da divisão** ou a liderança da gangue pode fazer isso.');
    return null;
  }
  if (who === 'gang' && auth !== 'gang') {
    fail(interaction, 'Só o **líder** ou o **vice da gangue** podem fazer isso.');
    return null;
  }
  return division;
}

function loadGang(interaction, gangId, staffOnly = false) {
  const gang = store.getGang(gangId);
  if (!gang || gang.parentId || gang.status !== 'approved' || gang.guildId !== interaction.guildId) {
    fail(interaction, 'Essa gangue não existe mais.');
    return null;
  }
  const uid = interaction.user.id;
  const isStaff = gang.ownerId === uid || gang.viceId === uid;
  if (staffOnly && !isStaff) {
    fail(interaction, 'Só o **líder** ou o **vice** da gangue podem fazer isso.');
    return null;
  }
  if (!staffOnly && !isStaff && !store.isMember(gang.id, uid)) {
    fail(interaction, 'Você não faz parte dessa gangue.');
    return null;
  }
  return gang;
}

// ---------- lista / perfil ----------

const list = (interaction, gangId) => {
  const gang = loadGang(interaction, gangId);
  return gang ? show(interaction, P.listPanel(gang, interaction.user.id)) : undefined;
};

function gladSettings(interaction, gangId) {
  const gang = loadGang(interaction, gangId, true);
  if (!gang) return undefined;
  return show(interaction, P.gladSelectionPanel(gang, store.divisionsOf(gang.id)));
}

function toggleGladDivision(interaction, gangId) {
  const gang = loadGang(interaction, gangId, true);
  if (!gang) return undefined;
  const division = store.getGang(interaction.values[0]);
  if (!division || division.parentId !== gang.id || division.status !== 'approved') {
    return fail(interaction, 'Essa divisão não pertence à gangue ou não existe mais.');
  }

  const result = store.transaction(() => {
    const current = store.getGang(division.id);
    if (!current || current.parentId !== gang.id || current.status !== 'approved') return 'missing';
    if (!current.gladEnabled) {
      const active = store.divisionsOf(gang.id).filter((item) => item.gladEnabled).length;
      if (active >= 2) return 'limit';
    }
    store.updateGang(current.id, { gladEnabled: current.gladEnabled ? 0 : 1 });
    return current.gladEnabled ? 'disabled' : 'enabled';
  });

  if (result === 'missing') return fail(interaction, 'Essa divisão não existe mais.');
  if (result === 'limit') return fail(interaction, 'A gangue já tem 2 divisões habilitadas para puxar Glad. Desative uma antes de escolher outra.');
  const notice = result === 'enabled'
    ? `✅ **${division.name}** agora pode puxar Glad.`
    : `✅ **${division.name}** não pode mais puxar Glad.`;
  return show(interaction, P.gladSelectionPanel(gang, store.divisionsOf(gang.id), notice));
}

function view(interaction, divisionId) {
  const division = load(interaction, divisionId);
  return division ? show(interaction, P.profilePanel(division, interaction.user.id)) : undefined;
}

const manage = (interaction, divisionId, notice) => {
  const division = load(interaction, divisionId, 'manage');
  return division ? show(interaction, P.managePanel(division, interaction.user.id, notice)) : undefined;
};

// ---------- criar ----------

const textInput = (id, label, { value, maxLength, placeholder, required = true } = {}) => {
  const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short).setRequired(required).setMaxLength(maxLength);
  if (value) t.setValue(String(value));
  if (placeholder) t.setPlaceholder(placeholder);
  return new ActionRowBuilder().addComponents(t);
};

function newScreen(interaction, gangId) {
  const gang = loadGang(interaction, gangId, true);
  if (!gang) return undefined;
  if (store.divisionsOf(gang.id).length >= svc.MAX_DIVISIONS) return fail(interaction, `Limite de ${svc.MAX_DIVISIONS} divisões por gangue.`);
  return interaction.showModal(
    new ModalBuilder()
      .setCustomId(`dv:newmodal:${gang.id}`)
      .setTitle('Nova divisão')
      .addComponents(
        textInput('nome', 'Nome da divisão', { maxLength: 50, placeholder: 'Ex.: Akuma Kai' }),
        textInput('cor', 'Cor do cargo em hexadecimal (opcional)', { maxLength: 7, placeholder: '#5865F2', required: false }),
        textInput('foto', 'Link da foto (opcional, usa a da gangue)', { maxLength: 300, required: false }),
      ),
  );
}

async function newSubmit(interaction, gangId) {
  const gang = loadGang(interaction, gangId, true);
  if (!gang) return undefined;
  const f = (id) => interaction.fields.getTextInputValue(id).trim();
  const name = f('nome');
  const color = parseColor(f('cor'));
  const photo = f('foto');

  const errors = [];
  if (name.length < 2) errors.push('O nome da divisão precisa ter pelo menos 2 caracteres.');
  if (color === false) errors.push('Cor inválida. Use hexadecimal, como `#5865F2`.');
  if (photo && !isImageUrl(photo)) errors.push('A foto precisa ser um link direto para imagem (.png, .jpg, .gif ou .webp).');
  if (name && store.nameTaken(gang.guildId, name)) errors.push('Já existe uma gangue ou divisão com esse nome.');
  if (name && interaction.guild.roles.cache.some((r) => r.name.toLowerCase() === name.toLowerCase())) errors.push('Já existe um cargo com esse nome.');
  if (store.divisionsOf(gang.id).length >= svc.MAX_DIVISIONS) errors.push(`Limite de ${svc.MAX_DIVISIONS} divisões por gangue.`);
  if (errors.length) return fail(interaction, errors.map((e) => `• ${e}`).join('\n'));

  await interaction.deferUpdate();
  let result;
  try {
    result = await svc.createDivision(interaction.guild, gang, {
      name,
      color: color ?? undefined,
      photoUrl: photo || undefined,
      ownerId: interaction.user.id, // provisorio: quem criou; o proximo passo escolhe o lider
      createdBy: interaction.user.id,
    });
  } catch (err) {
    console.error('[dv] falha ao criar divisao:', err);
    return interaction.followUp({
      embeds: [
        errorEmbed(
          err.message === `Limite de ${svc.MAX_DIVISIONS} divisões por gangue.`
            ? err.message
            : 'O Discord recusou a criação do cargo. Confira se o bot tem **Gerenciar cargos** e se o cargo dele está acima dos outros.',
        ),
      ],
      ...ephemeral,
    });
  }
  const { division, announced, gladAccessOk, extraLeadershipRolesOk } = result;
  const warn = announced ? '' : '\n⚠️ Não consegui postar o anúncio: configure o canal `divisao_anuncio` com `/select_channel` e confira as permissões do bot.';
  const gladWarn = gladAccessOk ? '' : '\n⚠️ Não consegui liberar os cargos de liderança no canal dos chamados Glad; confira as permissões do bot.';
  const extraRoleWarn = extraLeadershipRolesOk ? '' : '\n⚠️ Não consegui entregar o cargo adicional de líder/vice; confira `/select_cargo` e as permissões do bot.';
  return edit(
    interaction,
    P.userSelectPanel({
      division,
      title: `👑 Líder da divisão ${division.name}`,
      description:
        `✅ Divisão criada, com o cargo ${division.roleId ? `<@&${division.roleId}>` : division.roleName}.${warn}${gladWarn}${extraRoleWarn}\n\n` +
        'Escolha quem **lidera** a divisão (precisa ser da gangue) ou continue com você mesmo como líder.',
      selectId: `dv:newlead:${division.id}`,
      placeholder: 'Escolha o líder da divisão...',
    }),
  );
}

async function newLead(interaction, divisionId) {
  const division = load(interaction, divisionId, 'gang');
  if (!division) return undefined;
  return setLeader(interaction, division, interaction.values[0], { placeholderCreator: true });
}

// ---------- elenco ----------

function addScreen(interaction, divisionId) {
  const division = load(interaction, divisionId, 'manage');
  return division ? show(interaction, P.addPanel(division)) : undefined;
}

async function addDo(interaction, divisionId) {
  const division = load(interaction, divisionId, 'manage');
  if (!division) return undefined;
  await interaction.deferUpdate();
  const added = [];
  const skipped = [];
  for (const userId of interaction.values) {
    try {
      const problem = await svc.addToDivision(interaction.guild, division, userId);
      if (problem) skipped.push(`<@${userId}> (${problem})`);
      else added.push(`<@${userId}>`);
    } catch {
      skipped.push(`<@${userId}> (o Discord recusou o cargo)`);
    }
  }
  const notice = [
    added.length ? `✅ Adicionados: ${added.join(' ')}` : null,
    skipped.length ? `⚠️ Ignorados: ${skipped.join(' · ')}` : null,
  ].filter(Boolean).join('\n');
  return edit(interaction, P.managePanel(store.getGang(division.id), interaction.user.id, notice));
}

function kickScreen(interaction, divisionId) {
  const division = load(interaction, divisionId, 'manage');
  if (!division) return undefined;
  return show(
    interaction,
    P.userSelectPanel({
      division,
      title: `➖ Remover de ${division.name}`,
      description: 'Escolha quem sai da divisão. A pessoa perde o cargo da divisão, mas continua na gangue.',
      selectId: `dv:kicksel:${division.id}`,
      placeholder: 'Escolha quem remover...',
    }),
  );
}

async function kickDo(interaction, divisionId) {
  const division = load(interaction, divisionId, 'manage');
  if (!division) return undefined;
  const targetId = interaction.values[0];
  let problem = null;
  if (!store.isMember(division.id, targetId)) problem = 'Essa pessoa não está na divisão.';
  else if (targetId === division.ownerId) problem = 'O líder não pode ser removido. Troque o líder antes.';
  if (problem) return fail(interaction, problem);
  await interaction.deferUpdate();
  await svc.removeFromDivision(interaction.guild, division, targetId, `Removido da divisão por ${interaction.user.tag}`);
  return edit(interaction, P.managePanel(store.getGang(division.id), interaction.user.id, `✅ <@${targetId}> saiu da divisão.`));
}

// ---------- lider / vice ----------

function leadScreen(interaction, divisionId) {
  const division = load(interaction, divisionId, 'leader');
  if (!division) return undefined;
  return show(
    interaction,
    P.userSelectPanel({
      division,
      title: `👑 Líder de ${division.name}`,
      description: `Líder atual: <@${division.ownerId}>\nEscolha o novo líder (precisa ser da gangue). Quem não estiver na divisão entra nela.`,
      selectId: `dv:leadsel:${division.id}`,
      placeholder: 'Escolha o novo líder...',
    }),
  );
}

async function setLeader(interaction, division, targetId, { placeholderCreator = false } = {}) {
  const parent = store.getGang(division.parentId);
  if (!parent || !store.isMember(parent.id, targetId)) return fail(interaction, 'O líder precisa ser membro da gangue.');
  await interaction.deferUpdate();
  const previous = division.ownerId;
  if (!store.isMember(division.id, targetId)) {
    try {
      await svc.addToDivision(interaction.guild, division, targetId);
    } catch {
      return interaction.followUp({ embeds: [errorEmbed('O Discord recusou o cargo da divisão para essa pessoa.')], ...ephemeral });
    }
  }
  const updated = store.updateGang(division.id, {
    ownerId: targetId,
    viceId: division.viceId === targetId ? null : division.viceId,
  });
  const synced = await gangService.syncLeadershipRoles(interaction.guild, updated, division);
  // recem-criada: quem criou so era lider provisorio, sai do elenco se nao era o escolhido
  if (placeholderCreator && previous !== targetId && store.memberCount(division.id) <= 2) {
    await svc.removeFromDivision(interaction.guild, synced, previous, 'Líder provisório da divisão');
  }
  await gangService.refreshAnnounce(interaction.guild, synced);
  return edit(interaction, P.managePanel(store.getGang(division.id), interaction.user.id, `✅ Novo líder: <@${targetId}>.`));
}

async function leadDo(interaction, divisionId) {
  const division = load(interaction, divisionId, 'leader');
  if (!division) return undefined;
  const targetId = interaction.values[0];
  if (targetId === division.ownerId) return fail(interaction, 'Essa pessoa já é a líder da divisão.');
  return setLeader(interaction, division, targetId);
}

function viceScreen(interaction, divisionId) {
  const division = load(interaction, divisionId, 'manage');
  if (!division) return undefined;
  return show(
    interaction,
    P.userSelectPanel({
      division,
      title: `🎖️ Vice-líder de ${division.name}`,
      description: (division.viceId ? `Vice atual: <@${division.viceId}>\n` : 'Ainda não há vice.\n') + 'O vice pode adicionar e remover membros e editar a divisão.',
      selectId: `dv:vicesel:${division.id}`,
      placeholder: 'Escolha o vice (precisa ser da divisão)...',
      extraButtons: division.viceId ? [require('../utils/ui').btn({ id: `dv:viceclear:${division.id}`, label: 'Tirar o vice', emoji: '🚫' })] : [],
    }),
  );
}

async function viceSet(interaction, divisionId) {
  const division = load(interaction, divisionId, 'manage');
  if (!division) return undefined;
  const targetId = interaction.values[0];
  if (targetId === division.ownerId) return fail(interaction, 'O líder não pode ser vice.');
  if (!store.isMember(division.id, targetId)) return fail(interaction, 'O vice precisa ser membro da divisão.');
  const updated = store.updateGang(division.id, { viceId: targetId });
  const synced = await gangService.syncLeadershipRoles(interaction.guild, updated, division);
  return show(interaction, P.managePanel(synced, interaction.user.id, `✅ Vice: <@${targetId}>.`));
}

async function viceClear(interaction, divisionId) {
  const division = load(interaction, divisionId, 'manage');
  if (!division) return undefined;
  const updated = store.updateGang(division.id, { viceId: null });
  const synced = await gangService.syncLeadershipRoles(interaction.guild, updated, division);
  return show(interaction, P.managePanel(synced, interaction.user.id, '✅ Divisão sem vice.'));
}

// ---------- editar ----------

function editScreen(interaction, divisionId) {
  const division = load(interaction, divisionId, 'manage');
  if (!division) return undefined;
  return interaction.showModal(
    new ModalBuilder()
      .setCustomId(`dv:editmodal:${division.id}`)
      .setTitle('Alterar divisão')
      .addComponents(
        textInput('nome', 'Nome da divisão', { value: division.name, maxLength: 50 }),
        textInput('cor', 'Cor do cargo em hexadecimal (opcional)', { value: colorToHex(division.color), maxLength: 7, placeholder: '#5865F2', required: false }),
        textInput('foto', 'Link da foto', { value: division.photoUrl, maxLength: 300, required: false }),
      ),
  );
}

async function editSubmit(interaction, divisionId) {
  const division = load(interaction, divisionId, 'manage');
  if (!division) return undefined;
  const f = (id) => interaction.fields.getTextInputValue(id).trim();
  const name = f('nome');
  const color = parseColor(f('cor'));
  const photo = f('foto');

  const errors = [];
  if (name.length < 2) errors.push('O nome da divisão precisa ter pelo menos 2 caracteres.');
  if (color === false) errors.push('Cor inválida. Use hexadecimal, como `#5865F2`.');
  if (photo && !isImageUrl(photo)) errors.push('A foto precisa ser um link direto para imagem (.png, .jpg, .gif ou .webp).');
  if (name && store.nameTaken(division.guildId, name, division.id)) errors.push('Já existe uma gangue ou divisão com esse nome.');
  if (name && interaction.guild.roles.cache.some((r) => r.id !== division.roleId && r.name.toLowerCase() === name.toLowerCase())) errors.push('Já existe um cargo com esse nome.');
  if (errors.length) return fail(interaction, errors.map((e) => `• ${e}`).join('\n'));

  await interaction.deferUpdate();
  const newColor = color ?? division.color;
  try {
    const role = division.roleId ? await interaction.guild.roles.fetch(division.roleId).catch(() => null) : null;
    if (role) await role.edit({ name, ...(newColor != null ? { color: newColor } : {}) }, 'Divisão editada');
  } catch (err) {
    console.error('[dv] falha ao editar cargo:', err);
    return interaction.followUp({ embeds: [errorEmbed('O Discord recusou a alteração do cargo. Confira as permissões do bot.')], ...ephemeral });
  }
  const updated = store.updateGang(division.id, { name, roleName: name, color: newColor, photoUrl: photo || division.photoUrl });
  const synced = await gangService.syncLeadershipRoles(interaction.guild, updated, division);
  await gangService.refreshAnnounce(interaction.guild, synced);
  return edit(interaction, P.managePanel(synced, interaction.user.id, '✅ Divisão atualizada.'));
}

// ---------- dissolver ----------

function dissolveAsk(interaction, divisionId) {
  const division = load(interaction, divisionId, 'gang');
  if (!division) return undefined;
  return show(
    interaction,
    P.confirmPanel({
      title: `💥 Dissolver ${division.name}?`,
      description: 'Os cargos da divisão são apagados, o anúncio é removido e o elenco volta a ser só da gangue. O Elo e o histórico de Glad da divisão ficam fora do ranking. Isso não pode ser desfeito.',
      yesId: `dv:dissolveyes:${division.id}`,
      noId: `dv:manage:${division.id}`,
    }),
  );
}

async function dissolveDo(interaction, divisionId) {
  const division = load(interaction, divisionId, 'gang');
  if (!division) return undefined;
  await interaction.deferUpdate();
  await gangService.dissolve(interaction.guild, division, interaction.user.id);
  const parent = store.getGang(division.parentId);
  return edit(interaction, P.listPanel(parent, interaction.user.id, `✅ A divisão **${division.name}** foi dissolvida.`));
}

module.exports = {
  prefix: 'dv',

  async handle(interaction) {
    if (!interaction.inGuild()) return undefined;
    const [, action, a] = interaction.customId.split(':');
    switch (action) {
      case 'list': return list(interaction, a);
      case 'glad': return gladSettings(interaction, a);
      case 'gladselect': return toggleGladDivision(interaction, a);
      case 'pick': return view(interaction, interaction.values[0]);
      case 'view': return view(interaction, a);
      case 'new': return newScreen(interaction, a);
      case 'newmodal': return newSubmit(interaction, a);
      case 'newlead': return newLead(interaction, a);
      case 'manage': return manage(interaction, a);
      case 'refresh': return manage(interaction, a);
      case 'add': return addScreen(interaction, a);
      case 'addsel': return addDo(interaction, a);
      case 'kick': return kickScreen(interaction, a);
      case 'kicksel': return kickDo(interaction, a);
      case 'lead': return leadScreen(interaction, a);
      case 'leadsel': return leadDo(interaction, a);
      case 'vice': return viceScreen(interaction, a);
      case 'vicesel': return viceSet(interaction, a);
      case 'viceclear': return viceClear(interaction, a);
      case 'edit': return editScreen(interaction, a);
      case 'editmodal': return editSubmit(interaction, a);
      case 'dissolve': return dissolveAsk(interaction, a);
      case 'dissolveyes': return dissolveDo(interaction, a);
      default: return undefined;
    }
  },
};
