// Paineis (Container) do sistema de gangues: perfil, gerenciamento, lista e convites.
const {
  ActionRowBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
} = require('discord.js');
const store = require('../store');
const { COLORS } = require('../config');
const { panel, btn } = require('./ui');

const MAX_INVITES = 10; // convites por lote (evita rate limit de DM em massa)
const PAGE_SIZE = 8;
const ROSTER_SHOWN = 25;

const row = (...components) => new ActionRowBuilder().addComponents(...components);
const ts = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const mention = (id) => `<@${id}>`;

function roleOf(gang, userId) {
  if (gang.ownerId === userId) return 'leader';
  if (gang.viceId === userId) return 'vice';
  if (store.isMember(gang.id, userId)) return 'member';
  return store.isAlly(gang.id, userId) ? 'ally' : null;
}
const ROLE_LABEL = { leader: 'Líder', vice: 'Vice', member: 'Membro', ally: 'Aliado oficial' };

const colorOf = (gang) => gang.color ?? COLORS.main;

// elenco: lider, vice e depois os demais (ate ROSTER_SHOWN)
function rosterLines(gang) {
  const all = store.members(gang.id).map((m) => m.userId);
  const rest = all.filter((id) => id !== gang.ownerId && id !== gang.viceId);
  const lines = [`👑 ${mention(gang.ownerId)}`];
  if (gang.viceId) lines.push(`🎖️ Vice: ${mention(gang.viceId)}`);
  const room = Math.max(0, ROSTER_SHOWN - lines.length);
  for (const id of rest.slice(0, room)) lines.push(mention(id));
  if (rest.length > room) lines.push(`… e mais ${rest.length - room}`);
  return lines.join('\n');
}

// aliados oficiais: jogadores de fora que jogam pela gangue (ate MAX_ALLIES)
function allyLines(gang) {
  const list = store.allies(gang.id);
  return list.length ? list.map((a) => `🤝 ${mention(a.userId)}`).join('\n') : 'Nenhum aliado oficial.';
}

// ---------- perfil ----------

// back: botao de voltar (default: hub)
function profilePanel(gang, viewerId, { back, staff = false } = {}) {
  const role = viewerId ? roleOf(gang, viewerId) : null;
  const count = store.memberCount(gang.id);
  const since = ts(gang.decidedAt ?? gang.createdAt);

  const lines = [
    `\`${gang.code ?? '—'}\` · afiliada ${since}${role ? ` · você é **${ROLE_LABEL[role]}**` : ''}`,
    '',
    `🎨 Cargo: ${gang.roleId ? `<@&${gang.roleId}>` : gang.roleName}`,
    `👑 Líder: ${mention(gang.ownerId)}`,
  ];
  if (gang.viceId) lines.push(`🎖️ Vice: ${mention(gang.viceId)}`);
  lines.push(`👥 ${count} membro(s) · 🤝 ${store.allyCount(gang.id)}/${store.MAX_ALLIES} aliado(s) oficial(is)`, `🔗 ${gang.invite}`);

  const buttons = [];
  if (role === 'leader' || role === 'vice' || staff) {
    buttons.push(btn({ id: `gm:manage:${gang.id}`, label: 'Gerenciar gangue', emoji: '👥', style: ButtonStyle.Primary }));
    buttons.push(btn({ id: `dv:list:${gang.id}`, label: 'Divisões', emoji: '🔱' }));
  }
  buttons.push(btn({ id: `gm:allyinfo:${gang.id}`, label: 'Gangues aliadas', emoji: '🤝' }));
  if (role === 'member' || role === 'vice') {
    buttons.push(btn({ id: `gm:leave:${gang.id}`, label: 'Sair da gangue', emoji: '🚪', style: ButtonStyle.Secondary }));
  }
  if (role === 'ally') {
    buttons.push(btn({ id: `gm:aleave:${gang.id}`, label: 'Deixar de ser aliado', emoji: '🚪', style: ButtonStyle.Secondary }));
  }
  buttons.push(btn({ label: 'Entrar no servidor', emoji: '🔗', url: gang.invite }));
  buttons.push(back ?? btn({ id: 'hub:open', label: role ? 'Voltar ao hub' : 'Abrir o hub', emoji: '◀️' }));
  const rows = [];
  for (let index = 0; index < buttons.length; index += 5) {
    rows.push(new ActionRowBuilder().addComponents(...buttons.slice(index, index + 5)));
  }

  return panel({
    title: `🏴 ${gang.name}`,
    description: lines.join('\n'),
    color: colorOf(gang),
    thumbnail: gang.photoUrl,
    fields: [{ name: 'Elenco', value: rosterLines(gang) }, { name: `🤝 Aliados oficiais (${store.allyCount(gang.id)}/${store.MAX_ALLIES})`, value: allyLines(gang) }],
    rows,
  });
}

