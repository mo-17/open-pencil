import {
  type PluginConnectorContractV1,
  type PluginManifestPayloadV2
} from '@open-pencil/plugin-contracts'

import {
  ALIYUN_DRIVE_STORAGE_ADAPTER_ID,
  ALIYUN_DRIVE_STORAGE_PLUGIN_ID,
  ALIYUN_DRIVE_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/aliyun-drive/config'
import {
  BAIDU_NETDISK_STORAGE_ADAPTER_ID,
  BAIDU_NETDISK_STORAGE_PLUGIN_ID,
  BAIDU_NETDISK_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/baidu-netdisk/config'
import {
  GOOGLE_DRIVE_STORAGE_ADAPTER_ID,
  GOOGLE_DRIVE_STORAGE_PLUGIN_ID,
  GOOGLE_DRIVE_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/google-drive/config'
import {
  ONEDRIVE_STORAGE_ADAPTER_ID,
  ONEDRIVE_STORAGE_PLUGIN_ID,
  ONEDRIVE_STORAGE_PROVIDER_ID
} from '@/app/integrations/storage/onedrive/config'

import {
  AIRTABLE_RECORDS_CONNECTOR_CONTRACT,
  AIRTABLE_RECORDS_PLUGIN_ID
} from '../connectors/airtable-records'
import { RESEND_EMAIL_CONNECTOR_CONTRACT, RESEND_EMAIL_PLUGIN_ID } from '../connectors/resend-email'
import { REVIEWED_EXTERNAL_SERVICE_CATALOG } from '../connectors/services'
import {
  STRIPE_BILLING_CONNECTOR_CONTRACT,
  STRIPE_BILLING_PLUGIN_ID
} from '../connectors/stripe-billing'
import {
  SUPABASE_BUSINESS_CONNECTOR_CONTRACT,
  SUPABASE_BUSINESS_PLUGIN_ID
} from '../connectors/supabase-business'
import {
  SUPABASE_SCHEMA_INSPECTOR_CONTRACT,
  SUPABASE_SCHEMA_INSPECTOR_PLUGIN_ID
} from '../connectors/supabase-schema-inspector'
import {
  APP_BACKEND_PROVIDER_MCP_COMMANDS,
  SUPABASE_BACKEND_PROVIDER_CONTRIBUTION,
  SUPABASE_BACKEND_PROVIDER_PLUGIN_ID
} from '../host/backend-provider'
import { REVIEWED_DEPLOYMENT_PLUGINS } from '../host/deployment/contract'
import {
  ALIYUN_DRIVE_STORAGE_CAPABILITIES,
  ALIYUN_DRIVE_STORAGE_CONFIG_VERSION,
  BAIDU_NETDISK_STORAGE_CAPABILITIES,
  BAIDU_NETDISK_STORAGE_CONFIG_VERSION,
  GOOGLE_DRIVE_STORAGE_CAPABILITIES,
  GOOGLE_DRIVE_STORAGE_CONFIG_VERSION,
  ONEDRIVE_STORAGE_CAPABILITIES,
  ONEDRIVE_STORAGE_CONFIG_VERSION
} from '../host/ids'
import {
  NESTJS_PRISMA_CRM_BACKEND_PROVIDER_CONTRIBUTION,
  NESTJS_PRISMA_CRM_BACKEND_PROVIDER_PLUGIN_ID
} from '../host/nestjs-prisma-crm/backend-provider'
import {
  NESTJS_BACKEND_PROVIDER_CONTRIBUTION,
  NESTJS_BACKEND_PROVIDER_PLUGIN_ID
} from '../host/nestjs/backend-provider'
import type { AppPluginCatalogEntry } from '../types'
import { type BundledPluginIdentity, bundledUtilityManifestV2 } from './manifest'

function bundledConnectorManifest(
  plugin: BundledPluginIdentity,
  connector: PluginConnectorContractV1
): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(plugin, { connectors: [connector] })
}

function googleDriveStorageManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: GOOGLE_DRIVE_STORAGE_PLUGIN_ID,
      name: 'Google Drive Storage',
      version: '1.0.0'
    },
    {
      storageProviders: [
        {
          providerId: GOOGLE_DRIVE_STORAGE_PROVIDER_ID,
          name: 'Google Drive',
          description: 'Store private OpenPencil documents in the connected Google Drive account.',
          adapterId: GOOGLE_DRIVE_STORAGE_ADAPTER_ID,
          configVersion: GOOGLE_DRIVE_STORAGE_CONFIG_VERSION,
          capabilities: GOOGLE_DRIVE_STORAGE_CAPABILITIES
        }
      ]
    }
  )
}

function oneDriveStorageManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: ONEDRIVE_STORAGE_PLUGIN_ID,
      name: 'OneDrive Storage',
      version: '1.0.0'
    },
    {
      storageProviders: [
        {
          providerId: ONEDRIVE_STORAGE_PROVIDER_ID,
          name: 'OneDrive',
          description: 'Store OpenPencil documents in the connected Microsoft OneDrive account.',
          adapterId: ONEDRIVE_STORAGE_ADAPTER_ID,
          configVersion: ONEDRIVE_STORAGE_CONFIG_VERSION,
          capabilities: ONEDRIVE_STORAGE_CAPABILITIES
        }
      ]
    }
  )
}

function aliyunDriveStorageManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: ALIYUN_DRIVE_STORAGE_PLUGIN_ID,
      name: 'Aliyun Drive Storage',
      version: '1.0.0'
    },
    {
      storageProviders: [
        {
          providerId: ALIYUN_DRIVE_STORAGE_PROVIDER_ID,
          name: 'Aliyun Drive',
          description: 'Store OpenPencil documents in the connected Aliyun Drive account.',
          adapterId: ALIYUN_DRIVE_STORAGE_ADAPTER_ID,
          configVersion: ALIYUN_DRIVE_STORAGE_CONFIG_VERSION,
          capabilities: ALIYUN_DRIVE_STORAGE_CAPABILITIES
        }
      ]
    }
  )
}

function baiduNetdiskStorageManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: BAIDU_NETDISK_STORAGE_PLUGIN_ID,
      name: 'Baidu Netdisk Storage',
      version: '1.0.0'
    },
    {
      storageProviders: [
        {
          providerId: BAIDU_NETDISK_STORAGE_PROVIDER_ID,
          name: 'Baidu Netdisk',
          description: 'Store OpenPencil documents in the connected Baidu Netdisk account.',
          adapterId: BAIDU_NETDISK_STORAGE_ADAPTER_ID,
          configVersion: BAIDU_NETDISK_STORAGE_CONFIG_VERSION,
          capabilities: BAIDU_NETDISK_STORAGE_CAPABILITIES
        }
      ]
    }
  )
}

function supabaseBackendProviderManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: SUPABASE_BACKEND_PROVIDER_PLUGIN_ID,
      name: 'Supabase Backend Provider',
      version: '1.0.0'
    },
    {
      commands: Object.values(APP_BACKEND_PROVIDER_MCP_COMMANDS),
      backendProviders: [SUPABASE_BACKEND_PROVIDER_CONTRIBUTION]
    }
  )
}

function nestjsBackendProviderManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: NESTJS_BACKEND_PROVIDER_PLUGIN_ID,
      name: 'NestJS Backend Provider',
      version: '1.0.0'
    },
    { backendProviders: [NESTJS_BACKEND_PROVIDER_CONTRIBUTION] }
  )
}

function nestjsPrismaCRMBackendProviderManifest(): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: NESTJS_PRISMA_CRM_BACKEND_PROVIDER_PLUGIN_ID,
      name: 'NestJS + Prisma 8 CRM (Experimental)',
      version: '1.0.0'
    },
    { backendProviders: [NESTJS_PRISMA_CRM_BACKEND_PROVIDER_CONTRIBUTION] }
  )
}

