const { z } = require('zod');
// The blueprint tool/step schemas are the single source of truth for
// tool and workflow shapes (services/blueprint.service) — adopt
// overrides are held to exactly the same shapes (A2-F5).
const { toolSchema, stepSchema } = require('../services/blueprint.service');

const registerSchema = z.object({
  name: z.string().min(2, 'Name is required'),
  email: z.string().email('Valid email required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

const loginSchema = z.object({
  email: z.string().email('Valid email required'),
  password: z.string().min(1, 'Password is required'),
});

const workspaceSchema = z.object({
  name: z.string().min(2, 'Workspace name is required').max(60),
  description: z.string().max(200).optional(),
});

const createBlueprintSchema = z.object({
  prompt: z.string().min(10, 'Describe the agent in at least 10 characters'),
  workspaceId: z.string().min(1, 'Workspace is required'),
});

const adoptSchema = z.object({
  workspaceId: z.string().min(1, 'Workspace is required'),
  mode: z.enum(['use', 'customize']),
  overrides: z
    .object({
      name: z.string().min(2).optional(),
      description: z.string().min(1).optional(),
      fallback: z.string().min(1).optional(),
      // A2-F5: no more z.any() — override tools/steps must match the
      // blueprint schemas. Cross-step rules (toolkit restriction,
      // workflow references, semantic validity) are enforced in the
      // library controller, which knows the library agent being adopted.
      tools: z.array(toolSchema).optional(),
      workflow: z.array(stepSchema).optional(),
      triggers: z.array(z.string()).optional(),
      capabilities: z.array(z.string()).optional(),
      useCases: z.array(z.string()).optional(),
    })
    .optional(),
});

const sendMessageSchema = z.object({
  // nullish, not just optional: the Chat page holds conversationId in
  // React state as null and sends it explicitly for a new conversation.
  // z.string().optional() rejects an explicit null ("Expected string,
  // received null"), which hard-failed every new chat from the real UI.
  conversationId: z.string().nullish(),
  workspaceId: z.string().nullish(),
  message: z.string().min(1, 'Message is required').max(2000),
});

function validate(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: result.error.issues[0].message });
    }
    req.body = result.data;
    next();
  };
}

module.exports = { registerSchema, loginSchema, workspaceSchema, createBlueprintSchema, adoptSchema, sendMessageSchema, validate };
