import { type AssinafyClient } from '@assinafy/sdk';

import { AppFailure } from 'src/utils/app-failure.util';
import { toAppError } from 'src/utils/to-app-error.util';

export const readUpload = async (client: AssinafyClient, documentId: string) => {
  try {
    const details = await client.documents.details(documentId);
    if (details.id !== documentId) throw new AppFailure('INVALID_STATE', 'O documento carregado mudou.');
    return details;
  } catch (error) {
    throw toAppError(error, 'read');
  }
};
