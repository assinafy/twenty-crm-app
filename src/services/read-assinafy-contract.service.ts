import { ApiError, type AssinafyClient } from '@assinafy/sdk';

import { type ContractSummary } from 'src/types/contract-summary';
import { toContractSummary } from 'src/utils/to-contract-summary.util';

export const readAssinafyContract = async (client: AssinafyClient, documentId: string): Promise<ContractSummary | null> => {
  try {
    return toContractSummary(await client.contracts.get(documentId), documentId);
  } catch (error) {
    // A 404 without this code means the credential cannot see the document, which says nothing about its terms.
    if (error instanceof ApiError && error.statusCode === 404 && error.code === 'NoContractTerms') return null;
    throw error;
  }
};
