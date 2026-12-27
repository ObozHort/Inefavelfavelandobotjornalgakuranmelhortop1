// Funcoes de canal/categoria que o cliente pode configurar com /select_channel.
// Para criar uma nova funcao, basta adicionar uma entrada aqui.
// type: 'text' = canal de texto | 'category' = categoria
const CHANNEL_FUNCTIONS = {
  ticket_suporte_categoria: {
    label: '[CATEGORIA] Tickets de suporte',
    type: 'category',
  },
  ticket_recrutamento_categoria: {
    label: '[CATEGORIA] Tickets de recrutamento',
    type: 'category',
  },
  ticket_telagem_categoria: {
    label: '[CATEGORIA] Tickets de telagem',
    type: 'category',
  },
  ticket_telagem_arquivo_categoria: {
    label: '[CATEGORIA] Arquivo dos tickets de telagem (opcional)',
    type: 'category',
  },
  evento_premios_categoria: {
    label: '[CATEGORIA] Tickets de premiação dos eventos',
    type: 'category',
  },
  evento_premios_arquivo_categoria: {
    label: '[CATEGORIA] Arquivo dos tickets de premiação (opcional)',
    type: 'category',
  },
  ticket_logs: {
    label: '[CANAL] Logs dos tickets fechados',
    type: 'text',
  },
  audit_log: {
    label: '[CANAL] Auditoria administrativa',
    type: 'text',
  },
  automod_deleted: {
    label: '[CANAL] AutoMod: mensagens deletadas',
    type: 'text',
  },
  punishment_report: {
    label: '[CANAL] Relatórios de advertências e punições',
    type: 'text',
  },
  bot_command_logs: {
    label: '[CANAL] Uso de comandos do bot',
    type: 'text',
  },
  entrada: {
    label: '[CANAL] Mensagens de entrada de novos membros',
    type: 'text',
  },
  leaderboard: {
    label: '[CANAL] Leaderboard',
    type: 'text',
  },
  forced_partidas: {
    label: '[CANAL] Disputas pelo Top: início e resultado',
    type: 'text',
  },
  gangue_aprovacao: {
    label: '[CANAL] Aprovação de gangues (só a administração)',
    type: 'text',
  },
  gangue_anuncio: {
    label: '[CANAL] Anúncio de gangues aprovadas',
    type: 'text',
  },
  divisao_anuncio: {
    label: '[CANAL] Divisões afiliadas (anúncio de cada divisão)',
    type: 'text',
  },
  jornal: {
    label: '[CANAL] Publicações do jornal (/embed_jornal)',
    type: 'text',
  },
  ticket_arquivo_categoria: {
    label: '[CATEGORIA] Arquivo dos tickets fechados (opcional)',
    type: 'category',
  },
  glad_categoria: {
    label: '[CATEGORIA] Glad: partidas ativas',
    type: 'category',
  },
  glad_ticket_categoria: {
    label: '[CATEGORIA] Ticket de resumo da Glad',
    type: 'category',
  },
  glad_arquivo_categoria: {
    label: '[CATEGORIA] Arquivo das partidas Glad encerradas (opcional)',
    type: 'category',
  },
  partida_staff: {
    label: '[CANAL] Aviso da staff: disputas de partida (opcional)',
    type: 'text',
  },
  partida_logs: {
    label: '[CANAL] Avisos de redução mensal do Elo (opcional)',
    type: 'text',
  },
  glad_pedidos: {
    label: '[CANAL] Glad: destino dos chamados (/chamar Glad)',
    type: 'text',
  },
  glad_jornalistas: {
    label: '[CANAL] Glad: resumo da vitória para os jornalistas',
    type: 'text',
  },
  glad_manchete_avulsa: {
    label: '[CANAL] Glad: painel para pedidos avulsos de manchete',
    type: 'text',
  },
  glad_manchete_avulsa_destino: {
    label: '[CANAL] Glad: destino dos relatos e fotos do /painel manchete',
    type: 'text',
  },
  manchete_comp1v12v2: {
    label: '[CANAL] Manchetes competitivas 1v1/2v2 (painel e destino)',
    type: 'text',
  },
  evento_elo: {
    label: '[CANAL] Avisos do evento recorrente de Elo',
    type: 'text',
  },
  fila_solo: {
    label: '[CANAL] Avisos de fila 1v1',
    type: 'text',
  },
  fila_duo: {
    label: '[CANAL] Avisos de fila 2v2',
    type: 'text',
  },
  gangue_aliados: {
    label: '[CANAL] Registro de membros e gangues aliadas (opcional)',
    type: 'text',
  },
  parceria_solicitacoes: {
    label: '[CANAL] Solicitações de parceria para análise',
    type: 'text',
  },
  parceria_publicacoes: {
    label: '[CANAL] Parcerias aprovadas',
    type: 'text',
  },
  mensagem_publica: {
    label: '[CANAL] Destino das mensagens anônimas e identificadas do painel',
    type: 'text',
  },
  mensagem_anonima_logs: {
    label: '[CANAL] Logs privados de mensagens anônimas',
    type: 'text',
  },
};

