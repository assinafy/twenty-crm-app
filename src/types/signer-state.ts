// A signer's progress as the document panel and the AI status summary show it.
export type SignerState =
  | 'SIGNED'
  | 'DECLINED'
  | 'DELIVERY_FAILED'
  | 'DELIVERED'
  | 'OPENED'
  | 'NOT_SIGNED'
  | 'INVITED'
  | 'WAITING'
  | 'NOT_INVITED'
  | 'IDENTITY_IN_REVIEW';
