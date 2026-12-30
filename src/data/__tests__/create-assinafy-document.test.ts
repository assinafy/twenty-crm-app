import { describe, expect, it } from 'vitest';

import { fakeCore } from 'src/data/__tests__/fake-core';
import { ASSINAFY_DOCUMENT_SELECTION } from 'src/data/assinafy-document-selection';
import { createAssinafyDocument } from 'src/data/create-assinafy-document';
import { AppFailure } from 'src/utils/app-failure.util';

const data = {
  name: 'Contract',
  status: 'SENDING' as const,
  requestId: 'request-1',
  assinafyAccountId: 'account-1',
  personId: 'person-1',
};

describe('createAssinafyDocument', () => {
  it('creates the record with the full selection and maps it', async () => {
    const { core, mutation } = fakeCore({
      createAssinafyDocument: { id: 'record-1', ...data, updatedAt: '2026-01-02T00:00:00.000Z' },
    });

    const record = await createAssinafyDocument(core, data, core);

    expect(mutation).toHaveBeenCalledWith({
      createAssinafyDocument: { __args: { data }, ...ASSINAFY_DOCUMENT_SELECTION },
    });
    expect(record).toMatchObject({ id: 'record-1', status: 'SENDING', requestId: 'request-1', personId: 'person-1' });
  });

  it('fails when Twenty returns no record', async () => {
    const { core } = fakeCore({ createAssinafyDocument: null });

    await expect(createAssinafyDocument(core, data, core)).rejects.toMatchObject(
      new AppFailure('INTERNAL', 'O Twenty não retornou o documento criado.'),
    );
  });

  it('lets a duplicate requestId error reach the caller', async () => {
    const { core, mutation } = fakeCore(null);
    const duplicate = new Error('A duplicate entry was detected: unique constraint x was violated');
    mutation.mockRejectedValue(duplicate);

    await expect(createAssinafyDocument(core, data, core)).rejects.toBe(duplicate);
  });

  it('creates only editable fields as the member, claims as the app, then checks access to the final record', async () => {
    const member = fakeCore({ createAssinafyDocument: { id: 'record-1', name: data.name } });
    member.mutation.mockResolvedValueOnce({ createAssinafyDocument: { id: 'record-1', name: data.name } })
      .mockResolvedValue({ updateAssinafyDocument: { id: 'record-1', ...data } });
    const app = fakeCore({ updateAssinafyDocument: { id: 'record-1', ...data } });

    await expect(createAssinafyDocument(member.core, data, app.core)).resolves.toMatchObject({ status: 'SENDING' });

    expect(member.mutation.mock.calls[0]?.[0]).toEqual({
      createAssinafyDocument: { __args: { data: { name: data.name } }, ...ASSINAFY_DOCUMENT_SELECTION },
    });
    expect(app.mutation).toHaveBeenCalledExactlyOnceWith({
      updateAssinafyDocument: { __args: { id: 'record-1', data }, ...ASSINAFY_DOCUMENT_SELECTION },
    });
    expect(member.mutation.mock.calls[1]?.[0]).toEqual({
      updateAssinafyDocument: { __args: { id: 'record-1', data: { name: data.name } }, ...ASSINAFY_DOCUMENT_SELECTION },
    });
    expect(member.mutation.mock.invocationCallOrder[0]).toBeLessThan(app.mutation.mock.invocationCallOrder[0]!);
    expect(app.mutation.mock.invocationCallOrder[0]).toBeLessThan(member.mutation.mock.invocationCallOrder[1]!);
  });

  it('does not use application privileges if the member cannot create a reservation', async () => {
    const member = fakeCore(null);
    const app = fakeCore(null);
    const denied = new Error('Creation denied');
    member.mutation.mockRejectedValue(denied);
    await expect(createAssinafyDocument(member.core, data, app.core)).rejects.toBe(denied);
    expect(app.mutation).not.toHaveBeenCalled();
  });

  it.each([false, true])('removes only its unused reservation on a duplicate claim (cleanup fails: %s)', async (cleanupFails) => {
    const member = fakeCore({ createAssinafyDocument: { id: 'unused-reservation', name: data.name } });
    const app = fakeCore(null);
    const duplicate = new Error('duplicate key value violates unique constraint');
    app.mutation.mockRejectedValueOnce(duplicate);
    if (cleanupFails) app.mutation.mockRejectedValueOnce(new Error('Cleanup failed'));

    await expect(createAssinafyDocument(member.core, data, app.core)).rejects.toBe(duplicate);
    expect(app.mutation.mock.calls[1]?.[0]).toEqual({
      deleteAssinafyDocument: { __args: { id: 'unused-reservation' }, id: true },
    });
    expect(member.mutation).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('keeps an unconfirmed claim definitely unsent (failure recording fails: %s)', async (recordingFails) => {
    const member = fakeCore({ createAssinafyDocument: { id: 'record-1', name: data.name } });
    const app = fakeCore({ updateAssinafyDocument: { id: 'record-1', status: 'FAILED' } });
    app.mutation.mockRejectedValueOnce(new TypeError('Lost write response'));
    if (recordingFails) app.mutation.mockRejectedValueOnce(new Error('Recording failed'));

    await expect(createAssinafyDocument(member.core, data, app.core)).rejects.toMatchObject({
      code: 'INTERNAL', details: { documentRecordId: 'record-1' },
    });
    expect(app.mutation.mock.calls[1]?.[0]).toEqual({
      updateAssinafyDocument: {
        __args: { id: 'record-1', data: { status: 'FAILED', lastError: 'INTERNAL' } },
        ...ASSINAFY_DOCUMENT_SELECTION,
      },
    });
    expect(member.mutation).toHaveBeenCalledTimes(1);
  });

  it('refuses a claimed record excluded by the member permission rules', async () => {
    const member = fakeCore(null);
    member.mutation.mockResolvedValueOnce({ createAssinafyDocument: { id: 'record-1', name: data.name } })
      .mockRejectedValueOnce(Object.assign(new Error('Denied'), {
        errors: [{ message: 'Denied', extensions: { code: 'FORBIDDEN' } }],
      }));
    const app = fakeCore({ updateAssinafyDocument: { id: 'record-1', ...data } });

    await expect(createAssinafyDocument(member.core, data, app.core)).rejects.toMatchObject({
      code: 'FORBIDDEN', details: { reason: 'member_permission', documentRecordId: 'record-1' },
    });
    expect(app.mutation.mock.calls[1]?.[0]).toEqual({
      updateAssinafyDocument: {
        __args: { id: 'record-1', data: { status: 'FAILED', lastError: 'FORBIDDEN' } },
        ...ASSINAFY_DOCUMENT_SELECTION,
      },
    });
  });
});
