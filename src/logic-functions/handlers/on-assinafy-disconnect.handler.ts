import {
  AppConnectionAuthFailedError,
  getConnection,
  type LogicFunctionExecutionContext,
} from 'twenty-sdk/logic-function';

import { revokeAssinafyGrant } from 'src/assinafy-client/revoke-assinafy-grant';
import { listAssinafyConnections } from 'src/assinafy-client/list-assinafy-connections';

// getConnection refuses a connection the app flagged (e.g. for a missing scope) although its grant may still be
// valid; the connection list still carries that connection's token.
const readAccessToken = async (connectedAccountId: string): Promise<string | null> => {
  try {
    return (await getConnection(connectedAccountId)).accessToken;
  } catch (error) {
    if (!(error instanceof AppConnectionAuthFailedError)) throw error;
    const listed = await listAssinafyConnections({});
    const connection = listed.find(({ id }) => id === connectedAccountId);
    if (!connection) throw error;
    return connection.accessToken;
  }
};

// Revokes the available access token when its Twenty connection is removed. Runs inline in the disconnect request and
// never throws. Twenty runs the real hook without a person; a run a member starts (any role with the Workflows
// permission can execute any function, with any connection id) is ignored.
export const onAssinafyDisconnectHandler = async (
  { connectedAccountId }: { connectedAccountId: string },
  context?: Pick<LogicFunctionExecutionContext, 'userWorkspaceId'>,
): Promise<void> => {
  if (context?.userWorkspaceId) {
    console.warn('[assinafy] on-assinafy-disconnect: member-triggered run ignored', {
      code: 'FORBIDDEN',
      name: 'AppFailure',
    });
    return;
  }

  await revokeAssinafyGrant('on-assinafy-disconnect', () => readAccessToken(connectedAccountId));
};
