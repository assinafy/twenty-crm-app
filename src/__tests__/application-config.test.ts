import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS as crm } from 'twenty-sdk/define';
import { describe, expect, it } from 'vitest';

import applicationConfig from 'src/application-config';
import { ASSINAFY_DOCUMENT_OBJECT_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';
import role from 'src/default-role';

describe('application manifest', () => {
  it('is valid', () => {
    expect(applicationConfig.errors).toEqual([]);
    expect(applicationConfig.success).toBe(true);
  });

  it('limits record writes to Assinafy documents and denies permanent deletion', () => {
    expect(role.errors).toEqual([]);
    const permissions = role.config.recordsPermissions;
    expect(permissions).toMatchObject({
      canReadAllRecords: false,
      canCreateAllRecords: false,
      canUpdateAllRecords: false,
      canSoftDeleteAllRecords: false,
      canDestroyAllRecords: false,
    });
    const objects = permissions?.objects ?? [];
    expect(objects).toHaveLength(5);
    for (const { universalIdentifier } of [crm.person, crm.company, crm.opportunity, crm.attachment]) {
      expect(objects.find((rule) => rule.objectUniversalIdentifier === universalIdentifier)).toMatchObject({
        canReadAllRecords: true,
        canCreateAllRecords: false,
        canUpdateAllRecords: false,
        canSoftDeleteAllRecords: false,
        canDestroyAllRecords: false,
      });
    }
    expect(objects.find((rule) => rule.objectUniversalIdentifier === ASSINAFY_DOCUMENT_OBJECT_UNIVERSAL_IDENTIFIER)).toMatchObject({
      canReadAllRecords: true,
      canCreateAllRecords: true,
      canUpdateAllRecords: true,
      canSoftDeleteAllRecords: true,
      canDestroyAllRecords: false,
    });
  });

  // The build does not check local asset paths, so a missing file would reach the marketplace listing.
  it('references only asset files that exist', () => {
    const { logo, galleryImages = [] } = applicationConfig.config;
    const assetPaths = [logo, ...galleryImages];

    expect(assetPaths.length).toBeGreaterThan(0);
    expect(assetPaths.filter((assetPath) => !existsSync(join(process.cwd(), String(assetPath))))).toEqual([]);
  });
});
