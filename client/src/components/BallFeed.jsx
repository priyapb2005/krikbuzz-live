import React from 'react';
import { Sparkles, Radio } from 'lucide-react';

function badgeTone(ball) {
  if (ball.isWicket) return 'wicket';
  if (ball.runsOffBat === 6 && !ball.extraType) return 'six';
  if (ball.runsOffBat === 4 && !ball.extraType) return 'four';
  if (ball.extraType) return 'extra';
  return '';
}

export default function BallFeed({ balls, summaries, loading }) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <div className="panel-body">
      <div className="feed-header">
        <div>
          <h2 className="panel-title">Ball-by-ball commentary</h2>
          <p className="panel-subtitle">Live feed updates first; AI commentary streams in without blocking</p>
        </div>
        <span className="meta-tag mono">{balls.length} balls</span>
      </div>

      {summaries && summaries.length > 0 && (
        <div aria-label="AI innings summaries">
          {[...summaries].reverse().map((s) => (
            <article key={`${s.loopNumber}-${s.innings}`} className="summary-card">
              <div className="summary-card-head">
                <span className="summary-badge">
                  <Sparkles size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  Innings {s.innings} AI Summary
                </span>
                <span className="panel-subtitle">{s.provider}</span>
              </div>
              <p className="summary-headline">{s.headline}</p>
              <ul className="summary-list">
                {s.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      )}

      {loading ? (
        <div className="empty-state">
          <div className="skeleton" style={{ width: '90%', height: 42 }} />
          <div className="skeleton" style={{ width: '90%', height: 42 }} />
          <div className="skeleton" style={{ width: '90%', height: 42 }} />
        </div>
      ) : ordered.length === 0 ? (
        <div className="empty-state">
          <Radio size={26} />
          <p>Waiting for the first ball to be bowled...</p>
        </div>
      ) : (
        <div className="ball-list" role="feed" aria-label="Deliveries feed">
          {ordered.slice(0, 60).map((ball) => (
            <article key={ball.seq} className="ball-item">
              <div className="ball-over-col">
                <span className="ball-over-num mono">{ball.overBallLabel}</span>
                <span className="ball-seq-tag mono">#{ball.seq}</span>
              </div>
              <div className={`ball-badge-lg ${badgeTone(ball)}`} aria-label={`Result: ${ball.eventLabel}`}>
                {ball.eventLabel}
              </div>
              <div className="ball-main">
                <div className="ball-headline">
                  <span className="ball-matchup">
                    {ball.bowler} to {ball.batter}
                  </span>
                  <span className="ball-score-snap mono">
                    Inn {ball.innings} · {ball.scoreRuns}/{ball.scoreWickets}
                  </span>
                </div>
                {ball.commentary ? (
                  <p className="ball-commentary">{ball.commentary}</p>
                ) : (
                  <p className="ball-commentary pending">Generating grounded commentary...</p>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
