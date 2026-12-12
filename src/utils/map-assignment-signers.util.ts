import { type IAssignment, type INotificationHistoryEntry } from '@assinafy/sdk';

import { IDENTITY_VERIFICATION_STATUSES, NOTIFICATION_METHODS, VERIFICATION_METHODS } from 'src/constants/signer-methods';
import { type StoredSigner } from 'src/types/stored-signer';

const pick = <T extends string>(allowed: readonly T[], value: unknown): T | null =>
  allowed.find((candidate) => candidate === value) ?? null;

// A delayed bounce belongs to its original send, not to a newer invitation already delivered.
const timeOf = (entry: INotificationHistoryEntry): number => Date.parse(entry.sent_at ?? entry.failed_at ?? '') || 0;

// The newest entry is chosen by timestamp (ties: the later one), whatever order Assinafy lists the history in.
const latestDelivery = (history: INotificationHistoryEntry[] | null | undefined): string | undefined => {
  let latest: INotificationHistoryEntry | undefined;
  for (const entry of Array.isArray(history) ? history : []) {
    if (!entry) continue;
    if (!latest || timeOf(entry) >= timeOf(latest)) {
      latest = entry;
    }
  }
  return latest?.status;
};

// Never copies signing URLs. `declinedBySignerId` undefined means Assinafy did not say who declined.
export const mapAssignmentSigners = (
  assignment: IAssignment | null | undefined,
  previous: StoredSigner[] | null,
  declinedBySignerId?: string | null,
): StoredSigner[] => {
  if (!assignment) {
    return previous ?? [];
  }
  if (!Array.isArray(assignment.signers)) return previous ?? [];
  const urls = Array.isArray(assignment.signing_urls) ? assignment.signing_urls : [];
  const embedded = new Set(urls.filter((item) => item?.embedded === true).map((item) => item.signer_id));
  return assignment.signers.filter((signer) => typeof signer?.id === 'string').map((signer) => {
    const stored = previous?.find((candidate) => candidate.id === signer.id);
    const delivery = latestDelivery(signer.notification_history);
    const notificationMethod = pick(NOTIFICATION_METHODS, signer.notification_methods?.[0]);
    return {
      id: signer.id,
      ...(embedded.has(signer.id) || stored?.embedded ? { embedded: true } : {}),
      name: signer.full_name,
      email: signer.email ?? null,
      // Account signers can carry a number from earlier sends; only a WhatsApp invitation uses it.
      phone: notificationMethod === 'Whatsapp' ? (signer.whatsapp_phone_number ?? null) : null,
      verificationMethod: pick(VERIFICATION_METHODS, signer.verification_method),
      ...(signer.verification_method === 'IdDocumentFaceMatchBasic'
        ? { identityVerificationStatus: pick(IDENTITY_VERIFICATION_STATUSES, signer.identity_verification_status) }
        : {}),
      notificationMethod,
      step: signer.step ?? null,
      notified: signer.notified ?? null,
      // Assinafy reports completion only to the document owner; keep what was known when it is absent.
      completed: signer.completed ?? stored?.completed ?? null,
      deliveryFailed: delivery === 'failed',
      ...(delivery === 'delivered' || delivery === 'opened' ? { deliveryStatus: delivery } : {}),
      declined: declinedBySignerId === undefined ? (stored?.declined ?? false) : signer.id === declinedBySignerId,
    };
  });
};