function deploymentPlanManifest(
  definition: (typeof REVIEWED_DEPLOYMENT_PLUGINS)[number]
): PluginManifestPayloadV2 {
  return bundledUtilityManifestV2(
    {
      id: definition.pluginId,
      name: definition.name,
      version: '1.0.0'
    },
    { commands: [definition.mcpSafePlan] }
  )
}

export function bundledServiceEntries(): AppPluginCatalogEntry[] {
  return [
    {
      trustSource: 'app-bundle',
      manifest: bundledConnectorManifest(
        {
          id: SUPABASE_SCHEMA_INSPECTOR_PLUGIN_ID,
          name: 'Supabase Schema Inspector',
          version: '1.0.0'
        },
        SUPABASE_SCHEMA_INSPECTOR_CONTRACT
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledConnectorManifest(
        { id: AIRTABLE_RECORDS_PLUGIN_ID, name: 'Airtable Records', version: '1.0.0' },
        AIRTABLE_RECORDS_CONNECTOR_CONTRACT
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledConnectorManifest(
        {
          id: SUPABASE_BUSINESS_PLUGIN_ID,
          name: 'Supabase Tables',
          version: '1.0.0'
        },
        SUPABASE_BUSINESS_CONNECTOR_CONTRACT
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledConnectorManifest(
        {
          id: STRIPE_BILLING_PLUGIN_ID,
          name: 'Stripe Checkout & Billing',
          version: '1.0.0'
        },
        STRIPE_BILLING_CONNECTOR_CONTRACT
      )
    },
    {
      trustSource: 'app-bundle',
      manifest: bundledConnectorManifest(
        { id: RESEND_EMAIL_PLUGIN_ID, name: 'Resend Email', version: '1.0.0' },
        RESEND_EMAIL_CONNECTOR_CONTRACT
      )
    },
    ...REVIEWED_EXTERNAL_SERVICE_CATALOG.map((descriptor) => ({
      trustSource: 'app-bundle' as const,
      manifest: bundledConnectorManifest(
        {
          id: descriptor.connector.contract.pluginId,
          name: descriptor.connector.contract.name,
          version: '1.0.0'
        },
        descriptor.connector.contract
      ),
      installedByDefault: descriptor.defaultInstalled,
      enabledByDefault: false
    })),
    ...REVIEWED_DEPLOYMENT_PLUGINS.map((definition) => ({
      trustSource: 'app-bundle' as const,
      manifest: deploymentPlanManifest(definition),
      installedByDefault: definition.installation.installedByDefault,
      enabledByDefault: definition.installation.enabledByDefault
    })),
    {
      trustSource: 'app-bundle',
      manifest: supabaseBackendProviderManifest(),
      installedByDefault: true,
      enabledByDefault: true
    },
    {
      trustSource: 'app-bundle',
      manifest: nestjsBackendProviderManifest(),
      installedByDefault: true,
      enabledByDefault: true
    },
    {
      trustSource: 'app-bundle',
      manifest: nestjsPrismaCRMBackendProviderManifest(),
      installedByDefault: false,
      enabledByDefault: false
    },
    {
      trustSource: 'app-bundle',
      manifest: googleDriveStorageManifest(),
      installedByDefault: true,
      enabledByDefault: true
    },
    {
      trustSource: 'app-bundle',
      manifest: oneDriveStorageManifest(),
      installedByDefault: true,
      enabledByDefault: true
    },
    {
      trustSource: 'app-bundle',
      manifest: aliyunDriveStorageManifest(),
      installedByDefault: true,
      enabledByDefault: true
    },
    {
      trustSource: 'app-bundle',
      manifest: baiduNetdiskStorageManifest(),
      installedByDefault: true,
      enabledByDefault: true
    }
  ]
}
