import { defineLogicFunction } from 'twenty-sdk/define';
import { type LogicFunctionExecutionContext, type RoutePayload } from 'twenty-sdk/logic-function';

import { EMBED_SESSION_ROUTE_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';
import { embedSessionHandler } from 'src/logic-functions/handlers/embed-session.handler';
import { toMemberResult } from 'src/logic-functions/utils/to-member-result.util';
import { parseDocumentActionInput } from 'src/utils/parse-document-action-input.util';

export default defineLogicFunction({
  universalIdentifier: EMBED_SESSION_ROUTE_UNIVERSAL_IDENTIFIER,
  name: 'create-assinafy-embed-session',
  description: 'Abre uma sessão de assinatura para o membro com e-mail verificado correspondente ao signatário.',
  timeoutSeconds: 60,
  httpRouteTriggerSettings: { path: '/assinafy/documents/embed-session', httpMethod: 'POST', isAuthRequired: true },
  handler: (event: RoutePayload, context: LogicFunctionExecutionContext) =>
    toMemberResult('embed-session', context, (ctx) =>
      embedSessionHandler(parseDocumentActionInput(event.body), ctx),
    ),
});
