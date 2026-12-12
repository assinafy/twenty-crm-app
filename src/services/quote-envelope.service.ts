import { type ICreateEnvelopePayload } from '@assinafy/sdk';

import { upsertSigners } from 'src/services/upsert-signers.service';
import { type ResolvedCredential } from 'src/types/resolved-credential';
import { type SignatureRequestInput } from 'src/types/signature-request-input';
import { buildAssignmentSigners } from 'src/utils/build-assignment-signers.util';
import { normalizeCostEstimate } from 'src/utils/normalize-cost-estimate.util';
import { toAppError } from 'src/utils/to-app-error.util';

// The estimate requires real signer IDs. Only the confirmed send may update an existing profile.
export const quoteEnvelope = async (
  { client }: ResolvedCredential,
  input: SignatureRequestInput,
  documentIds: string[],
) => {
  const updates: Array<() => Promise<unknown>> = [];
  const profiles = await upsertSigners(client, input.signers, updates);
  const signers = buildAssignmentSigners(profiles, false).map(({ step: _step, ...signer }) => signer);
  const signerIds = signers.map(({ id }) => id);
  const payload: ICreateEnvelopePayload = {
    name: input.name,
    message: input.message,
    signers,
    documents: documentIds.map((id) => ({
      id, method: 'virtual', signer_ids: signerIds, expires_at: input.expiresAt,
    })),
  };
  try {
    return { payload, updates, estimate: normalizeCostEstimate(await client.envelopes.estimateCost(payload)) };
  } catch (error) {
    throw toAppError(error, 'read');
  }
};
