import { config } from './config.js';
import { computeInningsStats, computeMatchScorecard, formatOvers, getInningsTeams } from './cricket.js';
import { formatBallRow, withTransaction } from './db.js';

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught behind', 'run out'];

function rollOutcome(forced) {
  if (forced === 'wicket') {
    return { runsOffBat: 0, extras: 0, extraType: null, isLegal: 1, isWicket: 1, wicketType: 'caught' };
  }
  if (forced === 'six') {
    return { runsOffBat: 6, extras: 0, extraType: null, isLegal: 1, isWicket: 0, wicketType: null };
  }
  if (forced === 'four') {
    return { runsOffBat: 4, extras: 0, extraType: null, isLegal: 1, isWicket: 0, wicketType: null };
  }
  if (forced === 'wide') {
    return { runsOffBat: 0, extras: 1, extraType: 'wide', isLegal: 0, isWicket: 0, wicketType: null };
  }
  if (forced === 'dot') {
    return { runsOffBat: 0, extras: 0, extraType: null, isLegal: 1, isWicket: 0, wicketType: null };
  }

  // Exciting realistic T20-style ball distribution
  const r = Math.random();
  if (r < 0.24) return { runsOffBat: 0, extras: 0, extraType: null, isLegal: 1, isWicket: 0, wicketType: null };
  if (r < 0.56) return { runsOffBat: 1, extras: 0, extraType: null, isLegal: 1, isWicket: 0, wicketType: null };
  if (r < 0.69) return { runsOffBat: 2, extras: 0, extraType: null, isLegal: 1, isWicket: 0, wicketType: null };
  if (r < 0.71) return { runsOffBat: 3, extras: 0, extraType: null, isLegal: 1, isWicket: 0, wicketType: null };
  if (r < 0.83) return { runsOffBat: 4, extras: 0, extraType: null, isLegal: 1, isWicket: 0, wicketType: null };
  if (r < 0.90) return { runsOffBat: 6, extras: 0, extraType: null, isLegal: 1, isWicket: 0, wicketType: null };
  if (r < 0.93) return { runsOffBat: 0, extras: 1, extraType: 'wide', isLegal: 0, isWicket: 0, wicketType: null };
  if (r < 0.945) {
    const offBat = Math.random() < 0.4 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return { runsOffBat: offBat, extras: 1, extraType: 'noball', isLegal: 0, isWicket: 0, wicketType: null };
  }
  if (r < 0.96) return { runsOffBat: 0, extras: 1, extraType: 'legbye', isLegal: 1, isWicket: 0, wicketType: null };
  return {
    runsOffBat: 0,
    extras: 0,
    extraType: null,
    isLegal: 1,
    isWicket: 1,
    wicketType: WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)],
  };
}

function buildEventLabel(outcome) {
  if (outcome.isWicket) return 'W';
  if (outcome.extraType === 'wide') return outcome.extras > 1 ? `Wd+${outcome.extras - 1}` : 'Wd';
  if (outcome.extraType === 'noball') return outcome.runsOffBat > 0 ? `NB+${outcome.runsOffBat}` : 'NB';
  if (outcome.extraType === 'legbye') return `LB${outcome.extras}`;
  if (outcome.extraType === 'bye') return `B${outcome.extras}`;
  return String(outcome.runsOffBat);
}

