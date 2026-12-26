import { GoogleGenAI } from '@google/genai';
import {
  generateDeterministicCommentary,
  moderateMessageConservative,
  type ExtraType,
  type WicketType,
} from '../shared/cricket.ts';

const apiKey = process.env['GEMINI_API_KEY'];

const PRIMARY_MODEL = process.env['GEMINI_MODEL']?.trim() || 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-helium';

const ai = apiKey
  ? new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

// Per-model circuit breaker so a 429 quota error never hangs user requests
const modelCooldownUntil = new Map<string, number>();

function isModelAvailable(model: string): boolean {
  const until = modelCooldownUntil.get(model) ?? 0;
  return Date.now() >= until;
}

function recordModelError(model: string, err: unknown): void {
  const status = (err as { status?: number })?.status;
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 429 || msg.includes('429') || msg.toLowerCase().includes('rate limit')) {
    // Pause this model for 5 minutes so we fail fast instead of burning retries
    modelCooldownUntil.set(model, Date.now() + 5 * 60 * 1000);
    console.warn(`Gemini model ${model} rate-limited (cooldown 5m).`);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('AI request timed out')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function runGeminiInteraction(
  params: Omit<Parameters<NonNullable<typeof ai>['interactions']['create']>[0], 'model'>,
  timeoutMs: number,
  preferredModel = PRIMARY_MODEL,
): Promise<string | null> {
  if (!ai) return null;
  const candidates =
    preferredModel === FALLBACK_MODEL
      ? [preferredModel, PRIMARY_MODEL]
      : [preferredModel, FALLBACK_MODEL];

  for (const model of candidates) {
    if (!isModelAvailable(model)) continue;
    try {
      const interaction = (await withTimeout(
        ai.interactions.create({
          ...params,
          model,
          store: false,
        } as Parameters<NonNullable<typeof ai>['interactions']['create']>[0]),
        timeoutMs,
      )) as { output_text?: string };

      const text = interaction.output_text?.trim();
      if (text) return text;
    } catch (err) {
      recordModelError(model, err);
    }
  }
  return null;
}

export async function generateBallCommentary(input: {
  matchTitle: string;
  overNumber: number;
  ballInOver: number;
  batterName: string;
  bowlerName: string;
  runsBatter: number;
  runsExtras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: WicketType;
  isFour: boolean;
  isSix: boolean;
  scoreSummary: string;
}): Promise<{ text: string; source: 'gemini' | 'deterministic' }> {
  const fallback = generateDeterministicCommentary(input);
  if (!ai) {
    return { text: fallback, source: 'deterministic' };
  }

  const prompt = [
    `Match: ${input.matchTitle}`,
    `Score after ball: ${input.scoreSummary}`,
    `Over ${input.overNumber}.${input.ballInOver}`,
    `Bowler: ${input.bowlerName}`,
    `Batter: ${input.batterName}`,
    `Runs off bat: ${input.runsBatter}`,
    `Extras: ${input.runsExtras} (${input.extraType ?? 'none'})`,
    `Wicket: ${input.isWicket ? `YES (${input.wicketType})` : 'NO'}`,
    `Boundary: ${input.isSix ? 'SIX' : input.isFour ? 'FOUR' : 'NO'}`,
    `Write ONE punchy broadcast cricket commentary sentence (max 20 words) using ONLY these verified facts. Do not invent fielders, shot speeds, or events.`,
  ].join('\n');

  const text = await runGeminiInteraction(
    {
      input: prompt,
      system_instruction:
        'You are a concise, accurate cricket broadcaster. Never invent events, players, or facts not explicitly supplied.',
    },
    6500,
    PRIMARY_MODEL,
  );

  if (!text) {
    return { text: fallback, source: 'deterministic' };
  }
  return {
    text: text.replace(/^["']|["']$/g, '').slice(0, 220),
    source: 'gemini',
  };
}

export async function moderateChatMessage(text: string): Promise<{
  allowed: boolean;
  reason?: string;
  source: 'gemini' | 'conservative';
}> {
  // Always run fast deterministic filter first
  const baseline = moderateMessageConservative(text);
  if (!baseline.allowed) {
    return { ...baseline, source: 'conservative' };
  }

  if (!ai) {
    return { allowed: true, source: 'conservative' };
  }

  const raw = await runGeminiInteraction(
    {
      input: `Evaluate this cricket fan chat message for harassment, hate speech, profanity, slurs, threats, sexual content, or spam:\n"${text}"`,
      system_instruction:
        'You are a strict sports chat moderator. Normal passionate cricket banter, cheers, predictions, and respectful criticism of gameplay are ALLOWED. Abusive language, insults targeting people, slurs, profanity, threats, hate speech, or spam are NOT allowed.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            allowed: { type: 'boolean' },
            reason: { type: 'string' },
          },
          required: ['allowed', 'reason'],
        },
      },
    },
    5000,
    PRIMARY_MODEL,
  );

  if (!raw) return { allowed: true, source: 'conservative' };
  try {
    const parsed = JSON.parse(raw) as { allowed: boolean; reason?: string };
    return {
      allowed: Boolean(parsed.allowed),
      reason: parsed.allowed
        ? undefined
        : parsed.reason || 'Message flagged as abusive or inappropriate by moderation.',
      source: 'gemini',
    };
  } catch {
    return { ...baseline, source: 'conservative' };
  }
}

