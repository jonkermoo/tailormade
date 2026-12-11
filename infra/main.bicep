// TailorMade Azure resources, as built (resource group `tailormade`, Azure for Students).
// Resource names match the live resources, so this file documents what exists.
// It only has to build: `az bicep build -f infra/main.bicep`.
//
// !! DO NOT DEPLOY THIS FILE AS IT IS. !!
// It is documentation, not a deploy path. Deploying it (az deployment group create ...) would:
//   - reset the live SQL admin password to whatever sqlAdminPassword is passed, which breaks
//     SQL_CONNECTION_STRING in the Static Web App and the worker until both are updated;
//   - create a second OpenAI deployment (gpt-4o-mini below), while the live one is gpt-4.1-mini;
//   - leave out SignalR (deploySignalR is false), though tailormade-signalr exists and is in use.
// The live resource group also holds Key Vault tailormade-kv, which is not described here.
//
// Region notes: a subscription policy allows only centralus, canadacentral, mexicocentral,
// belgiumcentral and francecentral. Storage and the worker Function App were created in
// belgiumcentral; everything else is in centralus.

targetScope = 'resourceGroup'

@description('Region for SQL, Static Web App, identity, OpenAI and SignalR')
param location string = 'centralus'

@description('Region of the storage account and worker Function App')
param workerLocation string = 'belgiumcentral'

@description('SQL admin login (password comes from a parameter, never from this file)')
param sqlAdminLogin string = 'tailormadeadmin'

@secure()
param sqlAdminPassword string

@description('GitHub repository allowed to deploy the worker with OIDC')
param githubRepo string = 'jonkermoo/tailormade'

@description('Create the Azure OpenAI account and model deployment')
param deployOpenAI bool = true
param openAIModelName string = 'gpt-4o-mini'
param openAIModelVersion string = '2024-07-18'
param openAIDeploymentName string = 'gpt-4o-mini'

@description('Create the SignalR Service (Free, serverless)')
param deploySignalR bool = false

// ---------- Storage: raw crawl snapshots, resume PDFs, job queue, Flex deploy packages ----------

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'tailormadeblob'
  location: workerLocation
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
  }
}

resource blobServices 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource rawCrawlsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobServices
  name: 'raw-crawls'
}

resource resumesContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobServices
  name: 'resumes'
}

resource deployContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobServices
  name: 'app-package-tailormadefunction-3adb498'
}

resource queueServices 'Microsoft.Storage/storageAccounts/queueServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource jobsQueue 'Microsoft.Storage/storageAccounts/queueServices/queues@2023-05-01' = {
  parent: queueServices
  name: 'jobs-to-process'
}

// ---------- Azure SQL (free offer, serverless, auto-pause when the free limit is used) ----------

resource sqlServer 'Microsoft.Sql/servers@2023-08-01-preview' = {
  name: 'tailormade-sql-centralus'
  location: location
  properties: {
    administratorLogin: sqlAdminLogin
    administratorLoginPassword: sqlAdminPassword
    version: '12.0'
    minimalTlsVersion: '1.2'
  }
}

resource sqlAllowAzure 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = {
  parent: sqlServer
  name: 'AllowAllWindowsAzureIps'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

resource sqlDb 'Microsoft.Sql/servers/databases@2023-08-01-preview' = {
  parent: sqlServer
  name: 'tailormade-db'
  location: location
  sku: {
    name: 'GP_S_Gen5_2'
    tier: 'GeneralPurpose'
    family: 'Gen5'
    capacity: 2
  }
  properties: {
    useFreeLimit: true
    freeLimitExhaustionBehavior: 'AutoPause'
  }
}

// ---------- Worker: Python Function App on Flex Consumption (timer crawl + queue processor) ----------

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'tailormadefunction'
  location: workerLocation
  kind: 'web'
  properties: {
    Application_Type: 'web'
  }
}

resource workerPlan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'ASP-tailormade-85c6'
  location: workerLocation
  kind: 'functionapp'
  sku: {
    name: 'FC1'
    tier: 'FlexConsumption'
  }
  properties: {
    reserved: true
  }
}

resource worker 'Microsoft.Web/sites@2024-04-01' = {
  name: 'tailormadefunction'
  location: workerLocation
  kind: 'functionapp,linux'
  properties: {
    serverFarmId: workerPlan.id
    httpsOnly: true
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}${deployContainer.name}'
          authentication: {
            type: 'StorageAccountConnectionString'
            storageAccountConnectionStringName: 'DEPLOYMENT_STORAGE_CONNECTION_STRING'
          }
        }
      }
      runtime: {
        name: 'python'
        version: '3.14'
      }
      scaleAndConcurrency: {
        instanceMemoryMB: 2048
        maximumInstanceCount: 10
      }
    }
    // App settings (values set outside this file): AzureWebJobsStorage,
    // DEPLOYMENT_STORAGE_CONNECTION_STRING, APPLICATIONINSIGHTS_CONNECTION_STRING,
    // SQL_CONNECTION_STRING, GREENHOUSE_BOARDS, LEVER_COMPANIES, CRAWL_KEYWORDS.
  }
}

// ---------- GitHub Actions deploy identity for the worker (OIDC, no publish profile) ----------

resource deployIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'tailormade-gh-deploy'
  location: location
}

resource deployFederation 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: deployIdentity
  name: 'github-main'
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${githubRepo}:ref:refs/heads/main'
    audiences: ['api://AzureADTokenExchange']
  }
}

// Website Contributor
var websiteContributorRoleId = 'de139f84-1756-47ae-9be6-808fbbe84772'

resource deployRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(worker.id, deployIdentity.id, websiteContributorRoleId)
  scope: worker
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', websiteContributorRoleId)
    principalId: deployIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------- Static Web App: React frontend + managed Python API ----------
// Deployed by .github/workflows/swa.yml with the deployment token, so no repo link here.
// App settings (values set outside this file): SQL_CONNECTION_STRING, BLOB_CONNECTION_STRING,
// BLOB_RESUMES_CONTAINER, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_KEY, AZURE_OPENAI_DEPLOYMENT.

resource swa 'Microsoft.Web/staticSites@2024-04-01' = {
  name: 'tailormade-swa'
  location: location
  sku: {
    name: 'Free'
    tier: 'Free'
  }
  properties: {}
}

// ---------- Azure OpenAI: resume tailoring ----------

resource openAI 'Microsoft.CognitiveServices/accounts@2024-10-01' = if (deployOpenAI) {
  name: 'tailormade-openai'
  location: location
  kind: 'OpenAI'
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: 'tailormade-openai'
    publicNetworkAccess: 'Enabled'
  }
}

resource openAIDeployment 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = if (deployOpenAI) {
  parent: openAI
  name: openAIDeploymentName
  sku: {
    name: 'GlobalStandard'
    capacity: 10
  }
  properties: {
    model: {
      format: 'OpenAI'
      name: openAIModelName
      version: openAIModelVersion
    }
  }
}

// ---------- SignalR: live job alerts (serverless) ----------

resource signalR 'Microsoft.SignalRService/signalR@2024-03-01' = if (deploySignalR) {
  name: 'tailormade-signalr'
  location: location
  sku: {
    name: 'Free_F1'
    capacity: 1
  }
  kind: 'SignalR'
  properties: {
    features: [
      { flag: 'ServiceMode', value: 'Serverless' }
    ]
  }
}

output swaHostname string = swa.properties.defaultHostname
output storageAccountName string = storage.name
output deployIdentityClientId string = deployIdentity.properties.clientId
