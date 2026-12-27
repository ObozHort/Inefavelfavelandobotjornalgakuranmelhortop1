const {
  ActionRowBuilder,
  SlashCommandBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  MessageFlags,
} = require('discord.js');
const { ROLE_FUNCTIONS } = require('../config');
const db = require('../db');
const { errorEmbed, successEmbed } = require('../utils/embeds');
const { canUseConfiguredCommand } = require('../utils/permissions');
const { logAudit } = require('../utils/audit');
const tickets = require('../interactions/tickets');
const gladService = require('../utils/gladService');
const gangService = require('../utils/gangService');
const eventService = require('../utils/eventService');
const matchService = require('../utils/matchService');
const { btn, msg, panel } = require('../utils/ui');

const PAGE_SIZE = 20;
const ACCESS_CONTROL_FUNCTIONS = new Set([
  'command_help',
  'command_msg_chat',
  'command_select_cargo',
  'command_select_channel',
]);

function sortedRoleFunctions() {
  return Object.entries(ROLE_FUNCTIONS).sort(([left], [right]) => left.localeCompare(right));
}

function buildPanel(page = 0, selectedKey = null, guildId = null, guild = null) {
  const functions = sortedRoleFunctions();
  const pageCount = Math.max(1, Math.ceil(functions.length / PAGE_SIZE));
  const currentPage = Math.max(0, Math.min(pageCount - 1, Number(page) || 0));
  const pageFunctions = functions.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const select = new StringSelectMenuBuilder()
    .setCustomId(`select_cargo:function:${currentPage}`)
    .setPlaceholder('Selecione a função do cargo')
    .addOptions(pageFunctions.map(([value, label]) => ({
      label: label.slice(0, 100),
      value,
      description: 'Configurar até 10 cargos',
    })));
  const rows = [new ActionRowBuilder().addComponents(select)];
  const blocks = [];

  const definition = ROLE_FUNCTIONS[selectedKey];
  let configuredIds = [];
  if (definition) {
    const configured = guildId ? db.getGuild(guildId).settings.roles[selectedKey] : null;
    configuredIds = Array.isArray(configured) ? configured : configured ? [configured] : [];
    blocks.push(
      `**Selecionada:** ${definition}\n` +
      `Atual: ${configuredIds.length ? configuredIds.map((id) => `<@&${id}>`).join(', ') : 'não configurado'}\n` +
      'Selecione de 1 a 10 cargos para adicionar, ou use o seletor de remoção para tirar cargos individuais.' +
      (ACCESS_CONTROL_FUNCTIONS.has(selectedKey)
        ? (selectedKey === 'command_help'
          ? '\nSem cargos configurados, o `/help` fica público.'
          : '\nSem cargos configurados, apenas administradores podem usar o comando.')
        : ''),
    );
  } else {
    blocks.push('Selecione uma função acima; depois escolha até 10 cargos no seletor abaixo.');
  }
  rows.push(new ActionRowBuilder().addComponents(
    new RoleSelectMenuBuilder()
      .setCustomId(`select_cargo:roles:${definition ? selectedKey : 'none'}`)
      .setPlaceholder(definition
        ? 'Selecione até 10 cargos'
        : 'Selecione primeiro uma função acima')
      .setMinValues(1)
      .setMaxValues(10)
      .setDisabled(!definition),
  ));
  if (definition && configuredIds.length) {
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_cargo:remove_roles:${selectedKey}`)
        .setPlaceholder('Remover cargos já configurados')
        .setMinValues(1)
        .setMaxValues(configuredIds.length)
        .addOptions(configuredIds.map((id) => ({
          label: String(guild?.roles?.cache?.get(id)?.name ?? id).slice(0, 100),
          value: id,
          description: `Remover este cargo de ${definition}`.slice(0, 100),
        }))),
    ));
  }

  return panel({
    title: 'Configurar cargos do bot',
    description: 'Escolha a função na lista. Use os botões para percorrer todas as opções.',
    blocks,
    rows,
    buttons: [
      btn({ id: `select_cargo:page:${currentPage - 1}`, label: 'Anterior', emoji: '⬅️', disabled: currentPage === 0 }),
      btn({ id: `select_cargo:page:${currentPage + 1}`, label: 'Próxima', emoji: '➡️', disabled: currentPage >= pageCount - 1 }),
      ...(ACCESS_CONTROL_FUNCTIONS.has(selectedKey)
        ? [btn({
          id: `select_cargo:clear:${selectedKey}`,
          label: 'Remover restrição',
          disabled: configuredIds.length === 0,
        })]
        : []),
    ],
    footer: `Página ${currentPage + 1}/${pageCount} · ${functions.length} funções`,
  });
}

const data = new SlashCommandBuilder()
  .setName('select_cargo')
  .setDescription('Abre um painel paginado para configurar os cargos do bot')
  .setDefaultMemberPermissions(null)
  .addStringOption((o) =>
    o
      .setName('funcao')
      .setDescription('Digite para pesquisar a funcao que sera ligada ao cargo')
      .setRequired(false)
      .setAutocomplete(true),
  )
  .addRoleOption((o) => o.setName('cargo').setDescription('Cargo principal').setRequired(false));

for (let number = 2; number <= 10; number += 1) {
  const optionName = number === 2 ? 'cargo_adicional' : `cargo_adicional_${number - 1}`;
  data.addRoleOption((o) =>
    o
      .setName(optionName)
      .setDescription(`${number}º cargo opcional`)
      .setRequired(false),
  );
}

module.exports = {
  data,

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused().toLowerCase();
    const choices = Object.entries(ROLE_FUNCTIONS)
      .filter(([value, label]) => `${value} ${label}`.toLowerCase().includes(focused))
      .slice(0, 25)
      .map(([value, label]) => ({ name: label.slice(0, 100), value }));
    return interaction.respond(choices);
  },

  async execute(interaction, panelSelection = null) {
    if (!canUseConfiguredCommand(interaction.member, 'command_select_cargo')) {
      return interaction.reply({
        embeds: [errorEmbed('Apenas administradores ou cargos autorizados em `/select_cargo` podem configurar cargos do bot.')],
        flags: MessageFlags.Ephemeral,
      });
    }

    const funcao = panelSelection?.funcao || interaction.options.getString('funcao');
    const roleOptionNames = [
      'cargo',
      ...Array.from({ length: 9 }, (_, index) =>
        index === 0 ? 'cargo_adicional' : `cargo_adicional_${index + 1}`,
      ),
    ];
    const selectedRoles = panelSelection
      ? panelSelection.selectedRoles
      : [...new Map(
        roleOptionNames
          .map((name) => interaction.options.getRole(name))
          .filter(Boolean)
          .map((role) => [role.id, role]),
      ).values()];

    if (!funcao) {
      return interaction.reply(msg(buildPanel(0, null, interaction.guildId, interaction.guild), {
        allowedMentions: { parse: [] },
      }));
    }
    if (!ROLE_FUNCTIONS[funcao]) {
      return interaction.reply({
        embeds: [errorEmbed('Essa função não existe. Abra o painel do `/select_cargo` e escolha uma opção válida.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (panelSelection?.clear) {
      if (!ACCESS_CONTROL_FUNCTIONS.has(funcao)) {
        return interaction.reply({
          embeds: [errorEmbed('Essa função não permite remover a restrição por este painel.')],
          flags: MessageFlags.Ephemeral,
        });
      }
      const guild = db.getGuild(interaction.guildId);
      delete guild.settings.roles[funcao];
      db.save();
      await logAudit(interaction, 'permissao_comando_limpa', {
        target: funcao,
        details: { funcao },
      });
      return interaction.reply({
        embeds: [successEmbed(
          funcao === 'command_help'
            ? 'A restrição foi removida. `/help` voltou a ficar público.'
            : 'A restrição foi removida. O comando voltou a ficar disponível apenas para administradores.',
        )],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (!selectedRoles.length && !panelSelection?.removeRoleIds?.length) {
      const selectedPage = Math.floor(sortedRoleFunctions().findIndex(([value]) => value === funcao) / PAGE_SIZE);
      return interaction.reply(msg(buildPanel(selectedPage, funcao, interaction.guildId, interaction.guild), {
        allowedMentions: { parse: [] },
      }));
    }

    const g = db.getGuild(interaction.guildId);
    const previousRoleId = g.settings.roles[funcao];
    const previousRoleIds = Array.isArray(previousRoleId)
      ? previousRoleId
      : previousRoleId ? [previousRoleId] : [];
    const removeRoleIds = panelSelection?.removeRoleIds ?? [];
    if (removeRoleIds.some((id) => !previousRoleIds.includes(id))) {
      return interaction.reply({
        embeds: [errorEmbed('Só é possível remover cargos que estejam configurados nessa função. Atualize o painel e tente novamente.')],
        flags: MessageFlags.Ephemeral,
      });
    }
    const nextRoleIds = removeRoleIds.length
      ? previousRoleIds.filter((id) => !removeRoleIds.includes(id))
      : [...new Set([...previousRoleIds, ...selectedRoles.map((role) => role.id)])];
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (nextRoleIds.length > 10) {
      return interaction.editReply({
        embeds: [errorEmbed('Essa função aceita até 10 cargos. Remova a restrição ou configure menos cargos antes de adicionar outros.')],
      });
    }
    const roleName = (id) =>
      interaction.guild?.roles?.cache?.get(id)?.name
      ?? selectedRoles.find((role) => role.id === id)?.name
      ?? id;
    const roleNames = nextRoleIds
      .map((id) =>
        interaction.guild?.roles?.cache?.get(id)?.name
        ?? selectedRoles.find((role) => role.id === id)?.name
        ?? `<@&${id}>`,
      )
      .join(', ');
    const removedRoleNames = removeRoleIds.map(roleName).join(', ');
    const changeDescription = removeRoleIds.length
      ? `**${ROLE_FUNCTIONS[funcao]}** removeu ${removedRoleNames}. Cargos restantes: ${roleNames || 'nenhum'}.`
      : `**${ROLE_FUNCTIONS[funcao]}** agora inclui ${roleNames}.`;
    const previousLeadershipExtras = {
      gang_leader_extra: g.settings.roles.gang_leader_extra,
      gang_vice_extra: g.settings.roles.gang_vice_extra,
    };
    g.settings.roles[funcao] = nextRoleIds.length > 1 ? nextRoleIds : nextRoleIds[0];
    db.save();
    if (panelSelection && interaction.message?.edit) {
      const selectedPage = Math.floor(sortedRoleFunctions().findIndex(([value]) => value === funcao) / PAGE_SIZE);
      try {
        await interaction.message.edit(msg(
          buildPanel(selectedPage, funcao, interaction.guildId, interaction.guild),
          { allowedMentions: { parse: [] } },
        ));
      } catch (error) {
        console.error(`[select-cargo] não consegui atualizar o painel da função ${funcao}:`, error);
      }
    }
    await logAudit(interaction, 'configuracao_cargo', {
      target: selectedRoles[0]?.id ?? removeRoleIds[0],
      details: {
        funcao,
        cargos: selectedRoles.map((role) => ({ id: role.id, nome: role.name })),
        removidos: removeRoleIds,
      },
    });

    if (funcao === 'ticket_viewer' || funcao === 'ticket_delete' || funcao === 'ticket_responder') {
      const results = [await tickets.syncTicketRole(
        interaction.guild,
        previousRoleId,
        g.settings.roles[funcao],
        { canRespond: funcao === 'ticket_responder' },
      )];
      const access = { canRespond: funcao === 'ticket_responder' };
      results.push(
        await gladService.syncTicketResponderRole(interaction.guild, previousRoleId, g.settings.roles[funcao], access),
        await matchService.syncTicketResponderRole(interaction.guild, previousRoleId, g.settings.roles[funcao], access),
        await eventService.syncTicketResponderRole(interaction.guild, previousRoleId, g.settings.roles[funcao], access),
      );
      const roleNames = selectedRoles.map((role) => role.name).join(', ');
      const updatedCount = results.reduce((total, result) => total + result.updated, 0);
      const failed = results.flatMap((result) => result.failed);
      const description = `${changeDescription} Acesso aplicado a ${updatedCount} ticket(s)/canal(is) existentes.`;
      if (failed.length) {
        return interaction.editReply({
          embeds: [
            successEmbed(description),
            errorEmbed(`Não consegui atualizar ${failed.length} ticket(s)/canal(is). Confira as permissões do bot e os detalhes no console.`),
          ],
          allowedMentions: { parse: [] },
        });
      }
      return interaction.editReply({
        embeds: [successEmbed(description)],
        allowedMentions: { parse: [] },
      });
    }


    if (funcao === 'glad_summary_helper' || funcao === 'glad_ticket_mention') {
      const result = await gladService.syncSummaryRole(interaction.guild, previousRoleId, g.settings.roles[funcao]);
      const description = `${changeDescription} Acesso para participar aplicado a ${result.updated} ticket(s) de Glad existentes.`;
      if (result.failed.length) {
        return interaction.editReply({
          embeds: [
            successEmbed(description),
            errorEmbed(`Não consegui atualizar ${result.failed.length} ticket(s) de Glad. Confira as permissões do bot e os canais listados no console.`),
          ],
          allowedMentions: { parse: [] },
        });
      }

      return interaction.editReply({
        embeds: [successEmbed(description)],
        allowedMentions: { parse: [] },
      });
    }

    if (funcao === 'glad_accept') {
      const result = await gladService.syncAcceptRole(interaction.guild, previousRoleId, g.settings.roles[funcao]);
      const roleNames = selectedRoles.map((role) => role.name).join(', ');
      const description = changeDescription;
      if (result.failed.length) {
        return interaction.editReply({
          embeds: [successEmbed(description), errorEmbed(`Não consegui aplicar o acesso no canal Glad: ${result.failed[0].error}`)],
          allowedMentions: { parse: [] },
        });
      }
      return interaction.editReply({
        embeds: [successEmbed(description)],
        allowedMentions: { parse: [] },
      });
    }

    if (funcao === 'ticket_telagem_viewer' || funcao === 'ticket_telagem_responder') {
      const result = await tickets.syncTelagemRole(
        interaction.guild,
        previousRoleId,
        g.settings.roles[funcao],
        { canRespond: funcao === 'ticket_telagem_responder' },
      );
      const roleNames = selectedRoles.map((role) => role.name).join(', ');
      const description = `${changeDescription} Acesso atualizado em ${result.updated} ticket(s) de telagem aberto(s).`;
      if (result.failed.length) {
        return interaction.editReply({
          embeds: [successEmbed(description), errorEmbed(`Não consegui atualizar ${result.failed.length} ticket(s) de telagem. Confira o console.`)],
          allowedMentions: { parse: [] },
        });
      }
      return interaction.editReply({ embeds: [successEmbed(description)], allowedMentions: { parse: [] } });
    }

    if (funcao === 'gang_leader_extra' || funcao === 'gang_vice_extra') {
      const result = await gangService.syncLeadershipExtrasForGuild(interaction.guild, previousLeadershipExtras);
      const description = `${changeDescription} Os cargos foram sincronizados com ${result.updated} gangue(s)/divisão(ões) aprovada(s) e serão aplicados a novos líderes/vice-líderes.`;
      if (result.failed.length) {
        return interaction.editReply({
          embeds: [
            successEmbed(description),
            errorEmbed(`Não consegui sincronizar todos os cargos extras (${result.failed.length} falha(s)). Confira as permissões do bot e os registros no console.`),
          ],
          allowedMentions: { parse: [] },
        });
      }
      return interaction.editReply({
        embeds: [successEmbed(description)],
        allowedMentions: { parse: [] },
      });
    }

    return interaction.editReply({
      embeds: [
        successEmbed(changeDescription),
      ],
      allowedMentions: { parse: [] },
    });
  },
  buildPanel,
};
