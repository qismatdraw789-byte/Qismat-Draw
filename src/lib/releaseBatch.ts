export type ReleasePlatform = 'web' | 'android' | 'ios';

export type PlatformBuildStatus =
  | 'idle'
  | 'queued'
  | 'building'
  | 'verifying'
  | 'publishing'
  | 'succeeded'
  | 'failed'
  | 'blocked_missing_credentials';

export interface ReleaseBatchMetadata {
  releaseBatchId: string;
  version: string;
  createdAt: string;
  platforms: ReleasePlatform[];
}

export interface PlatformBuildManifestSummary {
  platform: ReleasePlatform;
  releaseBatchId: string;
  version: string;
  buildNumber?: number;
  status: PlatformBuildStatus;
  nativeArtifactPublished: boolean;
  artifactFilename?: string;
  artifactSha256?: string;
  missingPrerequisites?: string[];
  note?: string;
}

export interface BuildPrerequisiteGroup {
  id: 'github_orchestration' | 'android_signing' | 'ios_signing' | 'ios_testflight' | 'google_play';
  label: string;
  storage: 'server_env' | 'github_secrets';
  requiredFor: string;
  optional: boolean;
  variableNames: string[];
}

/** Strict allowlist pattern safe for GitHub Actions inputs, JSON manifests, and shell env vars. */
export const RELEASE_BATCH_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/;

/** Strict X.Y.Z semver pattern without prefix. */
export const BUILD_SEMVER_REGEX = /^\d+\.\d+\.\d+$/;

/**
 * Exact environment/secret variable NAMES required for automated multi-platform builds.
 * Never store or return secret values here.
 */
export const PLATFORM_BUILD_PREREQUISITES: ReadonlyArray<BuildPrerequisiteGroup> = [
  {
    id: 'github_orchestration',
    label: 'GitHub Actions Orchestration (Phase 3)',
    storage: 'server_env',
    requiredFor: 'Triggering & tracking Android/iOS workflows from the Admin Panel',
    optional: false,
    variableNames: ['GITHUB_REPO_OWNER', 'GITHUB_REPO_NAME', 'GITHUB_TOKEN'],
  },
  {
    id: 'android_signing',
    label: 'Android Release Signing (Already Active)',
    storage: 'github_secrets',
    requiredFor: 'Signed Android APK & AAB preserving cert B5:31:67:95:...',
    optional: false,
    variableNames: [
      'ANDROID_KEYSTORE_BASE64',
      'ANDROID_KEYSTORE_PASSWORD',
      'ANDROID_KEY_ALIAS',
      'ANDROID_KEY_PASSWORD',
    ],
  },
  {
    id: 'ios_signing',
    label: 'Apple iOS Code Signing (Missing)',
    storage: 'github_secrets',
    requiredFor: 'Compiling & signing a real native iOS .ipa on GitHub macOS runners',
    optional: false,
    variableNames: [
      'APPLE_TEAM_ID',
      'IOS_CERTIFICATE_P12_BASE64',
      'IOS_CERTIFICATE_PASSWORD',
      'IOS_PROVISIONING_PROFILE_BASE64',
    ],
  },
  {
    id: 'ios_testflight',
    label: 'App Store Connect / TestFlight Upload',
    storage: 'github_secrets',
    requiredFor: 'Uploading signed iOS .ipa directly to TestFlight / App Store Connect',
    optional: true,
    variableNames: [
      'APP_STORE_CONNECT_API_KEY_ID',
      'APP_STORE_CONNECT_ISSUER_ID',
      'APP_STORE_CONNECT_API_PRIVATE_KEY',
    ],
  },
  {
    id: 'google_play',
    label: 'Google Play Console Auto-Upload',
    storage: 'github_secrets',
    requiredFor: 'Uploading signed Android AAB automatically to Play Console tracks',
    optional: true,
    variableNames: ['GOOGLE_PLAY_SERVICE_ACCOUNT_JSON'],
  },
];

export function normalizeBuildSemver(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^[vV]/, '');
  return BUILD_SEMVER_REGEX.test(cleaned) ? cleaned : '';
}

export function isSafeSemver(raw?: string | null): boolean {
  return normalizeBuildSemver(raw).length > 0;
}

export function compareBuildSemver(a?: string | null, b?: string | null): number {
  const normA = normalizeBuildSemver(a);
  const normB = normalizeBuildSemver(b);
  if (!normA && !normB) return 0;
  if (!normA) return -1;
  if (!normB) return 1;
  const partsA = normA.split('.').map((n) => parseInt(n, 10) || 0);
  const partsB = normB.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if (partsA[i] > partsB[i]) return 1;
    if (partsA[i] < partsB[i]) return -1;
  }
  return 0;
}

