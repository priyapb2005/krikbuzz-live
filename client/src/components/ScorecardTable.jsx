import React, { useState, useEffect } from 'react';

export default function ScorecardTable({ scorecard }) {
  const [selectedInn, setSelectedInn] = useState(scorecard?.currentInnings || 1);

  useEffect(() => {
    if (scorecard?.currentInnings === 2 && scorecard.innings[2].legalBalls > 0) {
      setSelectedInn(2);
    }
  }, [scorecard?.currentInnings]);

  if (!scorecard) {
    return (
      <div className="panel-body">
        <div className="skeleton" style={{ width: '100%', height: 180 }} />
      </div>
    );
  }

  const inn = scorecard.innings[selectedInn] || scorecard.innings[1];

  return (
    <div className="panel-body">
      <div className="feed-header">
        <div>
          <h2 className="panel-title">Full scorecard</h2>
          <p className="panel-subtitle">{inn.team.name} · {inn.runs}/{inn.wickets} ({inn.overs} ov, RR {inn.runRate.toFixed(2)})</p>
        </div>
        <div className="inn-toggle" role="tablist" aria-label="Select innings">
          <button
            role="tab"
            aria-selected={selectedInn === 1}
            className={selectedInn === 1 ? 'active' : ''}
            onClick={() => setSelectedInn(1)}
          >
            {scorecard.innings[1].team.code}
          </button>
          <button
            role="tab"
            aria-selected={selectedInn === 2}
            className={selectedInn === 2 ? 'active' : ''}
            onClick={() => setSelectedInn(2)}
          >
            {scorecard.innings[2].team.code}
          </button>
        </div>
      </div>

      {inn.battingCard.length === 0 ? (
        <div className="empty-state">
          <p>This innings has not started yet.</p>
        </div>
      ) : (
        <>
          <div className="table-wrap">
            <table className="stat-table">
              <thead>
                <tr>
                  <th>Batter</th>
                  <th className="num">R</th>
                  <th className="num">B</th>
                  <th className="num">4s</th>
                  <th className="num">6s</th>
                  <th className="num">SR</th>
                </tr>
              </thead>
              <tbody>
                {inn.battingCard.map((b) => (
                  <tr key={b.name}>
                    <td>
                      <div style={{ fontWeight: 700 }}>
                        {b.name}
                        {b.isOnStrike ? ' *' : ''}
                      </div>
                      <div className="batter-sub">{b.isOut ? b.dismissal : 'not out'}</div>
                    </td>
                    <td className="num" style={{ fontWeight: 700 }}>{b.runs}</td>
                    <td className="num">{b.balls}</td>
                    <td className="num">{b.fours}</td>
                    <td className="num">{b.sixes}</td>
                    <td className="num">{b.strikeRate.toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="extras-strip">
            <span>
              <strong>Extras:</strong> {inn.extras.total} (wd {inn.extras.wide}, nb {inn.extras.noball}, b {inn.extras.bye}, lb {inn.extras.legbye})
            </span>
            <span className="mono">
              <strong>Total:</strong> {inn.runs}/{inn.wickets} ({inn.overs} ov)
            </span>
          </div>

          <h3 className="section-subhead">Bowling</h3>
          <div className="table-wrap">
            <table className="stat-table">
              <thead>
                <tr>
                  <th>Bowler</th>
                  <th className="num">O</th>
                  <th className="num">M</th>
                  <th className="num">R</th>
                  <th className="num">W</th>
                  <th className="num">Econ</th>
                </tr>
              </thead>
              <tbody>
                {inn.bowlingCard.map((b) => (
                  <tr key={b.name}>
                    <td style={{ fontWeight: 700 }}>{b.name}</td>
                    <td className="num">{b.overs}</td>
                    <td className="num">{b.maidens}</td>
                    <td className="num">{b.runs}</td>
                    <td className="num" style={{ fontWeight: 700 }}>{b.wickets}</td>
                    <td className="num">{b.economy.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {inn.fallOfWickets.length > 0 && (
            <>
              <h3 className="section-subhead">Fall of wickets</h3>
              <div className="fow-list">
                {inn.fallOfWickets.map((w) => (
                  <span key={w.wicketNumber} className="fow-chip mono">
                    {w.wicketNumber}-{w.score} ({w.batter}, {w.overs})
                  </span>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
