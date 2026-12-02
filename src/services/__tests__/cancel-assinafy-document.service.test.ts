import { AssinafyClient } from '@assinafy/sdk';
import { describe, expect, it, vi } from 'vitest';

import { cancelAssinafyDocument } from 'src/services/cancel-assinafy-document.service';

const client = () =>
  new AssinafyClient({
    apiKey: 'test-api-key',
    baseUrl: 'https://api.example.invalid/v1',
    maxRetries: 0,
  });

describe('cancelAssinafyDocument', () => {
  it('cancels the document through the SDK once', async () => {
    const assinafy = client();
    const cancel = vi.spyOn(assinafy.documents, 'cancel').mockResolvedValue({} as never);

    await cancelAssinafyDocument(assinafy, 'doc-1');

    expect(cancel).toHaveBeenCalledExactlyOnceWith('doc-1');
  });
});