// Funcoes de cargo configuraveis com /select_cargo
const ROLE_FUNCTIONS = {
  staff: 'Cargo da staff/administracao do jornal',
  gang_manager: 'Cargos autorizados a personalizar e gerenciar gangues',
  gang_leader_extra: 'Cargo adicional recebido por líderes de gangue',
  gang_vice_extra: 'Cargo adicional recebido por vice-líderes de gangue',
  ticket_viewer: 'Cargo que pode ver todos os tickets abertos e arquivados',
  ticket_delete: 'Cargo autorizado a apagar tickets',
  ticket_responder: 'Cargos autorizados a atender, reivindicar e conversar nos tickets',
  ticket_add_member: 'Cargos autorizados a usar /adicionar nos tickets',
  ticket_telagem_viewer: 'Cargos autorizados a visualizar tickets de telagem',
  ticket_telagem_responder: 'Cargos autorizados a reivindicar e atender tickets de telagem',
  glad_summary_helper: 'Cargo autorizado a ajudar nos resumos de Glad e fechar tickets',
  glad_ticket_mention: 'Cargo marcado e autorizado a participar dos tickets de resumo da Glad',
  jornalista: 'Cargo de jornalista',
  journalist_cooldown_manager: 'Cargos autorizados a liberar uma utilização do cooldown de manchetes',
  telador: 'Cargo de telador para atendimento de suspeita de hack',
  rank_manager: 'Cargos autorizados a ajustar o Elo do 1v1, 2v2 e Glad',
  gang_elo_manager: 'Permissão para usar /cfg elo gang (Elo, W/L e reset de gangues)',
  elo_reset: 'Cargos autorizados a reiniciar o Elo de 1v1 e 2v2',
  queue_control: 'Cargos autorizados a pausar e liberar as filas competitivas',
  season_duration: 'Cargos autorizados a alterar a duração das temporadas de Elo',
  glad_leadership: 'Cargo de líderes e vices (marcado nos pedidos de Glad)',
  glad_accept: 'Cargos adicionais autorizados a aceitar Glad',
  fila_solo: 'Cargo avisado quando a fila 1v1 fica ativa',
  fila_duo: 'Cargo avisado quando a fila 2v2 fica ativa',
  event_manager: 'Cargos autorizados a usar /evento criar e gerenciar eventos',
  elo_event_manager: 'Cargos autorizados a configurar o evento recorrente de Elo (/evento elo)',
  moderation_warn: 'Cargos autorizados a aplicar advertências com /warn',
  moderation_ban: 'Cargos autorizados a banir membros com /ban',
  moderation_ban_temp: 'Cargos autorizados a aplicar ban temp',
  moderation_automod: 'Cargos autorizados a configurar o AutoMod e as punições',
  partnership_panel: 'Cargos autorizados a publicar e configurar o painel de parcerias',
  partnership_review: 'Cargos autorizados a aceitar ou recusar parcerias',
  partnership_approved: 'Cargo recebido por quem teve a parceria aprovada',
  command_help: 'Cargos autorizados a usar /help',
  command_msg_chat: 'Cargos autorizados a configurar /msg chat',
  command_select_cargo: 'Cargos autorizados a usar /select_cargo',
  command_select_channel: 'Cargos autorizados a usar /select_channel',
};

const COLORS = {
  main: 0x5865f2,
  success: 0x57f287,
  error: 0xed4245,
  warning: 0xfee75c,
};

module.exports = { CHANNEL_FUNCTIONS, ROLE_FUNCTIONS, COLORS };