// ---------- gerenciamento ----------

function managePanel(gang, viewerId, notice, { staff = false, back } = {}) {
  const leader = gang.ownerId === viewerId;
  const rows = [
    row(
      btn({ id: `gm:inv:${gang.id}`, label: 'Convidar membros', emoji: '➕', style: ButtonStyle.Primary }),
      btn({ id: `gm:kick:${gang.id}`, label: 'Remover membro', emoji: '➖' }),
      btn({ id: `gm:refresh:${gang.id}`, label: 'Atualizar', emoji: '🔄' }),
    ),
    row(
      btn({ id: `gm:ally:${gang.id}`, label: 'Aliados oficiais', emoji: '🤝' }),
      btn({ id: `gm:galliance:${gang.id}`, label: 'Aliança entre gangues', emoji: '🔗' }),
    ),
  ];
  if (leader || staff) {
    rows.push(
      row(
        btn({ id: `gm:edit:${gang.id}`, label: 'Alterar nome / cargo / cor', emoji: '✏️' }),
        btn({ id: `gm:rolecolor:${gang.id}`, label: 'Gradiente do cargo', emoji: '🎨' }),
        btn({ id: `gm:vice:${gang.id}`, label: 'Vice-líder', emoji: '🎖️' }),
        btn({ id: `gm:xfer:${gang.id}`, label: 'Passar liderança', emoji: '👑' }),
        btn({ id: `imgang:upload:${gang.id}`, label: 'Alterar foto', emoji: '🖼️' }),
      ),
    );
  }
  if (staff) {
    rows.push(
      row(btn({ id: `gm:transfer:${gang.id}`, label: 'Transferir membro para outra gangue', emoji: '🔀', style: ButtonStyle.Primary })),
    );
  }
  const last = [back ?? btn({ id: `gm:view:${gang.id}`, label: 'Voltar ao perfil', emoji: '◀️' })];
  if (leader || staff) {
    last.unshift(btn({ id: `gm:dissolve:${gang.id}`, label: 'Dissolver gangue', emoji: '💥', style: ButtonStyle.Danger }));
  }

  return panel({
    title: `🏴 ${gang.name}`,
    description:
      (notice ? `${notice}\n\n` : '') +
      `${gang.roleId ? `<@&${gang.roleId}>` : gang.roleName} · ${store.memberCount(gang.id)} membro(s)`,
    color: 0x00a8fc,
    fields: [{ name: '👥 Quem já está dentro', value: rosterLines(gang) }],
    rows,
    buttons: last,
  });
}

const backToManage = (gang) => btn({ id: `gm:manage:${gang.id}`, label: 'Voltar', emoji: '◀️' });

function invitePanel(gang) {
  return panel({
    title: `➕ Convidar para ${gang.name}`,
    description:
      'Escolha as pessoas. Cada uma recebe um convite no privado e decide se aceita — ' +
      'o cargo só entra depois do "sim".',
    color: 0x5865f2,
    fields: [
      {
        name: `Dá para escolher até ${MAX_INVITES} por vez.`,
        value:
          '-# O limite existe para o bot não tomar rate limit mandando privado em massa. ' +
          'Mande um lote, espere, mande outro.',
      },
    ],
    footer: 'Quem já está na gangue, quem já tem convite em aberto e quem lidera outra gangue são ignorados automaticamente.',
    rows: [
      row(
        new UserSelectMenuBuilder()
          .setCustomId(`gm:invsel:${gang.id}`)
          .setPlaceholder('Escolha quem convidar...')
          .setMinValues(1)
          .setMaxValues(MAX_INVITES),
      ),
    ],
    buttons: [backToManage(gang)],
  });
}

