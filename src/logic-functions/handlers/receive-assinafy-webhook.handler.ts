import { timingSafeEqual } from 'node:crypto';

import { WebhookVerifier } from '@assinafy/sdk';
import { type RoutePayload } from 'twenty-sdk/logic-function';

import { listBackgroundCredentials } from 'src/assinafy-client/list-background-credentials';
import { resolveBackgroundAccounts } from 'src/assinafy-client/resolve-background-accounts';
import { CONTRACT_WEBHOOK_EVENTS } from 'src/constants/assinafy';
import { findUploadReference } from 'src/data/find-upload-reference';
import { readWebhookEndpoints } from 'src/services/read-webhook-endpoints.service';
import { syncAssinafyContract } from 'src/services/sync-assinafy-contract.service';
import { syncAssinafyDocument } from 'src/services/sync-assinafy-document.service';
import { type HandlerContext } from 'src/types/handler-context';
import { type WebhookEndpoint } from 'src/types/webhook-endpoint';
import { errorName } from 'src/utils/error-name.util';
import { isFinalStatus } from 'src/utils/is-final-status.util';
import { toAppError } from 'src/utils/to-app-error.util';

type WebhookOutcome = 'unauthorized' | 'ignored' | 'synced' | 'failed';

const OPERATION = 'receive-assinafy-webhook';

const matchesToken = (expected: string, given: string | undefined): boolean => {
  const a = Buffer.from(expected);
  const b = Buffer.from(given ?? '');
  return a.length === b.length && timingSafeEqual(a, b);
};

// The endpoint whose token the delivery carries, and whose signature it bears when the endpoint is signed.
const authenticate = async (event: RoutePayload): Promise<WebhookEndpoint | null> => {
  const token = event.queryStringParameters?.token;
  const endpoint = (await readWebhookEndpoints()).find((candidate) => matchesToken(candidate.token, token));
  if (!endpoint) return null;
  if (endpoint.secret === null) return endpoint;

  const rawBody = event.isBase64Encoded ? Buffer.from(event.rawBody ?? '', 'base64') : (event.rawBody ?? '');
  return new WebhookVerifier(endpoint.secret).verifySignature(rawBody, event.headers) ? endpoint : null;
};

// The Assinafy document an event is about, when it belongs to the endpoint's workspace.
const readDocumentId = (body: unknown, accountId: string): string | null => {
  const event = body as { account_id?: unknown; object?: { type?: unknown; id?: unknown } } | null;
  if (event?.account_id !== accountId) return null;
  const { type, id } = event.object ?? {};
  return typeof type === 'string' && type.toLowerCase() === 'document' && typeof id === 'string' ? id : null;
};

// An authenticated delivery only triggers a re-read of its document from Assinafy, exactly like the periodic sync:
// nothing in the payload is trusted. A forged or replayed request can at most cause that read.
export const receiveAssinafyWebhookHandler = async (
  event: RoutePayload,
  ctx: HandlerContext,
): Promise<WebhookOutcome> => {
  const endpoint = await authenticate(event);
  if (!endpoint) {
    console.warn(`[assinafy] ${OPERATION}: delivery refused`, { code: 'UNAUTHORIZED', name: 'AppFailure' });
    return 'unauthorized';
  }

  const documentId = readDocumentId(event.body, endpoint.accountId);
  if (documentId === null) return 'ignored';
  const eventType = (event.body as { event?: unknown } | null)?.event;
  const isContractEvent = typeof eventType === 'string' && CONTRACT_WEBHOOK_EVENTS.includes(eventType);

  // An upload can be sent again after a refused attempt: the FAILED record of that attempt is never the one to update.
  const record = await findUploadReference(ctx.appCore, documentId);
  if (!record || record.assinafyAccountId !== endpoint.accountId || (!isContractEvent && isFinalStatus(record.status))) {
    return 'ignored';
  }

  const resolved = await resolveBackgroundAccounts(OPERATION, await listBackgroundCredentials(), ctx.createAssinafyClient);
  const credential = resolved.find(({ accountId }) => accountId === endpoint.accountId);
  if (!credential) {
    console.warn(`[assinafy] ${OPERATION}: no credential`, { code: 'NO_CREDENTIAL', name: 'AppFailure' });
    return 'failed';
  }

  try {
    if (isContractEvent) await syncAssinafyContract(ctx, record, credential);
    else await syncAssinafyDocument(ctx, record, credential);
    return 'synced';
  } catch (error) {
    console.warn(`[assinafy] ${OPERATION}: sync failed`, {
      code: toAppError(error, 'read').code,
      name: errorName(error),
    });
    return 'failed';
  }
};
