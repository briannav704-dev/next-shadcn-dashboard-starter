import 'server-only';

import Anthropic from '@anthropic-ai/sdk';

import { readEnv } from '@/server/env';
import { AppError } from '@/server/errors';

// The AI brain for the team and the personal assistant. Off until the owner
// adds ANTHROPIC_API_KEY in Vercel; she chose the fast, low-cost model, with
// AI_MODEL=opus to upgrade. Agents get read-only context in the prompt and no
// tools, so the AI can advise and draft but never act.

const MODELS = { haiku: 'claude-haiku-5-5', opus: 'claude-opus-5-5' } as const;

/** Safety net on top of the spending limit in the Claude Console. */
export const DAILY_AI_MESSAGES = 150;

export function aiEnabled(): boolean {
  return Boolean(readEnv().ANTHROPIC_API_KEY);
}

let client: Anthropic | null = null;
function getClient(): Anthropic {
  const key = readEnv().ANTHROPIC_API_KEY;
  if (!key)
    throw new AppError('INVALID', 'The AI brain is off. Add your Claude API key to turn it on.');
  client ??= new Anthropic({ apiKey: key, maxRetries: 2, timeout: 60_000 });
  return client;
}

type Turn = { role: 'user' | 'assistant'; content: string };

async function call(params: {
  system: string;
  messages: Turn[];
  maxTokens: number;
  format?: Anthropic.JSONOutputFormat;
}): Promise<string> {
  try {
    const response = await getClient().messages.create({
      model: MODELS[readEnv().AI_MODEL ?? 'haiku'],
      max_tokens: params.maxTokens,
      system: [{ type: 'text', text: params.system, cache_control: { type: 'ephemeral' } }],
      messages: params.messages,
      // Short, conversational replies don't need deep reasoning.
      output_config: { effort: 'low', ...(params.format ? { format: params.format } : {}) }
    });
    if (response.stop_reason === 'refusal') {
      return 'I can’t help with that one. Try asking another way.';
    }
    const text = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
    if (!text) throw new AppError('UPSTREAM', 'The AI returned an empty reply');
    return text;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error instanceof Anthropic.AuthenticationError) {
      throw new AppError(
        'INVALID',
        'Claude didn’t accept the API key. Check ANTHROPIC_API_KEY in Vercel.'
      );
    }
    if (error instanceof Anthropic.PermissionDeniedError) {
      throw new AppError(
        'INVALID',
        'Your Claude account can’t use this model. Check your plan or credit.'
      );
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw new AppError(
        'INVALID',
        'The AI is busy or your monthly limit was reached. Try again later.'
      );
    }
    if (error instanceof Anthropic.BadRequestError && /credit/i.test(error.message)) {
      throw new AppError(
        'INVALID',
        'Your Claude account is out of credit. Add credit in the Claude Console.'
      );
    }
    throw new AppError('UPSTREAM', 'The AI didn’t answer', { cause: error });
  }
}

export function aiReply(system: string, messages: Turn[]): Promise<string> {
  return call({ system, messages, maxTokens: 1200 });
}

export async function aiJson<T>(
  system: string,
  messages: Turn[],
  schema: Record<string, unknown>,
  parse: (value: unknown) => T
): Promise<T> {
  const text = await call({
    system,
    messages,
    maxTokens: 2000,
    format: { type: 'json_schema', schema }
  });
  try {
    return parse(JSON.parse(text));
  } catch (cause) {
    throw new AppError('UPSTREAM', 'The AI reply wasn’t in the expected shape', { cause });
  }
}
