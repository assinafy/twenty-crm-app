import { readFileSync } from 'node:fs';

import { ApiError } from '@assinafy/sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildContext } from 'src/__tests__/fixtures/build-context';
import { buildDocumentRecord } from 'src/__tests__/fixtures/build-document-record';
import { buildStoredSigner } from 'src/__tests__/fixtures/build-stored-signer';
import { MEMBER_EXECUTION_CONTEXT } from 'src/__tests__/fixtures/member-execution-context';
import { readApiKeyCredential } from 'src/assinafy-client/read-api-key-credential';
import { resolveCredentialAccount } from 'src/assinafy-client/resolve-credential-account';
import { requireAssinafyDocument } from 'src/data/require-assinafy-document';
import embed from 'src/logic-functions/embed-session.logic-function';
import { apiKeyCredential, buildResolved, DOCUMENT_RECORD_ID } from 'src/logic-functions/handlers/__tests__/document-handler-fixtures';
import { buildHandlerContext } from 'src/logic-functions/utils/build-handler-context.util';

const query = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
vi.mock('twenty-client-sdk/metadata', () => ({ MetadataApiClient: class { query = query; } }));
vi.mock('src/logic-functions/utils/build-handler-context.util', () => ({ buildHandlerContext: vi.fn<typeof buildHandlerContext>() }));
vi.mock('src/data/require-assinafy-document', () => ({ requireAssinafyDocument: vi.fn<typeof requireAssinafyDocument>() }));
vi.mock('src/assinafy-client/read-api-key-credential', () => ({ readApiKeyCredential: vi.fn<typeof readApiKeyCredential>() }));
vi.mock('src/assinafy-client/resolve-credential-account', () => ({ resolveCredentialAccount: vi.fn<typeof resolveCredentialAccount>() }));

const route = embed.config.handler as (event: unknown, context: unknown) => Promise<unknown>;
const run = () => route({ body: { documentRecordId: DOCUMENT_RECORD_ID } }, MEMBER_EXECUTION_CONTEXT);
const member = { email: 'ANA@example.invalid', isEmailVerified: true, currentUserWorkspace: { id: 'member-1' } };
const createSession = vi.fn<() => Promise<unknown>>();
const details = vi.fn<() => Promise<unknown>>();
const listOrigins = vi.fn<() => Promise<unknown>>();
const signer = buildStoredSigner({ embedded: true });
const session = { url: 'https://app.assinafy.com.br/embed/fixture', expires_at: '2026-09-25T12:05:00Z' };

beforeEach(() => {
  vi.stubEnv('TWENTY_API_URL', 'https://crm.example.invalid/');
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation(async () =>
    new Response(readFileSync('signing/assinafy-sign.html', 'utf8'), { headers: { 'content-type': 'text/html; charset=utf-8' } })));
  vi.mocked(buildHandlerContext).mockReturnValue(buildContext());
  vi.mocked(requireAssinafyDocument).mockResolvedValue(buildDocumentRecord({ signers: [signer] }));
  vi.mocked(readApiKeyCredential).mockReturnValue(apiKeyCredential);
  vi.mocked(resolveCredentialAccount).mockResolvedValue(buildResolved({ embed: { createSession, listOrigins }, documents: { details } }));
  query.mockResolvedValue({ currentUser: member });
  listOrigins.mockResolvedValue([{ origin: 'https://crm.example.invalid' }]);
  details.mockResolvedValue({
    account_id: 'acc-1', id: 'doc-1', status: 'pending_signature',
    assignment: { id: 'asg-1', signers: [signer], signing_urls: [{ signer_id: signer.id, embedded: true, url: null }] },
  });
  createSession.mockResolvedValue(session);
});

