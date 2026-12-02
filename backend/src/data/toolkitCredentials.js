// backend/src/data/toolkitCredentials.js
// Machine-readable credential spec for every toolkit in the Nexora tool
// catalog, derived from the "Expected credentials" header of each tool file
// in src/tools. Used by the secrets vault API to validate stored connections
// and by the frontend to build connect forms.
// secret=true renders as a password input and is never shown back.
// Dotted keys (email toolkit) mean a nested object: 'smtp.host' -> { smtp: { host } }.
//
// Google OAuth toolkits: the refresh token is minted by the user with
// their own Google OAuth client, so its help text names the scopes the
// token must be created with (googleScopes.js is the authoritative list)
// and carries the shared reconnect note.
const { GOOGLE_SCOPES, RECONNECT_NOTE } = require('./googleScopes');
const googleRefreshHelp = (toolkit) =>
  `Create the refresh token with this toolkit's OAuth scopes (${GOOGLE_SCOPES[toolkit].join(', ')}). ${RECONNECT_NOTE}`;
module.exports = {
  airtable: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true, help: 'Personal access token' },
  ],
  anthropic: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true },
  ],
  asana: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true, help: 'Personal access token' },
  ],
  calendly: [
    { key: 'apiToken', label: 'API Token', secret: true, required: true },
  ],
  clickup: [
    { key: 'apiToken', label: 'API Token', secret: true, required: true },
  ],
  discord: [
    { key: 'token', label: 'Token', secret: true, required: true, help: 'Bot token' },
  ],
  docusign: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true },
    { key: 'accountId', label: 'Account ID', secret: false, required: true },
    { key: 'baseUrl', label: 'Base URL', secret: false, required: true, help: 'e.g. https://demo.docusign.net/restapi' },
  ],
  dropbox: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true },
  ],
  elevenlabs: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true },
  ],
  // Email is two independent halves: the send-email tool needs only the
  // smtp.* block and the read-emails tool needs only the imap.* block, so
  // neither block is required at connection level — a send-only or
  // read-only connection must validate. Each tool enforces its own half at
  // runtime (send-email throws 'email: SMTP credentials are required
  // (smtp.host, smtp.user, smtp.pass)'; read-emails the IMAP equivalent).
  // vault.service.js missingRequiredFields() checks fields individually
  // and cannot express "at least one block", so all fields stay optional
  // here by design.
  email: [
    { key: 'smtp.host', label: 'SMTP Host', secret: false, required: false, help: 'Required by the send-email tool' },
    { key: 'smtp.port', label: 'SMTP Port', secret: false, required: false, help: 'e.g. 587' },
    { key: 'smtp.secure', label: 'SMTP Secure', secret: false, required: false, help: 'true for TLS on port 465' },
    { key: 'smtp.user', label: 'SMTP Username', secret: false, required: false, help: 'Required by the send-email tool' },
    { key: 'smtp.pass', label: 'SMTP Password', secret: true, required: false, help: 'Required by the send-email tool' },
    { key: 'imap.host', label: 'IMAP Host', secret: false, required: false, help: 'Required by the read-emails tool' },
    { key: 'imap.port', label: 'IMAP Port', secret: false, required: false, help: 'e.g. 993' },
    { key: 'imap.secure', label: 'IMAP Secure', secret: false, required: false, help: 'true for TLS on port 993' },
    { key: 'imap.user', label: 'IMAP Username', secret: false, required: false, help: 'Required by the read-emails tool' },
    { key: 'imap.pass', label: 'IMAP Password', secret: true, required: false, help: 'Required by the read-emails tool' },
  ],
  excel: [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true },
  ],
  freshdesk: [
    { key: 'domain', label: 'Domain', secret: false, required: true, help: 'Your Freshdesk domain, e.g. yourcompany' },
    { key: 'apiKey', label: 'API Key', secret: true, required: true },
  ],
  gemini: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true, help: 'Google AI Studio API key' },
  ],
  github: [
    { key: 'token', label: 'Token', secret: true, required: true, help: 'Personal access token' },
  ],
  gmail: [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true, help: googleRefreshHelp('gmail') },
    { key: 'accessToken', label: 'Access Token', secret: true, required: false, help: 'Optional — a refresh token is preferred; an access token alone works until it expires' },
  ],
  'google-analytics': [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true, help: googleRefreshHelp('google-analytics') },
    { key: 'accessToken', label: 'Access Token', secret: true, required: false, help: 'Optional — a refresh token is preferred; an access token alone works until it expires' },
  ],
  'google-calendar': [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true, help: googleRefreshHelp('google-calendar') },
    { key: 'accessToken', label: 'Access Token', secret: true, required: false, help: 'Optional — a refresh token is preferred; an access token alone works until it expires' },
  ],
  'google-forms': [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true, help: googleRefreshHelp('google-forms') },
    { key: 'accessToken', label: 'Access Token', secret: true, required: false, help: 'Optional — a refresh token is preferred; an access token alone works until it expires' },
  ],
  'google-maps': [
    { key: 'apiKey', label: 'API Key', secret: true, required: true, help: 'Google Maps Platform API key with the Places API enabled' },
  ],
  'google-sheets': [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true, help: googleRefreshHelp('google-sheets') },
    { key: 'accessToken', label: 'Access Token', secret: true, required: false, help: 'Optional — a refresh token is preferred; an access token alone works until it expires' },
  ],
  googledocs: [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true, help: googleRefreshHelp('googledocs') },
    { key: 'accessToken', label: 'Access Token', secret: true, required: false, help: 'Optional — a refresh token is preferred; an access token alone works until it expires' },
  ],
  googledrive: [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true, help: googleRefreshHelp('googledrive') },
    { key: 'accessToken', label: 'Access Token', secret: true, required: false, help: 'Optional — a refresh token is preferred; an access token alone works until it expires' },
  ],
  http: [],
  hubspot: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true, help: 'Private app token' },
  ],
  huggingface: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true, help: 'Access token' },
  ],
  intercom: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true },
  ],
  jira: [
    { key: 'baseUrl', label: 'Base URL', secret: false, required: true, help: 'e.g. https://yourcompany.atlassian.net' },
    { key: 'email', label: 'Email', secret: false, required: true },
    { key: 'apiToken', label: 'API Token', secret: true, required: true },
  ],
  mailchimp: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true, help: 'Ends with your datacenter, e.g. …-us21' },
  ],
  monday: [
    { key: 'apiToken', label: 'API Token', secret: true, required: true },
  ],
  mongodb: [
    { key: 'uri', label: 'URI', secret: true, required: true, help: 'Connection string, e.g. an Atlas URI' },
  ],
  mysql: [
    { key: 'host', label: 'Host', secret: false, required: true },
    { key: 'port', label: 'Port', secret: false, required: true, help: '3306' },
    { key: 'user', label: 'User', secret: false, required: true },
    { key: 'password', label: 'Password', secret: true, required: true },
    { key: 'database', label: 'Database', secret: false, required: true },
  ],
  notion: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true, help: 'Internal integration token' },
  ],
  ollama: [
    { key: 'baseUrl', label: 'Base URL', secret: false, required: false, help: 'Defaults to http://localhost:11434' },
  ],
  onedrive: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true },
  ],
  openai: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true },
  ],
  outlook: [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true },
  ],
  paypal: [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'sandbox', label: 'Sandbox', secret: false, required: false, help: 'Optional — set true to use the PayPal sandbox' },
  ],
  pdf: [],
  pipedrive: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true },
  ],
  postgresql: [
    { key: 'host', label: 'Host', secret: false, required: true },
    { key: 'port', label: 'Port', secret: false, required: true, help: '5432' },
    { key: 'user', label: 'User', secret: false, required: true },
    { key: 'password', label: 'Password', secret: true, required: true },
    { key: 'database', label: 'Database', secret: false, required: true },
  ],
  quickbooks: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true },
    { key: 'realmId', label: 'Realm ID', secret: false, required: true, help: 'QuickBooks company ID' },
    { key: 'sandbox', label: 'Sandbox', secret: false, required: false, help: 'Optional — set true to use the QuickBooks sandbox' },
  ],
  s3: [
    { key: 'accessKeyId', label: 'Access Key ID', secret: false, required: true },
    { key: 'secretAccessKey', label: 'Secret Access Key', secret: true, required: true },
    { key: 'region', label: 'Region', secret: false, required: true },
    { key: 'endpoint', label: 'Endpoint', secret: false, required: false, help: 'Optional — only for S3-compatible storage' },
  ],
  salesforce: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true },
    { key: 'instanceUrl', label: 'Instance URL', secret: false, required: true, help: 'e.g. https://yourorg.my.salesforce.com' },
  ],
  schedule: [],
  sendgrid: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true },
  ],
  shopify: [
    { key: 'shop', label: 'Shop', secret: false, required: true, help: 'Store domain, e.g. mystore.myshopify.com' },
    { key: 'accessToken', label: 'Access Token', secret: true, required: true, help: 'Admin API access token' },
  ],
  slack: [
    { key: 'botToken', label: 'Bot Token', secret: true, required: true, help: 'Bot token, starts with xoxb-' },
  ],
  square: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true },
    { key: 'sandbox', label: 'Sandbox', secret: false, required: false, help: 'Optional — set true to use the Square sandbox' },
  ],
  stripe: [
    { key: 'secretKey', label: 'Secret Key', secret: true, required: true },
  ],
  teams: [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true },
  ],
  telegram: [
    { key: 'botToken', label: 'Bot Token', secret: true, required: true, help: 'From BotFather' },
  ],
  todoist: [
    { key: 'apiToken', label: 'API Token', secret: true, required: true },
  ],
  trello: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true },
    { key: 'token', label: 'Token', secret: true, required: true, help: 'Member token' },
  ],
  twilio: [
    { key: 'accountSid', label: 'Account SID', secret: false, required: true },
    { key: 'authToken', label: 'Auth Token', secret: true, required: true },
  ],
  typeform: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true, help: 'Personal access token' },
  ],
  webflow: [
    { key: 'apiToken', label: 'API Token', secret: true, required: true },
  ],
  webhook: [
    { key: 'secret', label: 'Secret', secret: true, required: false, help: 'Optional — sent as an X-Webhook-Secret header so the receiver can verify the call' },
  ],
  whatsapp: [
    { key: 'token', label: 'Token', secret: true, required: true },
    { key: 'phoneNumberId', label: 'Phone Number ID', secret: false, required: true, help: 'Sender phone number ID from the Meta developer dashboard' },
    // Webhook trust fields (Blocker 2): the generated runtime verifies
    // every inbound webhook against the app secret and answers Meta's
    // subscription handshake with the verify token. They are stored in
    // the vault like any other field; deploy passes them through to the
    // generated project's plain webhook env vars. required stays false
    // here because a send-only WhatsApp connection is legitimate at
    // vault level — the generated runtime's own readiness gate is what
    // requires the app secret for a WhatsApp-trigger agent.
    { key: 'appSecret', label: 'App Secret', secret: true, required: false, help: 'Meta app secret — the generated agent uses it to verify webhook signatures (X-Hub-Signature-256)' },
    { key: 'verifyToken', label: 'Verify Token', secret: true, required: false, help: 'Must match the verify token configured in the Meta app dashboard (Webhook settings)' },
  ],
  woocommerce: [
    { key: 'siteUrl', label: 'Site URL', secret: false, required: true },
    { key: 'consumerKey', label: 'Consumer Key', secret: true, required: true },
    { key: 'consumerSecret', label: 'Consumer Secret', secret: true, required: true },
  ],
  wordpress: [
    { key: 'siteUrl', label: 'Site URL', secret: false, required: true },
    { key: 'username', label: 'Username', secret: false, required: true },
    { key: 'appPassword', label: 'Application Password', secret: true, required: true, help: 'WordPress application password' },
  ],
  xero: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true },
    { key: 'tenantId', label: 'Tenant ID', secret: false, required: true, help: 'Xero organisation ID' },
  ],
  youtube: [
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
    { key: 'refreshToken', label: 'Refresh Token', secret: true, required: true, help: googleRefreshHelp('youtube') },
    { key: 'accessToken', label: 'Access Token', secret: true, required: false, help: 'Optional — a refresh token is preferred; an access token alone works until it expires' },
  ],
  zendesk: [
    { key: 'subdomain', label: 'Subdomain', secret: false, required: true },
    { key: 'email', label: 'Email', secret: false, required: true },
    { key: 'apiToken', label: 'API Token', secret: true, required: true },
  ],
  zoho: [
    { key: 'accessToken', label: 'Access Token', secret: true, required: true },
    { key: 'domain', label: 'Domain', secret: false, required: false, help: 'Datacenter suffix: com, eu, in, com.au or jp — defaults to com' },
  ],
  zoom: [
    { key: 'accountId', label: 'Account ID', secret: false, required: true, help: 'From a Server-to-Server OAuth app' },
    { key: 'clientId', label: 'Client ID', secret: false, required: true },
    { key: 'clientSecret', label: 'Client Secret', secret: true, required: true },
  ],
};
