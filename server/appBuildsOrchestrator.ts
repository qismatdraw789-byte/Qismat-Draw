import fs from 'node:fs';
import path from 'node:path';
import {
  compareBuildSemver,
  createReleaseBatchId,
  normalizeBuildSemver,
  normalizeReleaseBatchId,
  resolveNextAndroidVersion,
  type PlatformBuildStatus,
} from '../src/lib/releaseBatch.ts';

export type BuildExportMethod = 'app-store' | 'ad-hoc' | 'development' | 'enterprise';

export type BuildTargetPlatform = 'android' | 'ios';

export type OverallBatchStatus =
  | 'queued'
  | 'building'
  | 'succeeded'
  | 'partial'
  | 'failed'
  | 'blocked_missing_credentials';

export interface PlatformBuildRunState {
  platform: BuildTargetPlatform;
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
  exportMethod?: BuildExportMethod;
  testflightRequested?: boolean;
}

export interface BuildBatchRecord {
  batchId: string;
  version: string;
  ref: string;
  requestedByEmail: string;
  requestedByUid: string;
  requestedPlatforms?: BuildTargetPlatform[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  overallStatus: OverallBatchStatus;
  platforms: {
    android: PlatformBuildRunState;
    ios: PlatformBuildRunState;
  };
}

export interface GithubBuildConfig {
  configured: boolean;
  token: string;
  repoOwner: string;
  repoName: string;
  ref: string;
  androidWorkflow: string;
  iosWorkflow: string;
  missingPrerequisites: string[];
}

export interface PublicGithubBuildConfigSummary {
  repoOwner: string;
  repoName: string;
  ref: string;
  androidWorkflow: string;
  iosWorkflow: string;
  hasGithubToken: boolean;
}

export interface BuildStatusResponse {
  ok: true;
  configured: boolean;
  missingPrerequisites: string[];
  configSummary: PublicGithubBuildConfigSummary;
  activeBatch: BuildBatchRecord | null;
  activeAndroidBatch: BuildBatchRecord | null;
  activeIosBatch: BuildBatchRecord | null;
  latestBatch: BuildBatchRecord | null;
  latestAndroidState: PlatformBuildRunState | null;
  latestIosState: PlatformBuildRunState | null;
  history: BuildBatchRecord[];
  latestGithubAndroidVersion?: string;
  nextAndroidVersion?: string;
  polledAt: string;
}

export interface TriggerAllInput {
  version?: string;
  autoIncrement?: boolean;
  platforms?: unknown;
  exportMethod?: string;
  uploadToTestflight?: boolean;
  requestedByEmail: string;
  requestedByUid: string;
}

export type TriggerAllResult =
  | {
      ok: true;
      status: 202;
      batch: BuildBatchRecord;
      history: BuildBatchRecord[];
    }
  | {
      ok: false;
      status: 400 | 409 | 502 | 503;
      error: string;
      configured?: boolean;
      missingPrerequisites?: string[];
      activeBatch?: BuildBatchRecord;
    };

interface GithubWorkflowRun {
  id: number;
  run_number: number;
  status: string;
  conclusion: string | null;
  html_url: string;
  created_at: string;
  updated_at: string;
  event: string;
  head_branch?: string;
}

interface GithubJobStep {
  name: string;
  status: string;
  conclusion: string | null;
  number: number;
}

interface GithubJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  steps?: GithubJobStep[];
}

interface GithubArtifact {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
}

const GITHUB_API_BASE = 'https://api.github.com';
const SAFE_OWNER_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const SAFE_REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SAFE_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;
const SAFE_WORKFLOW_RE = /^[A-Za-z0-9._-]{1,80}\.ya?ml$/;
const ACTIVE_STATUS_SET = new Set<PlatformBuildStatus>([
  'queued',
  'building',
  'verifying',
  'publishing',
]);
const ACTIVE_STALE_TIMEOUT_MS = 50 * 60 * 1000;
const MAX_HISTORY_ITEMS = 25;
const DEFAULT_POLL_COOLDOWN_MS = 5000;
const PERMANENT_ANDROID_CERT_SHA256 =
  'b53167953273011b46a9a519654d6870dc570d3014d4c2074f1d1ff331542fb3';

interface GithubReleaseSummary {
  tag_name?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: Array<{
    name?: string;
    size?: number;
    browser_download_url?: string;
  }>;
}

function isConfiguredSecretValue(raw: string | undefined): raw is string {
  const trimmed = String(raw || '').trim();
  return Boolean(trimmed && !trimmed.startsWith('MY_'));
}

function isSafeGithubRunUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function normalizeExportMethod(raw?: unknown): BuildExportMethod {
  const val = String(raw ?? 'app-store').trim().toLowerCase();
  if (val === 'ad-hoc' || val === 'development' || val === 'enterprise') {
    return val;
  }
  return 'app-store';
}

export function normalizeTargetPlatforms(raw?: unknown): BuildTargetPlatform[] | null {
  if (raw === undefined || raw === null || raw === '') {
    return ['android', 'ios'];
  }
  const items = Array.isArray(raw) ? raw : [raw];
  if (items.length === 0) return null;
  const result = new Set<BuildTargetPlatform>();
  for (const item of items) {
    const norm = String(item ?? '').trim().toLowerCase();
    if (norm === 'android') {
      result.add('android');
    } else if (norm === 'ios' || norm === 'iphone') {
      result.add('ios');
    } else {
      return null;
    }
  }
  return result.size > 0 ? Array.from(result) : null;
}

