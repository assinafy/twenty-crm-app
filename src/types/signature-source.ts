export type SignatureSource =
  | { type: 'PDF'; attachmentId: string; additionalAttachmentIds?: string[] }
  | { type: 'TEMPLATE'; templateId: string; editorFields: Array<{ fieldId: string; value: string }> };
