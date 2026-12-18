import { z } from 'zod';

export const CONVERSATION_STATES = [
  'new',
  'ai_active',
  'waiting_human',
  'human_active',
  'resolved',
  'reopened',
] as const;
export type ConversationState = (typeof CONVERSATION_STATES)[number];

/** States in which the AI may answer a visitor. Anything else means a person owns, or is about to own, the chat. */
export const AI_STATES: readonly ConversationState[] = ['new', 'ai_active', 'reopened'];

export const InboxView = z.enum(['mine', 'queue', 'ai', 'resolved', 'all']);
export type InboxView = z.infer<typeof InboxView>;

export const ListConversationsQuery = z.object({
  view: InboxView.default('mine'),
  q: z.string().trim().max(100).optional(),
  tag: z.uuid().optional(),
  /** Opaque cursor returned by the previous page. */
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

export const ClientId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Invalid client id');

export const AgentMessageRequest = z.object({
  clientId: ClientId,
  body: z.string().trim().min(1, 'Type a message').max(4000),
});

export const AssignRequest = z.object({ userId: z.uuid().nullable() });
export const NoteRequest = z.object({ body: z.string().trim().min(1, 'Type a note').max(2000) });
export const SetTagsRequest = z.object({
  tags: z.array(z.string().trim().min(1).max(30)).max(10),
});
export const CannedReplyRequest = z.object({
  shortcut: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{2,30}$/, 'Use 2–30 letters, numbers or dashes'),
  body: z.string().trim().min(1).max(2000),
});
export const TypingRequest = z.object({ on: z.boolean() });
export const BlockRequest = z.object({ blocked: z.boolean() });

/** Messages the visitor sees when ownership changes. Never names or promises a wait time. */
export const VISITOR_NOTICES = {
  joined: 'A team member has joined the chat.',
  released: 'You’re chatting with the AI assistant again.',
  resolved: 'This chat has been closed. Send a message any time to start again.',
  waiting: 'We’ve asked a team member to join. Please keep this chat open.',
} as const;

export const WidgetHandoffRequest = z.object({ conversationId: z.uuid().optional() });
export const WidgetTypingRequest = z.object({ conversationId: z.uuid(), on: z.boolean() });