export function resolveGithubBuildConfig(
  env: Record<string, string | undefined> = process.env
): GithubBuildConfig {
  const rawOwner = String(env.GITHUB_REPO_OWNER || 'qismatdraw789-byte').trim();
  const rawRepo = String(env.GITHUB_REPO_NAME || 'Qismat-Draw').trim();
  const rawRef = String(env.GITHUB_BUILD_REF || 'main').trim();
  const rawAndroidWf = String(env.GITHUB_ANDROID_WORKFLOW || 'build-android-apk.yml').trim();
  const rawIosWf = String(env.GITHUB_IOS_WORKFLOW || 'build-ios-ipa.yml').trim();

  const repoOwner = SAFE_OWNER_RE.test(rawOwner) ? rawOwner : 'qismatdraw789-byte';
  const repoName = SAFE_REPO_RE.test(rawRepo) ? rawRepo : 'Qismat-Draw';
  const ref = SAFE_REF_RE.test(rawRef) && !rawRef.includes('..') ? rawRef : 'main';
  const androidWorkflow = SAFE_WORKFLOW_RE.test(rawAndroidWf)
    ? rawAndroidWf
    : 'build-android-apk.yml';
  const iosWorkflow = SAFE_WORKFLOW_RE.test(rawIosWf) ? rawIosWf : 'build-ios-ipa.yml';

  const token = isConfiguredSecretValue(env.GITHUB_TOKEN) ? env.GITHUB_TOKEN.trim() : '';
  const missingPrerequisites: string[] = [];
  if (!token) missingPrerequisites.push('GITHUB_TOKEN');
  if (!SAFE_OWNER_RE.test(rawOwner)) missingPrerequisites.push('GITHUB_REPO_OWNER');
  if (!SAFE_REPO_RE.test(rawRepo)) missingPrerequisites.push('GITHUB_REPO_NAME');

  return {
    configured: Boolean(token) && missingPrerequisites.length === 0,
    token,
    repoOwner,
    repoName,
    ref,
    androidWorkflow,
    iosWorkflow,
    missingPrerequisites,
  };
}

export function toPublicConfigSummary(
  cfg: GithubBuildConfig
): PublicGithubBuildConfigSummary {
  return {
    repoOwner: cfg.repoOwner,
    repoName: cfg.repoName,
    ref: cfg.ref,
    androidWorkflow: cfg.androidWorkflow,
    iosWorkflow: cfg.iosWorkflow,
    hasGithubToken: Boolean(cfg.token),
  };
}

function isPlatformActive(state: PlatformBuildRunState): boolean {
  return ACTIVE_STATUS_SET.has(state.status);
}

function getBatchRequestedPlatforms(batch: BuildBatchRecord): BuildTargetPlatform[] {
  if (Array.isArray(batch.requestedPlatforms) && batch.requestedPlatforms.length > 0) {
    return batch.requestedPlatforms.filter(
      (p): p is BuildTargetPlatform => p === 'android' || p === 'ios'
    );
  }
  const inferred: BuildTargetPlatform[] = [];
  if (batch.platforms.android.status !== 'idle') inferred.push('android');
  if (batch.platforms.ios.status !== 'idle') inferred.push('ios');
  return inferred.length > 0 ? inferred : ['android', 'ios'];
}

export function computeOverallBatchStatus(
  android: PlatformBuildRunState,
  ios: PlatformBuildRunState,
  requestedPlatforms?: BuildTargetPlatform[]
): OverallBatchStatus {
  const targets =
    Array.isArray(requestedPlatforms) && requestedPlatforms.length > 0
      ? requestedPlatforms
      : ([
          ...(android.status !== 'idle' ? (['android'] as const) : []),
          ...(ios.status !== 'idle' ? (['ios'] as const) : []),
        ]);
  const includeAndroid = targets.length === 0 ? true : targets.includes('android');
  const includeIos = targets.length === 0 ? true : targets.includes('ios');

  const states: PlatformBuildRunState[] = [];
  if (includeAndroid) states.push(android);
  if (includeIos) states.push(ios);

  const anyActive = states.some((s) => isPlatformActive(s));
  if (anyActive) {
    if (states.every((s) => s.status === 'queued')) {
      return 'queued';
    }
    return 'building';
  }

  const androidOk = !includeAndroid || android.status === 'succeeded';
  const iosOk = !includeIos || (ios.status === 'succeeded' && ios.artifactVerified);
  if (androidOk && iosOk) {
    return 'succeeded';
  }

  if (states.every((s) => s.status === 'blocked_missing_credentials')) {
    return 'blocked_missing_credentials';
  }

  const anySucceeded =
    (includeAndroid && android.status === 'succeeded') ||
    (includeIos && ios.status === 'succeeded' && ios.artifactVerified);
  if (anySucceeded) {
    return 'partial';
  }

  if (includeIos && ios.status === 'blocked_missing_credentials' && includeAndroid && android.status === 'failed') {
    return 'failed';
  }
  if (includeIos && ios.status === 'blocked_missing_credentials') {
    return 'blocked_missing_credentials';
  }
  return 'failed';
}

function stepNameToPlatformStatus(
  stepName: string,
  fallback: PlatformBuildStatus
): PlatformBuildStatus {
  const lower = stepName.toLowerCase();
  if (lower.includes('verify') || lower.includes('codesign') || lower.includes('credential')) {
    return 'verifying';
  }
  if (lower.includes('publish') || lower.includes('upload') || lower.includes('testflight')) {
    return 'publishing';
  }
  return fallback;
}

