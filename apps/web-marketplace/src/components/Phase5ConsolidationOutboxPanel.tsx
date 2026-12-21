'use client';

/**
 * Trucker OS (trucker-ye.online) — Phase 5 Consolidation & Transactional Outbox / DLQ Panel
 *
 * Bilingual (EN/AR) governance desk for:
 * 1. Multi-Company Consolidation Groups, Subsidiaries, Intercompany Eliminations & IAS 21 CTA
 * 2. Transactional Outbox Queue (Tenders, Customs, ePOD, Fuel Advances, Payroll) & DLQ Replay
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  Building2,
  Play,
  RefreshCw,
  RotateCcw,
  Workflow,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';

type Phase5Tab = 'CONSOLIDATION' | 'OUTBOX' | 'DLQ';

interface GroupEntity {
  id: string;
  tenant_id: string;
  entity_name: string;
  functional_currency: string;
  ownership_pct_bps: number;
  is_parent: boolean;
}

interface ConsolidationGroupItem {
  id: string;
  code: string;
  name_en: string;
  name_ar: string;
  reporting_currency: string;
  entities: GroupEntity[];
}

interface OutboxEventItem {
  id: string;
  idempotency_key: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  status: string;
  retry_count: number;
  max_retries: number;
  last_error: string | null;
  journal_entry_id: string | null;
  created_at: string;
}

export function Phase5ConsolidationOutboxPanel() {
  const { locale, authFetch } = useTrucker();
  const isAr = locale === 'ar';

  const [tab, setTab] = useState<Phase5Tab>('CONSOLIDATION');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [groups, setGroups] = useState<ConsolidationGroupItem[]>([]);
  const [events, setEvents] = useState<OutboxEventItem[]>([]);
  const [dlqEvents, setDlqEvents] = useState<OutboxEventItem[]>([]);

  const loadAll = useCallback(async () => {
    setBusy(true);
    try {
      const [gRes, eRes, dRes] = await Promise.all([
        authFetch('/v2/accounting/consolidation/groups'),
        authFetch('/v2/accounting/outbox/events?limit=50'),
        authFetch('/v2/accounting/outbox/dead-letter?limit=50'),
      ]);
      if (gRes.ok) {
        const d = await gRes.json();
        setGroups(d.items || []);
      }
      if (eRes.ok) {
        const d = await eRes.json();
        setEvents(d.items || []);
      }
      if (dRes.ok) {
        const d = await dRes.json();
        setDlqEvents(d.items || []);
      }
    } finally {
      setBusy(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleProcessOutbox = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/accounting/outbox/process?batch_size=50', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || 'Outbox processing failed.' });
      } else {
        setFeedback({
          kind: 'ok',
          text: `Processed: ${data.processed ?? 0} · Retries: ${data.retry_scheduled ?? 0} · DLQ: ${data.dead_lettered ?? 0}`,
        });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReplayDlq = async (eventId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/v2/accounting/outbox/${eventId}/replay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ process_immediately: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || 'DLQ replay failed.' });
      } else {
        setFeedback({ kind: 'ok', text: `Replayed event ${eventId.slice(0, 8)} -> ${data.status}` });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="h-5 w-5 text-sky-600" />
            {isAr
              ? 'التوحيد المالي للشركات وناقل الأحداث المحاسبية (Phase 5)'
              : 'Multi-Company Consolidation (IAS 21 CTA) & Transactional Outbox / DLQ'}
          </h3>
          <p className="text-xs text-slate-500">
            {isAr
              ? 'خريطة دليل المجموعة، استبعاد المعاملات البينية، فروقات الترجمة CTA، ومعالجة أحداث المناقصات والجمارك والرواتب'
              : 'Group COA Mapping, Intercompany Eliminations, IAS 21 CTA, and Idempotent Consumers (Tenders, Customs, ePOD, Fuel, Payroll)'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleProcessOutbox()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
          >
            <Play className="h-3.5 w-3.5" />
            {isAr ? 'معالجة الصندوق الصادر' : 'Process Outbox'}
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            {isAr ? 'تحديث' : 'Refresh'}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg px-3 py-2 text-xs font-medium ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {(
          [
            ['CONSOLIDATION', isAr ? `مجموعات التوحيد (${groups.length})` : `Consolidation Groups (${groups.length})`, Building2],
            ['OUTBOX', isAr ? `الأحداث المحاسبية (${events.length})` : `Outbox Events (${events.length})`, Workflow],
            ['DLQ', isAr ? `الرسائل الفاشلة (${dlqEvents.length})` : `Dead-Letter Queue (${dlqEvents.length})`, AlertOctagon],
          ] as Array<[Phase5Tab, string, typeof Building2]>
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'CONSOLIDATION' && (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.id} className="rounded-xl border border-slate-200 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm text-slate-900">
                  {g.code} · {isAr ? g.name_ar : g.name_en} ({g.reporting_currency})
                </div>
                <span className="text-xs text-slate-500">{g.entities.length} entities</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {g.entities.map((e) => (
                  <div key={e.id} className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
                    <div className="font-semibold text-slate-800">{e.entity_name}</div>
                    <div className="text-slate-500">
                      {e.functional_currency} · {(e.ownership_pct_bps / 100).toFixed(2)}% {e.is_parent ? '· Parent' : '· Subsidiary'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {groups.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
              {isAr ? 'لا توجد مجموعات توحيد مسجلة بعد.' : 'No consolidation groups configured yet.'}
            </div>
          )}
        </div>
      )}

      {tab === 'OUTBOX' && (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left">Event Type</th>
                <th className="px-3 py-2 text-left">Aggregate</th>
                <th className="px-3 py-2 text-center">Status</th>
                <th className="px-3 py-2 text-right">Retries</th>
                <th className="px-3 py-2 text-left">Journal ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td className="px-3 py-2 font-semibold">{ev.event_type}</td>
                  <td className="px-3 py-2 font-mono">{ev.aggregate_type}:{ev.aggregate_id.slice(0, 12)}</td>
                  <td className="px-3 py-2 text-center">{ev.status}</td>
                  <td className="px-3 py-2 text-right">{ev.retry_count}/{ev.max_retries}</td>
                  <td className="px-3 py-2 font-mono">{ev.journal_entry_id ? ev.journal_entry_id.slice(0, 8) : '—'}</td>
                </tr>
              ))}
              {events.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                    {isAr ? 'لا توجد أحداث محاسبية بعد.' : 'No outbox events recorded yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'DLQ' && (
        <div className="space-y-2">
          {dlqEvents.map((ev) => (
            <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/40 p-3 text-xs">
              <div>
                <div className="font-semibold text-slate-900">
                  {ev.event_type} · {ev.aggregate_type}:{ev.aggregate_id}
                </div>
                <div className="text-rose-700">{ev.last_error || 'Max retries exceeded'}</div>
              </div>
              <button
                type="button"
                onClick={() => void handleReplayDlq(ev.id)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Replay
              </button>
            </div>
          ))}
          {dlqEvents.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
              {isAr ? 'لا توجد أحداث في قائمة الرسائل الفاشلة.' : 'Dead-letter queue is empty.'}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
