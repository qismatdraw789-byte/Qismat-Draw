import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FlaskConical,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  doc,
  onSnapshot,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  DEFAULT_TESTING_MODE_SETTINGS,
  HISTORY_AUTO_CLEAR_DAYS,
  HISTORY_AUTO_CLEAR_MS,
  SHARED_TESTING_CLEANUP_COLLECTIONS,
  TESTING_TICKETS_COLLECTION,
  clearAllTestingHistoryByAdmin,
  formatTicketCleanupCountdown,
  getTestingHistoryCountsByAdmin,
  runAutomaticTicketHistoryCleanup,
  saveTestingModeSettings,
} from '../lib/drawService';
import type {
  DrawResult,
  Prize,
  TestingModeSettings,
  UserProfile,
} from '../types/draw';

interface AdminCleanupAndTestingPanelProps {
  admin: UserProfile;
  prizes: Prize[];
  draws: DrawResult[];
}

function getAnnouncementIso(draw: DrawResult): string {
  return draw.winnerAnnouncedAt || draw.executedAt || '';
}

function getCleanupAtIso(draw: DrawResult): string {
  if (draw.ticketCleanupAt && Number.isFinite(Date.parse(draw.ticketCleanupAt))) {
    return draw.ticketCleanupAt;
  }
  const base = Date.parse(getAnnouncementIso(draw));
  if (Number.isFinite(base)) {
    return new Date(base + HISTORY_AUTO_CLEAR_MS).toISOString();
  }
  return '';
}

