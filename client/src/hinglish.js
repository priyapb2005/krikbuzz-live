function pick(seed, list) {
  return list[Math.abs(seed || 0) % list.length];
}

/**
 * Generates lively broadcast-style Hinglish commentary strictly from the stored
 * ball record so toggling EN <-> Hinglish works instantaneously with zero
 * invented stats or extra latency.
 */
export function formatBallCommentary(ball, lang = 'en') {
  if (lang !== 'hinglish') return ball.commentary;

  const label = ball.overBallLabel || `${ball.over - 1}.${ball.ballInOver}`;
  const score = `${ball.scoreRuns}/${ball.scoreWickets}`;
  const seed = ball.seq || 0;

  if (ball.isWicket) {
    const how = ball.wicketType || 'out';
    const dismissed = ball.dismissedBatter || ball.batter;
    return pick(seed, [
      `${label} WICKET! ${ball.bowler} ki kamaal ball — ${dismissed} out (${how})! Score ${score}.`,
      `${label} OUT! Bada jhatka! ${ball.bowler} ne ${dismissed} ko (${how}) wapas bhej diya. ${score}.`,
      `${label} GAYE! ${dismissed} (${how}) off ${ball.bowler} — stadium mein dhamaka! Score ${score}.`,
    ]);
  }
  if (ball.extraType === 'wide') {
    return `${label} Wide ball ${ball.bowler} se — ${ball.totalRuns} extra run mila, score ${score}.`;
  }
  if (ball.extraType === 'noball') {
    return `${label} No-ball! ${ball.bowler} ne pair line ke bahar rakha — ${ball.totalRuns} run added (${score}).`;
  }
  if (ball.runsOffBat === 6) {
    return pick(seed, [
      `${label} CHHAKKA! ${ball.batter} ne ${ball.bowler} ko seedha stand mein bhej diya — 6 runs! Score ${score}.`,
      `${label} UDA DIYA! Zabardast six ${ball.batter} ka off ${ball.bowler}. Ab ${score}!`,
      `${label} BADA HIT! ${ball.batter} ka maximum — 6 runs! Total ${score}.`,
    ]);
  }
  if (ball.runsOffBat === 4) {
    return pick(seed, [
      `${label} CHAUKA! ${ball.batter} ne ${ball.bowler} ko boundary ke paar bheja — 4 runs! Score ${score}.`,
      `${label} Kamaal timing! ${ball.batter} ke balle se chaar run (${score}).`,
      `${label} Gap mein maara aur seedha 4! ${ball.batter} on fire off ${ball.bowler} (${score}).`,
    ]);
  }
  if (ball.runsOffBat === 3) {
    return `${label} Tez running! ${ball.batter} aur partner ne 3 runs bhaag liye off ${ball.bowler} (${score}).`;
  }
  if (ball.runsOffBat === 2) {
    return `${label} Badhiya placement — 2 runs ${ball.batter} ko off ${ball.bowler}. Score ${score}.`;
  }
  if (ball.runsOffBat === 1) {
    return `${label} Smart single! ${ball.batter} ne strike rotate ki off ${ball.bowler} (${score}).`;
  }
  if (ball.extraType === 'legbye' || ball.extraType === 'bye') {
    return `${label} ${ball.totalRuns} ${ball.extraType} run — score ${score}.`;
  }
  return pick(seed, [
    `${label} Dot ball! ${ball.bowler} ne ${ball.batter} ko baandh kar rakha (${score}).`,
    `${label} Tight line ${ball.bowler} ki — koi run nahi mila ${ball.batter} ko (${score}).`,
  ]);
}
