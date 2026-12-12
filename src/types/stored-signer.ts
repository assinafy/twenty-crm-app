import { type IDENTITY_VERIFICATION_STATUSES } from 'src/constants/signer-methods';
import { type NotificationMethod } from 'src/types/notification-method';
import { type VerificationMethod } from 'src/types/verification-method';

// Signer progress persisted in assinafyDocument.signers. Never holds signing URLs or government ids.
export type StoredSigner = {
  id: string;
  name: string;
  embedded?: boolean;
  email: string | null;
  phone: string | null;
  verificationMethod: VerificationMethod | null;
  // Only biometric signers carry this status; evidence and identity numbers remain in Assinafy.
  identityVerificationStatus?: (typeof IDENTITY_VERIFICATION_STATUSES)[number] | null;
  notificationMethod: NotificationMethod | null;
  step: number | null;
  notified: boolean | null;
  completed: boolean | null;
  deliveryFailed: boolean;
  deliveryStatus?: 'delivered' | 'opened';
  // The signer who declined the document (Assinafy declined_by).
  declined: boolean;
};