export const AdminCleanupAndTestingPanel: React.FC<AdminCleanupAndTestingPanelProps> = ({
  admin,
  prizes,
  draws,
}) => {
  const [testingConfig, setTestingConfig] = useState<Omit<TestingModeSettings, 'updatedAt'>>({
    ...DEFAULT_TESTING_MODE_SETTINGS,
  });
  const [testingTotalCount, setTestingTotalCount] = useState<number>(0);
  const [testingCountsByCollection, setTestingCountsByCollection] = useState<Record<string, number>>({});
  const [loadingCounts, setLoadingCounts] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [busyAction, setBusyAction] = useState<string>('');
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [showClearConfirmModal, setShowClearConfirmModal] = useState(false);

  const refreshTestingCounts = async () => {
    setLoadingCounts(true);
    try {
      const res = await getTestingHistoryCountsByAdmin();
      setTestingTotalCount(res.totalCount);
      setTestingCountsByCollection(res.byCollection);
    } catch {
      setTestingTotalCount(0);
      setTestingCountsByCollection({});
    } finally {
      setLoadingCounts(false);
    }
  };

  // Tick countdown labels every 60 seconds
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Admin-only real-time listener for settings/testingConfig
  useEffect(() => {
    const unsubCfg = onSnapshot(
      doc(db, 'settings', 'testingConfig'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<TestingModeSettings>;
          setTestingConfig({
            id: 'testingConfig',
            enabled: data.enabled === true,
            nextTestSequence:
              typeof data.nextTestSequence === 'number' && data.nextTestSequence >= 1
                ? Math.floor(data.nextTestSequence)
                : 1,
            activeTestRunId: String(data.activeTestRunId || ''),
            updatedByUid: data.updatedByUid || 'system',
            updatedByEmail: data.updatedByEmail || '',
          });
        } else {
          setTestingConfig({ ...DEFAULT_TESTING_MODE_SETTINGS });
        }
      },
      () => {
        setTestingConfig({ ...DEFAULT_TESTING_MODE_SETTINGS });
      }
    );

    void refreshTestingCounts();

    return () => {
      unsubCfg();
    };
  }, []);

  const drawCleanupRows = useMemo(() => {
    const prizeById = new Map(prizes.map((p) => [p.id, p]));
    return [...draws]
      .sort(
        (a, b) =>
          Date.parse(getAnnouncementIso(b) || '0') - Date.parse(getAnnouncementIso(a) || '0')
      )
      .slice(0, 12)
      .map((draw) => {
        const prize = prizeById.get(draw.prizeId);
        const cleanupAtIso = getCleanupAtIso(draw);
        const isCompleted = draw.ticketCleanupStatus === 'completed';
        const isProcessing = draw.ticketCleanupStatus === 'processing';
        const isActivePrize =
          prize &&
          (prize.status === 'active' ||
            prize.status === 'sold_out' ||
            prize.status === 'draw_scheduled' ||
            prize.drawStatus === 'pending' ||
            prize.drawStatus === 'scheduled' ||
            prize.drawStatus === 'live');
        const countdownLabel = isCompleted
          ? `Cleaned (${draw.cleanedTicketCount ?? 0} removed)`
          : isProcessing
            ? 'Processing...'
            : isActivePrize
              ? 'Protected (Active)'
              : formatTicketCleanupCountdown(cleanupAtIso, nowMs);
        const isDue =
          !isCompleted &&
          !isProcessing &&
          !isActivePrize &&
          Boolean(cleanupAtIso) &&
          Date.parse(cleanupAtIso) <= nowMs;
        return {
          draw,
          cleanupAtIso,
          isCompleted,
          isDue,
          countdownLabel,
        };
      });
  }, [draws, prizes, nowMs]);

  const dueDrawsCount = drawCleanupRows.filter((r) => r.isDue).length;

  const handleToggleTestingMode = async () => {
    const nextEnabled = !testingConfig.enabled;
    setBusyAction('toggle_testing');
    setNotice(null);
    try {
      const saved = await saveTestingModeSettings(admin.uid, admin.email, nextEnabled);
      setTestingConfig(saved);
      void refreshTestingCounts();
      setNotice({
        kind: 'success',
        text: nextEnabled
          ? 'Testing Mode is ON for your verified Admin account only. Use the regular ticket purchase, checkout, and draw screens — created records are internally tagged for cleanup while regular customers stay in Production mode.'
          : 'Testing Mode is OFF. Normal Production operations continue for all accounts.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to update Testing Mode.',
      });
    } finally {
      setBusyAction('');
    }
  };

  const handleConfirmClearTestingHistory = async () => {
    setBusyAction('clear_testing');
    setNotice(null);
    try {
      const res = await clearAllTestingHistoryByAdmin(admin.uid, admin.email);
      setShowClearConfirmModal(false);
      await refreshTestingCounts();
      const summary = Object.entries(res.deletedByCollection)
        .filter(([, count]) => count > 0)
        .map(([col, count]) => `${col}: ${count}`)
        .join(', ');
      setNotice({
        kind: 'success',
        text: `Permanently deleted ${res.deletedCount} verified testing record(s)${
          summary ? ` (${summary})` : ''
        }. All Production tickets, winners, customers, payments, counters, and serial numbers remain untouched.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to clear testing history.',
      });
    } finally {
      setBusyAction('');
    }
  };

  const handleRunDueCleanupNow = async () => {
    setBusyAction('run_cleanup');
    setNotice(null);
    try {
      const res = await runAutomaticTicketHistoryCleanup({
        actorUid: admin.uid,
        actorEmail: admin.email,
      });
      setNotice({
        kind: 'success',
        text:
          res.processedDrawsCount > 0
            ? `Cleanup finished: processed ${res.processedDrawsCount} draw(s), removed ${res.deletedTicketsCount} non-winning ticket(s), and permanently preserved all winning tickets.`
            : `No completed draws have reached their ${HISTORY_AUTO_CLEAR_DAYS}-day cleanup deadline yet (${res.skippedDrawsCount} protected/skipped).`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Ticket cleanup failed.',
      });
    } finally {
      setBusyAction('');
    }
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
            notice.kind === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current opacity-60 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 1. Automatic 7-Day Non-Winning Ticket Cleanup */}
      <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-zinc-900">
                Automatic {HISTORY_AUTO_CLEAR_DAYS}-Day Ticket Cleanup
              </h3>
              <p className="text-xs text-zinc-600 mt-0.5">
                Starts a {HISTORY_AUTO_CLEAR_DAYS}-day countdown when a winner is announced. Non-winning tickets are cleaned automatically while the winning ticket serial, winner details, prize details, date, and Draw ID stay preserved permanently. Active and future draws are never touched.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busyAction === 'run_cleanup'}
            onClick={() => void handleRunDueCleanupNow()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 text-xs font-bold bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'run_cleanup' ? 'animate-spin' : ''}`} />
            {busyAction === 'run_cleanup'
              ? 'Checking...'
              : dueDrawsCount > 0
                ? `Run Due Cleanup (${dueDrawsCount})`
                : 'Check & Run Due Cleanup'}
          </button>
        </div>

        {drawCleanupRows.length === 0 ? (
          <div className="text-xs text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-lg p-3">
            No completed draws announced yet. The {HISTORY_AUTO_CLEAR_DAYS}-day ticket cleanup countdown will appear automatically after a winner is published.
          </div>
        ) : (
          <div className="overflow-x-auto border border-zinc-200 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-500">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Draw ID</th>
                  <th className="py-2.5 px-3 font-semibold">Prize</th>
                  <th className="py-2.5 px-3 font-semibold">Preserved Winner Ticket</th>
                  <th className="py-2.5 px-3 font-semibold">Cleanup Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {drawCleanupRows.map(({ draw, isCompleted, isDue, countdownLabel }) => (
                  <tr key={draw.id} className="hover:bg-zinc-50/70">
                    <td className="py-2.5 px-3 font-mono-tabular text-zinc-700 whitespace-nowrap">
                      {draw.id}
                    </td>
                    <td className="py-2.5 px-3 text-zinc-900 font-medium">
                      {draw.prizeTitle}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 font-mono-tabular font-semibold text-emerald-900">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                        {draw.winningTicketNumber}
                      </span>
                      <span className="text-zinc-500 ml-1.5">({draw.winnerDisplayName})</span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                          isCompleted
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : isDue
                              ? 'bg-amber-50 border-amber-300 text-amber-900'
                              : 'bg-zinc-50 border-zinc-200 text-zinc-700'
                        }`}
                      >
                        {isCompleted && <CheckCircle2 className="w-3 h-3" />}
                        {countdownLabel}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 2. Admin Testing Mode (Uses Existing Production Engine with Internal Cleanup Tagging) */}
      <div
        className={`rounded-xl border p-5 space-y-4 ${
          testingConfig.enabled
            ? 'bg-amber-50/70 border-amber-300'
            : 'bg-white border-zinc-200'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                testingConfig.enabled
                  ? 'bg-amber-200/80 text-amber-950'
                  : 'bg-zinc-100 border border-zinc-200 text-zinc-700'
              }`}
            >
              <FlaskConical className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-zinc-900">
                  Admin Testing Mode
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                    testingConfig.enabled
                      ? 'bg-amber-200 border-amber-400 text-amber-950'
                      : 'bg-zinc-100 border-zinc-300 text-zinc-600'
                  }`}
                >
                  {testingConfig.enabled ? 'TEST MODE: ON' : 'OFF'}
                </span>
              </div>
              <p className="text-xs text-zinc-600 mt-0.5">
                Applies <strong className="text-zinc-900">only to the signed-in, verified Admin account</strong>. Regular customers always stay in Production mode. When ON, purchases, payment gateway verification, and draws run through the exact existing Production engine and are internally flagged (<code className="text-[11px] bg-zinc-100 px-1 rounded">isTesting</code>) so Clear Testing History can permanently remove them without touching Production records or rolling back serial counters.
              </p>
              {testingConfig.enabled && testingConfig.activeTestRunId && (
                <p className="text-[11px] text-amber-900 mt-1 font-mono-tabular">
                  Active test run ID: {testingConfig.activeTestRunId}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busyAction === 'toggle_testing'}
              onClick={() => void handleToggleTestingMode()}
              className={`inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                testingConfig.enabled
                  ? 'bg-zinc-900 hover:bg-zinc-800 text-white'
                  : 'bg-amber-600 hover:bg-amber-700 text-white'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              {busyAction === 'toggle_testing'
                ? 'Saving...'
                : testingConfig.enabled
                  ? 'Turn Testing Mode OFF'
                  : 'Turn Testing Mode ON'}
            </button>

            <button
              type="button"
              disabled={loadingCounts}
              onClick={() => void refreshTestingCounts()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-700 rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
              title="Refresh testing record count across Firebase collections"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingCounts ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <button
              type="button"
              disabled={busyAction === 'clear_testing' || testingTotalCount === 0}
              onClick={() => setShowClearConfirmModal(true)}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-2 text-xs font-bold bg-red-600 hover:bg-red-700 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:cursor-not-allowed text-white rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Testing History ({testingTotalCount})
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-zinc-200/80 grid grid-cols-2 sm:grid-cols-5 gap-2">
          {[...SHARED_TESTING_CLEANUP_COLLECTIONS, TESTING_TICKETS_COLLECTION].map((colName) => {
            const count = testingCountsByCollection[colName] || 0;
            return (
              <div
                key={colName}
                className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-2 ${
                  count > 0
                    ? 'bg-amber-50 border-amber-300 text-amber-950'
                    : 'bg-zinc-50 border-zinc-200 text-zinc-500'
                }`}
              >
                <span className="truncate font-medium">
                  {colName === TESTING_TICKETS_COLLECTION ? 'legacy testingTickets' : colName}
                </span>
                <span className="font-mono-tabular font-bold shrink-0">{count}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* In-app Confirmation Modal for Clear Testing History */}
      {showClearConfirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-testing-modal-title"
        >
          <div className="bg-white border border-zinc-200 rounded-xl shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4
                  id="clear-testing-modal-title"
                  className="text-base font-bold text-zinc-900"
                >
                  Clear All Testing History?
                </h4>
                <p className="text-xs text-zinc-600 mt-1">
                  This will permanently delete all <strong>{testingTotalCount}</strong> verified testing record(s) flagged with <code className="text-[11px] bg-zinc-100 px-1 rounded">isTesting == true</code> across shared Firebase collections, plus all legacy <code className="text-[11px] bg-zinc-100 px-1 rounded">testingTickets</code> records.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowClearConfirmModal(false)}
                className="text-zinc-400 hover:text-zinc-700 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>
                Production customers, tickets, winning announcements, payment records, ownership records, and shared prize serial counters will <strong>NOT</strong> be deleted, modified, or rolled back.
              </span>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyAction === 'clear_testing'}
                onClick={() => setShowClearConfirmModal(false)}
                className="px-3.5 py-2 text-xs font-semibold border border-zinc-300 bg-white hover:bg-zinc-50 text-zinc-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === 'clear_testing'}
                onClick={() => void handleConfirmClearTestingHistory()}
                className="px-4 py-2 text-xs font-bold bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white rounded-lg cursor-pointer"
              >
                {busyAction === 'clear_testing' ? 'Deleting...' : 'Yes, Delete Testing History'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