function mapGithubApiErrorMessage(status: number, context: string): string {
  if (status === 401) {
    return `GitHub authentication failed while ${context}. Verify server GITHUB_TOKEN.`;
  }
  if (status === 403) {
    return `GitHub permission or rate limit error while ${context}. Confirm token has actions:write and contents:read.`;
  }
  if (status === 404) {
    return `GitHub repository or workflow not found while ${context}. Confirm workflow file is synced on GitHub.`;
  }
  if (status === 422) {
    return `GitHub rejected workflow dispatch inputs while ${context}. Confirm workflow inputs match the synced branch.`;
  }
  return `GitHub returned HTTP ${status} while ${context}.`;
}

export interface AppBuildsOrchestratorOptions {
  storeFilePath: string;
  readDefaultVersion: () => string;
  readHostedApkVersion?: () => string;
  onAndroidReleaseSucceeded?: () => void;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  pollCooldownMs?: number;
  now?: () => number;
}

export class AppBuildsOrchestrator {
  private readonly storeFilePath: string;
  private readonly readDefaultVersion: () => string;
  private readonly readHostedApkVersion?: () => string;
  private readonly onAndroidReleaseSucceeded?: () => void;
  private readonly fetchImpl: typeof fetch;
  private readonly env: Record<string, string | undefined>;
  private readonly pollCooldownMs: number;
  private readonly now: () => number;
  private dispatchInFlight = false;
  private lastPollAtMs = 0;

  constructor(options: AppBuildsOrchestratorOptions) {
    this.storeFilePath = options.storeFilePath;
    this.readDefaultVersion = options.readDefaultVersion;
    this.readHostedApkVersion = options.readHostedApkVersion;
    this.onAndroidReleaseSucceeded = options.onAndroidReleaseSucceeded;
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.env = options.env || process.env;
    this.pollCooldownMs = options.pollCooldownMs ?? DEFAULT_POLL_COOLDOWN_MS;
    this.now = options.now || (() => Date.now());
  }

  private getConfig(): GithubBuildConfig {
    return resolveGithubBuildConfig(this.env);
  }

