import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  Rocket,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import type { PlatformBuildStatus } from '../lib/releaseBatch';

type OverallBatchStatus =
  | 'queued'
  | 'building'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'blocked_missing_credentials';

interface PlatformBuildState {
  platform: 'android' | 'ios';
  workflowFile: string;
  status: PlatformBuildStatus;
  progressPct: number;
  currentStep: string;
  version: string;
  buildNumber?: number;
  runId?: number;
  runNumber?: number;
  runUrl?: string;
  dispatchedAt?: string;
  startedAt?: string;
  updatedAt: string;
  completedAt?: string;
  errorMessage?: string;
  nativeArtifactPublished: boolean;
  artifactVerified: boolean;
  artifactName?: string;
  artifactSizeBytes?: number;
  missingPrerequisites?: string[];
  exportMethod?: string;
  testflightRequested?: boolean;
}

interface BuildBatchRecord {
  batchId: string;
  version: string;
  ref: string;
  requestedByEmail: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  overallStatus: OverallBatchStatus;
  platforms: {
    android: PlatformBuildState;
    ios: PlatformBuildState;
  };
}

interface BuildStatusPayload {
  ok: boolean;
  configured: boolean;
  missingPrerequisites: string[];
  configSummary?: {
    repoOwner: string;
    repoName: string;
    ref: string;
    androidWorkflow: string;
    iosWorkflow: string;
    hasGithubToken: boolean;
  };
  activeBatch: BuildBatchRecord | null;
  latestBatch: BuildBatchRecord | null;
  history: BuildBatchRecord[];
  polledAt: string;
}

const ACTIVE_STATUSES = new Set<PlatformBuildStatus>([
  'queued',
  'building',
  'verifying',
  'publishing',
]);

function isBatchActive(batch: BuildBatchRecord | null | undefined): boolean {
  if (!batch) return false;
  return (
    ACTIVE_STATUSES.has(batch.platforms.android.status) ||
    ACTIVE_STATUSES.has(batch.platforms.ios.status)
  );
}

function isSafeGithubUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' && parsed.hostname === 'github.com') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function formatBuildTimestamp(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function statusBadgeStyle(status: PlatformBuildStatus | OverallBatchStatus): string {
  switch (status) {
    case 'succeeded':
      return 'bg-emerald-100 text-emerald-800';
    case 'partial':
    case 'blocked_missing_credentials':
      return 'bg-amber-100 text-amber-900';
    case 'failed':
      return 'bg-red-100 text-red-700';
    case 'queued':
    case 'building':
    case 'verifying':
    case 'publishing':
      return 'bg-blue-100 text-blue-800';
    default:
      return 'bg-zinc-200 text-zinc-700';
  }
}

function statusLabel(status: PlatformBuildStatus | OverallBatchStatus): string {
  switch (status) {
    case 'queued':
      return 'Queued';
    case 'building':
      return 'Building';
    case 'verifying':
      return 'Verifying';
    case 'publishing':
      return 'Publishing';
    case 'succeeded':
      return 'Succeeded';
    case 'partial':
      return 'Partial';
    case 'blocked_missing_credentials':
      return 'Blocked (Missing Secrets)';
    case 'failed':
      return 'Failed';
    default:
      return 'Idle';
  }
}

function progressBarFill(status: PlatformBuildStatus): string {
  if (status === 'succeeded') return 'bg-emerald-600';
  if (status === 'blocked_missing_credentials') return 'bg-amber-500';
  if (status === 'failed') return 'bg-red-600';
  return 'bg-blue-600';
}

