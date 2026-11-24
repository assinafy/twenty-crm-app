import { defineConnectionProvider } from 'twenty-sdk/define';

import sharedProvider from 'src/connection-providers/assinafy.connection-provider';
import { ASSINAFY_PERSONAL_CONNECTION_PROVIDER_NAME } from 'src/constants/assinafy';
import { PERSONAL_CONNECTION_PROVIDER_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

export default defineConnectionProvider({
  ...sharedProvider.config,
  universalIdentifier: PERSONAL_CONNECTION_PROVIDER_UNIVERSAL_IDENTIFIER,
  name: ASSINAFY_PERSONAL_CONNECTION_PROVIDER_NAME,
  displayName: 'Assinafy pessoal',
  scope: 'USER',
});
