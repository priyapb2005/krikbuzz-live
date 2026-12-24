import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../api.js';

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function ChatPanel({ matchId, messages, user, token, onAuthPrompt }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!user || !token) {
      onAuthPrompt();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      await apiFetch(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        token,
        body: { text: trimmed },
      });
      setText('');
    } catch (err) {
      if (err.status === 422) {
        setError({ type: 'moderation', text: err.message });
      } else if (err.status === 429) {
        setError({ type: 'rate', text: err.message });
      } else {
        setError({ type: 'error', text: err.message });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="side-panel-inner">
      <div className="scroll-area" role="log" aria-live="polite" aria-label="Live fan chat">
        {messages.length === 0 ? (
          <div className="empty-state">
            <MessageSquare size={24} />
            <p>Start the match banter. AI moderation keeps chat respectful.</p>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`chat-msg ${user?.id === m.userId ? 'mine' : ''}`}>
              <div className="chat-msg-head">
                <span className="chat-author">
                  {m.userName}
                  {m.userRole === 'admin' && (
                    <span className="role-tag" style={{ marginLeft: 5 }}>Admin</span>
                  )}
                </span>
                <span className="chat-time mono">{formatTime(m.createdAt)}</span>
              </div>
              <p className="chat-text">{m.text}</p>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form className="composer-form" onSubmit={handleSubmit}>
        {error && (
          <div className="feedback-msg error" role="alert" style={{ marginTop: 0 }}>
            <ShieldAlert size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            {error.text}
          </div>
        )}
        <div className="composer-row">
          <label htmlFor="chat-input" className="sr-only">Send a fan chat message</label>
          <input
            id="chat-input"
            type="text"
            className="text-input"
            placeholder={user ? 'Say something about the match...' : 'Sign in to join fan chat...'}
            maxLength={400}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={sending}
          />
          <button type="submit" className="send-btn" disabled={sending || (!text.trim() && Boolean(user))}>
            <Send size={15} />
          </button>
        </div>
        <span className="panel-subtitle" style={{ fontSize: 11 }}>
          Limit: 5 messages / 10s · AI-moderated
        </span>
      </form>
    </div>
  );
}
