import React, { useEffect, useState } from 'react';
import { Flame, MapPin } from 'lucide-react';

function ballTone(ev) {
  if (ev.isWicket || ev.label === 'W') return 'wicket';
  if (ev.label === '6') return 'six';
  if (ev.label === '4') return 'four';
  if (ev.extraType) return 'extra';
  if (ev.label === '0') return 'dot';
  return '';
}

function initials(name) {
  return String(name || '?')
    .replace(/\./g, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export default function Scoreboard({ scorecard, lastSeq, lastBall, lang = 'en' }) {
  const [flash, setFlash] = useState(false);
  const [callout, setCallout] = useState(null);

  useEffect(() => {
    if (!scorecard) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 500);
    return () => clearTimeout(t);
  }, [scorecard?.runs, scorecard?.wickets, scorecard?.legalBalls]);

  useEffect(() => {
    if (!lastBall || lastBall.replayed) return;
    const hi = lang === 'hinglish';
    let next = null;
    if (lastBall.isWicket) {
      next = {
        tone: 'wicket',
        badge: 'WICKET',
        text: hi
          ? `${lastBall.dismissedBatter || lastBall.batter} out (${lastBall.wicketType || 'out'})! ${lastBall.bowler} ka jaadu`
          : `${lastBall.dismissedBatter || lastBall.batter} out (${lastBall.wicketType || 'out'}) · ${lastBall.bowler}`,
      };
    } else if (lastBall.runsOffBat === 6 && !lastBall.extraType) {
      next = {
        tone: 'six',
        badge: hi ? 'CHHAKKA!' : 'SIX!',
        text: hi
          ? `${lastBall.batter} ne ${lastBall.bowler} ko stand mein bheja!`
          : `${lastBall.batter} sends ${lastBall.bowler} over the ropes!`,
      };
    } else if (lastBall.runsOffBat === 4 && !lastBall.extraType) {
      next = {
        tone: 'four',
        badge: hi ? 'CHAUKA' : 'FOUR',
        text: hi
          ? `${lastBall.batter} ne ${lastBall.bowler} par boundary lagayi!`
          : `${lastBall.batter} cracks a boundary off ${lastBall.bowler}!`,
      };
    }
    if (!next) return;
    setCallout({ ...next, key: lastBall.seq });
    const t = setTimeout(() => setCallout(null), 3200);
    return () => clearTimeout(t);
  }, [lastBall?.seq, lang]);

  if (!scorecard) {
    return (
      <section className="hero-board" aria-label="Loading scoreboard">
        <div className="hero-content">
          <div className="skeleton" style={{ width: '48%', height: 20, marginBottom: 14, opacity: 0.22 }} />
          <div className="skeleton" style={{ width: '65%', height: 44, marginBottom: 10, opacity: 0.22 }} />
          <div className="skeleton" style={{ width: '42%', height: 16, opacity: 0.22 }} />
        </div>
      </section>
    );
  }

  const inn1 = scorecard.innings[1];
  const inn2 = scorecard.innings[2];
  const showInn2 = scorecard.currentInnings === 2 || inn2.legalBalls > 0;
  const activeInn = scorecard.currentInnings === 2 ? inn2 : inn1;
  const overEvents = scorecard.currentOverEvents || [];

  const statusText =
    scorecard.status === 'innings_break'
      ? 'Innings Break'
      : scorecard.status === 'completed'
        ? 'Final'
        : 'Live';

  const progressPct = Math.min(
    100,
    Math.round((activeInn.legalBalls / (scorecard.oversPerInnings * 6)) * 100),
  );

  return (
    <section className="hero-board" aria-label="Live scoreboard">
      <div className="hero-backdrop" aria-hidden="true" />
      <div className="hero-scrim" aria-hidden="true" />

      <div className="hero-content">
        <div className="hero-top">
          <div className="hero-meta">
            <span className={`status-chip ${scorecard.status}`}>
              {scorecard.status === 'live' && <span className="live-dot" aria-hidden="true" />}
              {statusText}
            </span>
            <h1 className="match-title-h1">{scorecard.title}</h1>
          </div>
          <div className="hero-meta">
            <span className="venue-chip">
              <MapPin size={12} aria-hidden="true" />
              {scorecard.venue}
            </span>
            <span className="seq-chip mono">seq #{lastSeq}</span>
          </div>
        </div>

        <div className="hero-grid">
          <div className="score-primary" aria-live="polite" aria-atomic="true">
            <div className="innings-scores">
              <div className={`team-score-row ${scorecard.currentInnings === 2 ? 'dim' : ''}`}>
                <div className="team-id">
                  <span
                    className="team-badge"
                    style={{
                      background: `linear-gradient(145deg, ${inn1.team.color} 0%, #0d1614 140%)`,
                    }}
                  >
                    {inn1.team.code}
                  </span>
                  <div className="team-text-col">
                    <span className="team-name">{inn1.team.name}</span>
                    {scorecard.currentInnings === 1 && (
                      <span className="batting-tag">Batting</span>
                    )}
                  </div>
                </div>
                <div className="score-figure mono">
                  <span className={scorecard.currentInnings === 1 ? `score-big ${flash ? 'flash' : ''}` : 'score-dim'}>
                    {inn1.runs}/{inn1.wickets}
                  </span>
                  <span className="score-overs">({inn1.overs})</span>
                </div>
              </div>

              {showInn2 && (
                <div className="team-score-row">
                  <div className="team-id">
                    <span
                      className="team-badge"
                      style={{
                        background: `linear-gradient(145deg, ${inn2.team.color} 0%, #0d1614 140%)`,
                      }}
                    >
                      {inn2.team.code}
                    </span>
                    <div className="team-text-col">
                      <span className="team-name">{inn2.team.name}</span>
                      {scorecard.currentInnings === 2 && scorecard.status === 'live' && (
                        <span className="batting-tag">Chasing</span>
                      )}
                    </div>
                  </div>
                  <div className="score-figure mono">
                    <span className={`score-big ${flash ? 'flash' : ''}`}>
                      {inn2.runs}/{inn2.wickets}
                    </span>
                    <span className="score-overs">({inn2.overs})</span>
                  </div>
                </div>
              )}
            </div>

            <div className="hero-rates mono">
              <span className="rate-pill">
                CRR <strong>{activeInn.runRate.toFixed(2)}</strong>
              </span>
              {scorecard.target !== null && (
                <span className="rate-pill">
                  Target <strong>{scorecard.target}</strong>
                </span>
              )}
              {scorecard.currentInnings === 2 && scorecard.requiredRunRate > 0 && (
                <span className="rate-pill accent">
                  RRR <strong>{scorecard.requiredRunRate.toFixed(2)}</strong>
                </span>
              )}
              <span className="rate-pill">
                Overs <strong>{activeInn.overs}/{scorecard.oversPerInnings}</strong>
              </span>
            </div>

            <div className="innings-progress" aria-hidden="true">
              <div className="innings-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>

            <p className="status-line">
              <Flame size={14} aria-hidden="true" />
              <span>{scorecard.statusLine}</span>
            </p>
          </div>

          <div className="crease-panel" aria-label="Players at the crease">
            {scorecard.striker ? (
              <>
                <div className="crease-row">
                  <span className="crease-name">
                    <span className="avatar-dot bat">{initials(scorecard.striker.name)}</span>
                    <span>
                      {scorecard.striker.name}
                      <span className="strike-star" aria-label="on strike">*</span>
                    </span>
                  </span>
                  <span className="crease-stat mono">
                    <strong>{scorecard.striker.runs}</strong> ({scorecard.striker.balls})
                    <span className="sr-muted"> · SR {scorecard.striker.strikeRate.toFixed(0)}</span>
                  </span>
                </div>
                {scorecard.nonStriker && (
                  <div className="crease-row">
                    <span className="crease-name">
                      <span className="avatar-dot bat subtle">{initials(scorecard.nonStriker.name)}</span>
                      <span>{scorecard.nonStriker.name}</span>
                    </span>
                    <span className="crease-stat mono">
                      <strong>{scorecard.nonStriker.runs}</strong> ({scorecard.nonStriker.balls})
                      <span className="sr-muted"> · SR {scorecard.nonStriker.strikeRate.toFixed(0)}</span>
                    </span>
                  </div>
                )}
                {scorecard.currentBowler && (
                  <>
                    <div className="crease-divider" />
                    <div className="crease-row">
                      <span className="crease-name" style={{ color: '#c4d4ce' }}>
                        <span className="avatar-dot bowl">{initials(scorecard.currentBowler.name)}</span>
                        <span>{scorecard.currentBowler.name}</span>
                      </span>
                      <span className="crease-stat mono">
                        <strong>{scorecard.currentBowler.wickets}/{scorecard.currentBowler.runs}</strong> ({scorecard.currentBowler.overs})
                        <span className="sr-muted"> · Ec {scorecard.currentBowler.economy.toFixed(2)}</span>
                      </span>
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="crease-row">
                <span className="crease-stat">{scorecard.toss}</span>
              </div>
            )}
          </div>
        </div>

        <div className="over-strip-row" aria-label="Recent deliveries in current over">
          <span className="over-strip-label">This over</span>
          <div className="over-pills">
            {overEvents.length === 0 ? (
              <span className="panel-subtitle" style={{ color: '#a6bab3' }}>
                Waiting for first delivery...
              </span>
            ) : (
              overEvents.map((ev) => (
                <span key={ev.seq} className={`ball-pill ${ballTone(ev)}`} title={`Delivery #${ev.seq}`}>
                  {ev.label}
                </span>
              ))
            )}
          </div>
          {callout && (
            <div key={callout.key} className={`live-callout ${callout.tone}`} role="status">
              <span className="callout-badge">{callout.badge}</span>
              <span className="callout-text">{callout.text}</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
