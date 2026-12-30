import { MetadataApiClient } from 'twenty-client-sdk/metadata';

import { readApiKeyCredential } from 'src/assinafy-client/read-api-key-credential';
import { resolveCredentialAccount } from 'src/assinafy-client/resolve-credential-account';
import { requireAssinafyDocument } from 'src/data/require-assinafy-document';
import { type MemberHandlerContext } from 'src/types/member-handler-context';
import { AppFailure } from 'src/utils/app-failure.util';
import { errorName } from 'src/utils/error-name.util';
import { isAssinafyId } from 'src/utils/is-assinafy-id.util';
import { toAppError } from 'src/utils/to-app-error.util';

const unavailable = () => new AppFailure('EMBED_UNAVAILABLE', 'A assinatura incorporada não está disponível para este membro.');

export const embedSessionHandler = async (
  { documentRecordId }: { documentRecordId: string },
  ctx: MemberHandlerContext,
): Promise<{ url: string; expiresAt: string }> => {
  const record = await requireAssinafyDocument(ctx.userCore, documentRecordId);
  const { assinafyDocumentId: id, assinafyAccountId, assinafyAssignmentId } = record;
  if (record.status !== 'PENDING_SIGNATURE' || !id || !assinafyAccountId || !assinafyAssignmentId) throw unavailable();

  // Only the member token can identify the caller. Never take a signer ID or email from the request.
  const { currentUser } = await new MetadataApiClient().query({
    currentUser: { email: true, isEmailVerified: true, currentUserWorkspace: { id: true } },
  });
  if (!currentUser?.isEmailVerified || !currentUser.email || currentUser.currentUserWorkspace?.id !== ctx.userWorkspaceId) {
    throw unavailable();
  }
  const email = currentUser.email.toLowerCase();
  const signer = record.signers?.find((item) => item.embedded && item.email?.toLowerCase() === email);
  if (!signer || !isAssinafyId(signer.id) || signer.completed || signer.declined) throw unavailable();

  // OAuth applications cannot mint sessions. This operation only uses the matching workspace key.
  const key = readApiKeyCredential();
  if (!key) throw unavailable();
  const { accountId, client } = await resolveCredentialAccount(key, ctx.createAssinafyClient, { maxRetries: 0 });
  if (accountId !== assinafyAccountId) throw unavailable();
  try {
    const origin = new URL(process.env.TWENTY_API_URL ?? '').origin;
    if (!(await client.embed.listOrigins()).some((entry) => entry.origin === origin)) throw unavailable();
    // A missing static page may otherwise fall through to the CRM router with the session fragment.
    const page = origin + '/assinafy-sign.html';
    const response = await fetch(page, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    const mediaType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (!response.ok || mediaType !== 'text/html' ||
      !(await response.text()).includes('<meta name="assinafy-signing" content="1">')) throw unavailable();
    const details = await client.documents.details(id);
    const assignment = details.assignment;
    const live = assignment?.signers?.find((item) => item.id === signer.id);
    if (details.id !== id || details.account_id !== accountId || details.status !== 'pending_signature' ||
      assignment?.id !== assinafyAssignmentId || !live || live.completed || live.email?.toLowerCase() !== email ||
      !assignment.signing_urls?.some((item) => item.signer_id === signer.id && item.embedded === true)) {
      throw unavailable();
    }
    const session = await client.embed.createSession(id, assignment.id, signer.id);
    if (!/^https:\/\/app\.assinafy\.com\.br\/embed\/[A-Za-z0-9_-]+$/.test(session.url) ||
      !(Date.parse(session.expires_at) > ctx.now().getTime())) throw unavailable();
    return { url: page + '#' + session.url.split('/').at(-1), expiresAt: session.expires_at };
  } catch (error) {
    if (!(error instanceof AppFailure)) {
      console.warn('[assinafy] embed session failed', { code: toAppError(error, 'read').code, name: errorName(error) });
    }
    throw unavailable();
  }
};
