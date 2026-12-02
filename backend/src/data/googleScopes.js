// backend/src/data/googleScopes.js
// Authoritative OAuth 2.0 scope set for every Google toolkit in the Nexora
// tool catalog, derived from the API methods the tools in src/tools
// actually call and verified against Google's official scope docs:
//   - OAuth 2.0 Scopes for Google APIs (master scope list):
//     https://developers.google.com/identity/protocols/oauth2/scopes
//   - Per-API authorization pages, cited per toolkit below.
//
// Nexora has no in-app OAuth flow: a Google connection is a vault entry
// holding a refresh token the user mints with their own Google OAuth
// client (e.g. in the OAuth 2.0 Playground) and pastes into the connect
// form (see toolkitCredentials.js). A refresh token only carries the
// scopes it was created with, so it must be created with the scopes
// listed here or the tools fail with 403 insufficientPermissions.
//
// google-maps is deliberately absent: it authenticates with an API key,
// not OAuth (see toolkitCredentials.js).

// Shown in every Google toolkit's connect form (the refreshToken field
// help in toolkitCredentials.js) and in docs/tool-catalog.md. Phase E
// added many Google write tools (Gmail drafts/labels/trash/delete, Drive
// upload/delete/share, YouTube upload, Forms create, Sheets/Docs/Calendar
// writes) whose endpoints need wider scopes than a read-only or
// pre-expansion token was minted with.
const RECONNECT_NOTE =
  'Reconnect note: a refresh token created before the Phase E tool expansion must be regenerated once with these widened scopes, or the newer write tools will fail with 403.';

const GOOGLE_SCOPES = {
  // Gmail API (17 tools). gmail.modify covers messages.list/get,
  // messages.send, drafts create/get/list/send, labels list/create,
  // messages.modify and messages.trash. It does NOT cover permanent
  // deletion: users.messages.delete (delete-message) — and permanently
  // deleting a draft (delete-draft) — requires full access,
  // https://mail.google.com/, per the Gmail method reference and the
  // "Choose Gmail API scopes" guide (gmail.modify excludes immediate,
  // permanent deletion).
  // Docs: https://developers.google.com/identity/protocols/oauth2/scopes
  // (Gmail API, v1) and the users.messages.delete method reference.
  gmail: [
    'https://www.googleapis.com/auth/gmail.modify',
    'https://mail.google.com/',
  ],
  // Drive API v3 (11 tools): files.list/get/create/update/delete/copy,
  // files.export and permissions.create run against arbitrary files in
  // the account (list/search/upload/delete/share/copy). drive.file only
  // reaches files the app itself created or the user picked, so the full
  // drive scope is required.
  // Docs: https://developers.google.com/workspace/drive/api/guides/api-specific-auth
  googledrive: [
    'https://www.googleapis.com/auth/drive',
  ],
  // Sheets API v4 (10 tools): spreadsheets.create/get/batchUpdate and
  // values get/batchGet/append/update/clear. The spreadsheets scope
  // covers create + read + write on any spreadsheet; spreadsheets.create
  // also accepts it for the Drive file it creates.
  // Docs: https://developers.google.com/workspace/sheets/api/scopes
  'google-sheets': [
    'https://www.googleapis.com/auth/spreadsheets',
  ],
  // Docs API (8 tools): documents.create/get/batchUpdate need the
  // documents scope. Two tools leave the Docs API: delete-document calls
  // Drive files.delete and search-documents calls Drive files.list over
  // arbitrary documents, so the full drive scope is also required
  // (drive.file cannot list or delete files the app did not create).
  // Docs: https://developers.google.com/workspace/docs/api/auth
  googledocs: [
    'https://www.googleapis.com/auth/documents',
    'https://www.googleapis.com/auth/drive',
  ],
  // Calendar API v3 (9 tools): events list/get/insert/patch/delete,
  // calendarList.list, freebusy.query and calendars.insert
  // (create-calendar). Only the full calendar scope covers creating a
  // secondary calendar AND writing events on every accessible calendar.
  // Docs: https://developers.google.com/workspace/calendar/api/auth
  'google-calendar': [
    'https://www.googleapis.com/auth/calendar',
  ],
  // Forms API v1 (4 tools): forms.create needs forms.body (the create
  // call also creates the backing Drive file, which the drive scope
  // covers for later file-level access); forms.get is covered by
  // forms.body; forms.responses.list/get need forms.responses.readonly
  // (also accepted via forms.body / drive, listed explicitly so a
  // responses-only review of the consent screen still passes).
  // Docs: https://developers.google.com/identity/protocols/oauth2/scopes
  // (Google Forms API, v1) and the forms.create / forms.responses
  // method references.
  'google-forms': [
    'https://www.googleapis.com/auth/forms.body',
    'https://www.googleapis.com/auth/forms.responses.readonly',
    'https://www.googleapis.com/auth/drive',
  ],
  // Analytics Data API v1beta (5 tools, all read-only — every tool file
  // is write: false): properties.runReport, runRealtimeReport,
  // runPivotReport, batchRunReports and getMetadata. Reporting only, so
  // analytics.readonly is sufficient; no edit/manage scope is requested.
  // Docs: https://developers.google.com/identity/protocols/oauth2/scopes
  // (Google Analytics Data API, v1beta)
  'google-analytics': [
    'https://www.googleapis.com/auth/analytics.readonly',
  ],
  // YouTube Data API v3 (11 tools). videos.insert (upload-video)
  // requires youtube.upload. commentThreads.insert (post-comment),
  // comments.insert (reply-to-comment) and videos.rate (like-video)
  // require youtube.force-ssl. videos.update (update-video) and
  // videos.delete (delete-video) require the full youtube scope (both
  // also accept youtube.force-ssl). The reads (videos.list, search.list,
  // commentThreads.list) are covered by youtube / youtube.force-ssl.
  // Docs: https://developers.google.com/youtube/data/guides/authentication
  youtube: [
    'https://www.googleapis.com/auth/youtube',
    'https://www.googleapis.com/auth/youtube.upload',
    'https://www.googleapis.com/auth/youtube.force-ssl',
  ],
};

// Union of every toolkit's scopes, de-duplicated, in toolkit order —
// the set to request when minting one refresh token for a Google account
// that will be connected to several Google toolkits at once.
const ALL_GOOGLE_SCOPES = [...new Set(Object.values(GOOGLE_SCOPES).flat())];

module.exports = { GOOGLE_SCOPES, ALL_GOOGLE_SCOPES, RECONNECT_NOTE };
