// Paineis (Container) das divisoes de gangue: lista, perfil e gerenciamento.
// customId: dv:<acao>:<arg>
const { ButtonStyle, StringSelectMenuBuilder, UserSelectMenuBuilder } = require('discord.js');
const store = require('../store');
const elo = require('../eloStore');
const { COLORS } = require('../config');
const { panel, btn } = require('./ui');
const { row } = require('./gangPanels');
const { rankOf, fmt } = require('./ranks');

const MAX_ADD = 10;
const ROSTER_SHOWN = 25;
const mention = (id) => `<@${id}>`;
const code = (v) => `\`${v}\``;

// 'gang' = lider/vice da gangue-mae · 'div' = lider/vice da divisao · null = so membro/visitante
function authority(division, userId) {
  const parent = store.getGang(division.parentId);
  if (parent && (parent.ownerId === userId || parent.viceId === userId)) return 'gang';
  if (division.ownerId === userId || division.viceId === userId) return 'div';
  return null;
}

function rosterLines(division) {
  const all = store.members(division.id).map((m) => m.userId);
  const rest = all.filter((id) => id !== division.ownerId && id !== division.viceId);
  const lines = [`👑 ${mention(division.ownerId)}`];
  if (division.viceId) lines.push(`🎖️ Vice: ${mention(division.viceId)}`);
  const room = Math.max(0, ROSTER_SHOWN - lines.length);
  for (const id of rest.slice(0, room)) lines.push(mention(id));
  if (rest.length > room) lines.push(`… e mais ${rest.length - room}`);
  return lines.join('\n');
}

function eloLine(division) {
  const rating = elo.getGangRating(division.guildId, division.id);
  const table = elo.getTable(division.guildId, 'guild');
  if (!rating) return '⚔️ Ainda sem Glads.';
  const r = rankOf(table, rating.elo);
  const pos = elo.gangPositionOf(division.guildId, division.id);
  return `⚔️ ${r.emoji} **${r.name}** · ${code(`${fmt(rating.elo)} Elo`)}${pos ? ` · **#${pos}** entre as divisões` : ''} · ${code(`${rating.wins}V`)} / ${code(`${rating.losses}D`)}`;
}

const backToList = (gangId) => btn({ id: `dv:list:${gangId}`, label: 'Voltar às divisões', emoji: '◀️' });
const backToManage = (division) => btn({ id: `dv:manage:${division.id}`, label: 'Voltar', emoji: '◀️' });

// ---------- lista ----------

function listPanel(gang, viewerId, notice) {
  const divisions = store.divisionsOf(gang.id);
  const isStaff = gang.ownerId === viewerId || gang.viceId === viewerId;
  const lines = divisions.map(
    (d) =>
      `**${d.name}** · \`${d.code ?? '—'}\`${d.gladEnabled ? ' · ⚔️ pode puxar Glad' : ''}\n👑 ${mention(d.ownerId)} · 👥 ${store.memberCount(d.id)}`,
  );
  const rows = [];
  if (divisions.length) {
    rows.push(
      row(
        new StringSelectMenuBuilder()
          .setCustomId('dv:pick')
          .setPlaceholder('Abrir uma divisão...')
          .addOptions(
            divisions.slice(0, 25).map((d) => ({
              label: d.name.slice(0, 100),
              value: d.id,
              description: `${d.code ?? '—'} · ${store.memberCount(d.id)} membro(s)`,
            })),
          ),
      ),
    );
  }
  const buttons = [];
  if (isStaff) {
    buttons.push(btn({ id: `dv:new:${gang.id}`, label: 'Criar divisão', emoji: '➕', style: ButtonStyle.Success }));
    buttons.push(btn({ id: `dv:glad:${gang.id}`, label: 'Divisões da Glad', emoji: '⚔️' }));
    buttons.push(btn({ id: `gm:ally:${gang.id}`, label: 'Membros aliados', emoji: '🤝' }));
    buttons.push(btn({ id: `gm:galliance:${gang.id}`, label: 'Aliança com gangue', emoji: '🔗' }));
  }
  buttons.push(btn({ id: `gm:view:${gang.id}`, label: 'Voltar à gangue', emoji: '◀️' }));
  return panel({
    title: `🔱 Divisões de ${gang.name}`,
    description:
      (notice ? `${notice}\n\n` : '') +
      (divisions.length
        ? `${divisions.length} divisão(ões)\n\n${lines.join('\n\n')}`
        : 'Esta gangue ainda não tem divisões.' + (isStaff ? ' Use **Criar divisão** para começar.' : '')),
    color: gang.color ?? COLORS.main,
    rows,
    buttons,
  });
}

function gladSelectionPanel(gang, divisions, notice) {
  const enabled = divisions.filter((division) => division.gladEnabled);
  const options = divisions.map((division) => ({
    label: division.name.slice(0, 100),
    value: division.id,
    description: `${division.gladEnabled ? 'Habilitada' : 'Desabilitada'} para puxar Glad`,
    emoji: division.gladEnabled ? '⚔️' : '🔒',
  }));
  const rows = options.length
    ? [
        row(
          new StringSelectMenuBuilder()
            .setCustomId(`dv:gladselect:${gang.id}`)
            .setPlaceholder('Ativar ou desativar uma divisão')
            .addOptions(options),
        ),
      ]
    : [];
  return panel({
    title: `⚔️ Divisões da Glad · ${gang.name}`,
    description:
      `${notice ? `${notice}\n\n` : ''}` +
      `Escolha até **2 divisões** que poderão chamar Glad. A gangue principal não conta nesse limite.\n` +
      `Ativas: **${enabled.length}/2**${enabled.length ? `\n${enabled.map((division) => `• ${division.name}`).join('\n')}` : ''}`,
    color: gang.color ?? COLORS.main,
    rows,
    buttons: [btn({ id: `dv:list:${gang.id}`, label: 'Voltar às divisões', emoji: '◀️' })],
  });
}

