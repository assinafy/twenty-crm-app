import { selectSendCredential } from 'src/assinafy-client/select-send-credential';
import { findAttachmentFile } from 'src/data/find-attachment-file';
import { findCrmRecord } from 'src/data/find-crm-record';
import { assertSendableUpload } from 'src/services/assert-sendable-upload.service';
import { estimateSignatureRequest } from 'src/services/estimate-signature-request.service';
import { fetchAttachmentPdf } from 'src/services/fetch-attachment-pdf.service';
import { findSignatureTemplate } from 'src/services/find-signature-template.service';
import { quoteEnvelope } from 'src/services/quote-envelope.service';
import { readUpload } from 'src/services/read-upload.service';
import { rememberPendingUpload } from 'src/services/remember-pending-upload.service';
import { type CrmRecord } from 'src/types/crm-record';
import { type HandlerContext } from 'src/types/handler-context';
import { type PreparedSignatureRequest } from 'src/types/prepared-signature-request';
import { type ResolvedCredential } from 'src/types/resolved-credential';
import { type SignatureRequestInput } from 'src/types/signature-request-input';
import { AppFailure } from 'src/utils/app-failure.util';
import { assertReusableUpload } from 'src/utils/assert-reusable-upload.util';
import { toAppError } from 'src/utils/to-app-error.util';
import { isAssinafyId } from 'src/utils/is-assinafy-id.util';

type AttachmentPdf = Awaited<ReturnType<typeof fetchAttachmentPdf>>;

const readAttachmentPdf = async (
  ctx: Pick<HandlerContext, 'userCore'>,
  record: CrmRecord,
  attachmentId: string,
) => {
  const file = await findAttachmentFile(ctx.userCore, record, attachmentId);
  if (file === null) {
    throw new AppFailure('NOT_FOUND', 'O anexo não está mais disponível neste registro.');
  }
  return { pdf: await fetchAttachmentPdf(file), name: file.name };
};

const uploadPdf = async (
  resolved: ResolvedCredential,
  pdf: AttachmentPdf,
  name: string,
  now: Date,
  userWorkspaceId: string | null,
  attachmentId?: string,
): Promise<string> => {
  let documentId: string;
  try {
    documentId = (await resolved.client.documents.upload(pdf, { name })).id;
    if (!isAssinafyId(documentId)) throw new TypeError('Missing upload ID');
  } catch (error) {
    throw toAppError(error, 'mutation');
  }

  await rememberPendingUpload({ documentId, accountId: resolved.accountId, userWorkspaceId, ...(attachmentId ? { attachmentId } : {}) }, now);
  return documentId;
};

const toPrepared = (
  resolved: ResolvedCredential,
  assinafyDocumentId: string | null,
  estimate: PreparedSignatureRequest['estimate'],
): PreparedSignatureRequest => ({
  accountId: resolved.accountId,
  accountName: resolved.accountName,
  assinafyDocumentId,
  estimate,
});

// Estimates the request; a PDF is uploaded first (once: a later prepare passes the upload back). Writes nothing to
// Twenty. `credential` is given by callers without a person (workflow), which cannot use the member's credential.
export const prepareSignatureRequest = async (
  ctx: HandlerContext,
  input: SignatureRequestInput,
  credential?: ResolvedCredential,
): Promise<PreparedSignatureRequest> => {
  const record = await findCrmRecord(ctx.userCore, input.recordId);
  if (record === null) {
    throw new AppFailure('NOT_FOUND', 'O registro não está mais disponível.');
  }

  const { source } = input;
  if (source.type === 'TEMPLATE') {
    const resolved = credential ?? (await selectSendCredential(ctx));
    await findSignatureTemplate(resolved.client, source, input.signers);
    return toPrepared(resolved, null, await estimateSignatureRequest(resolved, input, null));
  }

  if (source.additionalAttachmentIds) {
    const resolved = credential ?? (await selectSendCredential(ctx));
    const ids: string[] = [];
    for (const attachmentId of [source.attachmentId, ...source.additionalAttachmentIds]) {
      const { pdf, name } = await readAttachmentPdf(ctx, record, attachmentId);
      ids.push(await uploadPdf(resolved, pdf, name, ctx.now(), ctx.userWorkspaceId, attachmentId));
    }
    // Envelope estimates require metadata_ready even for virtual assignments.
    const until = Date.now() + 30_000;
    for (const id of ids) {
      for (;;) {
        const details = await readUpload(resolved.client, id);
        assertReusableUpload(details, resolved.accountId);
        if (details.status === 'metadata_ready') break;
        if (Date.now() >= until) throw new AppFailure('PROVIDER_UNAVAILABLE', 'A Assinafy ainda está processando os arquivos.');
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    const { estimate } = await quoteEnvelope(resolved, input, ids);
    return { ...toPrepared(resolved, ids[0] ?? null, estimate), additionalDocumentIds: ids.slice(1) };
  }

  if (input.assinafyDocumentId !== null) {
    const documentId = input.assinafyDocumentId;
    const resolved = credential ?? (await selectSendCredential(ctx));
    // A member reuses only an upload they prepared here and the purge cannot delete before the send.
    if (!credential) {
      await assertSendableUpload(documentId, resolved.accountId, ctx.userWorkspaceId, ctx.now());
    }
    const details = await readUpload(resolved.client, documentId);
    assertReusableUpload(details, resolved.accountId);
    return toPrepared(resolved, documentId, await estimateSignatureRequest(resolved, input, documentId));
  }

  // Reading the Twenty file needs no Assinafy credential, so a bad attachment fails before any Assinafy call.
  const { pdf } = await readAttachmentPdf(ctx, record, source.attachmentId);
  const resolved = credential ?? (await selectSendCredential(ctx));
  // A workflow upload belongs to no member, so the discard route never accepts it.
  const documentId = await uploadPdf(resolved, pdf, input.name, ctx.now(), credential ? null : ctx.userWorkspaceId);
  try {
    return toPrepared(resolved, documentId, await estimateSignatureRequest(resolved, input, documentId));
  } catch (error) {
    // The front end reuses the upload on its next attempt instead of uploading the PDF again.
    const failure = toAppError(error, 'read');
    throw new AppFailure(failure.code, failure.message, {
      ...failure.details,
      assinafyDocumentId: documentId,
      accountId: resolved.accountId,
    });
  }
};
