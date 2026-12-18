/** Provider-neutral chat interface. Adapters live in ./providers. */
export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}
export interface ChatRequest {
  system: string;
  messages: ChatTurn[];
  maxTokens: number;
  signal?: AbortSignal;
}
export type ChatEvent =
  | { type: 'text'; text: string }
  | {
      type: 'done';
      stopReason: 'end' | 'max_tokens' | 'refusal';
      inputTokens: number;
      outputTokens: number;
      model: string;
    };

export interface ChatProvider {
  readonly name: string;
  readonly model: string;
  stream(req: ChatRequest): AsyncIterable<ChatEvent>;
}
