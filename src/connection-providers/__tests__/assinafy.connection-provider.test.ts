import { describe, expect, it } from 'vitest';

import personal from 'src/connection-providers/assinafy-personal.connection-provider';
import shared from 'src/connection-providers/assinafy.connection-provider';

describe('Assinafy connection scopes', () => {
  it('preserves the shared provider and offers personal OAuth with the same security and lifecycle settings', () => {
    expect(shared.success).toBe(true);
    expect(personal.success).toBe(true);
    expect(shared.config).toMatchObject({ name: 'assinafy', scope: 'WORKSPACE' });
    expect(personal.config).toEqual({
      ...shared.config,
      name: 'assinafy-personal',
      displayName: 'Assinafy pessoal',
      universalIdentifier: expect.any(String),
      scope: 'USER',
    });
    expect(personal.config.universalIdentifier).not.toBe(shared.config.universalIdentifier);
  });
});
