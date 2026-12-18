import { z } from 'zod';

export const CreateBotRequest = z.object({ name: z.string().trim().min(2).max(80) });
export const RenameBotRequest = CreateBotRequest;

const pathPrefix = z
  .string()
  .trim()
  .regex(/^\/[^\s]*$/, 'Paths start with /')
  .max(200);

export const AddUrlSourceRequest = z.object({
  botId: z.uuid(),
  url: z.string().trim().max(2000),
  maxPages: z.coerce.number().int().min(1).max(500).optional(),
  include: z.array(pathPrefix).max(20).optional(),
  exclude: z.array(pathPrefix).max(20).optional(),
});

export const FaqRequest = z.object({
  botId: z.uuid(),
  question: z.string().trim().min(3).max(500),
  answer: z.string().trim().min(1).max(5000),
});

export const EditTextRequest = z.object({ text: z.string().trim().min(1).max(2_000_000) });

export const KnowledgeSearchRequest = z.object({ botId: z.uuid(), query: z.string().trim().min(2).max(500) });

export const TestChatRequest = z.object({
  botId: z.uuid(),
  /** Client-generated id for this console conversation; one AI session is metered per id. */
  sessionId: z.uuid(),
  message: z.string().trim().min(1).max(2000),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }))
    .max(20)
    .default([]),
});
