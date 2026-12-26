import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';

interface AskAIPanelProps {
  matchId: string;
  matchTitle?: string;
}

interface QAItem {
  id: number;
  question: string;
  answer: string;
  source: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const SUGGESTED_QUESTIONS = [
  'What is the current score?',
  'Who is batting now?',
  'What is the current run rate?',
  'Who scored the most runs?',
  'What happened in the previous over?',
  'How many wickets have fallen?',
];

export function AskAIPanel({ matchId, matchTitle }: AskAIPanelProps) {
  const [question, setQuestion] = useState('');
  const [items, setItems] = useState<QAItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [error, setError] = useState('');
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    setVoiceSupported(Boolean(getSpeechRecognitionCtor()));
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const askQuestion = async (rawQ: string) => {
    const clean = rawQ.trim();
    if (!clean) return;
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<{ answer: string; source: string }>(
        `/api/matches/${encodeURIComponent(matchId)}/ask`,
        {
          method: 'POST',
          body: JSON.stringify({ question: clean }),
        },
      );
      setItems((prev) => [
        { id: Date.now(), question: clean, answer: data.answer, source: data.source },
        ...prev,
      ]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to answer your question right now.');
    } finally {
      setLoading(false);
    }
  };

  const toggleVoice = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input is not supported in this browser.');
      return;
    }
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    setError('');
    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim() || '';
      if (transcript) {
        setQuestion(transcript);
        void askQuestion(transcript);
      }
    };
    recognition.onerror = (event) => {
      if (event.error !== 'aborted') {
        setError('Could not capture voice input. Please try again or type your question.');
      }
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
    };
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void askQuestion(question);
  };

  return (
    <div className="rounded-xl bg-[#0D1424] border border-slate-800 p-6 space-y-5">
      <div>
        <h3 className="font-display text-xl font-bold text-white">Ask the Match</h3>
        <p className="text-sm text-slate-400 mt-1">
          Every answer is grounded strictly in verified database stats
          {matchTitle ? ` for ${matchTitle}` : ''}.
        </p>
      </div>

      {/* Quick question chips */}
      <div className="flex flex-wrap gap-2">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => void askQuestion(q)}
            className="px-3 py-1.5 rounded-lg bg-[#070B14] hover:bg-slate-800 border border-slate-700/80 text-xs text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2.5">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={300}
          placeholder={
            listening
              ? 'Listening for your cricket question...'
              : 'Ask about score, batters, bowler, run rate, wickets, or last over...'
          }
          aria-label="Ask a question about the match"
          className="flex-1 px-4 py-2.5 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
        />
        {voiceSupported && (
          <button
            type="button"
            onClick={toggleVoice}
            disabled={loading}
            aria-label={listening ? 'Stop voice input' : 'Ask with voice'}
            aria-pressed={listening}
            title={listening ? 'Stop listening' : 'Ask with voice'}
            className={`inline-flex items-center justify-center px-3.5 py-2.5 rounded-lg border text-sm font-medium transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
              listening
                ? 'bg-rose-500/20 border-rose-400 text-rose-300'
                : 'bg-[#070B14] hover:bg-slate-800 border-slate-700 text-slate-200'
            }`}
          >
            {listening ? (
              <MicOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Mic className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        )}
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition-colors disabled:opacity-50 cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" aria-hidden="true" />
          {loading ? 'Checking...' : 'Ask'}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="rounded-lg bg-rose-500/10 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-300"
        >
          {error}
        </div>
      )}

      {/* Answers */}
      <div className="space-y-3">
        {items.length === 0 ? (
          <div className="rounded-lg bg-[#070B14] border border-slate-800/80 p-5 text-sm text-slate-400">
            Select a suggested question above{voiceSupported ? ', tap the mic,' : ''} or type your own to inspect verified match stats.
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className="rounded-xl bg-[#070B14] border border-slate-800 p-4 space-y-2 animate-ball-enter"
            >
              <p className="text-xs font-medium text-slate-400">Q: {item.question}</p>
              <p className="text-sm text-slate-100 leading-relaxed">{item.answer}</p>
              <p className="text-[11px] text-slate-500">
                Source: {item.source === 'gemini' ? 'Gemini verified stats' : 'Verified match stats'}
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
