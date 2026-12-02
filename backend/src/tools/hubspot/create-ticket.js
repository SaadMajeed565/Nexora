// HubSpot — Create ticket. Self-contained: only uses Node's built-in global fetch + zod — no extra SDK. Copyable verbatim into a generated agent project — no Nexora backend imports, no sibling tool files. Credentials are passed in by the caller (from the secrets store); this file never reads process.env and never hardcodes a key.
//
// Expected credentials: { apiKey } (a private app token).
const { z } = require('zod');

function getCredentials(credentials) {
  const { apiKey } = credentials || {};
  if (!apiKey) {
    throw new Error('hubspot: credentials are required (apiKey)');
  }
  return { apiKey };
}

function hubspotHeaders(apiKey) {
  return {
    Authorization: 'Bearer ' + apiKey,
    'Content-Type': 'application/json',
  };
}

module.exports = {
  toolkit: 'hubspot',
  name: 'Create ticket',
  write: true,
  description: 'Creates a support ticket in HubSpot.',
  input: z.object({
    subject: z.string().min(1, 'A ticket subject is required'),
    content: z.string().optional(),
    pipelineStage: z.string().optional(),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  }),
  run: async (credentials, input) => {
    const { apiKey } = getCredentials(credentials);
    const res = await fetch('https://api.hubapi.com/crm/v3/objects/tickets', {
      method: 'POST',
      headers: hubspotHeaders(apiKey),
      body: JSON.stringify({
        properties: {
          subject: input.subject,
          ...(input.content ? { content: input.content } : {}),
          ...(input.pipelineStage ? { hs_pipeline_stage: input.pipelineStage } : {}),
          ...(input.priority ? { hs_ticket_priority: input.priority } : {}),
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(`hubspot: create ticket failed (${res.status}): ${(data && data.message) || 'unknown error'}`);
    }
    return { id: data.id, subject: data.properties ? data.properties.subject || null : null };
  },
};