export function BuildAllAppsPanel({ targetVersion }: { targetVersion: string }) {
  const [statusData, setStatusData] = useState<BuildStatusPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const triggeringRef = useRef(false);

  const getAuthHeader = useCallback(async (): Promise<Record<string, string> | null> => {
    const token = await auth.currentUser?.getIdToken().catch(() => '');
    if (!token) return null;
    return { Authorization: `Bearer ${token}` };
  }, []);

  const fetchBuildStatus = useCallback(
    async (force = false) => {
      const authHeader = await getAuthHeader();
      if (!authHeader) return;
      setLoading(true);
      try {
        const resp = await fetch(`/api/builds/status${force ? '?force=1' : ''}`, {
          headers: { Accept: 'application/json', ...authHeader },
          cache: 'no-store',
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok || !data?.ok) {
          setErrorMsg(data?.error || 'Could not load build status.');
          return;
        }
        setStatusData(data as BuildStatusPayload);
        setErrorMsg('');
      } catch {
        setErrorMsg('Network error while checking build status.');
      } finally {
        setLoading(false);
      }
    },
    [getAuthHeader]
  );

  useEffect(() => {
    void fetchBuildStatus(false);
  }, [fetchBuildStatus]);

  const activeBatch = statusData?.activeBatch || null;
  const activeRunning = isBatchActive(activeBatch);

  useEffect(() => {
    if (!activeRunning) return;
    const timer = window.setInterval(() => {
      void fetchBuildStatus(false);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [activeRunning, fetchBuildStatus]);

  const handleTriggerAllBuilds = async () => {
    if (triggeringRef.current || triggering || activeRunning) return;
    triggeringRef.current = true;
    setTriggering(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const authHeader = await getAuthHeader();
      if (!authHeader) {
        setErrorMsg('Admin sign-in session is required to trigger builds.');
        return;
      }
      const resp = await fetch('/api/builds/trigger-all', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...authHeader,
        },
        body: JSON.stringify({
          version: targetVersion,
          exportMethod: 'app-store',
          uploadToTestflight: false,
        }),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.ok) {
        if (resp.status === 409 && data?.activeBatch) {
          setStatusData((prev) =>
            prev ? { ...prev, activeBatch: data.activeBatch, latestBatch: data.activeBatch } : prev
          );
        }
        setErrorMsg(data?.error || 'Could not trigger app build workflows.');
        return;
      }
      setStatusData((prev) => ({
        ok: true,
        configured: true,
        missingPrerequisites: [],
        configSummary: prev?.configSummary,
        activeBatch: data.batch as BuildBatchRecord,
        latestBatch: data.batch as BuildBatchRecord,
        history: Array.isArray(data.history) ? (data.history as BuildBatchRecord[]) : [data.batch],
        polledAt: new Date().toISOString(),
      }));
      setNoticeMsg(
        `Build batch ${data.batch.batchId} dispatched for v${data.batch.version}. Tracking Android & iOS progress below.`
      );
    } catch {
      setErrorMsg('Network error while triggering app build workflows.');
    } finally {
      setTriggering(false);
      triggeringRef.current = false;
    }
  };

  const displayBatch = activeBatch || statusData?.latestBatch || null;
  const history = statusData?.history || [];
  const configured = statusData?.configured ?? false;

  const renderPlatformCard = (state: PlatformBuildState, label: string) => {
    const safeUrl = isSafeGithubUrl(state.runUrl);
    const isIosBlockedNoIpa =
      state.platform === 'ios' && !state.artifactVerified && !ACTIVE_STATUSES.has(state.status);
    return (
      <div className="rounded-lg border border-zinc-200 bg-white p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-900">
            <Smartphone className="w-3.5 h-3.5 text-zinc-600" />
            <span>{label}</span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${statusBadgeStyle(
              state.status
            )}`}
          >
            {statusLabel(state.status)}
          </span>
        </div>

        <div className="w-full h-1.5 rounded-full bg-zinc-200 overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${progressBarFill(state.status)}`}
            style={{ width: `${Math.max(state.progressPct > 0 ? 5 : 0, Math.min(100, state.progressPct))}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
          <span className="font-mono-tabular font-semibold text-zinc-800">
            v{state.version || targetVersion}
            {state.buildNumber ? ` (build #${state.buildNumber})` : ''}
          </span>
          <span className="text-zinc-500 font-mono-tabular">{state.progressPct}%</span>
        </div>

        <div className="text-[11px] text-zinc-600 break-words">{state.currentStep}</div>

        {state.platform === 'ios' && (
          <div
            className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded ${
              state.artifactVerified
                ? 'bg-emerald-50 text-emerald-800'
                : 'bg-zinc-100 text-zinc-600'
            }`}
          >
            {state.artifactVerified ? (
              <>
                <CheckCircle2 className="w-3 h-3" /> Verified signed .ipa artifact
              </>
            ) : (
              <>
                <Clock className="w-3 h-3" />
                {isIosBlockedNoIpa
                  ? 'No verified signed .ipa produced'
                  : 'Waiting for signed .ipa verification'}
              </>
            )}
          </div>
        )}

        {state.errorMessage && (
          <div className="p-2 rounded-md bg-red-50 border border-red-200 text-[11px] text-red-800 flex items-start gap-1.5">
            <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{state.errorMessage}</span>
          </div>
        )}

        {Array.isArray(state.missingPrerequisites) && state.missingPrerequisites.length > 0 && (
          <div className="text-[10px] text-amber-900 bg-amber-50 border border-amber-200 rounded-md p-2 break-words">
            Missing GitHub secrets: {state.missingPrerequisites.join(', ')}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-100 text-[10px] text-zinc-500">
          <span>
            {state.completedAt
              ? `Finished: ${formatBuildTimestamp(state.completedAt)}`
              : state.startedAt
                ? `Started: ${formatBuildTimestamp(state.startedAt)}`
                : `Updated: ${formatBuildTimestamp(state.updatedAt)}`}
          </span>
          {safeUrl && (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
            >
              Logs <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div>
          <div className="text-xs font-bold text-zinc-900">
            Centralized Native Builds (Android &amp; iOS)
          </div>
          <p className="text-[11px] text-zinc-500 mt-0.5">
            Triggers signed GitHub Actions workflows for v{targetVersion} with a single shared batch ID. Duplicate runs are blocked while a build is active.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={triggering || activeRunning || !configured}
            onClick={() => void handleTriggerAllBuilds()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
          >
            <Rocket className="w-3.5 h-3.5" />
            {triggering
              ? 'Starting Builds...'
              : activeRunning
                ? 'Build in Progress...'
                : 'Build & Update All Apps'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchBuildStatus(true)}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 disabled:opacity-60 text-zinc-800 text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {statusData && !configured && (
        <div className="p-2.5 rounded-lg border border-amber-200 bg-amber-50 text-[11px] text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Server build dispatch requires{' '}
            <strong>{(statusData.missingPrerequisites || ['GITHUB_TOKEN']).join(', ')}</strong> in
            server environment secrets. Existing live updates and Android GitHub pushes continue to
            work normally.
          </span>
        </div>
      )}

      {noticeMsg && (
        <div className="p-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-[11px] text-emerald-800">
          {noticeMsg}
        </div>
      )}

      {errorMsg && (
        <div className="p-2.5 rounded-lg border border-red-200 bg-red-50 text-[11px] text-red-800">
          {errorMsg}
        </div>
      )}

      {displayBatch && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="text-zinc-700 font-mono-tabular">
              Batch: <strong className="text-zinc-900">{displayBatch.batchId}</strong> · v
              {displayBatch.version}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-zinc-500">
                Created: {formatBuildTimestamp(displayBatch.createdAt)}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeStyle(
                  displayBatch.overallStatus
                )}`}
              >
                {statusLabel(displayBatch.overallStatus)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {renderPlatformCard(displayBatch.platforms.android, 'Android (APK & AAB)')}
            {renderPlatformCard(displayBatch.platforms.ios, 'iOS (macOS IPA)')}
          </div>
        </div>
      )}

      {history.length > 1 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[11px] font-bold text-zinc-700">Recent Build History</div>
          <div className="max-h-36 overflow-y-auto divide-y divide-zinc-200/70 bg-white rounded-lg border border-zinc-200">
            {history.slice(0, 10).map((item) => (
              <div
                key={item.batchId}
                className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0 truncate font-mono-tabular text-zinc-800">
                  <span className="font-semibold">{item.batchId}</span> · v{item.version}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span
                    className={`px-1.5 py-0.5 rounded font-bold ${statusBadgeStyle(
                      item.platforms.android.status
                    )}`}
                  >
                    A: {statusLabel(item.platforms.android.status)}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-bold ${statusBadgeStyle(
                      item.platforms.ios.status
                    )}`}
                  >
                    iOS: {statusLabel(item.platforms.ios.status)}
                  </span>
                  <span className="text-zinc-500">{formatBuildTimestamp(item.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