function inviteResultPanel(gang, sent, skipped, { ally = false } = {}) {
  const fields = [];
  if (sent.length) fields.push({ name: '✅ Receberam', value: sent.map((id) => `• ${mention(id)}`).join('\n') });
  if (skipped.length) {
    fields.push({
      name: '⚠️ Não receberam',
      value: skipped.map((s) => `• ${mention(s.userId)} — ${s.reason}`).join('\n'),
    });
  }
  return panel({
    title: sent.length ? '📨 Convites enviados' : '📨 Nenhum convite enviado',
    description: sent.length
      ? `**${sent.length}** pessoa(s) receberam o convite de **${gang.name}** no privado.`
      : 'Ninguém dessa lista pôde receber o convite.',
    color: sent.length ? COLORS.success : COLORS.warning,
    fields,
    footer: sent.length ? 'Você é avisado no privado assim que cada um responder.' : undefined,
    buttons: [btn({ id: ally ? `gm:ally:${gang.id}` : `gm:manage:${gang.id}`, label: 'Voltar ao painel', emoji: '◀️' })],
  });
}

// convite recebido no privado (kind: 'member' ou 'ally')
function inviteDmPanel(gang, inviteId, guildName, invitedBy, kind = 'member') {
  const ally = kind === 'ally';
  return panel({
    title: ally ? `🤝 Aliado oficial de ${gang.name}` : `🏴 Convite para ${gang.name}`,
    description: ally
      ? `${mention(invitedBy)} quer você como **aliado oficial** de **${gang.name}** em **${guildName}**.\n` +
        'Você poderá jogar por essa gangue sem sair da sua. Cada jogador só pode ser aliado de **uma** gangue, e quem sai da vaga espera um tempo para ocupar outra. Não recebe cargo. O convite vale por 3 dias.'
      : `${mention(invitedBy)} convidou você para a gangue **${gang.name}** em **${guildName}**.\n` +
        'O cargo da gangue só é entregue se você aceitar. O convite vale por 3 dias.',
    color: 0x5865f2,
    thumbnail: gang.photoUrl,
    buttons: [
      btn({ id: `gm:invyes:${inviteId}`, label: 'Aceitar', emoji: '✅', style: ButtonStyle.Success }),
      btn({ id: `gm:invno:${inviteId}`, label: 'Recusar', emoji: '❌', style: ButtonStyle.Danger }),
    ],
  });
}

const dmResultPanel = (title, description, color) => panel({ title, description, color });

function userSelectPanel({ gang, title, description, selectId, placeholder, extraButtons = [], back = backToManage(gang), max = 1 }) {
  return panel({
    title,
    description,
    color: 0x5865f2,
    rows: [
      row(new UserSelectMenuBuilder().setCustomId(selectId).setPlaceholder(placeholder).setMinValues(1).setMaxValues(max)),
    ],
    buttons: [...extraButtons, back],
  });
}

function confirmPanel({ title, description, yesId, yesLabel, noId, noLabel = 'Cancelar', color = COLORS.warning }) {
  return panel({
    title,
    description,
    color,
    buttons: [
      btn({ id: yesId, label: yesLabel, emoji: '✅', style: ButtonStyle.Danger }),
      btn({ id: noId, label: noLabel, style: ButtonStyle.Secondary }),
    ],
  });
}

// ---------- aliados oficiais ----------

const backToAllies = (gang) => btn({ id: `gm:ally:${gang.id}`, label: 'Voltar', emoji: '◀️' });

