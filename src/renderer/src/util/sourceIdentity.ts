export const SOURCE_IDENTITY_VERSION = 1 as const;
export type SourceIdentityVersion = typeof SOURCE_IDENTITY_VERSION;

export type SourceIdentityMismatchReason =
  | 'path'
  | 'file-id'
  | 'size'
  | 'modified-time'
  | 'status-time'
  | 'birth-time'
  | 'probe';

export interface SourceStatInput {
  dev?: number | bigint | string | null | undefined;
  ino?: number | bigint | string | null | undefined;
  size: number | bigint;
  /** Node Stats#mtimeMs, or the equivalent millisecond timestamp from another stat snapshot. */
  mtimeMs: number;
  ctimeMs?: number | null | undefined;
  birthtimeMs?: number | null | undefined;
  atimeMs?: number | null | undefined;
}

export interface SourceProbeStreamInput {
  index: number;
  codec_type?: string | undefined;
  codec_name?: string | undefined;
  codec_tag?: string | undefined;
  codec_tag_string?: string | undefined;
  profile?: string | undefined;
  time_base?: string | undefined;
  sample_rate?: string | number | undefined;
  channels?: number | undefined;
  channel_layout?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
  has_b_frames?: number | string | undefined;
  // ffprobe types use named interfaces without string index signatures, so accept the raw values here.
  disposition?: unknown;
  tags?: unknown;
}

export interface SourceProbeInput {
  format?: {
    format_name?: string | undefined;
    duration?: string | number | undefined;
    size?: string | number | undefined;
    bit_rate?: string | number | undefined;
  } | null | undefined;
  streams?: readonly SourceProbeStreamInput[] | null | undefined;
}

export interface SourceStreamFingerprint {
  index: number;
  codecType?: string;
  codecName?: string;
  codecTag?: string;
  codecTagString?: string;
  profile?: string;
  timeBase?: string;
  sampleRate?: string | number;
  channels?: number;
  channelLayout?: string;
  width?: number;
  height?: number;
  hasBFrames?: number | string;
  disposition?: Record<string, number>;
  language?: string;
  title?: string;
}

export interface SourceIdentityStats {
  sizeBytes: string;
  size?: number;
  mtimeMs: number;
  ctimeMs?: number;
  birthtimeMs?: number;
  dev?: string;
  ino?: string;
  fileId?: string;
}

export interface SourceIdentityProbe {
  formatName?: string;
  formatDuration?: string;
  formatSize?: string;
  durationSeconds?: number;
  streamCount: number;
  streamSignature: string;
  streams: SourceStreamFingerprint[];
}

/**
 * Immutable identity of one concrete file incarnation at the moment it was probed.
 * The path is the binding location; fingerprint describes the stat/probe incarnation.
 * `instanceId` ties every project, command and output record from one binding to the same input occurrence.
 */
export interface SourceIdentity {
  version: SourceIdentityVersion;
  instanceId: string;
  fingerprint: string;
  path: string;
  fileName: string;
  capturedAt: number;
  stats: SourceIdentityStats;
  probe: SourceIdentityProbe;
}

export interface SourceIdentityRecord {
  sourceIdentity?: SourceIdentity | null | undefined;
}

