// Excel — Update row. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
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

// Graph range update requires the values array dimensions to match the
// range dimensions (docs example: address 'A1:B2' with a 2x2 values
// array; a mismatch returns InvalidArgument), so the address must span
// exactly as many columns as the row has values.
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
  name: 'Update row',
  write: true,
  description: 'Overwrites the cells of one row (1-based) in a worksheet of an Excel workbook stored in OneDrive.',
  input: z.object({
    itemId: z.string().min(1, 'A workbook item id is required'),
    worksheet: z.string().min(1, 'A worksheet name is required').optional().default('Sheet1'),
    rowIndex: z.number().int().min(1, 'A 1-based row index is required'),
    values: z.array(z.union([z.string(), z.number()])).min(1, 'At least one cell value is required'),
  }),
  run: async (credentials, input) => {
    const token = await getAccessToken(credentials);
    const address = `A${input.rowIndex}:${columnLetter(input.values.length)}${input.rowIndex}`;
    const res = await fetch(`https://graph.microsoft.com/v1.0/me/drive/items/${input.itemId}/workbook/worksheets/${encodeURIComponent(input.worksheet)}/range(address='${address}')`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: [input.values] }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`excel: update row failed (${res.status}): ${(data.error && data.error.message) || 'unknown error'}`);
    }
    return { range: address, rowIndex: input.rowIndex };
  },
};
