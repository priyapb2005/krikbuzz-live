import { PREDICTION_BUCKETS, bucketForRuns, scorePredictionBucket } from './config.js';
import { computeMatchScorecard } from './cricket.js';
import { formatBallRow } from './db.js';

export function createPredictionService(db) {
  function getLoopBalls(matchId, loopNumber) {
    return db
      .prepare(
        `SELECT * FROM balls WHERE match_id = ? AND loop_number = ? ORDER BY seq ASC`,
      )
      .all(matchId, loopNumber)
      .map(formatBallRow);
  }

  function submitPrediction({ matchId, userId, innings, over, bucket }) {
    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      return { status: 404, error: `Match '${matchId}' not found.` };
    }

    const inn = Number(innings);
    const ov = Number(over);
    if (!Number.isInteger(inn) || (inn !== 1 && inn !== 2)) {
      return { status: 400, error: 'innings must be 1 or 2.' };
    }
    if (!Number.isInteger(ov) || ov < 1 || ov > match.overs_per_innings) {
      return {
        status: 400,
        error: `over must be an integer between 1 and ${match.overs_per_innings}.`,
      };
    }
    if (!PREDICTION_BUCKETS.includes(bucket)) {
      return {
        status: 400,
        error: `bucket must be one of: ${PREDICTION_BUCKETS.join(', ')}.`,
      };
    }

    if (match.status === 'completed') {
      return { status: 409, error: 'Match is completed. Predictions are locked.' };
    }
    if (match.current_innings > inn) {
      return { status: 409, error: `Innings ${inn} is already over. Prediction locked.` };
    }

    // Lock check: once ANY delivery in (match, loop, innings, over) exists, that over has started.
    const started = db
      .prepare(
        `SELECT 1 FROM balls
         WHERE match_id = ? AND loop_number = ? AND innings = ? AND over_num >= ?
         LIMIT 1`,
      )
      .get(matchId, match.loop_number, inn, ov);

    if (started) {
      return {
        status: 409,
        error: `Over ${ov} of innings ${inn} has already started. Predictions are locked.`,
      };
    }

    // Check duplicate before insert for a clean message (UNIQUE index also enforces atomically)
    const duplicate = db
      .prepare(
        `SELECT id FROM predictions
         WHERE match_id = ? AND loop_number = ? AND user_id = ? AND innings = ? AND over_num = ?`,
      )
      .get(matchId, match.loop_number, userId, inn, ov);

    if (duplicate) {
      return {
        status: 409,
        error: `You already submitted a prediction for innings ${inn}, over ${ov}.`,
      };
    }

    try {
      const now = Date.now();
      const result = db
        .prepare(
          `INSERT INTO predictions (
            match_id, loop_number, user_id, innings, over_num, bucket, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
        )
        .run(matchId, match.loop_number, userId, inn, ov, bucket, now);

      return {
        status: 201,
        prediction: {
          id: Number(result.lastInsertRowid),
          matchId,
          loopNumber: match.loop_number,
          userId,
          innings: inn,
          over: ov,
          bucket,
          actualRuns: null,
          actualBucket: null,
          pointsAwarded: null,
          status: 'pending',
          createdAt: now,
        },
      };
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return {
          status: 409,
          error: `You already submitted a prediction for innings ${inn}, over ${ov}.`,
        };
      }
      throw err;
    }
  }

  function scoreCompletedOver({ matchId, loopNumber, innings, over }) {
    const overBalls = db
      .prepare(
        `SELECT total_runs FROM balls
         WHERE match_id = ? AND loop_number = ? AND innings = ? AND over_num = ?`,
      )
      .all(matchId, loopNumber, innings, over);

    const overRuns = overBalls.reduce((sum, b) => sum + Number(b.total_runs), 0);
    const actualBucket = bucketForRuns(overRuns);

    const pending = db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND loop_number = ? AND innings = ? AND over_num = ? AND status = 'pending'`,
      )
      .all(matchId, loopNumber, innings, over);

    const now = Date.now();
    const updateStmt = db.prepare(
      `UPDATE predictions
       SET actual_runs = ?, actual_bucket = ?, points_awarded = ?, status = 'scored', scored_at = ?
       WHERE id = ?`,
    );

    const scoredResults = [];
    for (const pred of pending) {
      const points = scorePredictionBucket(pred.bucket, actualBucket);
      updateStmt.run(overRuns, actualBucket, points, now, pred.id);
      scoredResults.push({
        id: pred.id,
        userId: pred.user_id,
        innings,
        over,
        predictedBucket: pred.bucket,
        actualRuns: overRuns,
        actualBucket,
        pointsAwarded: points,
      });
    }

    return {
      innings,
      over,
      actualRuns: overRuns,
      actualBucket,
      scoredCount: scoredResults.length,
      results: scoredResults,
    };
  }

  function getLeaderboard(matchId) {
    const rows = db
      .prepare(
        `SELECT
           u.id AS user_id,
           u.name AS name,
           COALESCE(SUM(CASE WHEN p.status = 'scored' THEN p.points_awarded ELSE 0 END), 0) AS points,
           COALESCE(SUM(CASE WHEN p.points_awarded = 10 THEN 1 ELSE 0 END), 0) AS exact_hits,
           COALESCE(SUM(CASE WHEN p.points_awarded = 3 THEN 1 ELSE 0 END), 0) AS adjacent_hits,
           COALESCE(SUM(CASE WHEN p.status = 'scored' THEN 1 ELSE 0 END), 0) AS total_scored,
           COALESCE(SUM(CASE WHEN p.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending
         FROM predictions p
         JOIN users u ON u.id = p.user_id
         WHERE p.match_id = ?
         GROUP BY u.id, u.name
         ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, u.name ASC`,
      )
      .all(matchId);

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r.user_id,
      name: r.name,
      points: Number(r.points),
      exactHits: Number(r.exact_hits),
      adjacentHits: Number(r.adjacent_hits),
      totalScored: Number(r.total_scored),
      pending: Number(r.pending),
    }));
  }

  function getUserPredictions(matchId, userId) {
    const match = db.prepare('SELECT loop_number FROM matches WHERE id = ?').get(matchId);
    if (!match) return [];
    const rows = db
      .prepare(
        `SELECT * FROM predictions
         WHERE match_id = ? AND user_id = ?
         ORDER BY loop_number DESC, innings DESC, over_num DESC
         LIMIT 30`,
      )
      .all(matchId, userId);

    return rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      loopNumber: r.loop_number,
      innings: r.innings,
      over: r.over_num,
      bucket: r.bucket,
      actualRuns: r.actual_runs,
      actualBucket: r.actual_bucket,
      pointsAwarded: r.points_awarded,
      status: r.status,
      isCurrentLoop: r.loop_number === match.loop_number,
      createdAt: r.created_at,
    }));
  }

  function getOpenWindow(matchId) {
    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!match) return null;
    const scorecard = computeMatchScorecard(match, getLoopBalls(matchId, match.loop_number));
    return scorecard.openPrediction;
  }

  return {
    submitPrediction,
    scoreCompletedOver,
    getLeaderboard,
    getUserPredictions,
    getOpenWindow,
  };
}