export interface VerifiedMatchFacts {
  title: string;
  series: string;
  format: string;
  venue: string;
  status: string;
  oversLimit: number;
  resultSummary: string | null;
  currentInnings: {
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    extras: number;
    wides: number;
    noBalls: number;
    target: number | null;
    runsNeeded: number | null;
    ballsRemaining: number;
  } | null;
  striker: { name: string; runs: number; ballsFaced: number } | null;
  nonStriker: { name: string; runs: number; ballsFaced: number } | null;
  currentBowler: { name: string; wickets: number; runsConceded: number; overs: string } | null;
  topBatter: { name: string; runs: number; ballsFaced: number; fours?: number; sixes?: number } | null;
  topBowler: { name: string; wickets: number; runsConceded: number; overs: string } | null;
  lastOverSummary: { overNumber: number; runs: number; wickets: number; balls: string[] } | null;
}

export function answerMatchQuestionDeterministic(
  question: string,
  facts: VerifiedMatchFacts,
): string {
  const q = question.toLowerCase();
  const inn = facts.currentInnings;
  if (!inn) {
    return 'No live innings data is available for this match yet.';
  }

  // Explicitly refuse clearly out-of-scope questions
  const outOfScopePatterns =
    /\b(weather|rain|temperature|forecast|stock|bitcoin|crypto|election|president|prime minister|recipe|joke|poem|movie|song|code|python|javascript|world cup 2011|world cup 2019|world cup 2023|who will win|predict the winner|salary|net worth)\b/;
  if (outOfScopePatterns.test(q)) {
    return 'I can only answer questions using the stored data for this match. That information is not available.';
  }

  if (q.includes('score') || q.includes('total') || q.includes('status')) {
    return `${inn.battingTeam} are currently ${inn.runs}/${inn.wickets} in ${inn.overs} overs (run rate ${inn.runRate}).`;
  }
  if (q.includes('batting') || q.includes('crease') || q.includes('striker') || q.includes('batter')) {
    return `Currently batting: ${facts.striker?.name ?? 'Unavailable'} (${facts.striker?.runs ?? 0} off ${facts.striker?.ballsFaced ?? 0}) and ${facts.nonStriker?.name ?? 'Unavailable'} (${facts.nonStriker?.runs ?? 0} off ${facts.nonStriker?.ballsFaced ?? 0}).`;
  }
  if (q.includes('top bowler') || q.includes('best bowler') || q.includes('most wickets')) {
    const b = facts.topBowler;
    return b
      ? `${b.name} leads the bowling with ${b.wickets}/${b.runsConceded} in ${b.overs} overs.`
      : 'No bowling figures are recorded yet.';
  }
  if (q.includes('bowler') || q.includes('bowling')) {
    const b = facts.currentBowler;
    return b
      ? `${b.name} is bowling with figures of ${b.wickets}/${b.runsConceded} (${b.overs} overs).`
      : 'No active bowler data is available yet.';
  }
  if (q.includes('need') || q.includes('target') || q.includes('chase') || q.includes('required')) {
    if (inn.target !== null) {
      return `${inn.battingTeam} need ${inn.runsNeeded ?? 0} more runs from ${inn.ballsRemaining} balls to reach the target of ${inn.target}.`;
    }
    return 'This is the first innings, so no chase target has been set yet.';
  }
  if (q.includes('run rate') || q.includes('rr')) {
    return `The current run rate is ${inn.runRate} runs per over.`;
  }
  if (q.includes('extra') || q.includes('wide') || q.includes('no ball') || q.includes('no-ball')) {
    return `${inn.extras} extras so far (${inn.wides} wides, ${inn.noBalls} no-balls).`;
  }
  if (q.includes('venue') || q.includes('stadium') || q.includes('ground') || q.includes('where')) {
    return `${facts.title} is being played at ${facts.venue}.`;
  }
  if (q.includes('wicket')) {
    return `${inn.wickets} wicket${inn.wickets === 1 ? '' : 's'} have fallen in the current innings (${inn.overs} overs).`;
  }
  if (q.includes('last over') || q.includes('previous over')) {
    const last = facts.lastOverSummary;
    return last
      ? `Over ${last.overNumber} yielded ${last.runs} run${last.runs === 1 ? '' : 's'} and ${last.wickets} wicket${last.wickets === 1 ? '' : 's'} (${last.balls.join(' ')}).`
      : 'No completed over is available yet.';
  }
  if (q.includes('most runs') || q.includes('top scorer') || q.includes('highest')) {
    const top = facts.topBatter;
    return top
      ? `${top.name} is the top scorer with ${top.runs} runs off ${top.ballsFaced} balls.`
      : 'No batter has scored runs yet.';
  }
  if (q.includes('over')) {
    return `The innings is at ${inn.overs} overs out of ${facts.oversLimit} (${inn.ballsRemaining} legal balls remaining).`;
  }

  return 'I can only answer questions using the stored data for this match (score, batters, bowler, target, run rate, extras, wickets, venue, top scorer, or last over). That specific information is not available.';
}

