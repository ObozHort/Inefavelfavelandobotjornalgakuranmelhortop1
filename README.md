# Bot Jornal

Bot de Discord em Node.js. Requer Node.js 22.12 ou superior.

## Instalação

1. Instale Node.js 22.12+ e execute `npm install`.
2. Copie `.env.example` para `.env` e preencha `DISCORD_TOKEN` e `CLIENT_ID`.
3. Registre os comandos com `npm run deploy`.
4. Inicie o bot com `npm start`.

Nunca coloque `.env`, tokens ou dados locais no ZIP ou no controle de versão. Não envie credenciais pelo chat.

## Conexão de voz

`/audio` abre um painel privado em container para a staff enviar um MP3 de até 20 MB, tocar/parar o áudio, removê-lo ou ativar a reprodução automática quando o bot entrar em uma call com `/join`. O MP3 e a configuração ficam salvos separadamente por servidor em `data/audio` e `data/db.json`. O projeto instala FFmpeg e um codificador Opus para converter o MP3 durante a reprodução.

`/elevador` leva o bot pelas calls em ordem, começando pela primeira da lista do servidor e terminando na call em que você está. Ele toca o MP3 salvo somente ao chegar à sua call; calls intermediárias sem permissão são puladas. O painel `/audio` e as respostas desses comandos são privados, e apenas a staff pode controlar o áudio.

`/join` conecta o bot ao canal de voz em que você está. Ele permanece conectado sem limite de inatividade até alguém usar `/sorry` ou a conexão ser encerrada pelo Discord. Se a reprodução automática estiver ativa, o MP3 começa quando o bot entra usando `/join`.

O bot precisa das permissões **Ver canal**, **Conectar** e **Falar** nos canais de voz percorridos ou usados. O intent `GuildVoiceStates` é ativado antes do login.

A presença alterna cinco mensagens na atividade **Transmitindo**. Use `/edit_bot` para abrir o container e definir o intervalo (5 a 3600 segundos), editar as mensagens e informar o link HTTPS do canal Twitch. O link raiz `https://www.twitch.tv/` não identifica um canal e pode não mostrar o indicador roxo; use uma URL como `https://www.twitch.tv/seucanal`.

## Comandos

`/help` mostra os comandos e suas opções por setor em um container paginado. Os parâmetros entre `< >` são obrigatórios; os entre `[ ]` são opcionais.

Em `/select_cargo`, configure quem pode usar `/help`, `/msg chat`, `/select_cargo` e `/select_channel`. Administradores sempre mantêm acesso; sem cargos configurados, `/help` é público e os comandos de configuração ficam restritos a administradores. O botão **Remover restrição** restaura esses padrões. O painel também mostra os cargos atuais de cada função e permite remover cargos individualmente. Para marcar um juiz ou outro cargo nos tickets de resumo de Glad e permitir que participe, configure também `glad_ticket_mention`; a alteração atualiza os tickets ainda abertos. Configure `partnership_approved` para dar esse cargo à pessoa quando a parceria for aprovada.

`/msg chat` abre um painel privado para cadastrar até 50 respostas aleatórias quando alguém mencionar o bot no servidor. Cada resposta pode ter texto, uma URL HTTPS de imagem/GIF ou uma figurinha do servidor, e um emoji para reagir à mensagem original. Use **Prévia** para conferir e **Ativar respostas** para ligar o sistema. As respostas e o estado ficam separados por servidor.

Em `/select_channel`, use **Pesquisar função** no container para filtrar digitando, ou preencha a opção de autocomplete `funcao` ao executar o comando. Configure separadamente **[CATEGORIA] Glad: partidas ativas** e **[CATEGORIA] Ticket de resumo da Glad**; ambas recebem uma categoria (a pasta de canais, não um canal de texto). Configure também **[CATEGORIA] Arquivo das partidas Glad encerradas** para mover canais finalizados e evitar atingir o limite de 50 canais por categoria do Discord. A configuração é separada por servidor. Se a nova categoria do ticket não for configurada, os tickets continuam usando a categoria de partidas Glad existente.

Use `/manchete comp1v12v2` para publicar ou atualizar o painel de manchetes competitivas no canal configurado em `/select_channel` → **Manchetes competitivas 1v1/2v2**. No painel, a staff ativa/desativa os pedidos e define mínimos separados para 1v1 e 2v2. A cada marco, cada vencedor recebe uma DM para escrever como conquistou as vitórias e o estilo usado; depois responde à mensagem do bot com uma foto do personagem. O resumo e a foto são publicados no canal configurado para os jornalistas. Pedidos e configurações ficam separados por servidor e por modo; vitórias antigas não criam pedidos retroativos.

`/alianca` abre diretamente o painel de alianças entre gangues do hub para líderes, vices e staff. No hub, líderes e vices também podem convidar membros; a pessoa entra depois de aceitar o convite no privado. `/remover`, disponível para a staff e os cargos configurados para gerenciar membros de tickets, remove do ticket uma pessoa que foi adicionada manualmente; o titular e participantes originais não são removidos por esse seletor.