  private readHistory(): BuildBatchRecord[] {
    try {
      if (!fs.existsSync(this.storeFilePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.storeFilePath, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item): item is BuildBatchRecord =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof item.batchId === 'string' &&
              normalizeReleaseBatchId(item.batchId) &&
              item.platforms &&
              item.platforms.android &&
              item.platforms.ios
          )
        )
        .slice(0, MAX_HISTORY_ITEMS);
    } catch {
      return [];
    }
  }

  private writeHistory(history: BuildBatchRecord[]): void {
    const dataDir = path.dirname(this.storeFilePath);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const trimmed = history.slice(0, MAX_HISTORY_ITEMS);
    const tmpPath = `${this.storeFilePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(trimmed, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.storeFilePath);
  }

  private expireStaleBatches(history: BuildBatchRecord[]): {
    history: BuildBatchRecord[];
    changed: boolean;
  } {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    let changed = false;

    const next = history.map((batch) => {
      const createdMs = Date.parse(batch.createdAt);
      if (!Number.isFinite(createdMs) || nowMs - createdMs <= ACTIVE_STALE_TIMEOUT_MS) {
        return batch;
      }
      let batchChanged = false;
      const android = { ...batch.platforms.android };
      const ios = { ...batch.platforms.ios };
      if (isPlatformActive(android)) {
        android.status = 'failed';
        android.currentStep = 'Timed out waiting for GitHub Actions';
        android.errorMessage =
          android.errorMessage || 'Build timed out after 50 minutes without a final status.';
        android.updatedAt = nowIso;
        android.completedAt = nowIso;
        batchChanged = true;
      }
      if (isPlatformActive(ios)) {
        ios.status = 'failed';
        ios.currentStep = 'Timed out waiting for GitHub Actions';
        ios.errorMessage =
          ios.errorMessage || 'Build timed out after 50 minutes without a final status.';
        ios.updatedAt = nowIso;
        ios.completedAt = nowIso;
        batchChanged = true;
      }
      if (!batchChanged) return batch;
      changed = true;
      return {
        ...batch,
        updatedAt: nowIso,
        completedAt: nowIso,
        overallStatus: computeOverallBatchStatus(android, ios, getBatchRequestedPlatforms(batch)),
        platforms: { android, ios },
      };
    });

    return { history: next, changed };
  }

  private findActiveBatch(history: BuildBatchRecord[]): BuildBatchRecord | null {
    return (
      history.find(
        (b) => isPlatformActive(b.platforms.android) || isPlatformActive(b.platforms.ios)
      ) || null
    );
  }

  private findActiveBatchForPlatform(
    history: BuildBatchRecord[],
    platform: BuildTargetPlatform
  ): BuildBatchRecord | null {
    return history.find((b) => isPlatformActive(b.platforms[platform])) || null;
  }

  private findLatestStateForPlatform(
    history: BuildBatchRecord[],
    platform: BuildTargetPlatform
  ): PlatformBuildRunState | null {
    const match = history.find((b) => {
      const requested = getBatchRequestedPlatforms(b);
      return requested.includes(platform) && b.platforms[platform].status !== 'idle';
    });
    return match ? match.platforms[platform] : null;
  }

  private async githubRequest(
    cfg: GithubBuildConfig,
    apiPath: string,
    init: RequestInit = {}
  ): Promise<{ ok: boolean; status: number; data: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const url = `${GITHUB_API_BASE}${apiPath}`;
      const resp = await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${cfg.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'QismatDraw-Build-Orchestrator',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers || {}),
        },
      });
      if (resp.status === 204) {
        return { ok: true, status: 204, data: null };
      }
      const data = await resp.json().catch(() => null);
      return { ok: resp.ok, status: resp.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  private async dispatchWorkflow(
    cfg: GithubBuildConfig,
    workflowFile: string,
    inputs: Record<string, string | boolean>
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const apiPath = `/repos/${encodeURIComponent(cfg.repoOwner)}/${encodeURIComponent(
      cfg.repoName
    )}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`;
    try {
      const res = await this.githubRequest(cfg, apiPath, {
        method: 'POST',
        body: JSON.stringify({
          ref: cfg.ref,
          inputs,
        }),
      });
      if (res.ok || res.status === 204) {
        return { ok: true };
      }
      return {
        ok: false,
        error: mapGithubApiErrorMessage(res.status, `dispatching ${workflowFile}`),
      };
    } catch {
      return {
        ok: false,
        error: `Network error while dispatching ${workflowFile} on GitHub Actions.`,
      };
    }
  }

  private collectKnownAndroidVersions(history: BuildBatchRecord[]): string[] {
    const known: string[] = [];
    const hosted = normalizeBuildSemver(this.readHostedApkVersion?.());
    if (hosted) known.push(hosted);
    for (const batch of history) {
      const st = batch.platforms.android;
      if (!st || st.status === 'idle') continue;
      // Count any active, completed, or started run so we never reuse an in-flight or released version
      if (st.status !== 'failed' || Boolean(st.runId)) {
        const ver = normalizeBuildSemver(st.version);
        if (ver) known.push(ver);
      }
    }
    return known;
  }

  private async fetchGithubReleaseVersions(cfg: GithubBuildConfig): Promise<string[]> {
    if (!cfg.configured) return [];
    const apiPath = `/repos/${encodeURIComponent(cfg.repoOwner)}/${encodeURIComponent(
      cfg.repoName
    )}/releases?per_page=30`;
    try {
      const res = await this.githubRequest(cfg, apiPath);
      if (!res.ok || !Array.isArray(res.data)) return [];
      const versions: string[] = [];
      for (const rel of res.data as GithubReleaseSummary[]) {
        if (!rel || rel.draft) continue;
        const ver = normalizeBuildSemver(rel.tag_name);
        if (ver) versions.push(ver);
      }
      return versions;
    } catch {
      return [];
    }
  }

  private async fetchAndroidReleaseMetadata(
    cfg: GithubBuildConfig,
    version: string
  ): Promise<{
    releaseTag?: string;
    releaseUrl?: string;
    apkDownloadUrl?: string;
    apkSizeBytes?: number;
    apkSha256?: string;
    versionCode?: number;
  }> {
    const safeVer = normalizeBuildSemver(version);
    if (!safeVer || !cfg.configured) return {};
    const tag = `v${safeVer}`;
    const apiPath = `/repos/${encodeURIComponent(cfg.repoOwner)}/${encodeURIComponent(
      cfg.repoName
    )}/releases/tags/${encodeURIComponent(tag)}`;
    try {
      const res = await this.githubRequest(cfg, apiPath);
      if (!res.ok || !res.data || typeof res.data !== 'object') return {};
      const rel = res.data as GithubReleaseSummary;
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      const apkAsset = assets.find((a) => a && a.name === 'qismatdraw.apk');
      const manifestAsset = assets.find((a) => a && a.name === 'release-manifest.json');
      const safeDownloadUrl = isSafeGithubRunUrl(apkAsset?.browser_download_url);
      let apkSha256: string | undefined;
      let versionCode: number | undefined;
      if (manifestAsset?.browser_download_url && isSafeGithubRunUrl(manifestAsset.browser_download_url)) {
        try {
          const manifestUrl = `${manifestAsset.browser_download_url}${
            manifestAsset.browser_download_url.includes('?') ? '&' : '?'
          }_t=${this.now()}`;
          const mResp = await this.fetchImpl(manifestUrl, {
            headers: {
              Accept: 'application/json',
              'Cache-Control': 'no-cache',
              'User-Agent': 'QismatDraw-Build-Orchestrator',
            },
          });
          if (mResp.ok) {
            const manifest = (await mResp.json()) as {
              packageId?: string;
              signingCertSha256?: string;
              apkSha256?: string;
              versionCode?: number;
            };
            if (
              manifest.packageId === 'app.qismatdraw.mobile' &&
              String(manifest.signingCertSha256 || '').toLowerCase() === PERMANENT_ANDROID_CERT_SHA256
            ) {
              if (typeof manifest.apkSha256 === 'string' && /^[a-f0-9]{64}$/i.test(manifest.apkSha256.trim())) {
                apkSha256 = manifest.apkSha256.trim().toLowerCase();
              }
              if (typeof manifest.versionCode === 'number' && Number.isInteger(manifest.versionCode) && manifest.versionCode > 10000) {
                versionCode = manifest.versionCode;
              }
            }
          }
        } catch {
          // Optional manifest fetch failure is non-fatal
        }
      }
      return {
        releaseTag: tag,
        releaseUrl: isSafeGithubRunUrl(rel.html_url),
        apkDownloadUrl: safeDownloadUrl,
        ...(typeof apkAsset?.size === 'number' && apkAsset.size > 0
          ? { apkSizeBytes: apkAsset.size }
          : {}),
        ...(apkSha256 ? { apkSha256 } : {}),
        ...(versionCode ? { versionCode } : {}),
      };
    } catch {
      return {};
    }
  }

  private async refreshPlatformState(
    cfg: GithubBuildConfig,
    batch: BuildBatchRecord,
    platform: 'android' | 'ios',
    claimedRunIds: Set<number>
  ): Promise<{ state: PlatformBuildRunState; changed: boolean }> {
    const current = batch.platforms[platform];
    if (!isPlatformActive(current)) {
      return { state: current, changed: false };
    }

    const baseRepoPath = `/repos/${encodeURIComponent(cfg.repoOwner)}/${encodeURIComponent(
      cfg.repoName
    )}`;
    const next: PlatformBuildRunState = { ...current };
    const nowIso = new Date(this.now()).toISOString();

    let run: GithubWorkflowRun | undefined;
    if (next.runId) {
      const runRes = await this.githubRequest(cfg, `${baseRepoPath}/actions/runs/${next.runId}`);
      if (runRes.ok && runRes.data && typeof runRes.data === 'object') {
        run = runRes.data as GithubWorkflowRun;
      }
    } else {
      const runsRes = await this.githubRequest(
        cfg,
        `${baseRepoPath}/actions/workflows/${encodeURIComponent(
          next.workflowFile
        )}/runs?event=workflow_dispatch&per_page=10`
      );
      if (runsRes.ok && runsRes.data && typeof runsRes.data === 'object') {
        const list = Array.isArray((runsRes.data as { workflow_runs?: unknown }).workflow_runs)
          ? ((runsRes.data as { workflow_runs: GithubWorkflowRun[] }).workflow_runs)
          : [];
        const dispatchMs = Date.parse(next.dispatchedAt || batch.createdAt) - 15000;
        const candidates = list
          .filter((r) => {
            if (!r || typeof r.id !== 'number' || claimedRunIds.has(r.id)) return false;
            const createdMs = Date.parse(r.created_at);
            return Number.isFinite(createdMs) && createdMs >= dispatchMs;
          })
          .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
        run = candidates[0];
      }
    }

    if (!run) {
      return { state: current, changed: false };
    }

    claimedRunIds.add(run.id);
    next.runId = run.id;
    next.runNumber = run.run_number;
    next.buildNumber = 10100 + run.run_number;
    next.runUrl = isSafeGithubRunUrl(run.html_url);
    next.updatedAt = nowIso;

    // Fetch jobs & steps for real progress details
    let jobs: GithubJob[] = [];
    const jobsRes = await this.githubRequest(
      cfg,
      `${baseRepoPath}/actions/runs/${run.id}/jobs?per_page=5`
    );
    if (jobsRes.ok && jobsRes.data && typeof jobsRes.data === 'object') {
      jobs = Array.isArray((jobsRes.data as { jobs?: unknown }).jobs)
        ? (jobsRes.data as { jobs: GithubJob[] }).jobs
        : [];
    }

    const primaryJob = jobs[0];
    const steps = Array.isArray(primaryJob?.steps) ? primaryJob.steps : [];
    if (primaryJob?.started_at) next.startedAt = primaryJob.started_at;

    const totalSteps = Math.max(steps.length, 1);
    const completedSteps = steps.filter((s) => s.status === 'completed').length;
    const activeStep = steps.find((s) => s.status === 'in_progress');
    const failedStep = steps.find((s) => s.conclusion === 'failure');

    if (run.status === 'queued' || run.status === 'waiting' || run.status === 'requested') {
      next.status = 'queued';
      next.progressPct = 5;
      next.currentStep = 'Queued on GitHub Actions runner';
    } else if (run.status === 'in_progress') {
      const stepLabel = activeStep?.name || 'Building on GitHub Actions';
      next.status = stepNameToPlatformStatus(stepLabel, 'building');
      next.progressPct = Math.max(10, Math.min(95, Math.round((completedSteps / totalSteps) * 100)));
      next.currentStep = stepLabel;
    } else if (run.status === 'completed') {
      next.completedAt = primaryJob?.completed_at || run.updated_at || nowIso;

      // Inspect artifacts to verify real binary output (never claim iOS success without signed IPA)
      let artifacts: GithubArtifact[] = [];
      const artRes = await this.githubRequest(
        cfg,
        `${baseRepoPath}/actions/runs/${run.id}/artifacts?per_page=10`
      );
      if (artRes.ok && artRes.data && typeof artRes.data === 'object') {
        artifacts = Array.isArray((artRes.data as { artifacts?: unknown }).artifacts)
          ? (artRes.data as { artifacts: GithubArtifact[] }).artifacts
          : [];
      }

      if (run.conclusion === 'success') {
        const expectedArtifactName =
          platform === 'ios' ? 'qismatdraw-ios-ipa' : 'qismatdraw-android-apk';
        const verifiedArtifact = artifacts.find(
          (a) => a && a.name === expectedArtifactName && !a.expired && a.size_in_bytes > 0
        );

        if (platform === 'ios' && !verifiedArtifact) {
          next.status = 'failed';
          next.progressPct = 100;
          next.currentStep = 'Missing verified signed iOS .ipa';
          next.artifactVerified = false;
          next.nativeArtifactPublished = false;
          next.errorMessage =
            'Workflow finished without producing a verified signed qismatdraw-ios-ipa artifact.';
        } else {
          next.status = 'succeeded';
          next.progressPct = 100;
          next.currentStep =
            platform === 'ios'
              ? 'Signed IPA verified'
              : 'Signed APK & AAB verified and published';
          next.artifactVerified = Boolean(verifiedArtifact);
          next.nativeArtifactPublished = Boolean(verifiedArtifact);
          if (verifiedArtifact) {
            next.artifactName = verifiedArtifact.name;
            next.artifactSizeBytes = verifiedArtifact.size_in_bytes;
          }
          if (platform === 'android') {
            const relMeta = await this.fetchAndroidReleaseMetadata(cfg, next.version);
            if (relMeta.releaseTag) next.releaseTag = relMeta.releaseTag;
            if (relMeta.releaseUrl) next.releaseUrl = relMeta.releaseUrl;
            if (relMeta.apkDownloadUrl) next.apkDownloadUrl = relMeta.apkDownloadUrl;
            if (relMeta.apkSha256) next.apkSha256 = relMeta.apkSha256;
            if (relMeta.apkSizeBytes) next.artifactSizeBytes = relMeta.apkSizeBytes;
            if (relMeta.versionCode) next.buildNumber = relMeta.versionCode;
            try {
              this.onAndroidReleaseSucceeded?.();
            } catch {
              // Non-fatal cache invalidation callback
            }
          }
          next.errorMessage = undefined;
        }
      } else {
        const failedStepName = failedStep?.name || `Workflow ${run.conclusion || 'failed'}`;
        next.progressPct = 100;
        next.artifactVerified = false;
        next.nativeArtifactPublished = false;
        next.currentStep = failedStepName;

        if (
          platform === 'ios' &&
          failedStepName.toLowerCase().includes('apple signing credentials')
        ) {
          const missing = [
            'APPLE_TEAM_ID',
            'IOS_CERTIFICATE_P12_BASE64',
            'IOS_CERTIFICATE_PASSWORD',
            'IOS_PROVISIONING_PROFILE_BASE64',
          ];
          if (next.testflightRequested) {
            missing.push(
              'APP_STORE_CONNECT_API_KEY_ID',
              'APP_STORE_CONNECT_ISSUER_ID',
              'APP_STORE_CONNECT_API_PRIVATE_KEY'
            );
          }
          next.status = 'blocked_missing_credentials';
          next.missingPrerequisites = missing;
          next.errorMessage =
            'iOS build blocked: required Apple signing secrets are missing in GitHub repository secrets.';
        } else {
          next.status = 'failed';
          next.errorMessage = `GitHub Actions step failed: ${failedStepName}.`;
        }
      }
    }

    const changed = JSON.stringify(next) !== JSON.stringify(current);
    return { state: next, changed };
  }

  private async refreshHistoryIfNeeded(
    history: BuildBatchRecord[],
    cfg: GithubBuildConfig,
    forceRefresh: boolean
  ): Promise<BuildBatchRecord[]> {
    const expired = this.expireStaleBatches(history);
    let working = expired.history;
    let mutated = expired.changed;

    const activeBatches = working.filter(
      (b) => isPlatformActive(b.platforms.android) || isPlatformActive(b.platforms.ios)
    );
    const nowMs = this.now();
    if (
      activeBatches.length > 0 &&
      cfg.configured &&
      (forceRefresh || nowMs - this.lastPollAtMs >= this.pollCooldownMs)
    ) {
      this.lastPollAtMs = nowMs;
      const claimedRunIds = new Set<number>();
      for (const item of working) {
        if (item.platforms.android.runId) claimedRunIds.add(item.platforms.android.runId);
        if (item.platforms.ios.runId) claimedRunIds.add(item.platforms.ios.runId);
      }

      const updatedById = new Map<string, BuildBatchRecord>();
      for (const active of activeBatches) {
        const [androidRes, iosRes] = await Promise.allSettled([
          this.refreshPlatformState(cfg, active, 'android', claimedRunIds),
          this.refreshPlatformState(cfg, active, 'ios', claimedRunIds),
        ]);

        const nextAndroid =
          androidRes.status === 'fulfilled' ? androidRes.value.state : active.platforms.android;
        const nextIos = iosRes.status === 'fulfilled' ? iosRes.value.state : active.platforms.ios;
        const platChanged =
          (androidRes.status === 'fulfilled' && androidRes.value.changed) ||
          (iosRes.status === 'fulfilled' && iosRes.value.changed);

        if (platChanged) {
          const nextOverall = computeOverallBatchStatus(
            nextAndroid,
            nextIos,
            getBatchRequestedPlatforms(active)
          );
          const stillActive = isPlatformActive(nextAndroid) || isPlatformActive(nextIos);
          const nowIso = new Date(this.now()).toISOString();
          updatedById.set(active.batchId, {
            ...active,
            updatedAt: nowIso,
            completedAt: stillActive ? undefined : nowIso,
            overallStatus: nextOverall,
            platforms: {
              android: nextAndroid,
              ios: nextIos,
            },
          });
          mutated = true;
        }
      }

      if (updatedById.size > 0) {
        working = working.map((b) => updatedById.get(b.batchId) || b);
      }
    }

    if (mutated) {
      try {
        this.writeHistory(working);
      } catch {
        // Non-fatal history write error
      }
    }
    return working;
  }

  public async getStatus(forceRefresh = false): Promise<BuildStatusResponse> {
    const cfg = this.getConfig();
    const rawHistory = this.readHistory();
    const history = await this.refreshHistoryIfNeeded(rawHistory, cfg, forceRefresh);
    const activeBatch = this.findActiveBatch(history);
    const baseVer = normalizeBuildSemver(this.readDefaultVersion()) || '1.0.9';
    const hostedVer = normalizeBuildSemver(this.readHostedApkVersion?.());
    const localKnown = this.collectKnownAndroidVersions(history);
    const ghKnown = cfg.configured ? await this.fetchGithubReleaseVersions(cfg) : [];
    const sortedGh = [...ghKnown].sort((a, b) => compareBuildSemver(b, a));
    const latestGithubAndroidVersion = sortedGh[0] || hostedVer || baseVer;
    const nextAndroidVersion = resolveNextAndroidVersion({
      baseVersion: baseVer,
      knownVersions: [hostedVer, ...localKnown, ...ghKnown],
    });
    return {
      ok: true,
      configured: cfg.configured,
      missingPrerequisites: cfg.missingPrerequisites,
      configSummary: toPublicConfigSummary(cfg),
      activeBatch,
      activeAndroidBatch: this.findActiveBatchForPlatform(history, 'android'),
      activeIosBatch: this.findActiveBatchForPlatform(history, 'ios'),
      latestBatch: history[0] || null,
      latestAndroidState: this.findLatestStateForPlatform(history, 'android'),
      latestIosState: this.findLatestStateForPlatform(history, 'ios'),
      history,
      latestGithubAndroidVersion,
      nextAndroidVersion,
      polledAt: new Date(this.now()).toISOString(),
    };
  }

  public async getBatchById(
    rawBatchId: string,
    forceRefresh = true
  ): Promise<
    | { ok: true; configured: boolean; batch: BuildBatchRecord }
    | { ok: false; status: 400 | 404; error: string }
  > {
    const batchId = normalizeReleaseBatchId(rawBatchId);
    if (!batchId) {
      return { ok: false, status: 400, error: 'Invalid build batch ID format.' };
    }
    const cfg = this.getConfig();
    const rawHistory = this.readHistory();
    const history = await this.refreshHistoryIfNeeded(rawHistory, cfg, forceRefresh);
    const batch = history.find((item) => item.batchId === batchId);
    if (!batch) {
      return { ok: false, status: 404, error: `Build batch '${batchId}' was not found.` };
    }
    return { ok: true, configured: cfg.configured, batch };
  }

  public async triggerAll(input: TriggerAllInput): Promise<TriggerAllResult> {
    const platforms = normalizeTargetPlatforms(input.platforms);
    if (!platforms) {
      return {
        ok: false,
        status: 400,
        error: 'Invalid target platform(s). Allowed values: android, ios.',
      };
    }

    const cfg = this.getConfig();
    if (!cfg.configured) {
      return {
        ok: false,
        status: 503,
        configured: false,
        missingPrerequisites: cfg.missingPrerequisites,
        error: `Server build orchestration is not configured. Missing server secret(s): ${cfg.missingPrerequisites.join(
          ', '
        )}.`,
      };
    }

    if (this.dispatchInFlight) {
      const existing = this.findActiveBatch(this.readHistory());
      return {
        ok: false,
        status: 409,
        error: 'A build trigger request is already in progress. Please wait.',
        ...(existing ? { activeBatch: existing } : {}),
      };
    }

    const hasExplicitVersion = input.version !== undefined && String(input.version).trim() !== '';
    const requestedVersion = hasExplicitVersion
      ? normalizeBuildSemver(input.version)
      : normalizeBuildSemver(this.readDefaultVersion()) || '1.0.9';
    if (!requestedVersion) {
      return {
        ok: false,
        status: 400,
        error: 'Invalid version format. Expected semver like 1.0.9.',
      };
    }

    const includeAndroid = platforms.includes('android');
    const includeIos = platforms.includes('ios');
    const shouldAutoIncrementAndroid =
      includeAndroid && (input.autoIncrement === true || (!includeIos && !hasExplicitVersion));
    const exportMethod = normalizeExportMethod(input.exportMethod);
    const uploadToTestflight = Boolean(input.uploadToTestflight);

    this.dispatchInFlight = true;
    try {
      const expired = this.expireStaleBatches(this.readHistory());
      const conflictingBatch =
        (includeAndroid ? this.findActiveBatchForPlatform(expired.history, 'android') : null) ||
        (includeIos ? this.findActiveBatchForPlatform(expired.history, 'ios') : null);
      if (conflictingBatch) {
        const busyLabel =
          includeAndroid && isPlatformActive(conflictingBatch.platforms.android) &&
          includeIos && isPlatformActive(conflictingBatch.platforms.ios)
            ? 'Android & iOS builds are'
            : includeAndroid && isPlatformActive(conflictingBatch.platforms.android)
              ? 'An Android build is'
              : 'An iPhone (iOS) build is';
        return {
          ok: false,
          status: 409,
          error: `${busyLabel} already running in batch ${conflictingBatch.batchId} (v${conflictingBatch.version}). Wait for it to finish before starting another.`,
          activeBatch: conflictingBatch,
        };
      }

      let version = requestedVersion;
      if (includeAndroid && shouldAutoIncrementAndroid) {
        const localKnown = this.collectKnownAndroidVersions(expired.history);
        const ghKnown = await this.fetchGithubReleaseVersions(cfg);
        version = resolveNextAndroidVersion({
          baseVersion: requestedVersion,
          knownVersions: [
            normalizeBuildSemver(this.readDefaultVersion()),
            ...localKnown,
            ...ghKnown,
          ],
        });
      } else if (includeAndroid && !hasExplicitVersion) {
        const ghKnown = await this.fetchGithubReleaseVersions(cfg);
        const sortedGh = [...ghKnown].sort((a, b) => compareBuildSemver(b, a));
        const hostedVer = normalizeBuildSemver(this.readHostedApkVersion?.());
        version = sortedGh[0] || hostedVer || requestedVersion;
      }

      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();
      const batchId = createReleaseBatchId(version, nowMs);

      const [androidDispatch, iosDispatch] = await Promise.all([
        includeAndroid
          ? this.dispatchWorkflow(cfg, cfg.androidWorkflow, {
              version_name: version,
              release_batch_id: batchId,
            })
          : Promise.resolve(null),
        includeIos
          ? this.dispatchWorkflow(cfg, cfg.iosWorkflow, {
              version_name: version,
              release_batch_id: batchId,
              export_method: exportMethod,
              upload_to_testflight: uploadToTestflight,
            })
          : Promise.resolve(null),
      ]);

      const androidState: PlatformBuildRunState = !includeAndroid
        ? {
            platform: 'android',
            workflowFile: cfg.androidWorkflow,
            status: 'idle',
            progressPct: 0,
            currentStep: 'Not requested in this batch',
            version,
            updatedAt: nowIso,
            nativeArtifactPublished: false,
            artifactVerified: false,
          }
        : androidDispatch?.ok
          ? {
              platform: 'android',
              workflowFile: cfg.androidWorkflow,
              status: 'queued',
              progressPct: 5,
              currentStep: 'Dispatched to GitHub Actions',
              version,
              dispatchedAt: nowIso,
              updatedAt: nowIso,
              nativeArtifactPublished: false,
              artifactVerified: false,
            }
          : {
              platform: 'android',
              workflowFile: cfg.androidWorkflow,
              status: 'failed',
              progressPct: 0,
              currentStep: 'Dispatch failed',
              version,
              updatedAt: nowIso,
              completedAt: nowIso,
              errorMessage: androidDispatch?.error || 'Failed to dispatch Android workflow.',
              nativeArtifactPublished: false,
              artifactVerified: false,
            };

      const iosState: PlatformBuildRunState = !includeIos
        ? {
            platform: 'ios',
            workflowFile: cfg.iosWorkflow,
            status: 'idle',
            progressPct: 0,
            currentStep: 'Not requested in this batch',
            version,
            exportMethod,
            testflightRequested: uploadToTestflight,
            updatedAt: nowIso,
            nativeArtifactPublished: false,
            artifactVerified: false,
          }
        : iosDispatch?.ok
          ? {
              platform: 'ios',
              workflowFile: cfg.iosWorkflow,
              status: 'queued',
              progressPct: 5,
              currentStep: 'Dispatched to GitHub Actions (macOS)',
              version,
              exportMethod,
              testflightRequested: uploadToTestflight,
              dispatchedAt: nowIso,
              updatedAt: nowIso,
              nativeArtifactPublished: false,
              artifactVerified: false,
            }
          : {
              platform: 'ios',
              workflowFile: cfg.iosWorkflow,
              status: 'failed',
              progressPct: 0,
              currentStep: 'Dispatch failed',
              version,
              exportMethod,
              testflightRequested: uploadToTestflight,
              updatedAt: nowIso,
              completedAt: nowIso,
              errorMessage: iosDispatch?.error || 'Failed to dispatch iOS workflow.',
              nativeArtifactPublished: false,
              artifactVerified: false,
            };

      const anyDispatchedOk = Boolean(androidDispatch?.ok || iosDispatch?.ok);
      if (!anyDispatchedOk) {
        const reasons: string[] = [];
        if (includeAndroid && androidDispatch && !androidDispatch.ok) {
          reasons.push(`Android: ${androidDispatch.error}`);
        }
        if (includeIos && iosDispatch && !iosDispatch.ok) {
          reasons.push(`iOS: ${iosDispatch.error}`);
        }
        return {
          ok: false,
          status: 502,
          error: `Could not dispatch workflow(s). ${reasons.join(' | ')}`,
        };
      }

      const batch: BuildBatchRecord = {
        batchId,
        version,
        ref: cfg.ref,
        requestedByEmail: input.requestedByEmail,
        requestedByUid: input.requestedByUid,
        requestedPlatforms: platforms,
        createdAt: nowIso,
        updatedAt: nowIso,
        overallStatus: computeOverallBatchStatus(androidState, iosState, platforms),
        platforms: {
          android: androidState,
          ios: iosState,
        },
      };

      const nextHistory = [batch, ...expired.history].slice(0, MAX_HISTORY_ITEMS);
      this.writeHistory(nextHistory);
      this.lastPollAtMs = 0;

      return {
        ok: true,
        status: 202,
        batch,
        history: nextHistory,
      };
    } finally {
      this.dispatchInFlight = false;
    }
  }
}
