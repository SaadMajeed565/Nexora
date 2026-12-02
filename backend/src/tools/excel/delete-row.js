// Excel — Delete row. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { clientId, clientSecret, refreshToken } (Microsoft Graph OAuth — one Microsoft app registration covers Teams, Outlook and Excel.)
const { z } = require('zod');

async function getAccessToken(credentials) {
  const { clientId, clientSecret, refreshToken } = credentials || {};
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('excel: Microsoft credentials are required (clientId, clientSecret, refreshToken)');
  }
  const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
      scope: 'https://graph.microsoft.com/.default',
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(
      `excel: could not get a Microsoft access token (${res.status}): ${data.error_description || data.error || 'unknown error'}`
    );
  }
  return data.access_token;
}

// Graph range delete "deletes the cells associated with the range" — a
// single-cell address (A2) would delete only that one cell and shift
// column A up, leaving the rest of the row in place. Deleting a row
// needs a range spanning the row's full used width.
function columnLetter(count) {
  let n = count;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters || 'A';
}

module.exports = {
  toolkit: 'excel',
  name: 'Delete row',
  write: true,
  description: 'Deletes one row (1-based) from a worksheet of an Excel workbook stored in OneDrive, shifting rows below it up.',
  input: z.object({
    itemId: z.string().min(1, 'A workbook item id is required'),
    worksheet: z.string().min(1, 'A worksheet name is required').optional().default('Sheet1'),
    rowIndex: z.number().int().min(1, 'A 1-based row index is required'),
  }),
  run: async (credentials, input) => {
    const token = await getAccessToken(credentials);
    const worksheetPath = `https://graph.microsoft.com/v1.0/me/drive/items/${input.itemId}/workbook/worksheets/${encodeURIComponent(input.worksheet)}`;
    const usedRangeRes = await fetch(`${worksheetPath}/usedRange`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const usedRangeData = await usedRangeRes.json().catch(() => ({}));
    if (!usedRangeRes.ok) {
      throw new Error(`excel: delete row failed (${usedRangeRes.status}): ${(usedRangeData.error && usedRangeData.error.message) || 'could not read the worksheet used range'}`);
    }
    let columnCount = Number.isInteger(usedRangeData.columnCount) ? usedRangeData.columnCount : 0;
    if (!columnCount && Array.isArray(usedRangeData.values)) {
      columnCount = usedRangeData.values.reduce((max, row) => Math.max(max, Array.isArray(row) ? row.length : 0), 0);
    }
    if (!columnCount) columnCount = 1;
    const address = `A${input.rowIndex}:${columnLetter(columnCount)}${input.rowIndex}`;
    const res = await fetch(`${worksheetPath}/range(address='${address}')/delete`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ shift: 'Up' }),
    });
    if (!res.ok && res.status !== 204) {
      const data = await res.json().catch(() => ({}));
      throw new Error(`excel: delete row failed (${res.status}): ${(data.error && data.error.message) || 'unknown error'}`);
    }
    return { deleted: true, rowIndex: input.rowIndex };
  },
};