function allyPanel(gang, notice) {
  const count = store.allyCount(gang.id);
  const hours = store.timeoutHours(gang.guildId);
  return panel({
    title: `🤝 Aliados oficiais · ${gang.name}`,
    description:
      (notice ? `${notice}\n\n` : '') +
      `A gangue pode ter até **${store.MAX_ALLIES} membro aliado externo** por vez.\n` +
      '-# Cada jogador é aliado de uma gangue só (e continua membro da dele). Aliado não recebe o cargo da gangue.' +
      (hours ? `\n-# Quem sai de uma vaga espera ${hours} h para ocupar outra.` : ''),
    color: 0x00a8fc,
    fields: [{ name: `Vagas ocupadas: ${count}/${store.MAX_ALLIES}`, value: allyLines(gang) }],
    buttons: [
      btn({ id: `gm:ainv:${gang.id}`, label: 'Convidar aliado', emoji: '➕', style: ButtonStyle.Primary, disabled: count >= store.MAX_ALLIES }),
      btn({ id: `gm:akick:${gang.id}`, label: 'Remover aliado', emoji: '➖', disabled: count === 0 }),
      btn({ id: `gm:manage:${gang.id}`, label: 'Voltar ao painel', emoji: '◀️' }),
    ],
  });
}

function gangAlliancePanel(gang, notice) {
  const alliance = store.gangAlliance(gang.guildId, gang.id);
  const buttons = [];
  let description = notice ? `${notice}\n\n` : '';

  if (!alliance) {
    description += `**${gang.name}** ainda não tem uma aliança ativa ou pendente. Cada gangue pode ter apenas **1 aliança** por vez.`;
    buttons.push(btn({ id: `gm:galnew:${gang.id}`, label: 'Propor aliança', emoji: '🤝', style: ButtonStyle.Primary }));
  } else {
    const otherId = alliance.gangA === gang.id ? alliance.gangB : alliance.gangA;
    const other = store.getGang(otherId);
    if (alliance.status === 'accepted') {
      description += `🤝 **${gang.name}** está aliada a **${other?.name ?? 'uma gangue removida'}**.`;
      buttons.push(btn({ id: `gm:galend:${alliance.id}:${gang.id}`, label: 'Encerrar aliança', emoji: '💔', style: ButtonStyle.Danger }));
    } else if (alliance.gangA === gang.id) {
      description += `Pedido de aliança enviado para **${other?.name ?? 'uma gangue'}**. Aguarde a resposta do líder, que recebeu o pedido no privado.`;
      buttons.push(btn({ id: `gm:galcancel:${alliance.id}:${gang.id}`, label: 'Cancelar pedido', emoji: '❌', style: ButtonStyle.Danger }));
    } else {
      description += `**${other?.name ?? 'Uma gangue'}** propôs uma aliança com **${gang.name}**. O líder pode aceitar ou recusar pelo pedido recebido no privado.`;
      buttons.push(
        btn({ id: `gm:galyes:${alliance.id}`, label: 'Aceitar', emoji: '✅', style: ButtonStyle.Success }),
        btn({ id: `gm:galno:${alliance.id}`, label: 'Recusar', emoji: '❌', style: ButtonStyle.Danger }),
      );
    }
  }

  buttons.push(btn({ id: `gm:manage:${gang.id}`, label: 'Voltar ao painel', emoji: '◀️' }));
  return panel({ title: `🔗 Aliança entre gangues · ${gang.name}`, description, color: 0x00a8fc, buttons });
}

