import React from 'react';

/**
 * Broadcast-style "Manhattan" over-by-over scoring comparison chart.
 * Shows runs per over for Innings 1 & 2 with crimson wicket dot indicators.
 */
export default function ManhattanChart({ scorecard }) {
  if (!scorecard) return null;

  const inn1 = scorecard.innings[1];
  const inn2 = scorecard.innings[2];
  const totalOvers = scorecard.oversPerInnings || 6;

  const hasData = inn1.oversBreakdown.length > 0 || inn2.oversBreakdown.length > 0;
  if (!hasData) return null;

  const inn1Map = new Map(inn1.oversBreakdown.map((o) => [o.over, o]));
  const inn2Map = new Map(inn2.oversBreakdown.map((o) => [o.over, o]));
  const showInn2 = inn2.oversBreakdown.length > 0;

  let maxRuns = 12;
  for (const ov of [...inn1.oversBreakdown, ...inn2.oversBreakdown]) {
    if (ov.runs > maxRuns) maxRuns = ov.runs;
  }
  const yMax = Math.ceil(maxRuns / 5) * 5;

  return (
    <div className="manhattan-card" aria-label="Over-by-over runs chart">
      <div className="manhattan-head">
        <div>
          <h3 className="manhattan-title">Over-by-Over Momentum</h3>
          <span className="manhattan-sub">Runs scored each over · dots mark wickets</span>
        </div>
        <div className="manhattan-legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: inn1.team.color }} />
            {inn1.team.code}
          </span>
          {showInn2 && (
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: inn2.team.color }} />
              {inn2.team.code}
            </span>
          )}
          <span className="legend-item">
            <span className="legend-dot" />
            Wkt
          </span>
        </div>
      </div>

      <div className="manhattan-bars">
        {Array.from({ length: totalOvers }, (_, idx) => {
          const ovNum = idx + 1;
          const o1 = inn1Map.get(ovNum);
          const o2 = inn2Map.get(ovNum);
          const h1 = o1 ? Math.max(8, Math.round((o1.runs / yMax) * 100)) : 0;
          const h2 = o2 ? Math.max(8, Math.round((o2.runs / yMax) * 100)) : 0;

          return (
            <div key={ovNum} className="manhattan-col">
              <div className="manhattan-pair">
                <div
                  className={`m-bar-slot ${o1 ? '' : 'empty'}`}
                  title={o1 ? `${inn1.team.code} Ov ${ovNum}: ${o1.runs} runs, ${o1.wickets} wkt` : `${inn1.team.code} Ov ${ovNum}`}
                >
                  {o1 && (
                    <div className="m-bar-wrap" style={{ height: `${h1}%` }}>
                      <span className="m-bar-val mono">{o1.runs}</span>
                      {o1.wickets > 0 && (
                        <div className="m-wkts" aria-label={`${o1.wickets} wicket(s)`}>
                          {Array.from({ length: Math.min(o1.wickets, 3) }).map((_, wi) => (
                            <span key={wi} className="m-wkt-dot" />
                          ))}
                        </div>
                      )}
                      <div className="m-bar" style={{ background: inn1.team.color }} />
                    </div>
                  )}
                </div>

                {showInn2 && (
                  <div
                    className={`m-bar-slot ${o2 ? '' : 'empty'}`}
                    title={o2 ? `${inn2.team.code} Ov ${ovNum}: ${o2.runs} runs, ${o2.wickets} wkt` : `${inn2.team.code} Ov ${ovNum}`}
                  >
                    {o2 && (
                      <div className="m-bar-wrap" style={{ height: `${h2}%` }}>
                        <span className="m-bar-val mono">{o2.runs}</span>
                        {o2.wickets > 0 && (
                          <div className="m-wkts" aria-label={`${o2.wickets} wicket(s)`}>
                            {Array.from({ length: Math.min(o2.wickets, 3) }).map((_, wi) => (
                              <span key={wi} className="m-wkt-dot" />
                            ))}
                          </div>
                        )}
                        <div className="m-bar" style={{ background: inn2.team.color }} />
                      </div>
                    )}
                  </div>
                )}
              </div>
              <span className="m-over-lbl mono">O{ovNum}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
