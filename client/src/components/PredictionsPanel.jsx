import React, { useState } from 'react';
import { Trophy, Lock, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../api.js';

const BUCKETS = [
  { id: '0-5', label: 'Tight over' },
  { id: '6-10', label: 'Steady flow' },
  { id: '11+', label: 'Big over' },
];

export default function PredictionsPanel({
  matchId,
  scorecard,
  user,
  token,
  leaderboard,
  myPredictions,
  onAuthPrompt,
  onPredictionSaved,
}) {
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const openWindow = scorecard?.openPrediction;
  const alreadyPredictedForOpen = openWindow
    ? myPredictions.find(
        (p) =>
          p.isCurrentLoop &&
          p.innings === openWindow.innings &&
          p.over === openWindow.over,
      )
    : null;

  async function handleSubmit() {
    if (!user || !token) {
      onAuthPrompt();
      return;
    }
    if (!openWindow) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      const data = await apiFetch(`/api/matches/${matchId}/predictions`, {
        method: 'POST',
        token,
        body: {
          innings: openWindow.innings,
          over: openWindow.over,
          bucket: selectedBucket,
        },
      });
      setFeedback({
        type: 'success',
        text: `Locked in ${selectedBucket} runs for Inn ${openWindow.innings}, Over ${openWindow.over}!`,
      });
      onPredictionSaved(data.prediction);
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="panel-body">
      <div className="feed-header">
        <div>
          <h2 className="panel-title">Over predictions</h2>
          <p className="panel-subtitle">10 pts exact bucket · 3 pts adjacent bucket · locks when over starts</p>
        </div>
      </div>

      <div className="pred-box">
        {openWindow ? (
          <>
            <div className="pred-head">
              <span className="pred-target">
                Innings {openWindow.innings} · Over {openWindow.over}
              </span>
              {alreadyPredictedForOpen ? (
                <span className="meta-tag">
                  <CheckCircle2 size={12} style={{ verticalAlign: '-2px', marginRight: 3 }} />
                  Picked {alreadyPredictedForOpen.bucket}
                </span>
              ) : (
                <span className="panel-subtitle">Open now</span>
              )}
            </div>

            <div className="bucket-grid" role="radiogroup" aria-label="Predicted runs bucket">
              {BUCKETS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  role="radio"
                  aria-checked={selectedBucket === b.id}
                  className={`bucket-btn ${selectedBucket === b.id ? 'selected' : ''}`}
                  disabled={Boolean(alreadyPredictedForOpen) || submitting}
                  onClick={() => setSelectedBucket(b.id)}
                >
                  <span className="bucket-value">{b.id}</span>
                  <span className="bucket-label">{b.label}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn-primary"
              disabled={Boolean(alreadyPredictedForOpen) || submitting}
              onClick={handleSubmit}
            >
              {alreadyPredictedForOpen
                ? `Prediction locked (${alreadyPredictedForOpen.bucket})`
                : !user
                  ? 'Sign in to submit prediction'
                  : submitting
                    ? 'Submitting...'
                    : `Predict ${selectedBucket} runs for Over ${openWindow.over}`}
            </button>
          </>
        ) : (
          <div className="empty-state" style={{ padding: '12px 6px' }}>
            <Lock size={20} />
            <p>All overs in this match are locked or complete. A new loop starts shortly.</p>
          </div>
        )}

        {feedback && (
          <div className={`feedback-msg ${feedback.type}`} role="status">
            {feedback.text}
          </div>
        )}
      </div>

      <h3 className="section-subhead" style={{ marginTop: 4 }}>
        <Trophy size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
        Live Leaderboard
      </h3>

      {leaderboard.length === 0 ? (
        <div className="empty-state" style={{ padding: '16px 8px' }}>
          <p>No predictions scored yet. Predict the next over to claim #1.</p>
        </div>
      ) : (
        <div>
          {leaderboard.map((row) => (
            <div
              key={row.userId}
              className={`rank-row ${user?.id === row.userId ? 'me' : ''}`}
            >
              <span className={`rank-num ${row.rank <= 3 ? `top${row.rank}` : ''}`}>{row.rank}</span>
              <div>
                <div className="rank-name">
                  {row.name}
                  {user?.id === row.userId ? ' (you)' : ''}
                </div>
                <div className="rank-meta">
                  {row.exactHits} exact · {row.adjacentHits} close · {row.pending} pending
                </div>
              </div>
              <span className="rank-pts">{row.points} pts</span>
            </div>
          ))}
        </div>
      )}

      {user && myPredictions.length > 0 && (
        <>
          <h3 className="section-subhead">Your recent picks</h3>
          <div>
            {myPredictions.slice(0, 6).map((p) => (
              <div key={p.id} className="pred-history-item">
                <span>
                  Inn {p.innings}, Ov {p.over} · picked <strong className="mono">{p.bucket}</strong>
                  {p.status === 'scored' && (
                    <span className="panel-subtitle"> (actual {p.actualRuns} runs, {p.actualBucket})</span>
                  )}
                </span>
                {p.status === 'scored' ? (
                  <span className={`pts-pill hit${p.pointsAwarded}`}>+{p.pointsAwarded} pts</span>
                ) : (
                  <span className="pts-pill">Pending</span>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
