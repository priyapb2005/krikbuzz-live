import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Sparkles, Volume2 } from 'lucide-react';
import { apiFetch } from '../api.js';

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current run rate?',
  'How many runs in over 1?',
  'How many sixes and fours?',
  'What is the weather tomorrow?',
];

export default function AskMatchPanel({ matchId, token }) {
  const [question, setQuestion] = useState('');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState(null);
  const endRef = useRef(null);
  const recognitionRef = useRef(null);

  const SpeechRecognition =
    typeof window !== 'undefined'
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [items.length, loading]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  async function submitQuestion(qText) {
    const trimmed = String(qText || '').trim();
    if (!trimmed || loading) return;

    setLoading(true);
    setVoiceError(null);
    setQuestion('');
    const id = `${Date.now()}-${Math.random()}`;
    setItems((prev) => [...prev, { id, question: trimmed, answer: null }]);

    try {
      const data = await apiFetch(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        token,
        body: { question: trimmed },
      });
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...data } : item)),
      );
    } catch (err) {
      setItems((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, answer: err.message, error: true, refused: false, sources: [] }
            : item,
        ),
      );
    } finally {
      setLoading(false);
    }
  }

  function handleVoiceToggle() {
    if (!SpeechRecognition) {
      setVoiceError('Voice input is not supported in this browser.');
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    setVoiceError(null);
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = (e) => {
      setListening(false);
      if (e.error !== 'no-speech') {
        setVoiceError(`Voice error: ${e.error}`);
      }
    };
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) {
        setQuestion(transcript);
        submitQuestion(transcript);
      }
    };

    recognitionRef.current = recognition;
    recognition.start();
  }

  function speakAnswer(text) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'en-IN';
    window.speechSynthesis.speak(utter);
  }

  return (
    <div className="side-panel-inner">
      <div className="scroll-area" aria-live="polite" aria-label="Ask the match answers">
        {items.length === 0 ? (
          <div className="empty-state" style={{ textAlign: 'left', alignItems: 'stretch' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--brand)', fontWeight: 700 }}>
              <Sparkles size={16} />
              <span>Grounded Match Q&amp;A</span>
            </div>
            <p>
              Answers are strictly verified against stored ball-by-ball match data. Out-of-scope questions are refused so no stat is ever invented.
            </p>
            <div className="quick-prompts" style={{ marginTop: 6 }}>
              {SUGGESTED_QUESTIONS.map((sq) => (
                <button
                  key={sq}
                  type="button"
                  className="chip-btn"
                  onClick={() => submitQuestion(sq)}
                >
                  {sq}
                </button>
              ))}
            </div>
          </div>
        ) : (
          items.map((item) => (
            <div key={item.id} className="qa-item">
              <div className="qa-q">{item.question}</div>
              <div className={`qa-a ${item.error ? 'errored' : item.refused ? 'refused' : ''}`}>
                {item.answer === null ? (
                  <span className="panel-subtitle">Checking stored match data...</span>
                ) : (
                  <>
                    <p>{item.answer}</p>
                    <div className="qa-meta">
                      <span className={`meta-tag ${item.error ? 'err' : item.refused ? 'warn' : ''}`}>
                        {item.error
                          ? 'Request error'
                          : item.refused
                            ? 'Refused (out of scope)'
                            : 'Grounded fact'}
                      </span>
                      {item.sources?.map((src) => (
                        <span key={src} className="meta-tag">{src}</span>
                      ))}
                      {!item.error && typeof window !== 'undefined' && 'speechSynthesis' in window && (
                        <button
                          type="button"
                          className="chip-btn"
                          style={{ padding: '1px 6px', fontSize: 10.5 }}
                          onClick={() => speakAnswer(item.answer)}
                          aria-label="Read answer aloud"
                        >
                          <Volume2 size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                          Listen
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form
        className="composer-form"
        onSubmit={(e) => {
          e.preventDefault();
          submitQuestion(question);
        }}
      >
        {voiceError && (
          <div className="feedback-msg error" role="alert" style={{ marginTop: 0 }}>
            {voiceError}
          </div>
        )}
        <div className="composer-row">
          <label htmlFor="ask-input" className="sr-only">Ask a question about this match</label>
          <input
            id="ask-input"
            type="text"
            className="text-input"
            placeholder="Ask: who is the top scorer?"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={loading}
          />
          <button
            type="button"
            className={`mic-btn ${listening ? 'listening' : ''}`}
            onClick={handleVoiceToggle}
            aria-label={listening ? 'Stop voice input' : 'Ask by voice'}
            title={listening ? 'Listening... click to stop' : 'Ask by voice'}
          >
            {listening ? <MicOff size={16} /> : <Mic size={16} />}
          </button>
          <button type="submit" className="send-btn" disabled={loading || !question.trim()}>
            <Send size={15} />
          </button>
        </div>
        <span className="panel-subtitle" style={{ fontSize: 11 }}>
          Zero hallucinations · Verified against SQLite deliveries
        </span>
      </form>
    </div>
  );
}
