// WhatsApp — Send interactive message (official WhatsApp Business Cloud
// API, via Meta's Graph API). Self-contained: only uses Node's built-in
// global fetch + zod — no extra SDK. Copyable verbatim into a generated
// agent project — no Nexora backend imports, no sibling tool files.
// Credentials are passed in by the caller (from the secrets store); this
// file never reads process.env and never hardcodes a key.
//
// Expected credentials: { token, phoneNumberId }
// (token = WhatsApp Business API access token, phoneNumberId = the sender
// phone number id from the Meta developer dashboard.)
//
// Payload shape verified against Meta's official interactive-messages docs:
// https://developers.facebook.com/docs/whatsapp/cloud-api/messages/interactive
// POST /{phone-number-id}/messages with type "interactive". Two shapes:
//   - kind "buttons": interactive.type "button", action.buttons[] each
//     { type: "reply", reply: { id, title } } — max 3 buttons, title
//     max 20 chars, reply id max 256 chars.
//   - kind "list": interactive.type "list", action.button (the label that
//     opens the list; the input field is called buttonText) plus
//     action.sections[] each { title?, rows[] }, each row
//     { id, title, description? } — max 10 rows in total across all
//     sections, row title max 24 chars, row description max 72 chars,
//     section title max 24 chars, button label max 20 chars.
// Interactive messages are free-form: they can only be sent inside the
// 24-hour customer service window, like a plain text reply.
const { z } = require('zod');

const GRAPH_API_VERSION = 'v21.0';

function getCredentials(credentials) {
  const { token, phoneNumberId } = credentials || {};
  if (!token || !phoneNumberId) {
    throw new Error('whatsapp: credentials are required (token, phoneNumberId)');
  }
  return { token, phoneNumberId };
}

async function waPost(credentials, payload) {
  const { token, phoneNumberId } = getCredentials(credentials);
  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    }
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      `whatsapp: send failed (${res.status}): ${data && data.error ? data.error.message : JSON.stringify(data)}`
    );
  }
  return data;
}

const baseFields = {
  to: z.string().min(1, 'A recipient phone number is required (country code, no +)'),
  bodyText: z.string().min(1, 'Body text is required'),
  headerText: z.string().min(1).optional(),
  footerText: z.string().min(1).optional(),
};

const buttonsInput = z.object({
  kind: z.literal('buttons'),
  ...baseFields,
  buttons: z
    .array(
      z.object({
        id: z.string().min(1, 'A button reply id is required').max(256, 'Button reply id must be at most 256 characters'),
        title: z.string().min(1, 'A button title is required').max(20, 'Button title must be at most 20 characters'),
      })
    )
    .min(1, 'At least one reply button is required')
    .max(3, 'At most 3 reply buttons are allowed'),
});

const rowSchema = z.object({
  id: z.string().min(1, 'A row id is required'),
  title: z.string().min(1, 'A row title is required').max(24, 'Row title must be at most 24 characters'),
  description: z.string().min(1).max(72, 'Row description must be at most 72 characters').optional(),
});

const listInput = z.object({
  kind: z.literal('list'),
  ...baseFields,
  buttonText: z.string().min(1, 'List button text is required').max(20, 'List button text must be at most 20 characters'),
  sections: z
    .array(
      z.object({
        title: z.string().min(1).max(24, 'Section title must be at most 24 characters').optional(),
        rows: z.array(rowSchema).min(1, 'Each section needs at least one row'),
      })
    )
    .min(1, 'At least one list section is required')
    // Cross-section total: Meta allows at most 10 rows in total. Kept on
    // the array (not a .superRefine on the object) so listInput stays a
    // plain ZodObject and can be a discriminatedUnion option.
    .superRefine((sections, ctx) => {
      const totalRows = sections.reduce((sum, section) => sum + section.rows.length, 0);
      if (totalRows > 10) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'At most 10 rows in total across all sections are allowed',
        });
      }
    }),
});

module.exports = {
  toolkit: 'whatsapp',
  name: 'Send interactive message',
  write: true,
  description:
    'Sends a WhatsApp interactive message inside the 24-hour customer window. Use kind "buttons" for up to 3 tappable reply buttons (each button: id + title up to 20 chars), with bodyText and optional headerText/footerText. Use kind "list" for a tappable list menu: bodyText, buttonText (the label that opens the list, up to 20 chars) and sections (each with an optional title and rows of id + title up to 24 chars + optional description up to 72 chars; max 10 rows in total across all sections). The chosen button/row id is sent back to the webhook when the customer taps it.',
  input: z.discriminatedUnion('kind', [buttonsInput, listInput]),
  outputSchema: z.object({
    messageId: z.string().optional(),
  }),
  run: async (credentials, input) => {
    let interactive;
    if (input.kind === 'buttons') {
      interactive = {
        type: 'button',
        ...(input.headerText ? { header: { type: 'text', text: input.headerText } } : {}),
        body: { text: input.bodyText },
        ...(input.footerText ? { footer: { text: input.footerText } } : {}),
        action: {
          buttons: input.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })),
        },
      };
    } else {
      interactive = {
        type: 'list',
        ...(input.headerText ? { header: { type: 'text', text: input.headerText } } : {}),
        body: { text: input.bodyText },
        ...(input.footerText ? { footer: { text: input.footerText } } : {}),
        action: {
          // Meta's payload field for the list-opening label is "button";
          // the tool input calls it buttonText.
          button: input.buttonText,
          sections: input.sections.map((section) => ({
            ...(section.title ? { title: section.title } : {}),
            rows: section.rows.map((row) => ({
              id: row.id,
              title: row.title,
              ...(row.description ? { description: row.description } : {}),
            })),
          })),
        },
      };
    }
    const data = await waPost(credentials, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: input.to,
      type: 'interactive',
      interactive,
    });
    return { messageId: data.messages && data.messages[0] && data.messages[0].id };
  },
};
