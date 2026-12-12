import { type SignerInput } from 'src/types/signer-input';
import { buildEstimateSigners } from 'src/utils/build-estimate-signers.util';

export const buildAssignmentSigners = (
  signers: Array<{ input: SignerInput; assinafySignerId: string }>,
  sequential: boolean,
) => {
  const channels = buildEstimateSigners(signers.map(({ input }) => input), sequential);
  return channels.map(({ role_id: _role, ...channel }, index) => {
    const signer = signers[index];
    if (!signer) throw new TypeError('Missing signer');
    return { id: signer.assinafySignerId, ...channel, ...(signer.input.embedded ? { embedded: true } : {}) };
  });
};
