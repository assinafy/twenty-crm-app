import { defineLogicFunction } from 'twenty-sdk/define';

import { ON_DISCONNECT_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';
import { onAssinafyDisconnectHandler } from 'src/logic-functions/handlers/on-assinafy-disconnect.handler';

export default defineLogicFunction({
  universalIdentifier: ON_DISCONNECT_UNIVERSAL_IDENTIFIER,
  name: 'on-assinafy-disconnect',
  description: 'Ao desconectar, solicita a revogação do token de acesso se o Twenty fornecer as credenciais do cliente OAuth.',
  timeoutSeconds: 30,
  handler: onAssinafyDisconnectHandler,
});
