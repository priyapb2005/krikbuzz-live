import React, { useEffect, useState } from 'react';

function ballTone(ev) {
  if (ev.isWicket || ev.label === 'W') return 'wicket';
  if (ev.label === '6') return 'six';
  if (ev.label === '4') return 'four';
  if (ev.extraType) return 'extra';
  if (ev.label === '0') return 'dot';
  return '';
}

export default function Scoreboard({ scorecard, lastSeq }) {
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    if (!scorecard) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 450);
    return () => clearTimeout(t);
  }, [scorecard?.runs, scorecard?.wickets, scorecard?.legalBalls]);

  if (!scorecard) {
    return (
      <section className="hero-board" aria-label="Loading scoreboard">
        <div className="skeleton" style={{ width: '48%', height: 20, marginBottom: 14, opacity: 0.2 }} />
        <div className="skeleton" style={{ width: '65%', height: 38, marginBottom: 10, opacity: 0.2 }} />
        <div className="skeleton" style={{ width: '42%', height: 16, opacity: 0.2 }} />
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

  return (
    <section className="hero-board" aria-label="Live scoreboard">
      <div className="hero-top">
        <div className="hero-meta">
          <span className={`status-chip ${scorecard.status}`}>
            {scorecard.status === 'live' && <span className="live-dot" aria-hidden="true" />}
            {statusText}
          </span>
          <h1 className="match-title-h1">{scorecard.title}</h1>
        </div>
        <div className="hero-meta">
          <span>{scorecard.venue}</span>
          <span aria-hidden="true">·</span>
          <span className="mono">seq #{lastSeq}</span>
        </div>
      </div>

      <div className="hero-grid">
        <div className="score-primary" aria-live="polite" aria-atomic="true">
          <div className="innings-scores">
            <div className={`team-score-row ${scorecard.currentInnings === 2 ? 'dim' : ''}`}>
              <div className="team-id">
                <span className="team-badge" style={{ background: inn1.team.color }}>
                  {inn1.team.code}
                </span>
                <span className="team-name">{inn1.team.name}</span>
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
                  <span className="team-badge" style={{ background: inn2.team.color }}>
                    {inn2.team.code}
                  </span>
                  <span className="team-name">{inn2.team.name}</span>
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
            <span>
              CRR <strong>{activeInn.runRate.toFixed(2)}</strong>
            </span>
            {scorecard.target !== null && (
              <span>
                Target <strong>{scorecard.target}</strong>
              </span>
            )}
            {scorecard.currentInnings === 2 && scorecard.requiredRunRate > 0 && (
              <span>
                RRR <strong>{scorecard.requiredRunRate.toFixed(2)}</strong>
              </span>
            )}
            <span>
              Overs <strong>{activeInn.overs}/{scorecard.oversPerInnings}</strong>
            </span>
          </div>

          <p className="status-line">{scorecard.statusLine}</p>
        </div>

        <div className="crease-panel" aria-label="Players at the crease">
          {scorecard.striker ? (
            <>
              <div className="crease-row">
                <span className="crease-name">
                  {scorecard.striker.name}
                  <span className="strike-star" aria-label="on strike">*</span>
                </span>
                <span className="crease-stat mono">
                  <strong>{scorecard.striker.runs}</strong> ({scorecard.striker.balls}) · SR {scorecard.striker.strikeRate.toFixed(0)}
                </span>
              </div>
              {scorecard.nonStriker && (
                <div className="crease-row">
                  <span className="crease-name">{scorecard.nonStriker.name}</span>
                  <span className="crease-stat mono">
                    <strong>{scorecard.nonStriker.runs}</strong> ({scorecard.nonStriker.balls}) · SR {scorecard.nonStriker.strikeRate.toFixed(0)}
                  </span>
                </div>
              )}
              {scorecard.currentBowler && (
                <>
                  <div className="crease-divider" />
                  <div className="crease-row">
                    <span className="crease-name" style={{ color: '#b7c8c2' }}>
                      Bowling: {scorecard.currentBowler.name}
                    </span>
                    <span className="crease-stat mono">
                      <strong>{scorecard.currentBowler.wickets}/{scorecard.currentBowler.runs}</strong> ({scorecard.currentBowler.overs}) · Ec {scorecard.currentBowler.economy.toFixed(2)}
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
            <span className="panel-subtitle" style={{ color: '#8ba099' }}>Waiting for first delivery...</span>
          ) : (
            overEvents.map((ev) => (
              <span key={ev.seq} className={`ball-pill ${ballTone(ev)}`} title={`Delivery #${ev.seq}`}>
                {ev.label}
              </span>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
