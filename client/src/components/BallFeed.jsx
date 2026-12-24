import React from 'react';
import { Sparkles, Radio } from 'lucide-react';
import ManhattanChart from './ManhattanChart.jsx';
import { formatBallCommentary } from '../hinglish.js';

function badgeTone(ball) {
  if (ball.isWicket) return 'wicket';
  if (ball.runsOffBat === 6 && !ball.extraType) return 'six';
  if (ball.runsOffBat === 4 && !ball.extraType) return 'four';
  if (ball.extraType) return 'extra';
  return '';
}

function rowTone(ball) {
  if (ball.isWicket) return 'row-wicket';
  if (ball.runsOffBat === 6 && !ball.extraType) return 'row-six';
  if (ball.runsOffBat === 4 && !ball.extraType) return 'row-four';
  return '';
}

export default function BallFeed({ balls, summaries, scorecard, lang, loading }) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq).slice(0, 60);

  // Build lookup of over summaries for authentic end-of-over divider strips
  const overMap = new Map();
  if (scorecard) {
    for (const innNum of [1, 2]) {
      const inn = scorecard.innings[innNum];
      for (const ov of inn.oversBreakdown || []) {
        overMap.set(`${innNum}-${ov.over}`, {
          ...ov,
          teamCode: inn.team.code,
        });
      }
    }
  }

  return (
    <div className="panel-body">
      <div className="feed-header">
        <div>
          <h2 className="panel-title">
            {lang === 'hinglish' ? 'Ball-by-ball Commentary (Hinglish)' : 'Ball-by-ball commentary'}
          </h2>
          <p className="panel-subtitle">
            {lang === 'hinglish'
              ? 'Seedha live feed pehle; AI commentary bina ruke aati hai'
              : 'Live feed updates first; AI commentary streams in without blocking'}
          </p>
        </div>
        <span className="meta-tag mono">{balls.length} balls</span>
      </div>

      <ManhattanChart scorecard={scorecard} />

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
          {ordered.map((ball, idx) => {
            const ovInfo = overMap.get(`${ball.innings}-${ball.over}`);
            const showEndOfOver =
              ball.isLegal &&
              ball.ballInOver === 6 &&
              ovInfo &&
              (idx === 0 || ordered[idx - 1].loopNumber === ball.loopNumber);
            const text = formatBallCommentary(ball, lang);

            return (
              <React.Fragment key={ball.seq}>
                {showEndOfOver && (
                  <div className="over-divider" aria-label={`End of over ${ball.over}`}>
                    <span className="over-divider-left">
                      <strong>END OF OVER {ball.over}</strong>
                      <span>· {ovInfo.teamCode} {ball.scoreRuns}/{ball.scoreWickets}</span>
                    </span>
                    <span className="over-divider-right mono">
                      {ovInfo.runs} run{ovInfo.runs === 1 ? '' : 's'}
                      {ovInfo.wickets > 0 ? ` · ${ovInfo.wickets} wkt` : ''}
                    </span>
                  </div>
                )}
                <article className={`ball-item ${rowTone(ball)}`}>
                  <div className="ball-over-col">
                    <span className="ball-over-num mono">{ball.overBallLabel}</span>
                    <span className="ball-seq-tag mono">#{ball.seq}</span>
                  </div>
                  <div
                    className={`ball-badge-lg ${badgeTone(ball)}`}
                    aria-label={`Result: ${ball.eventLabel}`}
                  >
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
                    {text ? (
                      <p className="ball-commentary">{text}</p>
                    ) : (
                      <p className="ball-commentary pending">Generating grounded commentary...</p>
                    )}
                  </div>
                </article>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
