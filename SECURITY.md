# Política de segurança

## Versões com suporte

As correções de segurança são lançadas para a versão 1.x mais recente de `@assinafy/twenty-app`. Atualize para a
versão mais nova antes de relatar um problema encontrado em uma versão anterior. Os workspaces com a atualização
automática ativada na aba Geral do app recebem as novas versões automaticamente.

| Versão | Suporte |
| --- | --- |
| 1.x (mais recente) | Sim |
| Versões anteriores | Não |

## Como relatar uma vulnerabilidade

Relate vulnerabilidades de forma privada, nunca em uma issue pública:

- Use o relato privado de vulnerabilidades do GitHub: abra a aba Security de https://github.com/assinafy/twenty-crm-app e
  selecione Report a vulnerability.
- Ou entre em contato com a Assinafy em https://www.assinafy.com.br/contato e peça para falar com a equipe de
  segurança.

Informe a versão afetada, a versão do Twenty, os passos para reproduzir e o impacto. Não inclua tokens, chaves de API,
links de assinatura ou dados pessoais reais; descreva-os.

Relate vulnerabilidades do próprio Twenty ao projeto Twenty, e vulnerabilidades da plataforma Assinafy (e não deste
app) pela página de contato da Assinafy.

## Modelo de segurança

- **Credenciais:** os tokens OAuth são obtidos pelo Twenty com PKCE e guardados pelo Twenty; o app os lê a cada chamada
  e nunca os armazena. O segredo do cliente OAuth (`ASSINAFY_CLIENT_SECRET`) e a chave de API da Assinafy
  (`ASSINAFY_API_KEY`) são variáveis secretas que nunca chegam ao navegador. Alguns servidores Twenty reservam
  o segredo do cliente para a troca e a renovação de tokens. Quando o servidor também fornece esse segredo às
  funções do app, a desconexão solicita a revogação do token de acesso disponível, mesmo em caso de reconexão
  pendente. A desinstalação tenta fazer isso para todas as conexões. O Twenty não expõe os tokens de renovação ao app, e revogar
  um token de acesso não impede a renovação. Para encerrar completamente a autorização, revogue o app em
  Aplicativos conectados na Assinafy. As funções de ciclo de vida ignoram execuções iniciadas por um membro
  (por exemplo, pela API ou por um fluxo de trabalho iniciado manualmente). Um fluxo de trabalho disparado por evento,
  agendamento ou webhook roda sem membro e, se apontado para essas funções, pode revogar tokens de acesso; limite a permissão
  Workflows a quem administra o workspace. Remover do Twenty o membro que adicionou uma conexão encerra essa conexão
  e apaga os tokens dela no Twenty, mas não revoga a autorização na Assinafy; revogue-a em Aplicativos conectados.
- **Identidade de quem envia:** um envio usa uma única credencial, escolhida antes de qualquer chamada à Assinafy, e
  nunca recorre a outra. Se o Twenty não conseguir listar as conexões, a chamada falha em vez de passar para a chave de
  API. Os fluxos de trabalho e as tarefas em segundo plano usam apenas a chave de API e as conexões compartilhadas com o
  workspace, nunca a conexão pessoal de um membro; um fluxo de trabalho envia só com a chave de API quando ela está
  preenchida e recusa o envio quando as conexões compartilhadas dão acesso a workspaces diferentes da Assinafy.
- **Privilégio mínimo no Twenty:** a função do app lê Pessoas, Empresas, Oportunidades e Anexos sem poder alterá-los
  nem excluí-los, gerencia apenas os próprios registros de Documento Assinafy (sem exclusão definitiva), pode enviar os
  PDFs assinados e não tem acesso às configurações nem a outras ferramentas. As ações de um membro rodam com as
  permissões do próprio membro combinadas com essa função. Enviar exige que o membro possa criar Documentos Assinafy, e
  reenviar, cancelar e alterar contratos conferem, antes de qualquer chamada à Assinafy, se ele pode editar o Documento Assinafy.
- **Campos exclusivos do app:** todos os campos do objeto Documento Assinafy, exceto Nome, só podem ser gravados pelo
  app, então os membros não conseguem forjar status, IDs da Assinafy ou arquivos assinados. Não é possível criar
  registros pela interface.
- **Superfície de entrada mínima:** as rotas dos painéis aceitam apenas requisições `POST` de membros do workspace
  autenticados, validam rigorosamente cada entrada e respondem com códigos de erro estáveis; quando a Assinafy recusa
  uma solicitação, apenas a mensagem dela é repassada, com links, e-mails e números longos ocultados. A única rota
  pública, `/assinafy/webhook`, só existe para os webhooks opcionais: ela recusa (HTTP 401) toda entrega sem o token
  aleatório de 256 bits do endpoint registrado pelo app, comparado em tempo constante, e, nos endpoints assinados
  (registrados com chave de API ou OAuth), sem uma assinatura Standard Webhooks válida dos últimos cinco minutos. Uma entrega
  aceita apenas faz o app consultar o documento ou seus termos contratuais na Assinafy com as credenciais de segundo plano; o conteúdo do evento,
  que pode ter dados dos signatários e links de assinatura, nunca é guardado nem registrado em log. O token e o segredo
  de assinatura ficam no armazenamento chave-valor do app, que só ele lê.
