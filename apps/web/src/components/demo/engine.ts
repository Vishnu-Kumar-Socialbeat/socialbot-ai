import { INDUSTRIES, type Industry } from '@/content/demo';

export interface DemoReply {
  text: string;
  citation?: string;
  kind: 'answer' | 'dealers' | 'callback' | 'abstain';
  dealers?: { name: string; area: string; updated: string }[];
}

/**
 * Deterministic, client-only demo responder. It imitates the product's grounding rules:
 * answer only from listed content with a citation, look up approved dealers by PIN, never invent stock,
 * and offer a human when content is missing. It is not the production AI.
 */
export function demoReply(industry: Industry, question: string): DemoReply {
  const ind = INDUSTRIES[industry];
  const q = question.toLowerCase();
  const pin = q.match(/\b\d{6}\b/)?.[0];
  if (ind.dealers && (pin || /near|buy|store|shop|where/.test(q))) {
    const matches = pin ? ind.dealers.filter((d) => d.pin === pin) : [];
    if (!pin)
      return {
        kind: 'dealers',
        text: 'Sure. Which PIN code or area should I check? I only list stores from the approved directory.',
      };
    if (!matches.length)
      return {
        kind: 'abstain',
        text: `I couldn't find an approved store for ${pin}. I can ask the team to call you with the nearest option. Would that help?`,
      };
    return {
      kind: 'dealers',
      text: `Approved stores near ${pin}. Availability changes through the day, so please call ahead.`,
      dealers: matches.map(({ name, area, updated }) => ({ name, area, updated })),
    };
  }
  if (/call|visit|book|talk|human|agent|someone/.test(q)) {
    return {
      kind: 'callback',
      text: 'I can arrange that. Share your name and phone number, and the team will call you. We only use them for this request.',
    };
  }
  const scored = ind.knowledge
    .map((k) => ({ k, s: k.keywords.filter((w) => q.includes(w)).length }))
    .sort((a, b) => b.s - a.s);
  const best = scored[0];
  if (best && best.s > 0) return { kind: 'answer', text: best.k.text, citation: best.k.title };
  return {
    kind: 'abstain',
    text: "I don't have that in the approved content, so I won't guess. Would you like me to connect you with the team?",
  };
}
