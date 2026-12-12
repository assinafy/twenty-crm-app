import { type SimLogEntry } from 'src/__tests__/e2e/simulator-client';
import { SANDBOX_BASE_URL } from 'src/__tests__/fixtures/sandbox-base-url';
import { isDeletableUpload } from 'src/utils/is-deletable-upload.util';
import { isAssinafyId } from 'src/utils/is-assinafy-id.util';
import { type IDocumentDetailsResponse } from '@assinafy/sdk';
import { errorName } from 'src/utils/error-name.util';

const DOCUMENT_PATH = /^\/v1\/documents\/([^/]+)/;

export const cleanUpSandboxDocuments = async (log: SimLogEntry[], apiKey: string, accountId: string): Promise<number> => {
  const ids = new Set(
    log.flatMap(({ path, fault }) => {
      if (fault?.startsWith('before:')) return [];
      const id = DOCUMENT_PATH.exec(path)?.[1];
      return isAssinafyId(id) && id !== 'statuses' ? [id] : [];
    }),
  );
  const headers = { 'X-Api-Key': apiKey, accept: 'application/json' };
  let cleaned = 0;

  for (const id of ids) {
    try {
      const url = `${SANDBOX_BASE_URL}/documents/${id}`;
      const details = await fetch(url, { headers });
      if (!details.ok) continue;
      const { data } = (await details.json()) as { data?: IDocumentDetailsResponse };
      if (data?.id !== id || data.account_id !== accountId) continue;
      if (isDeletableUpload(data, accountId)) {
        if ((await fetch(url, { method: 'DELETE', headers })).ok) cleaned += 1;
      } else if (['pending_signature', 'pending_identity_review'].includes(data.status)) {
        if ((await fetch(`${url}/cancel`, { method: 'PUT', headers })).ok) cleaned += 1;
      }
    } catch (error) {
      console.warn('[e2e] sandbox cleanup failed for one document', { name: errorName(error) });
    }
  }
  return cleaned;
};