`/painel_ticket` publica uma central leve com tickets de suporte, recrutamento de jornalistas e parcerias. Tickets de parceria usam a categoria de suporte e os mesmos cargos de atendimento configurados para os tickets comuns; tickets abertos são encerrados diariamente à meia-noite de Brasília.

No formulário PRC, depois das cinco respostas iniciais, o solicitante preenche uma etapa privada com a descrição do servidor (até 4.000 caracteres). O aviso para enviar a imagem também é privado e inclui **Ignorar / cancelar solicitação**. A imagem enviada no canal é copiada para a equipe e apagada do canal após o encaminhamento; se o Discord não confirmar a cópia, o cartão incompleto é removido e o envio pode ser tentado novamente. Para esse fluxo, o bot precisa de **Anexar arquivos** no canal de revisão e **Gerenciar mensagens** no canal do formulário. A escolha de formato e a confirmação são privadas; a equipe define no cartão de revisão se a publicação aprovada marca ninguém, `@here` ou `@everyone`. Ao rejeitar, o bot avisa o solicitante por DM; se a DM não puder ser entregue, a equipe recebe um aviso.

`/edit_bot` abre um container privado para configurar a atividade global do bot. A staff pode trocar as cinco mensagens, escolher o intervalo no menu ou definir um valor personalizado, e configurar o canal Twitch. O `/edit forced` continua disponível separadamente.

`/foto_bot` e `/banner_bot` permitem que administradores enviem uma imagem no canal para atualizar o avatar ou banner do perfil do bot **somente naquele servidor**. O upload expira após 2 minutos e aceita arquivos de até 8 MB.

Use `/cargo_pareado` para abrir o painel de cargos vinculados. Selecione dois cargos para que sejam atribuídos/removidos juntos; selecione apenas um cargo que já faça parte de um vínculo para removê-lo.

`/reaction_role` abre um painel para criar uma mensagem de autoatribuição de cargo. Edite texto, emoji do botão e cor da borda `#RRGGBB`; em **Imagem/ícone**, informe URLs HTTPS opcionais. `/painel disc` abre um container privado para configurar texto, cor, imagens e os textos/emojis dos dois botões; o painel só é enviado ao canal atual depois de clicar em **Publicar painel**. `/painel prc` abre um container de configuração para título, descrição, perguntas, mínimo de membros, botão, cor da borda, imagem e ícone. Nesse painel, escolha container ou mensagem normal, veja uma prévia e inclua uma figurinha opcional. Na publicação aprovada da parceria, somente a descrição escrita pelo solicitante fica visível; as respostas de membros, equipe, convite, nome e horários ficam no cartão interno da staff. A foto aparece como banner grande no fim do container ou como imagem fora do container no formato de mensagem normal. O botão de link leva diretamente ao servidor sem expor o convite no texto. O limite de membros é apenas uma referência para a equipe: solicitações abaixo dele também chegam para análise. Link de convite não confirmado pela API fica sinalizado para conferência manual; apenas links explicitamente temporários/inválidos são recusados.

Em botões, emojis personalizados podem ser informados no formato `<:nome:id>` ou `<a:nome:id>`. Emojis de outros servidores dependem da permissão **Usar emojis externos** para o bot no canal. A mensagem de entrada aceita até 4000 caracteres por limite do Discord; atualmente não existe o limite de 500 caracteres.

## Uso em vários servidores

O bot pode atender vários servidores na mesma instalação: configurações JSON e dados de Elo, partidas, eventos, gangues e pedidos de manchete são separados pelo ID do servidor do Discord (`guild_id`). O mesmo usuário pode ter Elo, histórico, marcos de vitórias e participação independentes em cada servidor. Avatar e banner do perfil do bot também são definidos pelo perfil de membro de cada servidor. IDs internos novos usam UUID completo para evitar colisões entre servidores; os registros existentes continuam válidos.

Não é necessário criar uma pasta por servidor: o mesmo `db.json` e `bot.sqlite` atendem todos, com cada registro associado ao ID do servidor. Por padrão, os arquivos ficam em `data` na pasta do projeto. Em hospedagem, configure `BOT_DATA_DIR` para um caminho **persistente** e mantenha exatamente esse caminho nas atualizações e reinicializações (por exemplo, `BOT_DATA_DIR=D:\bot-jornal\data` no Windows ou `/home/container/bot-data` em hospedagem Linux). Não apague nem substitua essa pasta ao atualizar o bot; nela ficam configurações, partidas, histórico, gangues e pedidos pendentes. Se `db.json` estiver inválido, o bot interrompe a inicialização em vez de iniciar vazio e sobrescrever os dados.

## Testes e envio

Execute `npm test` para rodar os testes. Para o Shard Cloud, envie o código-fonte e os manifests; não inclua `node_modules`, `.env` ou `data`.