// ---------- perfil ----------

function profilePanel(division, viewerId) {
  const parent = store.getGang(division.parentId);
  const auth = viewerId ? authority(division, viewerId) : null;
  const isMember = viewerId ? store.isMember(division.id, viewerId) : false;
  const lines = [
    `\`${division.code ?? '—'}\` · divisão de **${parent?.name ?? 'gangue'}**${auth ? ' · você pode gerenciar' : isMember ? ' · você é membro' : ''}`,
    '',
    `🎨 Cargo: ${division.roleId ? `<@&${division.roleId}>` : division.roleName}`,
    `👑 Líder: ${mention(division.ownerId)}`,
  ];
  if (division.viceId) lines.push(`🎖️ Vice: ${mention(division.viceId)}`);
  lines.push(`👥 ${store.memberCount(division.id)} membro(s)`);

  const buttons = [];
  if (auth) buttons.push(btn({ id: `dv:manage:${division.id}`, label: 'Gerenciar divisão', emoji: '👥', style: ButtonStyle.Primary }));
  buttons.push(btn({ id: `ew:home:${division.id}`, label: 'Glad', emoji: '⚔️' }));
  buttons.push(parent ? backToList(parent.id) : btn({ id: 'hub:open', label: 'Voltar ao hub', emoji: '◀️' }));

  return panel({
    title: `🔱 ${division.name}`,
    description: lines.join('\n'),
    color: division.color ?? parent?.color ?? COLORS.main,
    thumbnail: division.photoUrl,
    fields: [{ name: 'Elenco', value: rosterLines(division) }, { name: 'Elo de Glad', value: eloLine(division) }],
    buttons,
  });
}

// ---------- gerenciamento ----------

function managePanel(division, viewerId, notice) {
  const auth = authority(division, viewerId);
  const rows = [
    row(
      btn({ id: `dv:add:${division.id}`, label: 'Adicionar membros', emoji: '➕', style: ButtonStyle.Primary }),
      btn({ id: `dv:kick:${division.id}`, label: 'Remover membro', emoji: '➖' }),
      btn({ id: `dv:refresh:${division.id}`, label: 'Atualizar', emoji: '🔄' }),
    ),
    row(
      btn({ id: `dv:edit:${division.id}`, label: 'Alterar nome / cor / foto', emoji: '✏️' }),
      btn({ id: `dv:vice:${division.id}`, label: 'Vice-líder', emoji: '🎖️' }),
      btn({ id: `dv:lead:${division.id}`, label: 'Trocar líder', emoji: '👑' }),
    ),
  ];
  const last = [btn({ id: `dv:view:${division.id}`, label: 'Voltar ao perfil', emoji: '◀️' })];
  if (auth === 'gang') {
    last.unshift(btn({ id: `dv:dissolve:${division.id}`, label: 'Dissolver divisão', emoji: '💥', style: ButtonStyle.Danger }));
  }
  return panel({
    title: `🔱 ${division.name}`,
    description:
      (notice ? `${notice}\n\n` : '') +
      `${division.roleId ? `<@&${division.roleId}>` : division.roleName} · ${store.memberCount(division.id)} membro(s) · divisão de **${store.getGang(division.parentId)?.name ?? '—'}**`,
    color: 0x00a8fc,
    fields: [{ name: '👥 Quem já está dentro', value: rosterLines(division) }],
    rows,
    buttons: last,
  });
}

function userSelectPanel({ division, title, description, selectId, placeholder, max = 1, extraButtons = [] }) {
  return panel({
    title,
    description,
    color: 0x5865f2,
    rows: [row(new UserSelectMenuBuilder().setCustomId(selectId).setPlaceholder(placeholder).setMinValues(1).setMaxValues(max))],
    buttons: [...extraButtons, backToManage(division)],
  });
}

function addPanel(division) {
  return userSelectPanel({
    division,
    title: `➕ Adicionar à ${division.name}`,
    description:
      `Escolha até ${MAX_ADD} pessoas **da gangue ${store.getGang(division.parentId)?.name ?? ''}**. ` +
      'Elas entram na divisão e recebem o cargo na hora. Quem já está em outra divisão da mesma gangue é ignorado.',
    selectId: `dv:addsel:${division.id}`,
    placeholder: 'Escolha quem adicionar...',
    max: MAX_ADD,
  });
}

function confirmPanel({ title, description, yesId, noId }) {
  return panel({
    title,
    description,
    color: COLORS.warning,
    buttons: [
      btn({ id: yesId, label: 'Confirmar', emoji: '✅', style: ButtonStyle.Danger }),
      btn({ id: noId, label: 'Cancelar', style: ButtonStyle.Secondary }),
    ],
  });
}

module.exports = {
  MAX_ADD,
  authority,
  listPanel,
  gladSelectionPanel,
  profilePanel,
  managePanel,
  userSelectPanel,
  addPanel,
  confirmPanel,
  backToManage,
  backToList,
};