function gangAllyInfoPanel(gang) {
  const alliance = store.gangAlliance(gang.guildId, gang.id);
  const alliedGang = alliance
    ? store.getGang(alliance.gangA === gang.id ? alliance.gangB : alliance.gangA)
    : null;
  const gangInfo = alliedGang
    ? [
        `**${alliedGang.name}**${alliedGang.code ? ` · \`${alliedGang.code}\`` : ''}`,
        `👑 Dono: ${mention(alliedGang.ownerId)}`,
        `👥 ${store.memberCount(alliedGang.id)} membro(s)`,
        `Status: ${alliance.status === 'accepted' ? 'Aliada' : 'Pedido pendente'}`,
      ].join('\n')
    : 'Nenhuma gangue aliada.';
  const members = store.allies(gang.id);

  return panel({
    title: `🤝 Gangues aliadas · ${gang.name}`,
    color: colorOf(gang),
    thumbnail: gang.photoUrl,
    fields: [
      { name: 'Gangue aliada', value: gangInfo },
      {
        name: `Membros aliados (${members.length}/${store.MAX_ALLIES})`,
        value: members.length ? members.map((ally) => `🤝 ${mention(ally.userId)}`).join('\n') : 'Nenhum membro aliado.',
      },
    ],
    buttons: [btn({ id: `gm:view:${gang.id}`, label: 'Voltar à gangue', emoji: '◀️' })],
  });
}

function gangAllianceSelectPanel(gang, targets) {
  const options = targets.slice(0, 25).map((target) => ({
    label: target.name.slice(0, 100),
    value: target.id,
    description: target.code ? `Código ${target.code}` : 'Gangue afiliada',
  }));
  return panel({
    title: `🤝 Propor aliança · ${gang.name}`,
    description: options.length
      ? 'Escolha uma gangue afiliada. O líder dela receberá o pedido no privado e precisará aceitar.'
      : 'Não há outra gangue disponível para receber uma proposta de aliança.',
    color: 0x00a8fc,
    rows: options.length
      ? [
          row(
            new StringSelectMenuBuilder()
              .setCustomId(`gm:gallisel:${gang.id}`)
              .setPlaceholder('Escolha uma gangue...')
              .addOptions(options),
          ),
        ]
      : [],
    footer: targets.length > 25 ? 'Mostrando as primeiras 25 gangues afiliadas.' : undefined,
    buttons: [btn({ id: `gm:galliance:${gang.id}`, label: 'Voltar', emoji: '◀️' })],
  });
}

function transferDestinationPanel(source, userId, destinations) {
  const options = destinations.slice(0, 25).map((target) => ({
    label: target.name.slice(0, 100),
    value: target.id,
    description: target.code ? `Código ${target.code}` : 'Gangue afiliada',
  }));
  return panel({
    title: `🔀 Transferir membro · ${source.name}`,
    description: options.length
      ? `Escolha a gangue de destino para <@${userId}>. A transferência só acontece depois da confirmação.`
      : 'Não há outra gangue afiliada disponível para receber esse membro.',
    color: 0x00a8fc,
    rows: options.length
      ? [
          row(
            new StringSelectMenuBuilder()
              .setCustomId(`gm:transferdest:${source.id}:${userId}`)
              .setPlaceholder('Escolha a gangue de destino...')
              .addOptions(options),
          ),
        ]
      : [],
    footer: destinations.length > 25 ? 'Mostrando as primeiras 25 gangues afiliadas.' : undefined,
    buttons: [backToManage(source)],
  });
}

function gangAllianceInviteDmPanel(source, target, allianceId, guildName) {
  return panel({
    title: `🤝 Proposta de aliança · ${guildName}`,
    description: `**${source.name}** propôs uma aliança com **${target.name}**. Somente o líder de **${target.name}** pode responder. Cada gangue pode ter apenas 1 aliança ativa ou pendente.`,
    color: 0x00a8fc,
    thumbnail: source.photoUrl,
    buttons: [
      btn({ id: `gm:galyes:${allianceId}`, label: 'Aceitar', emoji: '✅', style: ButtonStyle.Success }),
      btn({ id: `gm:galno:${allianceId}`, label: 'Recusar', emoji: '❌', style: ButtonStyle.Danger }),
    ],
  });
}

function allyInvitePanel(gang, free) {
  return userSelectPanel({
    gang,
    title: `➕ Convidar aliado para ${gang.name}`,
    description: `Escolha ${free === 1 ? 'uma pessoa' : `até ${free} pessoas`}. Cada uma recebe um convite no privado e só vira aliada oficial se aceitar.`,
    selectId: `gm:ainvsel:${gang.id}`,
    placeholder: 'Escolha quem convidar...',
    back: backToAllies(gang),
    max: free,
  });
}

function allyKickPanel(gang) {
  return userSelectPanel({
    gang,
    title: `➖ Remover aliado de ${gang.name}`,
    description: 'Escolha o aliado oficial que deixa a vaga. Ele recebe um aviso no privado e entra no tempo de espera.',
    selectId: `gm:akicksel:${gang.id}`,
    placeholder: 'Escolha quem remover...',
    back: backToAllies(gang),
  });
}

// ---------- lista de gangues ----------

function listPanel(gangs, page) {
  const pages = Math.max(1, Math.ceil(gangs.length / PAGE_SIZE));
  const p = Math.min(Math.max(0, page), pages - 1);
  const slice = gangs.slice(p * PAGE_SIZE, p * PAGE_SIZE + PAGE_SIZE);

  const lines = slice.map(
    (g) => `**${g.name}** · \`${g.code ?? '—'}\`\n👑 ${mention(g.ownerId)} · 👥 ${store.memberCount(g.id)}`,
  );

  const rows = [];
  if (slice.length) {
    rows.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId('gm:listsel')
          .setPlaceholder('Abrir o perfil de uma gangue...')
          .addOptions(
            slice.map((g) => ({
              label: g.name.slice(0, 100),
              value: g.id,
              description: `${g.code ?? '—'} · ${store.memberCount(g.id)} membro(s)`,
            })),
          ),
      ),
    );
  }

  return panel({
    title: '🏴 Gangues afiliadas',
    description: gangs.length
      ? `${gangs.length} gangue(s) · página ${p + 1} de ${pages}\n\n${lines.join('\n\n')}`
      : 'Nenhuma gangue afiliada ainda.',
    color: 0xed4245,
    rows,
    buttons: [
      btn({ id: `gm:list:${p - 1}`, label: 'Anterior', emoji: '⬅️', disabled: p <= 0 }),
      btn({ id: `gm:list:${p + 1}`, label: 'Próxima', emoji: '➡️', disabled: p >= pages - 1 }),
      btn({ id: 'hub:open', label: 'Voltar ao hub', emoji: '◀️' }),
    ],
  });
}