export function createSourceInstanceId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid != null) return randomUuid;
  return `source-instance-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function normalizeSourcePath(path: string): string {
  return path.replaceAll('\\', '/');
}

export function getSourceFileName(path: string): string {
  const parts = normalizeSourcePath(path).split('/');
  return parts.at(-1) || path;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value != null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, canonicalValue((value as Record<string, unknown>)[key])]),
    );
  }
  if (typeof value === 'bigint') return value.toString();
  return value;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalValue(value));
}

/** Small deterministic 64-bit hash; used only as a compact fingerprint, not as a security boundary. */
export function cyrb53(input: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;

  for (let i = 0; i < input.length; i += 1) {
    const charCode = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ charCode, 2654435761);
    h2 = Math.imul(h2 ^ charCode, 1597334677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

function optionalFiniteNumber(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function identityPart(value: number | bigint | string | null | undefined): string | undefined {
  if (value == null) return undefined;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined;
  return value.length > 0 ? value : undefined;
}

function getStringRecord(value: unknown): Record<string, string> | undefined {
  if (value == null || typeof value !== 'object') return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string');
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function getNumberRecord(value: unknown): Record<string, number> | undefined {
  if (value == null || typeof value !== 'object') return undefined;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function getStreamFingerprint(stream: SourceProbeStreamInput): SourceStreamFingerprint {
  const tags = getStringRecord(stream.tags);
  return {
    index: stream.index,
    codecType: stream.codec_type,
    codecName: stream.codec_name,
    codecTag: stream.codec_tag,
    codecTagString: stream.codec_tag_string,
    profile: stream.profile,
    timeBase: stream.time_base,
    sampleRate: stream.sample_rate,
    channels: stream.channels,
    channelLayout: stream.channel_layout,
    width: stream.width,
    height: stream.height,
    hasBFrames: stream.has_b_frames,
    disposition: getNumberRecord(stream.disposition),
    language: tags?.language,
    title: tags?.title,
  };
}

export function createSourceIdentity({
  path,
  stats,
  probe,
  now = Date.now(),
  instanceId,
}: {
  path: string,
  stats: SourceStatInput,
  probe?: SourceProbeInput | null | undefined,
  now?: number,
  instanceId?: string | undefined,
}): SourceIdentity {
  const sizeBytes = typeof stats.size === 'bigint' ? stats.size.toString() : String(stats.size);
  const sizeNumber = Number(sizeBytes);
  const dev = identityPart(stats.dev);
  const ino = identityPart(stats.ino);
  const fileId = dev != null && ino != null ? `${dev}:${ino}` : undefined;
  const streams = (probe?.streams ?? []).map(getStreamFingerprint);
  const streamSignature = `streams1:${cyrb53(stableStringify(streams))}`;
  const mtimeMs = stats.mtimeMs;
  const ctimeMs = optionalFiniteNumber(stats.ctimeMs);
  const birthtimeMs = optionalFiniteNumber(stats.birthtimeMs);
  const formatDuration = probe?.format?.duration == null ? undefined : String(probe.format.duration);
  const formatSize = probe?.format?.size == null ? undefined : String(probe.format.size);
  const durationSeconds = parseFiniteNumber(formatDuration);

  const fingerprintInput = {
    stat: {
      fileId,
      sizeBytes,
      mtimeMs,
      ctimeMs,
      birthtimeMs,
    },
    probe: {
      formatName: probe?.format?.format_name,
      formatDuration,
      formatSize,
      streamSignature,
    },
  };

  return {
    version: SOURCE_IDENTITY_VERSION,
    instanceId: instanceId ?? createSourceInstanceId(),
    fingerprint: `source1:${cyrb53(stableStringify(fingerprintInput))}`,
    path,
    fileName: getSourceFileName(path),
    capturedAt: now,
    stats: {
      sizeBytes,
      ...(Number.isSafeInteger(sizeNumber) ? { size: sizeNumber } : {}),
      mtimeMs,
      ...(ctimeMs != null ? { ctimeMs } : {}),
      ...(birthtimeMs != null ? { birthtimeMs } : {}),
      ...(dev != null ? { dev } : {}),
      ...(ino != null ? { ino } : {}),
      ...(fileId != null ? { fileId } : {}),
    },
    probe: {
      ...(probe?.format?.format_name != null ? { formatName: probe.format.format_name } : {}),
      ...(formatDuration != null ? { formatDuration } : {}),
      ...(formatSize != null ? { formatSize } : {}),
      ...(durationSeconds != null ? { durationSeconds } : {}),
      streamCount: streams.length,
      streamSignature,
      streams,
    },
  };
}

function parseFiniteNumber(value: string | undefined): number | undefined {
  if (value == null) return undefined;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function isSourceIdentity(value: unknown): value is SourceIdentity {
  if (value == null || typeof value !== 'object') return false;
  const identity = value as Partial<SourceIdentity>;
  return identity.version === SOURCE_IDENTITY_VERSION
    && typeof identity.instanceId === 'string' && identity.instanceId.length > 0
    && typeof identity.fingerprint === 'string' && identity.fingerprint.length > 0
    && typeof identity.path === 'string' && identity.path.length > 0
    && typeof identity.fileName === 'string'
    && typeof identity.capturedAt === 'number' && Number.isFinite(identity.capturedAt)
    && identity.stats != null && typeof identity.stats === 'object'
    && typeof identity.stats.mtimeMs === 'number' && Number.isFinite(identity.stats.mtimeMs)
    && typeof identity.stats.sizeBytes === 'string'
    && identity.probe != null && typeof identity.probe === 'object'
    && typeof identity.probe.streamSignature === 'string'
    && Array.isArray(identity.probe.streams);
}

export function getIdentityMismatchReasons(expected: SourceIdentity, current: SourceIdentity): SourceIdentityMismatchReason[] {
  if (expected.fingerprint === current.fingerprint) return [];

  const reasons: SourceIdentityMismatchReason[] = [];
  if (normalizeSourcePath(expected.path) !== normalizeSourcePath(current.path)) reasons.push('path');
  if (expected.stats.fileId != null && current.stats.fileId != null && expected.stats.fileId !== current.stats.fileId) {
    reasons.push('file-id');
  }
  if (expected.stats.sizeBytes !== current.stats.sizeBytes) reasons.push('size');
  if (expected.stats.mtimeMs !== current.stats.mtimeMs) reasons.push('modified-time');
  if (expected.stats.ctimeMs !== current.stats.ctimeMs) reasons.push('status-time');
  if (expected.stats.birthtimeMs !== current.stats.birthtimeMs) reasons.push('birth-time');
  if (
    expected.probe.streamSignature !== current.probe.streamSignature
    || expected.probe.formatDuration !== current.probe.formatDuration
    || expected.probe.formatName !== current.probe.formatName
  ) {
    reasons.push('probe');
  }
  return reasons;
}

export class SourceIdentityMismatchError extends Error {
  readonly expected: SourceIdentity;
  readonly current: SourceIdentity;
  readonly reasons: SourceIdentityMismatchReason[];

  constructor(expected: SourceIdentity, current: SourceIdentity, reasons: SourceIdentityMismatchReason[] = getIdentityMismatchReasons(expected, current)) {
    super(`Source file identity mismatch for ${current.path}: ${reasons.join(', ') || 'fingerprint changed'}`);
    this.name = 'SourceIdentityMismatchError';
    this.expected = expected;
    this.current = current;
    this.reasons = reasons;
  }
}

export function assertSameSourceIdentity(expected: SourceIdentity, current: SourceIdentity): void {
  const reasons = getIdentityMismatchReasons(expected, current);
  if (reasons.length > 0) throw new SourceIdentityMismatchError(expected, current, reasons);
}

export type SourceIdentityReconciliation =
  | { status: 'new', identity: SourceIdentity }
  | { status: 'unchanged', identity: SourceIdentity }
  | { status: 'replaced', expected: SourceIdentity, current: SourceIdentity, reasons: SourceIdentityMismatchReason[] };

export function reconcileSourceIdentity({
  persisted,
  current,
}: {
  persisted?: SourceIdentity | null | undefined,
  current: SourceIdentity,
}): SourceIdentityReconciliation {
  if (persisted == null) return { status: 'new', identity: current };

  const reasons = getIdentityMismatchReasons(persisted, current);
  if (reasons.length > 0) return { status: 'replaced', expected: persisted, current, reasons };

  // Keep the original instance ID so a restarted record continues to point at the same input occurrence.
  return {
    status: 'unchanged',
    identity: { ...current, instanceId: persisted.instanceId, capturedAt: persisted.capturedAt },
  };
}

export interface SourceRecordPartition<T extends SourceIdentityRecord> {
  /** Records bound to the active input incarnation. */
  bound: T[];
  /** Records at the same path but from a replaced file incarnation; kept separate/quarantined. */
  replaced: T[];
  /** Records for other paths/inputs. */
  unrelated: T[];
  /** Legacy records written before source identities were persisted. */
  unbound: T[];
}

export function partitionSourceRecords<T extends SourceIdentityRecord>(
  records: readonly T[],
  active: SourceIdentity,
): SourceRecordPartition<T> {
  const partition: SourceRecordPartition<T> = { bound: [], replaced: [], unrelated: [], unbound: [] };

  for (const record of records) {
    const identity = record.sourceIdentity;
    if (!isSourceIdentity(identity)) {
      partition.unbound.push(record);
      continue;
    }

    if (identity.instanceId === active.instanceId || identity.fingerprint === active.fingerprint) {
      partition.bound.push(record);
    } else if (normalizeSourcePath(identity.path) === normalizeSourcePath(active.path)) {
      partition.replaced.push(record);
    } else {
      partition.unrelated.push(record);
    }
  }

  return partition;
}

export function quarantineReplacedSourceRecords<T extends SourceIdentityRecord>(
  records: readonly T[],
  active: SourceIdentity,
): { active: T[], quarantined: T[], legacy: T[], unrelated: T[] } {
  const partition = partitionSourceRecords(records, active);
  return {
    active: partition.bound,
    quarantined: partition.replaced,
    legacy: partition.unbound,
    unrelated: partition.unrelated,
  };
}

export type ExportBatchStatus = 'running' | 'completed' | 'failed';

export interface ExportOutputRecord {
  path: string;
  created: boolean;
  sourceInstanceId: string;
  sourceFingerprint: string;
  recordedAt: number;
}

export interface ExportBatchRecord {
  id: string;
  sourceIdentity: SourceIdentity;
  status: ExportBatchStatus;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  outputs: ExportOutputRecord[];
  error?: string;
}

export function createExportBatch(
  sourceIdentity: SourceIdentity,
  now: number = Date.now(),
  id: string = createSourceInstanceId(),
): ExportBatchRecord {
  return {
    id,
    sourceIdentity,
    status: 'running',
    startedAt: now,
    updatedAt: now,
    outputs: [],
  };
}

export function toExportOutputRecord(
  output: { path: string, created: boolean },
  sourceIdentity: SourceIdentity,
  now: number = Date.now(),
): ExportOutputRecord {
  return {
    path: output.path,
    created: output.created,
    sourceInstanceId: sourceIdentity.instanceId,
    sourceFingerprint: sourceIdentity.fingerprint,
    recordedAt: now,
  };
}

export function completeExportBatch(
  batch: ExportBatchRecord,
  outputs: readonly { path: string, created: boolean }[],
  now: number = Date.now(),
): ExportBatchRecord {
  return {
    ...batch,
    status: 'completed',
    updatedAt: now,
    completedAt: now,
    error: undefined,
    outputs: outputs.map((output) => toExportOutputRecord(output, batch.sourceIdentity, now)),
  };
}

export function failExportBatch(batch: ExportBatchRecord, error: unknown, now: number = Date.now()): ExportBatchRecord {
  return {
    ...batch,
    status: 'failed',
    updatedAt: now,
    completedAt: now,
    error: error instanceof Error ? error.message : typeof error === 'string' ? error : String(error),
  };
}

export function assertExportBatchUsesIdentity(batch: ExportBatchRecord, identity: SourceIdentity): void {
  assertSameSourceIdentity(batch.sourceIdentity, identity);
}
