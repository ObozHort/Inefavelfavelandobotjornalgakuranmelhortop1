const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const elo = require('../eloStore');
const { isRankManager, isStaff } = require('../utils/permissions');
const { baseEmbed, errorEmbed, successEmbed } = require('../utils/embeds');
const { COLORS } = require('../config');
const { ELO_LABELS, MAX_ELO_VALUE, MODES, MODE_IDS, rankOf, rankRange, fmtDelta, fmt, validateTable, findRank } = require('../utils/ranks');
const { logAudit } = require('../utils/audit');

const ephemeral = { flags: MessageFlags.Ephemeral };
const noMentions = { parse: [] };
const fail = (interaction, text) => interaction.reply({ embeds: [errorEmbed(text)], ...ephemeral });

const modeChoices = MODE_IDS.map((id) => ({ name: `${MODES[id].emoji} ${MODES[id].label}`, value: id }));

const keyChoices = Object.entries(ELO_LABELS).map(([value, label]) => ({
  name: label.slice(0, 100),
  value,
}));

module.exports = {
  data: new SlashCommandBuilder()
    .setName('elo')
    .setDescription('Administra o Elo do competitivo (Rank Manager, cargos acima ou administradores)')
    .setDefaultMemberPermissions(null)
    .addSubcommandGroup((g) =>
      g
        .setName('config')
        .setDescription('Valores do Elo (Rank Manager, cargos acima ou administradores)')
        .addSubcommand((s) => s.setName('ver').setDescription('Mostra os valores que estão valendo'))
        .addSubcommand((s) =>
          s
            .setName('alterar')
            .setDescription('Altera um valor do Elo')
            .addStringOption((o) =>
              o.setName('valor_a_alterar').setDescription('Qual valor').setRequired(true).addChoices(...keyChoices),
            )
            .addIntegerOption((o) =>
              o
                .setName('novo_valor')
                .setDescription('Novo valor')
                .setRequired(true)
                .setMinValue(0)
                .setMaxValue(MAX_ELO_VALUE),
            ),
        )
        .addSubcommand((s) => s.setName('resetar').setDescription('Volta todos os valores ao padrão')),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('temporada')
        .setDescription('Temporadas e redução de Elo (Rank Manager, cargos acima ou administradores)')
        .addSubcommand((s) => s.setName('ver').setDescription('Mostra a redução configurada e quando a temporada termina'))
        .addSubcommand((s) => s.setName('avisar').setDescription('Envia agora o aviso de fim de temporada'))
        .addSubcommand((s) => s.setName('aplicar').setDescription('Aplica a redução agora, fora do fim da temporada')),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('tabela')
        .setDescription('Tabela de ranks de cada modo: faixas, ganho e perda (Rank Manager, cargos acima ou administradores)')
        .addSubcommand((s) =>
          s
            .setName('ver')
            .setDescription('Mostra a tabela de ranks de um modo')
            .addStringOption((o) => o.setName('modo').setDescription('Qual modo').setRequired(true).addChoices(...modeChoices)),
        )
        .addSubcommand((s) =>
          s
            .setName('editar')
            .setDescription('Altera o Elo mínimo, o ganho ou a perda de um rank')
            .addStringOption((o) => o.setName('modo').setDescription('Qual modo').setRequired(true).addChoices(...modeChoices))
            .addStringOption((o) =>
              o.setName('rank').setDescription('Ex.: Bronze I, prata 2, grão-mestre, conqueror 3').setRequired(true),
            )
            .addIntegerOption((o) =>
              o.setName('elo_minimo').setDescription('Novo Elo mínimo do rank').setMinValue(0).setMaxValue(MAX_ELO_VALUE),
            )
            .addIntegerOption((o) =>
              o.setName('ganho').setDescription('Novo ganho por vitória').setMinValue(0).setMaxValue(MAX_ELO_VALUE),
            )
            .addIntegerOption((o) =>
              o.setName('perda').setDescription('Nova perda por derrota').setMinValue(0).setMaxValue(MAX_ELO_VALUE),
            ),
        )
        .addSubcommand((s) =>
          s
            .setName('resetar')
            .setDescription('Volta a tabela de um modo ao padrão')
            .addStringOption((o) => o.setName('modo').setDescription('Qual modo').setRequired(true).addChoices(...modeChoices)),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('ajustar_registro')
        .setDescription('Define as vitórias e derrotas de um jogador sem alterar Elo ou sequência')
        .addUserOption((o) => o.setName('jogador').setDescription('Quem ajustar').setRequired(true))
        .addStringOption((o) =>
          o
            .setName('modo')
            .setDescription('Em qual modo (padrão: 1v1)')
            .addChoices(...modeChoices.filter((c) => c.value !== 'guild')),
        )
        .addIntegerOption((o) =>
          o.setName('vitorias').setDescription('Novo total de vitórias').setMinValue(0).setMaxValue(MAX_ELO_VALUE),
        )
        .addIntegerOption((o) =>
          o.setName('derrotas').setDescription('Novo total de derrotas').setMinValue(0).setMaxValue(MAX_ELO_VALUE),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('ajustar')
        .setDescription('Define o Elo de um jogador (cria o perfil se ele não tiver)')
        .addUserOption((o) => o.setName('jogador').setDescription('Quem ajustar').setRequired(true))
        .addIntegerOption((o) =>
          o.setName('elo').setDescription('Novo Elo').setRequired(true).setMinValue(0).setMaxValue(MAX_ELO_VALUE),
        )
        .addStringOption((o) =>
          o
            .setName('modo')
            .setDescription('Em qual modo (padrão: 1v1)')
            .addChoices(...modeChoices.filter((c) => c.value !== 'guild')),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('ajustar_guilda')
        .setDescription('Define o Elo de uma guilda (gangue) na Glad')
        .addStringOption((o) => o.setName('gangue').setDescription('Nome da gangue').setRequired(true))
        .addIntegerOption((o) =>
          o.setName('elo').setDescription('Novo Elo da guilda').setRequired(true).setMinValue(0).setMaxValue(MAX_ELO_VALUE),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('resetar_2v2')
        .setDescription('Reinicia o Elo e as estatísticas dos perfis 2v2, preservando o histórico')
        .addBooleanOption((o) =>
          o
            .setName('confirmar')
            .setDescription('Confirma que deseja reiniciar todos os perfis de 2v2')
            .setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('resultado')
        .setDescription('Lança à mão o resultado de um 1v1 e aplica o Elo')
        .addUserOption((o) => o.setName('vencedor').setDescription('Quem venceu').setRequired(true))
        .addUserOption((o) => o.setName('perdedor').setDescription('Quem perdeu').setRequired(true))
        .addIntegerOption((o) =>
          o.setName('placar_vencedor').setDescription('Pontos do vencedor (opcional)').setMinValue(0).setMaxValue(999),
        )
        .addIntegerOption((o) =>
          o.setName('placar_perdedor').setDescription('Pontos do perdedor (opcional)').setMinValue(0).setMaxValue(999),
        ),
    ),

  async execute(interaction) {
    const guildId = interaction.guildId;
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();

    // ---- /elo temporada ... (admin) ----
    if (group === 'temporada') {
      if (!isRankManager(interaction.member)) return fail(interaction, 'Apenas Rank Manager, cargos acima ou administradores podem gerenciar a temporada do Elo.');
      const S = require('../utils/seasonService');
      const cfg = elo.getConfig(guildId);
      if (sub === 'ver') {
        const end = S.nextSeasonEnd(guildId);
        const last = elo.lastReductions(guildId, 3);
        return interaction.reply({
          embeds: [
            baseEmbed({
              title: '📉 Temporada de Elo',
              color: COLORS.main,
              description:
                `Duração: **${cfg.temporada_meses} mês(es)** · redução: **${cfg.reducao_pct}%** do Elo ${cfg.reducao_ativa ? 'ativa' : 'desativada'} · aviso **${cfg.aviso_dias}** dia(s) antes\n` +
                `Próxima aplicação: <t:${Math.floor(end / 1000)}:F> (<t:${Math.floor(end / 1000)}:R>)\n` +
                `Vale para o 1v1, 2v2 e Glad; ninguém passa do mínimo (${fmt(cfg.piso)}) e o pico não muda.\n` +
                '-# Altere a duração com `/duracao_temporada`; os demais valores continuam disponíveis em `/elo config alterar`.\n\n' +
                (last.length
                  ? '**Últimas aplicações**\n' + last.map((r) => `${r.month} · ${r.pct}% · ${r.players} jogador(es), ${r.gangs} guilda(s) · −${fmt(r.removed)} Elo`).join('\n')
                  : 'Nenhuma redução aplicada ainda.'),
            }),
          ],
          ...ephemeral,
        });
      }
      if (sub === 'avisar') {
        await interaction.deferReply(ephemeral);
        const r = await S.sendWarning(interaction.client, interaction.guild);
        return interaction.editReply({ embeds: [successEmbed(`Aviso enviado: ${r.sent} de ${r.users} jogador(es) por privado${r.channel ? ' e no canal de registro' : ''}.`)] });
      }
      if (!cfg.reducao_pct) return fail(interaction, 'A redução está em 0%. Defina `reducao_pct` em `/elo config alterar` antes.');
      const r = S.applyNow(guildId, `${S.monthKey(Date.now())}-manual`, interaction.user.id);
      await logAudit(interaction, 'elo_reducao_aplicada', { target: guildId, details: { percentual: r.pct, jogadores: r.players, gangues: r.gangs } });
      return interaction.reply({
        embeds: [successEmbed(`Redução de ${r.pct}% aplicada: ${r.players} jogador(es) e ${r.gangs} guilda(s) (−${fmt(r.removed)} Elo no total).`)],
        ...ephemeral,
      });
    }

    // ---- /elo tabela ... (admin) ----
    if (group === 'tabela') {
      if (!isRankManager(interaction.member)) return fail(interaction, 'Apenas Rank Manager, cargos acima ou administradores podem gerenciar a tabela de ranks.');
      const mode = interaction.options.getString('modo');
      const label = `${MODES[mode].emoji} ${MODES[mode].label}`;

      if (sub === 'ver') {
        const table = elo.getTable(guildId, mode);
        const lines = table.map(
          (r, i) => `${r.emoji} **${r.name}** — \`${rankRange(table, i)}\` · \`${fmtDelta(r.gain)}\` / \`${fmtDelta(-r.loss)}\``,
        );
        return interaction.reply({
          embeds: [
            baseEmbed({
              title: `⚙️ Tabela de ranks — ${label}`,
              description: `${lines.join('\n')}\n\n-# faixa de Elo · ganho / perda por partida`,
              color: COLORS.main,
            }),
          ],
          ...ephemeral,
        });
      }

      if (sub === 'resetar') {
        const n = elo.resetTable(guildId, mode);
        await logAudit(interaction, 'elo_tabela_resetada', { target: guildId, details: { modo: mode, ajustes_removidos: n } });
        return interaction.reply({
          embeds: [successEmbed(`A tabela de ${label} voltou ao padrão${n ? ` (${n} rank(s) tinham ajuste)` : ''}.`)],
          ...ephemeral,
        });
      }

      // editar
      const table = elo.getTable(guildId, mode);
      const rank = findRank(table, interaction.options.getString('rank'));
      if (!rank) {
        return fail(interaction, `Não achei esse rank em ${label}. Use um destes: ${table.map((r) => `\`${r.id}\``).join(', ')}.`);
      }
      const min = interaction.options.getInteger('elo_minimo');
      const gain = interaction.options.getInteger('ganho');
      const loss = interaction.options.getInteger('perda');
      if (min == null && gain == null && loss == null) {
        return fail(interaction, 'Informe pelo menos um valor para alterar: `elo_minimo`, `ganho` ou `perda`.');
      }
      const next = table.map((r) => (r.id === rank.id ? { ...r, min: min ?? r.min, gain: gain ?? r.gain, loss: loss ?? r.loss } : r));
      const problem = validateTable(next);
      if (problem) return fail(interaction, `Não alterei: ${problem}`);
      elo.setRankOverride(guildId, mode, rank.id, { min, gain, loss });
      await logAudit(interaction, 'elo_rank_editado', { target: guildId, details: { modo: mode, rank: rank.id, elo_minimo: min, ganho: gain, perda: loss } });
      const now = next.find((r) => r.id === rank.id);
      return interaction.reply({
        embeds: [
          successEmbed(
            `${label} · ${now.emoji} **${now.name}**: a partir de \`${fmt(now.min)}\` Elo, ganho \`${fmtDelta(now.gain)}\`, perda \`${fmtDelta(-now.loss)}\`. ` +
              'Vale para as próximas partidas.',
          ),
        ],
        ...ephemeral,
      });
    }

    // ---- /elo config ... (admin) ----
    if (group === 'config') {
      if (!isRankManager(interaction.member)) return fail(interaction, 'Apenas Rank Manager, cargos acima ou administradores podem mudar os valores do Elo.');

      if (sub === 'ver') {
        const cfg = elo.getConfig(guildId);
        const lines = Object.entries(ELO_LABELS).map(([k, label]) => `**${label}**\n\`${k}\` = \`${cfg[k]}\``);
        return interaction.reply({
          embeds: [baseEmbed({ title: '⚙️ Valores do Elo', description: lines.join('\n\n'), color: COLORS.main })],
          ...ephemeral,
        });
      }

      if (sub === 'resetar') {
        elo.resetConfig(guildId);
        await logAudit(interaction, 'elo_config_resetada', { target: guildId });
        return interaction.reply({ embeds: [successEmbed('Valores do Elo voltaram ao padrão.')], ...ephemeral });
      }

      // alterar
      const key = interaction.options.getString('valor_a_alterar');
      const value = interaction.options.getInteger('novo_valor');
      const next = { ...elo.getConfig(guildId), [key]: value };
      if (key === 'reducao_pct' && value > 100) return fail(interaction, 'A redução vai de 0 a 100%.');
      if (key === 'reducao_ativa' && value > 1) return fail(interaction, 'Use 1 para ligar e 0 para desligar.');
      if (key === 'aviso_dias' && value > 15) return fail(interaction, 'O aviso pode ser de 0 a 15 dias antes.');
      if (key.startsWith('prazo_') && value < 1) return fail(interaction, 'Um prazo precisa ser de pelo menos 1 minuto.');
      if (next.piso > next.elo_inicial) return fail(interaction, 'O Elo mínimo (piso) não pode ser maior que o Elo inicial.');
      elo.setConfig(guildId, key, value);
      await logAudit(interaction, 'elo_config_alterada', { target: guildId, details: { chave: key, valor: value } });
      return interaction.reply({
        embeds: [successEmbed(`**${ELO_LABELS[key]}** agora é \`${value}\`. Vale para as próximas partidas.`)],
        ...ephemeral,
      });
    }

    if (sub === 'ajustar_registro') {
      if (!isStaff(interaction.member) && !isRankManager(interaction.member)) {
        return fail(interaction, 'Apenas a staff ou o Rank Manager podem alterar vitórias e derrotas.');
      }
      const target = interaction.options.getUser('jogador');
      if (target.bot) return fail(interaction, 'Bots não jogam o competitivo.');
      const mode = interaction.options.getString('modo') ?? 'solo';
      const wins = interaction.options.getInteger('vitorias');
      const losses = interaction.options.getInteger('derrotas');
      if (wins == null && losses == null) return fail(interaction, 'Informe `vitorias`, `derrotas` ou os dois.');

      const before = elo.getPlayer(guildId, target.id, mode);
      const after = elo.setRecord(
        guildId,
        target.id,
        { wins: wins ?? undefined, losses: losses ?? undefined },
        mode,
      );
      await logAudit(interaction, 'elo_registro_ajustado', {
        target: target.id,
        details: { modo: mode, vitorias_antes: before?.wins ?? 0, vitorias_depois: after.wins, derrotas_antes: before?.losses ?? 0, derrotas_depois: after.losses },
      });
      return interaction.reply({
        embeds: [
          successEmbed(
            `Registro de ${target} em ${MODES[mode].label}: **${after.wins} vitórias** e **${after.losses} derrotas**. Elo, sequência e histórico de partidas não foram alterados.`,
          ),
        ],
        allowedMentions: noMentions,
        ...ephemeral,
      });
    }

    if (sub === 'resetar_2v2') {
      if (!isRankManager(interaction.member)) return fail(interaction, 'Apenas Rank Manager, cargos acima ou administradores podem reiniciar o ranking 2v2.');
      if (!interaction.options.getBoolean('confirmar')) {
        return fail(interaction, 'Nenhuma alteração foi feita. Use novamente com `confirmar` ativado para reiniciar o 2v2.');
      }

      const result = elo.resetDuoLeaderboard(guildId);
      if (result.blocked) {
        const reasons = [];
        if (result.activeMatches) reasons.push(`${result.activeMatches} partida(s) aberta(s)`);
        if (result.queuedPlayers) reasons.push(`${result.queuedPlayers} jogador(es) na fila`);
        return fail(interaction, `Não reiniciei o 2v2: há ${reasons.join(' e ')}. Termine as partidas e esvazie a fila antes.`);
      }
      await logAudit(interaction, 'elo_2v2_resetado', { target: guildId, details: { perfis: result.players, elo_inicial: result.initialElo } });

      return interaction.reply({
        embeds: [
          successEmbed(
            `Ranking 2v2 reiniciado: ${result.players} perfil(is) voltou(aram) a \`${fmt(result.initialElo)}\` Elo. ` +
              'Vitórias, derrotas, sequência e pico foram zerados; o histórico das partidas foi preservado.',
          ),
        ],
        ...ephemeral,
      });
    }

    // ---- ajustar / resultado (staff) ----
    if (!isRankManager(interaction.member)) return fail(interaction, 'Apenas Rank Manager, cargos acima ou administradores podem alterar Elo manualmente ou lançar resultados.');

    if (sub === 'ajustar_guilda') {
      const gang = require('../store').findByName(guildId, interaction.options.getString('gangue').trim());
      if (!gang) return fail(interaction, 'Não achei essa gangue entre as afiliadas. Escreva o nome exato.');
      const before = elo.getGangRating(guildId, gang.id);
      const after = elo.setGangElo(guildId, gang.id, interaction.options.getInteger('elo'));
      await logAudit(interaction, 'elo_gangue_ajustada', { target: gang.id, details: { nome: gang.name, antes: before?.elo ?? null, depois: after.elo } });
      const table = elo.getTable(guildId, 'guild');
      return interaction.reply({
        embeds: [
          successEmbed(
            `**${gang.name}** ${before ? `foi de \`${fmt(before.elo)}\` para` : 'ganhou Elo de guilda com'} \`${fmt(after.elo)}\` ` +
              `(${rankOf(table, after.elo).emoji} ${rankOf(table, after.elo).name}).`,
          ),
        ],
        ...ephemeral,
      });
    }

    if (sub === 'ajustar') {
      const target = interaction.options.getUser('jogador');
      if (target.bot) return fail(interaction, 'Bots não jogam o competitivo.');
      const mode = interaction.options.getString('modo') ?? 'solo';
      const table = elo.getTable(guildId, mode);
      const before = elo.getPlayer(guildId, target.id, mode);
      const after = elo.setElo(guildId, target.id, interaction.options.getInteger('elo'), mode);
      await logAudit(interaction, 'elo_jogador_ajustado', { target: target.id, details: { jogador: target.tag, modo: mode, antes: before?.elo ?? null, depois: after.elo } });
      return interaction.reply({
        embeds: [
          successEmbed(
            `${target} ${before ? `foi de \`${fmt(before.elo)}\` para` : `ganhou perfil ${MODES[mode].label} com`} \`${fmt(after.elo)}\` Elo ` +
              `(${rankOf(table, after.elo).emoji} ${rankOf(table, after.elo).name}).`,
          ),
        ],
        allowedMentions: noMentions,
        ...ephemeral,
      });
    }

    // resultado
    const winner = interaction.options.getUser('vencedor');
    const loser = interaction.options.getUser('perdedor');
    const sw = interaction.options.getInteger('placar_vencedor');
    const sl = interaction.options.getInteger('placar_perdedor');
    if (winner.bot || loser.bot) return fail(interaction, 'Bots não jogam o competitivo.');
    if (winner.id === loser.id) return fail(interaction, 'Vencedor e perdedor precisam ser pessoas diferentes.');
    if ((sw == null) !== (sl == null)) return fail(interaction, 'Informe os dois placares ou nenhum.');
    for (const u of [winner, loser]) {
      if (!elo.getPlayer(guildId, u.id)) {
        return fail(interaction, `${u} ainda não criou o perfil 1v1. Peça para abrir o hub e criar (ou use \`/elo ajustar\`).`);
      }
    }

    const r = elo.applyResult({
      guildId,
      winnerId: winner.id,
      loserId: loser.id,
      scoreWinner: sw,
      scoreLoser: sl,
      source: 'staff',
    });
    await logAudit(interaction, 'elo_resultado_lancado', {
      target: winner.id,
      details: { vencedor: winner.tag, perdedor: loser.tag, placar: sw != null ? `${sw}x${sl}` : null, delta_vencedor: r.winnerDelta, delta_perdedor: r.loserDelta },
    });
    const table = elo.getTable(guildId, 'solo');
    return interaction.reply({
      embeds: [
        baseEmbed({
          title: '🥊 Resultado lançado',
          color: COLORS.success,
          description:
            `${winner} venceu ${loser}${sw != null ? ` por \`${sw}x${sl}\`` : ''}.\n\n` +
            `${winner}: \`${fmtDelta(r.winnerDelta)}\` → \`${fmt(r.winnerAfter)}\` Elo (${rankOf(table, r.winnerAfter).emoji} ${rankOf(table, r.winnerAfter).name})\n` +
            `${loser}: \`${fmtDelta(r.loserDelta)}\` → \`${fmt(r.loserAfter)}\` Elo (${rankOf(table, r.loserAfter).emoji} ${rankOf(table, r.loserAfter).name})`,
        }),
      ],
      allowedMentions: noMentions,
      ...ephemeral,
    });
  },
};
