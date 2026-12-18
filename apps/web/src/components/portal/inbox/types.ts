export type ConvState = 'new' | 'ai_active' | 'waiting_human' | 'human_active' | 'resolved' | 'reopened';

export interface ListItem {
  id: string;
  state: ConvState;
  assignee: { id: string; name: string | null } | null;
  lastMessageAt: string;
  waitingSince: string | null;
  unread: number;
  blocked: boolean;
  preview: string | null;
  previewAuthor: string | null;
  page: { url: string | null; title: string | null };
  tags: { id: string; name: string }[];
}

export interface Msg {
  id: string;
  seq: number;
  clientId: string | null;
  author: 'visitor' | 'ai' | 'agent' | 'system';
  authorName: string | null;
  body: string;
  citations: unknown;
  createdAt: string;
}

export interface Detail {
  id: string;
  state: ConvState;
  bot: { id: string; name: string } | null;
  assignee: { id: string; name: string } | null;
  blocked: boolean;
  waitingSince: string | null;
  createdAt: string;
  lastSeq: number;
  visitor: {
    origin: string | null;
    pageUrl: string | null;
    pageTitle: string | null;
    utm: Record<string, string> | null;
    language: string | null;
    startedAt: string;
  } | null;
  messages: Msg[];
  notes: { id: string; body: string; createdAt: string; author: string | null }[];
  tags: { id: string; name: string }[];
  lead: { id: string; name: string | null; status: string } | null;
  canReply: boolean;
}

export interface Member {
  id: string;
  name: string;
  role: string;
  online: boolean;
}

export const STATE_LABEL: Record<ConvState, string> = {
  new: 'New',
  ai_active: 'AI answering',
  waiting_human: 'Waiting for a person',
  human_active: 'With an agent',
  resolved: 'Resolved',
  reopened: 'Reopened',
};
