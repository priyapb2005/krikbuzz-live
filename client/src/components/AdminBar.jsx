import React, { useState } from 'react';
import { Shield, Play, Pause, RotateCcw, FastForward } from 'lucide-react';
import { apiFetch } from '../api.js';

export default function AdminBar({ matchId, token, simRunning, onActionDone }) {
  const [busy, setBusy] = useState(false);

  async function trigger(action) {
    setBusy(true);
    try {
      const data = await apiFetch(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        token,
        body: { action },
      });
      onActionDone?.(action, data);
    } catch (err) {
      onActionDone?.('error', { error: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-bar" aria-label="Admin simulator controls">
      <span className="admin-label">
        <Shield size={14} />
        Admin Simulator · {matchId}
      </span>
      <div className="admin-actions">
        <button type="button" className="btn-xs primary" disabled={busy} onClick={() => trigger('ball')}>
          Bowl ball
        </button>
        <button type="button" className="btn-xs" disabled={busy} onClick={() => trigger('four')}>
          +4
        </button>
        <button type="button" className="btn-xs" disabled={busy} onClick={() => trigger('six')}>
          +6
        </button>
        <button type="button" className="btn-xs danger" disabled={busy} onClick={() => trigger('wicket')}>
          Wicket
        </button>
        <button type="button" className="btn-xs" disabled={busy} onClick={() => trigger('over')}>
          <FastForward size={12} />
          Over
        </button>
        {simRunning ? (
          <button type="button" className="btn-xs" disabled={busy} onClick={() => trigger('pause')}>
            <Pause size={12} />
            Pause
          </button>
        ) : (
          <button type="button" className="btn-xs" disabled={busy} onClick={() => trigger('start')}>
            <Play size={12} />
            Auto
          </button>
        )}
        <button type="button" className="btn-xs" disabled={busy} onClick={() => trigger('reset')}>
          <RotateCcw size={12} />
          Reset
        </button>
      </div>
    </section>
  );
}