export function createMatchSimulator({ db, pubsub, ai, predictions }) {
  const timers = new Map(); // matchId -> timer
  const paused = new Set();

  function getLoopBalls(matchId, loopNumber) {
    return db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND loop_number = ? ORDER BY seq ASC')
      .all(matchId, loopNumber)
      .map(formatBallRow);
  }

  function getScorecard(matchId) {
    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!match) return null;
    const loopBalls = getLoopBalls(matchId, match.loop_number);
    return computeMatchScorecard(match, loopBalls);
  }

  function scheduleInningsSummary(matchId, loopNumber, inningsNumber, scorecard) {
    // Non-blocking AI innings summary (G2)
    setImmediate(async () => {
      try {
        const exists = db
          .prepare(
            'SELECT id FROM innings_summaries WHERE match_id = ? AND loop_number = ? AND innings = ?',
          )
          .get(matchId, loopNumber, inningsNumber);
        if (exists) return;

        const summary = await ai.generateInningsSummary({ scorecard, inningsNumber });
        const now = Date.now();
        db.prepare(
          `INSERT OR IGNORE INTO innings_summaries (
            match_id, loop_number, innings, headline, highlights_json, provider, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          matchId,
          loopNumber,
          inningsNumber,
          summary.headline,
          JSON.stringify(summary.highlights),
          summary.provider,
          now,
        );

        await pubsub.publish(matchId, {
          type: 'innings_summary',
          matchId,
          summary: {
            matchId,
            loopNumber,
            innings: inningsNumber,
            headline: summary.headline,
            highlights: summary.highlights,
            provider: summary.provider,
            createdAt: now,
          },
        });
      } catch (err) {
        console.warn(`[simulator] summary error: ${err.message}`);
      }
    });
  }

  function scheduleCommentary(ball) {
    // Strictly non-blocking: the ball is ALREADY stored and fanned out over WS!
    setImmediate(async () => {
      try {
        const result = await ai.generateCommentary(ball);
        db.prepare('UPDATE balls SET commentary = ?, commentary_provider = ? WHERE id = ?').run(
          result.text,
          result.provider,
          ball.id,
        );
        await pubsub.publish(ball.matchId, {
          type: 'commentary',
          matchId: ball.matchId,
          ballSeq: ball.seq,
          innings: ball.innings,
          over: ball.over,
          text: result.text,
          provider: result.provider,
        });
      } catch (err) {
        console.warn(`[simulator] commentary error: ${err.message}`);
      }
    });
  }

  function resetMatchLoop(matchId) {
    const now = Date.now();
    const updated = withTransaction(db, () => {
      const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      if (!match) return null;
      // Keep last_seq MONOTONICALLY increasing so reconnecting clients never get stuck!
      const nextLoop = match.loop_number + 1;
      db.prepare(
        `UPDATE matches
         SET status = 'live', current_innings = 1, loop_number = ?,
             target = NULL, result_text = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(nextLoop, now, matchId);
      return db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    });
    if (!updated) return null;
    const scorecard = computeMatchScorecard(updated, []);
    pubsub.publish(matchId, {
      type: 'match_reset',
      matchId,
      loopNumber: updated.loop_number,
      lastSeq: updated.last_seq,
      scorecard,
    });
    return scorecard;
  }

  async function bowlNextBall(matchId, options = {}) {
    const forcedOutcome = options.forced || null;

    const txResult = withTransaction(db, () => {
      let match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      if (!match) return { error: `Match '${matchId}' not found.`, status: 404 };

      // If match already finished or is at innings break, advance state smoothly
      if (match.status === 'completed') {
        if (!options.allowLoopRestart) {
          return { error: 'Match is completed. Use action "reset" to start a new match loop.', status: 409 };
        }
        const nextLoop = match.loop_number + 1;
        db.prepare(
          `UPDATE matches SET status = 'live', current_innings = 1, loop_number = ?,
           target = NULL, result_text = NULL, updated_at = ? WHERE id = ?`,
        ).run(nextLoop, Date.now(), matchId);
        match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      }

      if (match.status === 'innings_break') {
        db.prepare(
          `UPDATE matches SET status = 'live', current_innings = 2, updated_at = ? WHERE id = ?`,
        ).run(Date.now(), matchId);
        match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      }

      const loopBalls = getLoopBalls(matchId, match.loop_number);
      const currentInnings = match.current_innings;
      const innBalls = loopBalls.filter((b) => b.innings === currentInnings);
      const teamMeta = getInningsTeams(match, currentInnings);
      const innState = computeInningsStats(innBalls, teamMeta, match.overs_per_innings);

      const overNum = Math.floor(innState.legalBalls / 6) + 1;
      const outcome = rollOutcome(forcedOutcome);
      const nextLegalBalls = innState.legalBalls + outcome.isLegal;
      const ballInOver = outcome.isLegal ? (innState.legalBalls % 6) + 1 : (innState.legalBalls % 6) + 1;
      const totalRuns = outcome.runsOffBat + outcome.extras;
      const nextRuns = innState.runs + totalRuns;
      const nextWickets = innState.wickets + outcome.isWicket;
      const scoreOvers = formatOvers(nextLegalBalls);
      const nextSeq = match.last_seq + 1;
      const now = Date.now();

      const bowlerIdx = (overNum - 1) % teamMeta.bowling.bowlers.length;
      const bowler = teamMeta.bowling.bowlers[bowlerIdx];
      const dismissedBatter = outcome.isWicket ? innState.striker : null;
      const eventLabel = buildEventLabel(outcome);

      const insertRes = db
        .prepare(
          `INSERT INTO balls (
            match_id, seq, loop_number, innings, over_num, ball_in_over, is_legal,
            runs_off_bat, extras, extra_type, total_runs, is_wicket, wicket_type,
            dismissed_batter, batter, non_striker, bowler, event_label,
            score_runs, score_wickets, score_overs, timestamp
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          matchId,
          nextSeq,
          match.loop_number,
          currentInnings,
          overNum,
          ballInOver,
          outcome.isLegal,
          outcome.runsOffBat,
          outcome.extras,
          outcome.extraType,
          totalRuns,
          outcome.isWicket,
          outcome.wicketType,
          dismissedBatter,
          innState.striker,
          innState.nonStriker,
          bowler,
          eventLabel,
          nextRuns,
          nextWickets,
          scoreOvers,
          now,
        );

      const ballRow = db.prepare('SELECT * FROM balls WHERE id = ?').get(insertRes.lastInsertRowid);
      const ball = formatBallRow(ballRow);

      // Update match sequence + check over completion, innings end, or match result
      const overCompleted = outcome.isLegal === 1 && nextLegalBalls % 6 === 0;
      const maxLegalBalls = match.overs_per_innings * 6;
      const inningsEnded = nextWickets >= 10 || nextLegalBalls >= maxLegalBalls;

      let nextStatus = 'live';
      let nextTarget = match.target;
      let nextResult = null;
      let completedInnings = null;

      if (currentInnings === 1 && inningsEnded) {
        nextStatus = 'innings_break';
        nextTarget = nextRuns + 1;
        completedInnings = 1;
      } else if (currentInnings === 2) {
        if (nextRuns >= (match.target || 0)) {
          nextStatus = 'completed';
          const wicketsLeft = Math.max(0, 10 - nextWickets);
          nextResult = `${teamMeta.batting.name} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
          completedInnings = 2;
        } else if (inningsEnded) {
          nextStatus = 'completed';
          const inn1Runs = (match.target || 1) - 1;
          if (nextRuns === inn1Runs) {
            nextResult = 'Match tied!';
          } else {
            const diff = inn1Runs - nextRuns;
            nextResult = `${teamMeta.bowling.name} won by ${diff} run${diff === 1 ? '' : 's'}`;
          }
          completedInnings = 2;
        }
      }

      db.prepare(
        `UPDATE matches
         SET last_seq = ?, status = ?, target = ?, result_text = ?, updated_at = ?
         WHERE id = ?`,
      ).run(nextSeq, nextStatus, nextTarget, nextResult, now, matchId);

      // Score predictions immediately if an over completed (or innings ended mid-over)
      let scoredOver = null;
      if (overCompleted || (inningsEnded && !overCompleted)) {
        scoredOver = predictions.scoreCompletedOver({
          matchId,
          loopNumber: match.loop_number,
          innings: currentInnings,
          over: overNum,
        });
      }

      const updatedMatch = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      const updatedBalls = [...loopBalls, ball];
      const scorecard = computeMatchScorecard(updatedMatch, updatedBalls);

      return {
        status: 200,
        ball,
        scorecard,
        scoredOver,
        completedInnings,
        loopNumber: match.loop_number,
        matchStatus: nextStatus,
        matchResetOccurred: options.allowLoopRestart && match.loop_number > 1 && loopBalls.length === 0,
      };
    });

    if (txResult.error) return txResult;

    const { ball, scorecard, scoredOver, completedInnings, loopNumber, matchStatus, matchResetOccurred } =
      txResult;

    if (matchResetOccurred) {
      await pubsub.publish(matchId, {
        type: 'match_reset',
        matchId,
        loopNumber,
        lastSeq: ball.seq - 1,
      });
    }

    // Broadcast ball IMMEDIATELY (sub-10ms local fan-out!)
    await pubsub.publish(matchId, {
      ...ball,
      emittedAt: Date.now(),
      scorecard,
    });

    // Broadcast prediction scoring update if over completed
    if (scoredOver) {
      await pubsub.publish(matchId, {
        type: 'prediction_scored',
        matchId,
        ...scoredOver,
        leaderboard: predictions.getLeaderboard(matchId),
      });
    }

    // Fire-and-forget AI commentary (never blocks live feed!)
    scheduleCommentary(ball);

    // Fire-and-forget AI innings summary when innings ends (G2)
    if (completedInnings) {
      scheduleInningsSummary(matchId, loopNumber, completedInnings, scorecard);
    }

    return { status: 200, ball, scorecard, scoredOver, matchStatus };
  }

  function startLoop(matchId = 'demo', intervalMs = config.simIntervalMs) {
    paused.delete(matchId);
    if (timers.has(matchId)) return;

    const safeInterval = Math.min(Math.max(Number(intervalMs) || 2500, 1000), 3000);
    let busy = false;

    const scheduleNext = (delay) => {
      const t = setTimeout(async () => {
        if (!timers.has(matchId) || paused.has(matchId)) return;
        if (busy) {
          scheduleNext(safeInterval);
          return;
        }
        busy = true;
        let nextDelay = safeInterval;
        try {
          const match = db.prepare('SELECT status FROM matches WHERE id = ?').get(matchId);
          if (match?.status === 'completed') {
            resetMatchLoop(matchId);
            nextDelay = safeInterval;
          } else {
            const res = await bowlNextBall(matchId, { allowLoopRestart: true });
            if (res.matchStatus === 'completed') {
              nextDelay = config.simPauseBetweenLoopsMs;
            } else if (res.matchStatus === 'innings_break') {
              nextDelay = Math.max(safeInterval * 2, 5000);
            }
          }
        } catch (err) {
          console.error(`[simulator] tick error for ${matchId}:`, err);
        } finally {
          busy = false;
          if (timers.has(matchId) && !paused.has(matchId)) {
            scheduleNext(nextDelay);
          }
        }
      }, delay);
      t.unref?.();
      timers.set(matchId, t);
    };

    timers.set(matchId, null);
    scheduleNext(safeInterval);
  }

  function pauseLoop(matchId = 'demo') {
    paused.add(matchId);
    const t = timers.get(matchId);
    if (t) clearTimeout(t);
    timers.delete(matchId);
  }

  function isRunning(matchId = 'demo') {
    return timers.has(matchId) && !paused.has(matchId);
  }

  function stopAll() {
    for (const t of timers.values()) {
      if (t) clearTimeout(t);
    }
    timers.clear();
    paused.clear();
  }

  return {
    getScorecard,
    bowlNextBall,
    resetMatchLoop,
    startLoop,
    pauseLoop,
    isRunning,
    stopAll,
  };
}