export function bumpPatchSemver(raw?: string | null): string {
  const norm = normalizeBuildSemver(raw);
  if (!norm) {
    throw new Error(`Cannot bump invalid semver version: ${String(raw ?? '')}`);
  }
  const [major, minor, patch] = norm.split('.').map((n) => parseInt(n, 10) || 0);
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * Picks the next Android versionName strictly higher than previously released/built versions.
 * - If any known version is >= baseVersion, bumps patch from the highest known version.
 * - If baseVersion is strictly greater than all known versions, keeps baseVersion (honors manual minor/major bump).
 * - If no known versions exist yet, bumps patch from baseVersion so the new build exceeds installed devices.
 */
export function resolveNextAndroidVersion(params: {
  baseVersion?: string | null;
  knownVersions?: ReadonlyArray<string | null | undefined>;
}): string {
  const base = normalizeBuildSemver(params.baseVersion) || '1.0.9';
  const validKnown = Array.isArray(params.knownVersions)
    ? params.knownVersions.map((v) => normalizeBuildSemver(v)).filter(Boolean)
    : [];
  if (validKnown.length === 0) {
    return bumpPatchSemver(base);
  }
  let highestKnown = validKnown[0];
  for (const candidate of validKnown) {
    if (compareBuildSemver(candidate, highestKnown) > 0) {
      highestKnown = candidate;
    }
  }
  if (compareBuildSemver(highestKnown, base) >= 0) {
    return bumpPatchSemver(highestKnown);
  }
  return base;
}

export function normalizeReleaseBatchId(raw?: string | null): string {
  const cleaned = String(raw ?? '').trim();
  return RELEASE_BATCH_ID_REGEX.test(cleaned) ? cleaned : '';
}

export function isSafeReleaseBatchId(raw?: string | null): boolean {
  return normalizeReleaseBatchId(raw).length > 0;
}

export function createReleaseBatchId(
  version: string,
  nowMs: number = Date.now(),
  suffix?: string
): string {
  const safeVersion = normalizeBuildSemver(version) || '0.0.0';
  const tsSeconds = Math.max(0, Math.floor(nowMs / 1000));
  const rawSuffix = String(suffix ?? Math.random().toString(36).slice(2, 10))
    .replace(/[^A-Za-z0-9]/g, '')
    .toLowerCase()
    .slice(0, 8);
  const safeSuffix = rawSuffix || '00000000';
  const candidate = `batch-${safeVersion}-${tsSeconds}-${safeSuffix}`.slice(0, 64);
  if (!RELEASE_BATCH_ID_REGEX.test(candidate)) {
    throw new Error(`Generated invalid release batch ID: ${candidate}`);
  }
  return candidate;
}

/**
 * Normalizes a raw manifest payload into an honest summary.
 * Prevents reporting a native iOS release as published unless a real signed artifact or App Store upload succeeded.
 */
export function normalizePlatformManifestSummary(
  input: Partial<PlatformBuildManifestSummary> & { platform: ReleasePlatform }
): PlatformBuildManifestSummary {
  const version = normalizeBuildSemver(input.version) || '';
  const releaseBatchId = normalizeReleaseBatchId(input.releaseBatchId);
  const hasArtifact = Boolean(input.artifactFilename && String(input.artifactFilename).trim());
  const requestedStatus: PlatformBuildStatus = input.status || 'idle';

  let nativeArtifactPublished = Boolean(input.nativeArtifactPublished);
  let status: PlatformBuildStatus = requestedStatus;
  let note = input.note || '';

  if (input.platform === 'ios') {
    const missing = Array.isArray(input.missingPrerequisites)
      ? input.missingPrerequisites.filter(Boolean)
      : [];
    if (missing.length > 0) {
      status = 'blocked_missing_credentials';
      nativeArtifactPublished = false;
      if (!note) {
        note = `Native iOS build blocked — missing Apple signing secret(s): ${missing.join(', ')}.`;
      }
    } else if (status === 'succeeded' && !hasArtifact && !nativeArtifactPublished) {
      status = 'blocked_missing_credentials';
      nativeArtifactPublished = false;
      if (!note) {
        note = 'No signed iOS .ipa artifact or TestFlight upload was produced.';
      }
    }
  }

  return {
    platform: input.platform,
    releaseBatchId,
    version,
    ...(typeof input.buildNumber === 'number' && Number.isFinite(input.buildNumber)
      ? { buildNumber: input.buildNumber }
      : {}),
    status,
    nativeArtifactPublished,
    ...(hasArtifact ? { artifactFilename: String(input.artifactFilename).trim() } : {}),
    ...(input.artifactSha256 ? { artifactSha256: String(input.artifactSha256).trim() } : {}),
    ...(Array.isArray(input.missingPrerequisites) && input.missingPrerequisites.length > 0
      ? { missingPrerequisites: input.missingPrerequisites.filter(Boolean) }
      : {}),
    ...(note ? { note } : {}),
  };
}