export async function answerMatchQuestion(
  question: string,
  verifiedFactsJson: string,
): Promise<{ answer: string; source: 'gemini' | 'deterministic' }> {
  const facts = JSON.parse(verifiedFactsJson) as VerifiedMatchFacts;
  const fallback = () => answerMatchQuestionDeterministic(question, facts);

  if (!ai) {
    return { answer: fallback(), source: 'deterministic' };
  }

  const text = await runGeminiInteraction(
    {
      input: `Verified Match Data (JSON):\n${verifiedFactsJson}\n\nFan Question: ${question}`,
      system_instruction:
        'You are Ask the Match AI for KRIKBUZZ LIVE. Answer ONLY using the verified match JSON provided. NEVER invent scores, player names, wickets, weather, future outcomes, or facts not in the JSON. Keep answers crisp, friendly, and 1-2 sentences. If the question cannot be answered from the provided JSON or is unrelated to this match, explicitly say: "That information is not available in the stored data for this match."',
    },
    7500,
    PRIMARY_MODEL,
  );

  if (!text) {
    return { answer: fallback(), source: 'deterministic' };
  }
  return { answer: text, source: 'gemini' };
}

export interface InningsSummaryInput {
  matchTitle: string;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number | string;
  extras: number;
  target: number | null;
  fours: number;
  sixes: number;
  topBatter: { name: string; runs: number; ballsFaced: number } | null;
  topBowler: { name: string; wickets: number; runsConceded: number; overs: string } | null;
}

export interface InningsSummaryResult {
  inningsNumber: number;
  battingTeam: string;
  summary: string;
  highlights: string[];
  source: 'gemini' | 'deterministic';
  generatedAt: string;
}

export function buildDeterministicInningsSummary(
  input: InningsSummaryInput,
): InningsSummaryResult {
  const highlights: string[] = [];
  if (input.topBatter) {
    highlights.push(
      `${input.topBatter.name} led the batting with ${input.topBatter.runs} runs off ${input.topBatter.ballsFaced} balls.`,
    );
  } else {
    highlights.push(`${input.battingTeam} posted ${input.runs}/${input.wickets} at ${input.runRate} runs per over.`);
  }
  if (input.topBowler) {
    highlights.push(
      `${input.topBowler.name} topped the attack with ${input.topBowler.wickets}/${input.topBowler.runsConceded} in ${input.topBowler.overs} overs.`,
    );
  } else {
    highlights.push(`${input.bowlingTeam} conceded ${input.extras} extras across ${input.overs} overs.`);
  }
  highlights.push(
    `The innings produced ${input.fours} four${input.fours === 1 ? '' : 's'} and ${input.sixes} six${input.sixes === 1 ? '' : 'es'} (${input.extras} extras).`,
  );

  const summary =
    input.inningsNumber === 1
      ? `${input.battingTeam} finished on ${input.runs}/${input.wickets} in ${input.overs} overs (RR ${input.runRate}), setting ${input.bowlingTeam} a target of ${input.runs + 1}.`
      : `${input.battingTeam} finished on ${input.runs}/${input.wickets} in ${input.overs} overs (RR ${input.runRate}).`;

  return {
    inningsNumber: input.inningsNumber,
    battingTeam: input.battingTeam,
    summary,
    highlights: highlights.slice(0, 3),
    source: 'deterministic',
    generatedAt: new Date().toISOString(),
  };
}

export async function generateInningsSummary(
  input: InningsSummaryInput,
): Promise<InningsSummaryResult> {
  const fallback = buildDeterministicInningsSummary(input);
  if (!ai) return fallback;

  const raw = await runGeminiInteraction(
    {
      input: `Verified Innings Data:\n${JSON.stringify(input)}\n\nReturn a concise summary sentence and exactly 3 factual highlight bullets using ONLY the numbers and player names provided.`,
      system_instruction:
        'You are a cricket analyst summarizing an innings strictly from the provided verified JSON. Never invent events, players, or numbers.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            highlights: {
              type: 'array',
              items: { type: 'string' },
            },
          },
          required: ['summary', 'highlights'],
        },
      },
    },
    8000,
    PRIMARY_MODEL,
  );

  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as { summary?: string; highlights?: unknown };
    const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
    const highlights = Array.isArray(parsed.highlights)
      ? parsed.highlights
          .map((h) => (typeof h === 'string' ? h.trim() : ''))
          .filter(Boolean)
          .slice(0, 3)
      : [];
    if (!summary || highlights.length < 3) return fallback;
    return {
      inningsNumber: input.inningsNumber,
      battingTeam: input.battingTeam,
      summary,
      highlights,
      source: 'gemini',
      generatedAt: new Date().toISOString(),
    };
  } catch {
    return fallback;
  }
}