- **Chamadas de saída:** apenas para os endpoints de produção da Assinafy, por HTTPS. Os anexos são baixados apenas
  de URLs `http(s)` que o Twenty devolve para os anexos do próprio registro, com tempo limite de 30 s e limite de 25 MB
  aplicado durante o download, e precisam ser PDFs.
- **Operações cobradas:** a estimativa de custo é confirmada pelo membro (ou limitada pelo máximo de créditos do
  fluxo de trabalho) e conferida novamente logo antes do envio. PDFs e modelos levam esse teto de créditos à Assinafy,
  que recusa o envio sem cobrança se o custo ultrapassá-lo. Modelos e envelopes também levam uma chave de idempotência. Uma operação
  cobrada nunca é repetida automaticamente. Um ID de envio
  único faz com que um envio repetido devolva o documento existente. Um fluxo de trabalho nunca começa a chamada cobrada
  sem tempo para concluí-la, e uma execução que encontra um envio igual e recente do mesmo documento para o mesmo
  registro não envia de novo.
- **Biometria:** o CPF validado é enviado apenas à Assinafy. Fotos, prova de vida, consentimento e evidências ficam no fluxo da Assinafy; o app guarda somente o status da verificação. A aprovação ou recusa de uma análise acontece na Assinafy.
- **Contratos:** a rota autenticada consulta apenas o documento que o membro pode ler e exige permissão de edição
  para salvar, renovar ou encerrar. As alterações usam uma única credencial, sem repetição automática, com a versão
  lida e, na renovação, a vigência atual. A Assinafy confere a versão com precisão de segundos. Uma resposta incerta
  exige nova consulta antes de continuar. Os campos exclusivos do app guardam somente o status, os termos permitidos
  e a última verificação; CPF/CNPJ da contraparte, responsáveis, metadados, referências externas, nomes de documentos
  relacionados e alterações detalhadas de aditivos ficam fora do resumo. Aditivos são somente leitura no Twenty.
  Renovar e encerrar exigem confirmação; o PDF e as assinaturas permanecem intactos e nenhum convite é enviado.
- **Assinatura no Twenty.** A sessão exige acesso de leitura ao registro, vínculo ao workspace e e-mail verificado do
  membro igual ao do signatário na solicitação ativa. O servidor usa a chave do mesmo workspace da Assinafy e confere a
  origem do Twenty na lista cadastrada. A página recebe o código de sessão de uso único no fragmento do endereço. Ela limpa o fragmento antes de carregar o SDK. Não compartilhe o endereço.
- **Envelopes.** Cada PDF é vinculado ao anexo, membro e workspace da preparação. O app confirma as permissões em cada
  registro antes do envio conjunto. Reenvios e cancelamentos do conjunto ficam na Assinafy.
- **Minimização de dados:** o Twenty guarda o andamento dos signatários sem links de assinatura nem números de CPF/CNPJ.
  O descarte de um upload preparado por um membro mantém o arquivo na Assinafy até completar 24 horas; o envio só
  aceita uploads com menos de 23 horas. Após 24 horas, o membro pode descartá-lo enquanto o app o acompanha, ou a tarefa
  em segundo plano o exclui se a chave de API ou uma conexão compartilhada acessa o workspace da Assinafy dele.
  A limpeza de um upload próprio de fluxo de trabalho cujo envio comprovadamente falhou pode ser imediata. Os
  que nenhuma delas acessa, os que não puderam ser excluídos em 7 dias e os que o app deixou de acompanhar (ele acompanha
  até 200 por vez) ficam na Assinafy. Um upload só é excluído quando a Assinafy o informa como não enviado (ou como um
  upload com falha no processamento, nunca atribuído) e nenhum Documento Assinafy, exceto um que terminou em Falhou,
  aponta para ele. A Assinafy confere a ausência de solicitação no momento da exclusão. Se outro usuário já solicitou
  assinaturas, o app preserva o documento e os convites. Só o membro que preparou um upload pode reaproveitá-lo, enviá-lo ou descartá-lo. As mensagens da
  Assinafy e o motivo de uma recusa são exibidos e guardados com links, endereços de e-mail e números longos
  substituídos por [link], [e-mail] e [número], com até 300 caracteres; o texto completo do motivo continua na
  Assinafy.
- **Falhas após o envio:** um documento com falha de processamento depois de um envio confirmado continua sendo
  acompanhado e pode voltar a ser finalizado. Ele não é tratado como upload não enviado nem liberado para exclusão
  automática; falhas comprovadamente anteriores ao envio mantêm a limpeza dos rascunhos.
- **Logs:** os logs registram apenas o nome da operação, um código de erro e o nome do erro. Tokens, chaves, segredos,
  links de assinatura, corpos de resposta da Assinafy e dados de contato dos signatários nunca são registrados; os
  testes unitários falham se uma credencial de teste chegar ao console.
