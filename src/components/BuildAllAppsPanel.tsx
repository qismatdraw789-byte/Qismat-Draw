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

type TargetPlatform = 'android' | 'ios';
type TriggerScope = 'all' | 'android' | 'ios';

type OverallBatchStatus =
  | 'queued'
  | 'building'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'blocked_missing_credentials';

interface PlatformBuildState {
  platform: TargetPlatform;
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
  releaseTag?: string;
  releaseUrl?: string;
  apkDownloadUrl?: string;
  apkSha256?: string;
  missingPrerequisites?: string[];
  exportMethod?: string;
  testflightRequested?: boolean;
}

interface BuildBatchRecord {
  batchId: string;
  version: string;
  ref: string;
  requestedByEmail: string;
  requestedPlatforms?: TargetPlatform[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  overallStatus: OverallBatchStatus;
  platforms: {
    android: PlatformBuildRunStateLike;
    ios: PlatformBuildRunStateLike;
  };
}

type PlatformBuildRunStateLike = PlatformBuildState;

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
  activeAndroidBatch?: BuildBatchRecord | null;
  activeIosBatch?: BuildBatchRecord | null;
  latestBatch: BuildBatchRecord | null;
  latestAndroidState?: PlatformBuildState | null;
  latestIosState?: PlatformBuildState | null;
  history: BuildBatchRecord[];
  latestGithubAndroidVersion?: string;
  nextAndroidVersion?: string;
  polledAt: string;
}

const ACTIVE_STATUSES = new Set<PlatformBuildStatus>([
  'queued',
  'building',
  'verifying',
  'publishing',
]);

function isPlatformActive(state: PlatformBuildState | null | undefined): boolean {
  if (!state) return false;
  return ACTIVE_STATUSES.has(state.status);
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
      return 'Ready';
  }
}

function progressBarFill(status: PlatformBuildStatus): string {
  if (status === 'succeeded') return 'bg-emerald-600';
  if (status === 'blocked_missing_credentials') return 'bg-amber-500';
  if (status === 'failed') return 'bg-red-600';
  return 'bg-blue-600';
}

function formatScopeLabel(platforms?: TargetPlatform[]): string {
  if (!platforms || platforms.length === 0) return 'Android + iPhone';
  if (platforms.length === 1) return platforms[0] === 'android' ? 'Android only' : 'iPhone only';
  return 'Android + iPhone';
}

