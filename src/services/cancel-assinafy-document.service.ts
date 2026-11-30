import {
  ApiError,
  type AssinafyClient,
  NetworkError,
  parseWwwAuthenticate,
  ValidationError,
} from '@assinafy/sdk';

import { isAssinafyId } from 'src/utils/is-assinafy-id.util';

type HttpError = {
  isAxiosError?: unknown;
  response?: { status?: unknown; data?: unknown; headers?: unknown };
};

const readAuthenticateHeader = (headers: unknown): string | undefined => {
  if (typeof headers !== 'object' || headers === null) return undefined;
  const values = headers as Record<string, unknown> & { get?: (name: string) => unknown };
  const value = typeof values.get === 'function' ? values.get('www-authenticate') : values['www-authenticate'];
  return typeof value === 'string' ? value : undefined;
};

const toAssinafyError = (error: unknown): unknown => {
  if (typeof error !== 'object' || error === null) return error;
  const { isAxiosError, response } = error as HttpError;
  if (typeof response?.status === 'number') {
    const apiError = ApiError.fromResponse(response.status, response.data ?? null);
    const challenge = parseWwwAuthenticate(readAuthenticateHeader(response.headers));
    if (challenge) apiError.challenge = challenge;
    return apiError;
  }
  return isAxiosError === true ? new NetworkError('Failed to cancel document') : error;
};

// shortcut: use the raw current endpoint until @assinafy/sdk publishes documents.cancel().
export const cancelAssinafyDocument = async (client: AssinafyClient, documentId: string): Promise<void> => {
  if (!isAssinafyId(documentId)) throw new ValidationError('Document ID is invalid');

  try {
    const response = await client.getAxiosInstance().put(`/documents/${documentId}/cancel`);
    if (response.status < 200 || response.status >= 300) {
      throw ApiError.fromResponse(response.status, response.data ?? null);
    }
  } catch (error) {
    throw toAssinafyError(error);
  }
};
