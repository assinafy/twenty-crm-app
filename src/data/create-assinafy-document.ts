import { type CoreApiClient } from 'twenty-client-sdk/core';

import { ASSINAFY_DOCUMENT_SELECTION } from 'src/data/assinafy-document-selection';
import { assertCanUpdateAssinafyDocument } from 'src/data/assert-can-update-assinafy-document';
import { isUniqueViolation } from 'src/data/is-unique-violation';
import { toAssinafyDocumentInput } from 'src/data/to-assinafy-document-input';
import { toAssinafyDocumentRecord } from 'src/data/to-assinafy-document-record';
import { updateAssinafyDocument } from 'src/data/update-assinafy-document';
import { type AssinafyDocumentPatch } from 'src/types/assinafy-document-patch';
import { type AssinafyDocumentRecord } from 'src/types/assinafy-document-record';
import { type DocumentStatus } from 'src/types/document-status';
import { AppFailure } from 'src/utils/app-failure.util';
import { errorName } from 'src/utils/error-name.util';
import { toAppError } from 'src/utils/to-app-error.util';

// Members reserve the row with their own create permission; only the app can claim its protected fields.
// The unique requestId and a member check on the final row both precede every billable call.
export const createAssinafyDocument = async (
  core: CoreApiClient,
  data: AssinafyDocumentPatch & {
    name: string;
    status: DocumentStatus;
    requestId: string;
    personId?: string | null;
    companyId?: string | null;
    opportunityId?: string | null;
  },
  appCore: CoreApiClient = core,
): Promise<AssinafyDocumentRecord> => {
  const { createAssinafyDocument: node } = await core.mutation({
    createAssinafyDocument: {
      __args: { data: toAssinafyDocumentInput(core === appCore ? data : { name: data.name }) },
      ...ASSINAFY_DOCUMENT_SELECTION,
    },
  });

  if (!node) {
    throw new AppFailure('INTERNAL', 'O Twenty não retornou o documento criado.');
  }

  if (core === appCore) return toAssinafyDocumentRecord(node);

  try {
    const claimed = await updateAssinafyDocument(appCore, node.id, data);
    await assertCanUpdateAssinafyDocument(core, claimed);
    return claimed;
  } catch (error) {
    const duplicate = isUniqueViolation(error);
    const failure = toAppError(error, 'read');
    try {
      if (duplicate) {
        // The winning request owns a different row; this reservation has never reached Assinafy.
        await appCore.mutation({ deleteAssinafyDocument: { __args: { id: node.id }, id: true } });
      } else {
        // A lost claim response still cannot have sent anything: preserve that definite unsent outcome.
        await updateAssinafyDocument(appCore, node.id, { status: 'FAILED', lastError: failure.code });
      }
    } catch (cleanupError) {
      console.warn('[assinafy] recording an unsent reservation failed', { code: failure.code, name: errorName(cleanupError) });
    }
    if (duplicate) throw error;
    throw new AppFailure(failure.code, failure.message, { ...failure.details, documentRecordId: node.id });
  }
};
