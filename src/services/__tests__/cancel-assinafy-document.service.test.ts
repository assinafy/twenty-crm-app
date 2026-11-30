import { ApiError, AssinafyClient, NetworkError, ValidationError } from '@assinafy/sdk';
import { describe, expect, it, vi } from 'vitest';

import { cancelAssinafyDocument } from 'src/services/cancel-assinafy-document.service';

const client = () =>
  new AssinafyClient({
    apiKey: 'test-api-key',
    baseUrl: 'https://api.example.invalid/v1',
    maxRetries: 0,
  });

describe('cancelAssinafyDocument', () => {
  it('puts the current cancellation endpoint once', async () => {
    const assinafy = client();
    const put = vi.spyOn(assinafy.getAxiosInstance(), 'put').mockResolvedValue({ status: 200, data: {} });

    await cancelAssinafyDocument(assinafy, 'doc-1');

    expect(put).toHaveBeenCalledExactlyOnceWith('/documents/doc-1/cancel');
  });

  it('rejects an invalid document id before HTTP', async () => {
    const assinafy = client();
    const put = vi.spyOn(assinafy.getAxiosInstance(), 'put');

    await expect(cancelAssinafyDocument(assinafy, '../doc')).rejects.toBeInstanceOf(ValidationError);
    expect(put).not.toHaveBeenCalled();
  });

  it('maps HTTP failures and keeps an insufficient-scope challenge', async () => {
    const assinafy = client();
    vi.spyOn(assinafy.getAxiosInstance(), 'put').mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 403,
        data: { status: 403, message: 'Forbidden', code: 'InsufficientScope' },
        headers: { get: (name: string) => (name === 'www-authenticate' ? 'Bearer error="insufficient_scope", scope="documents:write"' : undefined) },
      },
    });

    const failure = await cancelAssinafyDocument(assinafy, 'doc-1').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({
      statusCode: 403,
      code: 'InsufficientScope',
      challenge: { error: 'insufficient_scope', scope: 'documents:write' },
    });
  });

  it('maps a transport failure without retaining the Axios request', async () => {
    const assinafy = client();
    vi.spyOn(assinafy.getAxiosInstance(), 'put').mockRejectedValue({
      isAxiosError: true,
      config: { headers: { Authorization: 'Bearer secret' } },
    });

    const failure = await cancelAssinafyDocument(assinafy, 'doc-1').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(NetworkError);
    expect(failure).not.toHaveProperty('cause');
  });

  it('rejects a resolved non-success response as an API error', async () => {
    const assinafy = client();
    vi.spyOn(assinafy.getAxiosInstance(), 'put').mockResolvedValue({
      status: 409,
      data: { status: 409, message: 'Envelope open', code: 'EnvelopeOpen' },
    });

    await expect(cancelAssinafyDocument(assinafy, 'doc-1')).rejects.toMatchObject({
      statusCode: 409,
      code: 'EnvelopeOpen',
    });
  });
});
