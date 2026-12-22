import { type LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

import { createAssinafyClient } from 'src/assinafy-client/create-assinafy-client';
import { listAssinafyConnections } from 'src/assinafy-client/list-assinafy-connections';
import { readApiKeyCredential } from 'src/assinafy-client/read-api-key-credential';
import { resolveBackgroundAccounts } from 'src/assinafy-client/resolve-background-accounts';
import { revokeAssinafyGrant } from 'src/assinafy-client/revoke-assinafy-grant';
import { toOAuthCredential } from 'src/assinafy-client/to-oauth-credential';
import { reconcileWebhookEndpoints } from 'src/services/reconcile-webhook-endpoints.service';
import { type CreateAssinafyClient } from 'src/types/create-assinafy-client';
import { errorName } from 'src/utils/error-name.util';
import { toAppError } from 'src/utils/to-app-error.util';

// Uninstall drops connections without running disconnect. Remove the app's endpoints first, then request
// revocation with the tokens already resolved by the unfiltered listing, including personal and flagged connections.
// Twenty runs the hook without a member. Ignore manual runs by members with the Workflows permission.
export const uninstallHandler = async (
  _payload?: unknown,
  context?: Pick<LogicFunctionExecutionContext, 'userWorkspaceId'>,
  createClient: CreateAssinafyClient = createAssinafyClient,
): Promise<void> => {
  if (context?.userWorkspaceId) {
    console.warn('[assinafy] uninstall: member-triggered run ignored', { code: 'FORBIDDEN', name: 'AppFailure' });
    return;
  }

  // listAssinafyConnections already logs its failure.
  const connections = await listAssinafyConnections({}).catch(() => []);

  try {
    const apiKey = readApiKeyCredential();
    const credentials = [...(apiKey ? [apiKey] : []), ...connections.map(toOAuthCredential)];
    await reconcileWebhookEndpoints(await resolveBackgroundAccounts('uninstall', credentials, createClient), null);
  } catch (error) {
    console.warn('[assinafy] uninstall: webhook endpoints not removed', {
      code: toAppError(error, 'mutation').code,
      name: errorName(error),
    });
  }

  await Promise.all(
    connections.map(({ accessToken }) => revokeAssinafyGrant('uninstall', () => Promise.resolve(accessToken))),
  );
};