function staffSelectionPanel(gangs, requestedPage = 0) {
  const pageSize = 25;
  const pages = Math.max(1, Math.ceil(gangs.length / pageSize));
  const page = Math.min(Math.max(0, Number(requestedPage) || 0), pages - 1);
  const entries = gangs.slice(page * pageSize, (page + 1) * pageSize);
  const rows = [];
  if (entries.length) {
    rows.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId(`gm:staff_select:${page}`)
          .setPlaceholder('Selecione a gangue para gerenciar')
          .setMinValues(1)
          .setMaxValues(1)
          .addOptions(
            entries.map((gang) => ({
              label: gang.name.slice(0, 100),
              description: `Líder: ${gang.ownerId}`.slice(0, 100),
              value: gang.id,
            })),
          ),
      ),
    );
  }
  const buttons = [];
  if (page > 0) buttons.push(btn({ id: `gm:staff_list:${page - 1}`, label: 'Anterior', emoji: '◀️' }));
  if (page + 1 < pages) buttons.push(btn({ id: `gm:staff_list:${page + 1}`, label: 'Próxima', emoji: '▶️' }));
  return panel({
    title: '🛠️ Gerenciar gangue (staff)',
    description: gangs.length
      ? `Selecione uma gangue aprovada. Página **${page + 1}/${pages}** · ${gangs.length} gangue(s).`
      : 'Não há gangues aprovadas para gerenciar.',
    rows,
    buttons,
  });
}

module.exports = {
  MAX_INVITES,
  roleOf,
  ROLE_LABEL,
  row,
  profilePanel,
  managePanel,
  invitePanel,
  inviteResultPanel,
  inviteDmPanel,
  dmResultPanel,
  userSelectPanel,
  confirmPanel,
  listPanel,
  staffSelectionPanel,
  backToManage,
  allyPanel,
  allyInvitePanel,
  allyKickPanel,
  gangAlliancePanel,
  gangAllyInfoPanel,
  gangAllianceSelectPanel,
  transferDestinationPanel,
  gangAllianceInviteDmPanel,
};