describe('embedded signing', () => {
  it.each([{ status: 'CERTIFICATED' as const }, { assinafyAssignmentId: null }, { signers: [] },
    { signers: [{ ...signer, completed: true }] }, { signers: [{ ...signer, embedded: false }] }])(
    'checks pending membership before resolving credentials (%j)', async (patch) => {
      vi.mocked(requireAssinafyDocument).mockResolvedValue(buildDocumentRecord({ signers: [signer], ...patch }));
      await expect(run()).resolves.toMatchObject({ ok: false, error: { code: 'EMBED_UNAVAILABLE' } });
      expect(readApiKeyCredential).not.toHaveBeenCalled();
    },
  );

  it('refuses caller-supplied identity and stale session URLs', async () => {
    await expect(route({ body: { documentRecordId: DOCUMENT_RECORD_ID, signerId: signer.id } }, MEMBER_EXECUTION_CONTEXT))
      .resolves.toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(query).not.toHaveBeenCalled();
    createSession.mockResolvedValue({ ...session, expires_at: '2020-01-01T00:00:00Z' });
    await expect(run()).resolves.toMatchObject({ ok: false, error: { code: 'EMBED_UNAVAILABLE' } });
  });

  it('refuses to create a session when the server returns the CRM instead of the signing page', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('<html></html>', { headers: { 'content-type': 'text/html' } }));
    await expect(run()).resolves.toMatchObject({ ok: false, error: { code: 'EMBED_UNAVAILABLE' } });
    expect(createSession).not.toHaveBeenCalled();
  });

  it('requires an HTML response even when the version marker is present', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(readFileSync('signing/assinafy-sign.html', 'utf8'), {
      headers: { 'content-type': 'text/html-example' },
    }));
    await expect(run()).resolves.toMatchObject({ ok: false, error: { code: 'EMBED_UNAVAILABLE' } });
    expect(createSession).not.toHaveBeenCalled();
  });

  it('mints one session for the matching verified member on the registered origin', async () => {
    expect(embed.config.httpRouteTriggerSettings?.isAuthRequired).toBe(true);
    await expect(run()).resolves.toEqual({ ok: true, url: 'https://crm.example.invalid/assinafy-sign.html#fixture', expiresAt: session.expires_at });
    expect(createSession).toHaveBeenCalledExactlyOnceWith('doc-1', 'asg-1', signer.id);
  });

  it.each([{ isEmailVerified: false }, { email: 'other@example.invalid' }, { currentUserWorkspace: null }])(
    'refuses a mismatched user before any provider call (%j)', async (patch) => {
      query.mockResolvedValue({ currentUser: { ...member, ...patch } });
      await expect(run()).resolves.toMatchObject({ ok: false, error: { code: 'EMBED_UNAVAILABLE' } });
      expect(readApiKeyCredential).not.toHaveBeenCalled();
    },
  );

  it('refuses an unregistered origin, missing key, different workspace and changed assignment', async () => {
    vi.mocked(readApiKeyCredential).mockReturnValueOnce(null);
    vi.mocked(resolveCredentialAccount).mockResolvedValueOnce(buildResolved({}, 'other'));
    listOrigins.mockResolvedValueOnce([]);
    details.mockResolvedValueOnce({ status: 'certificated' });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(run()).resolves.toMatchObject({ ok: false, error: { code: 'EMBED_UNAVAILABLE' } });
    }
    expect(createSession).not.toHaveBeenCalled();
  });

  it('logs the code of a provider failure, and nothing for its own refusals', async () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue(undefined);
    listOrigins.mockResolvedValueOnce([]);
    await run();
    expect(warn).not.toHaveBeenCalled();
    createSession.mockRejectedValue(ApiError.fromResponse(429, { status: 429, message: 'ana@example.invalid' }));
    await expect(run()).resolves.toMatchObject({ ok: false, error: { code: 'EMBED_UNAVAILABLE' } });
    expect(warn).toHaveBeenCalledExactlyOnceWith('[assinafy] embed session failed', { code: 'RATE_LIMITED', name: 'ApiError' });
  });

  it('never sends a session URL from another origin to the browser', async () => {
    createSession.mockResolvedValue({ ...session, url: 'https://other.invalid/embed/fixture' });
    await expect(run()).resolves.toMatchObject({ ok: false, error: { code: 'EMBED_UNAVAILABLE' } });
  });
});
