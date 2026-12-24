export const ASSINAFY_CONNECTION_PROVIDER_NAME = 'assinafy';
export const ASSINAFY_PERSONAL_CONNECTION_PROVIDER_NAME = 'assinafy-personal';
export const ASSINAFY_CONNECTION_PROVIDER_NAMES: readonly string[] = [
  ASSINAFY_CONNECTION_PROVIDER_NAME,
  ASSINAFY_PERSONAL_CONNECTION_PROVIDER_NAME,
];

export const ASSINAFY_API_BASE_URL = 'https://api.assinafy.com.br/v1';

export const ASSINAFY_AUTHORIZATION_ENDPOINT =
  'https://auth.assinafy.com.br/oauth/authorize';

export const ASSINAFY_TOKEN_ENDPOINT = 'https://api.assinafy.com.br/v1/oauth/token';

// Creating a document from a template needs templates:write in production; webhooks:write lets a shared connection
// register the app's webhook endpoint; offline_access issues the refresh token.
export const ASSINAFY_OAUTH_SCOPES = [
  'documents:read',
  'documents:write',
  'templates:read',
  'templates:write',
  'account:read',
  'webhooks:write',
  'offline_access',
];

export const ASSINAFY_CLIENT_ID_VARIABLE = 'ASSINAFY_CLIENT_ID';
export const ASSINAFY_CLIENT_SECRET_VARIABLE = 'ASSINAFY_CLIENT_SECRET';
export const ASSINAFY_API_KEY_VARIABLE = 'ASSINAFY_API_KEY';
export const ASSINAFY_ACCOUNT_ID_VARIABLE = 'ASSINAFY_ACCOUNT_ID';
export const ASSINAFY_WEBHOOK_EMAIL_VARIABLE = 'ASSINAFY_WEBHOOK_EMAIL';

// The route Assinafy delivers webhook events to, under the workspace's functions URL.
export const WEBHOOK_ROUTE_PATH = '/assinafy/webhook';
export const WEBHOOK_ENDPOINT_NAME = 'Twenty';
export const CONTRACT_WEBHOOK_EVENTS = [
  'document_contract_updated',
  'document_contract_renewal_notice',
  'document_contract_expiring',
  'document_contract_expired',
  'document_contract_renewed',
  'document_contract_terminated',
  'document_contract_amended',
  'document_contract_amendment_updated',
];
// Deliveries re-read the document's signature state or contract terms from Assinafy.
export const WEBHOOK_EVENTS = [
  'signer_signed_document',
  'signer_rejected_document',
  'signer_replaced',
  'user_rejected_document',
  'document_ready',
  'document_processing_failed',
  'document_expired',
  'signature_requested',
  'signature_request_delivery_failed',
  'signature_request_delivered',
  'signature_request_opened',
  'signer_identity_verified',
  'signer_identity_verification_failed',
  'signer_identity_review_required',
  'signer_identity_review_approved',
  'signer_identity_review_rejected',
  ...CONTRACT_WEBHOOK_EVENTS,
];
// Standard Webhooks headers Twenty forwards to the webhook route.
export const WEBHOOK_SIGNATURE_HEADERS = ['webhook-id', 'webhook-timestamp', 'webhook-signature'];
