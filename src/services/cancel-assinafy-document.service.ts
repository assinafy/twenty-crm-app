import { type AssinafyClient } from '@assinafy/sdk';

export const cancelAssinafyDocument = async (client: AssinafyClient, documentId: string): Promise<void> => {
  await client.documents.cancel(documentId);
};
