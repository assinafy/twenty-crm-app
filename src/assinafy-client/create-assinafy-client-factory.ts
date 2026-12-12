import { AssinafyClient } from '@assinafy/sdk';

import { type CreateAssinafyClient } from 'src/types/create-assinafy-client';

export const createAssinafyClientFactory =
  (baseUrl: string): CreateAssinafyClient =>
  (credential, options = {}) =>
    new AssinafyClient({
      ...(credential.kind === 'apiKey' ? { apiKey: credential.apiKey } : { token: credential.accessToken }),
      accountId: options.accountId,
      baseUrl,
      // BILLABLE_CALL_BUDGET_MS (src/constants/limits.ts) is based on this default; change both together.
      timeout: options.timeoutMs ?? 30_000,
      maxRetries: options.maxRetries ?? 2,
    });