export function BuildAllAppsPanel({
  targetVersion,
  onAndroidBuildCompleted,
}: {
  targetVersion: string;
  onAndroidBuildCompleted?: () => void;
}) {
  const [statusData, setStatusData] = useState<BuildStatusPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [triggerScope, setTriggerScope] = useState<TriggerScope | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const triggeringRef = useRef<Set<TriggerScope>>(new Set());
  const lastNotifiedAndroidBatchRef = useRef<string>('');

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

  const androidState =
    statusData?.activeAndroidBatch?.platforms.android ||
    statusData?.latestAndroidState ||
    statusData?.latestBatch?.platforms.android ||
    null;
  const iosState =
    statusData?.activeIosBatch?.platforms.ios ||
    statusData?.latestIosState ||
    statusData?.latestBatch?.platforms.ios ||
    null;

  const androidRunning = isPlatformActive(statusData?.activeAndroidBatch?.platforms.android);
  const iosRunning = isPlatformActive(statusData?.activeIosBatch?.platforms.ios);
  const anyRunning = androidRunning || iosRunning;
  const githubAndroidVersion = statusData?.latestGithubAndroidVersion || '';
  const nextAndroidVersion = statusData?.nextAndroidVersion || '';

  useEffect(() => {
    if (!onAndroidBuildCompleted) return;
    if (
      androidState?.status === 'succeeded' &&
      androidState.artifactVerified &&
      androidState.version
    ) {
      const marker = `${androidState.version}:${androidState.buildNumber || 0}:${androidState.completedAt || ''}`;
      if (lastNotifiedAndroidBatchRef.current && lastNotifiedAndroidBatchRef.current !== marker) {
        onAndroidBuildCompleted();
      }
      lastNotifiedAndroidBatchRef.current = marker;
    }
  }, [androidState, onAndroidBuildCompleted]);

  useEffect(() => {
    if (!anyRunning) return;
    const timer = window.setInterval(() => {
      void fetchBuildStatus(false);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [anyRunning, fetchBuildStatus]);

  const handleTriggerBuild = async (scope: TriggerScope) => {
    if (triggeringRef.current.has(scope) || triggeringRef.current.has('all')) return;
    if (scope === 'android' && androidRunning) return;
    if (scope === 'ios' && iosRunning) return;
    if (scope === 'all' && anyRunning) return;

    triggeringRef.current.add(scope);
    setTriggerScope(scope);
    setErrorMsg('');
    setNoticeMsg('');

    const endpoint =
      scope === 'android'
        ? '/api/builds/trigger-android'
        : scope === 'ios'
          ? '/api/builds/trigger-ios'
          : '/api/builds/trigger-all';

    const payload =
      scope === 'android'
        ? { autoIncrement: true }
        : {
            version: targetVersion,
            exportMethod: 'app-store',
            uploadToTestflight: false,
          };

    try {
      const authHeader = await getAuthHeader();
      if (!authHeader) {
        setErrorMsg('Admin sign-in session is required to trigger builds.');
        return;
      }
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...authHeader,
        },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.ok) {
        if (resp.status === 409) {
          void fetchBuildStatus(false);
        }
        setErrorMsg(data?.error || 'Could not trigger build workflow.');
        return;
      }
      const createdBatch = data.batch as BuildBatchRecord;
      const nextHistory = Array.isArray(data.history)
        ? (data.history as BuildBatchRecord[])
        : [createdBatch];
      setStatusData((prev) => ({
        ok: true,
        configured: true,
        missingPrerequisites: [],
        configSummary: prev?.configSummary,
        activeBatch: createdBatch,
        activeAndroidBatch:
          scope === 'android' || scope === 'all'
            ? createdBatch
            : prev?.activeAndroidBatch || null,
        activeIosBatch:
          scope === 'ios' || scope === 'all' ? createdBatch : prev?.activeIosBatch || null,
        latestBatch: createdBatch,
        latestAndroidState:
          scope === 'android' || scope === 'all'
            ? createdBatch.platforms.android
            : prev?.latestAndroidState || null,
        latestIosState:
          scope === 'ios' || scope === 'all'
            ? createdBatch.platforms.ios
            : prev?.latestIosState || null,
        history: nextHistory,
        polledAt: new Date().toISOString(),
      }));
      const targetLabel =
        scope === 'android' ? 'Android' : scope === 'ios' ? 'iPhone (iOS)' : 'Android & iPhone';
      setNoticeMsg(
        `${targetLabel} build batch ${createdBatch.batchId} dispatched for v${createdBatch.version}.`
      );
    } catch {
      setErrorMsg('Network error while triggering build workflow.');
    } finally {
      triggeringRef.current.delete(scope);
      setTriggerScope(null);
    }
  };

  const history = statusData?.history || [];
  const configured = statusData?.configured ?? false;

  const renderPlatformCard = (
    platform: TargetPlatform,
    label: string,
    buttonLabel: string,
    busyLabel: string,
    state: PlatformBuildState | null,
    isRunning: boolean
  ) => {
    const safeUrl = isSafeGithubUrl(state?.runUrl);
    const currentStatus: PlatformBuildStatus = state?.status || 'idle';
    const progressPct = state?.progressPct ?? 0;
    const isBusy = triggerScope === platform || triggerScope === 'all';
    const isIosBlockedNoIpa =
      platform === 'ios' &&
      Boolean(state) &&
      state?.status !== 'idle' &&
      !state?.artifactVerified &&
      !isRunning;

    return (
      <div className="rounded-lg border border-zinc-200 bg-white p-3.5 space-y-2.5 flex flex-col">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-900">
            <Smartphone className="w-3.5 h-3.5 text-zinc-600" />
            <span>{label}</span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${statusBadgeStyle(
              currentStatus
            )}`}
          >
            {statusLabel(currentStatus)}
          </span>
        </div>

        <button
          type="button"
          disabled={isBusy || isRunning || !configured}
          onClick={() => void handleTriggerBuild(platform)}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
        >
          <Rocket className="w-3.5 h-3.5" />
          {isBusy
            ? busyLabel
            : isRunning
              ? `${platform === 'android' ? 'Android' : 'iPhone'} Build Running...`
              : buttonLabel}
        </button>

        <div className="w-full h-1.5 rounded-full bg-zinc-200 overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${progressBarFill(currentStatus)}`}
            style={{ width: `${Math.max(progressPct > 0 ? 5 : 0, Math.min(100, progressPct))}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
          <span className="font-mono-tabular font-semibold text-zinc-800">
            v{state?.version || (platform === 'android' ? githubAndroidVersion || targetVersion : targetVersion)}
            {state?.buildNumber ? ` (code ${state.buildNumber})` : ''}
          </span>
          <span className="text-zinc-500 font-mono-tabular">{progressPct}%</span>
        </div>

        {platform === 'android' && (githubAndroidVersion || nextAndroidVersion) && (
          <div className="space-y-1">
            {githubAndroidVersion && (
              <div className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5 self-start">
                Latest GitHub APK: v{githubAndroidVersion}
              </div>
            )}
            {nextAndroidVersion && (
              <div className="text-[10px] font-semibold text-zinc-700 bg-zinc-100 border border-zinc-200 rounded px-2 py-0.5 self-start">
                Next build: v{nextAndroidVersion} (auto-increments versionName &amp; versionCode)
              </div>
            )}
          </div>
        )}

        <div className="text-[11px] text-zinc-600 break-words">
          {state?.currentStep ||
            (platform === 'android'
              ? 'Builds a signed Release APK & AAB and syncs to GitHub. Does not publish automatically — use Update App below when ready.'
              : 'Builds signed iOS .ipa on macOS runner independently.')}
        </div>

        {platform === 'android' && state?.status === 'succeeded' && state.releaseTag && (
          <div className="flex flex-wrap items-center gap-2 text-[10px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md px-2 py-1">
            <span className="inline-flex items-center gap-1 font-semibold">
              <CheckCircle2 className="w-3 h-3 text-emerald-700" />
              GitHub {state.releaseTag} ready — click Update App below to publish to users.
            </span>
            {isSafeGithubUrl(state.releaseUrl) && (
              <a
                href={isSafeGithubUrl(state.releaseUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-blue-700 hover:underline inline-flex items-center gap-0.5 ml-auto"
              >
                Release <ExternalLink className="w-2.5 h-2.5" />
              </a>
            )}
          </div>
        )}

        {platform === 'ios' && (
          <div
            className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded self-start ${
              state?.artifactVerified
                ? 'bg-emerald-50 text-emerald-800'
                : 'bg-zinc-100 text-zinc-600'
            }`}
          >
            {state?.artifactVerified ? (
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

        {state?.errorMessage && (
          <div className="p-2 rounded-md bg-red-50 border border-red-200 text-[11px] text-red-800 flex items-start gap-1.5">
            <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{state.errorMessage}</span>
          </div>
        )}

        {Array.isArray(state?.missingPrerequisites) && state.missingPrerequisites.length > 0 && (
          <div className="text-[10px] text-amber-900 bg-amber-50 border border-amber-200 rounded-md p-2 break-words">
            Missing GitHub secrets: {state.missingPrerequisites.join(', ')}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 mt-auto border-t border-zinc-100 text-[10px] text-zinc-500">
          <span>
            {state?.completedAt
              ? `Finished: ${formatBuildTimestamp(state.completedAt)}`
              : state?.startedAt
                ? `Started: ${formatBuildTimestamp(state.startedAt)}`
                : state?.updatedAt
                  ? `Updated: ${formatBuildTimestamp(state.updatedAt)}`
                  : 'No builds triggered yet'}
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
            Native App Builds (Android &amp; iPhone Separate)
          </div>
          <p className="text-[11px] text-zinc-500 mt-0.5">
            Build and update Android and iPhone independently for v{targetVersion}, or trigger both together. Duplicate runs per platform are blocked automatically.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={triggerScope !== null || anyRunning || !configured}
            onClick={() => void handleTriggerBuild('all')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-300 bg-white hover:bg-zinc-100 disabled:opacity-50 text-zinc-900 text-xs font-bold cursor-pointer"
          >
            <Rocket className="w-3.5 h-3.5" />
            {triggerScope === 'all'
              ? 'Starting Both...'
              : anyRunning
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

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {renderPlatformCard(
          'android',
          'Android (APK & AAB)',
          'Build App',
          'Starting Build...',
          androidState,
          androidRunning
        )}
        {renderPlatformCard(
          'ios',
          'iPhone / iOS (macOS IPA)',
          'Build & Update iPhone',
          'Starting iPhone...',
          iosState,
          iosRunning
        )}
      </div>

      {history.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[11px] font-bold text-zinc-700">Recent Build History</div>
          <div className="max-h-36 overflow-y-auto divide-y divide-zinc-200/70 bg-white rounded-lg border border-zinc-200">
            {history.slice(0, 10).map((item) => (
              <div
                key={item.batchId}
                className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0 truncate font-mono-tabular text-zinc-800">
                  <span className="font-semibold">{item.batchId}</span> · v{item.version} ·{' '}
                  <span className="font-sans text-zinc-500">
                    {formatScopeLabel(item.requestedPlatforms)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  {item.platforms.android.status !== 'idle' && (
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold ${statusBadgeStyle(
                        item.platforms.android.status
                      )}`}
                    >
                      A: {statusLabel(item.platforms.android.status)}
                    </span>
                  )}
                  {item.platforms.ios.status !== 'idle' && (
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold ${statusBadgeStyle(
                        item.platforms.ios.status
                      )}`}
                    >
                      iOS: {statusLabel(item.platforms.ios.status)}
                    </span>
                  )}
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
