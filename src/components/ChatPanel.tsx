import React, { useEffect, useRef, useState } from 'react';
import { Send, ShieldAlert } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import type { ChatMessageDTO, UserDTO } from '../types';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessageDTO[];
  user: UserDTO | null;
  onOpenAuth: () => void;
  onMessageAccepted: (msg: ChatMessageDTO) => void;
}

export function ChatPanel({
  matchId,
  messages,
  user,
  onOpenAuth,
  onMessageAccepted,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;

    setSending(true);
    setWarning(null);
    try {
      const data = await apiFetch<{ message: ChatMessageDTO }>(
        `/api/matches/${encodeURIComponent(matchId)}/chat`,
        {
          method: 'POST',
          body: JSON.stringify({ text: clean }),
        },
      );
      setText('');
      onMessageAccepted(data.message);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setWarning(`Moderation notice: ${err.message}`);
        } else if (err.status === 429) {
          setWarning(err.message);
        } else {
          setWarning(err.message);
        }
      } else {
        setWarning('Could not send message. Check your connection and try again.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="rounded-xl bg-[#0D1424] border border-slate-800 flex flex-col h-[500px] overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-bold text-white">Live Fan Chat</h3>
          <p className="text-xs text-slate-400">
            AI-moderated discussion · Max 5 messages per 10 seconds
          </p>
        </div>
        <span className="font-mono text-xs text-slate-400 tabular-nums">
          {messages.length} msgs
        </span>
      </div>

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-center">
            <div className="max-w-xs">
              <p className="text-sm font-medium text-white">Start the match conversation</p>
              <p className="text-xs text-slate-400 mt-1">
                Share your reactions, cheer your team, and discuss predictions respectfully.
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = user?.id === msg.userId;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-2 text-[11px] text-slate-400 mb-1">
                  <span className={isMine ? 'text-emerald-400 font-medium' : 'font-medium text-slate-300'}>
                    {msg.userName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <div
                  className={`max-w-[82%] px-3.5 py-2 rounded-xl text-sm leading-relaxed break-words ${
                    isMine
                      ? 'bg-emerald-500/20 text-emerald-50 border border-emerald-500/35'
                      : 'bg-[#070B14] text-slate-200 border border-slate-800'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Warning banner */}
      {warning && (
        <div
          role="alert"
          className="mx-4 mb-2 px-3.5 py-2.5 rounded-lg bg-amber-500/12 border border-amber-500/40 text-xs text-amber-200 flex items-start gap-2"
        >
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{warning}</span>
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSend}
        className="p-3.5 border-t border-slate-800 bg-[#0B1120] flex items-center gap-2.5"
      >
        {user ? (
          <>
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={400}
              placeholder="Write a message to fans..."
              aria-label="Chat message"
              className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#070B14] border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send message"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition-colors disabled:opacity-50 cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="w-full py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer"
          >
            Sign In to Join Live Chat
          </button>
        )}
      </form>
    </div>
  );
}
