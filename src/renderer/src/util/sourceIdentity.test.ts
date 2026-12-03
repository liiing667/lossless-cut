import { describe, expect, it } from 'vitest';

import {
  assertSameSourceIdentity,
  completeExportBatch,
  createExportBatch,
  createSourceIdentity,
  getIdentityMismatchReasons,
  isSourceIdentity,
  partitionSourceRecords,
  reconcileSourceIdentity,
  SourceIdentityMismatchError,
} from './sourceIdentity';
import type { SourceIdentity, SourceIdentityRecord } from './sourceIdentity';

const oldStats = {
  dev: 1,
  ino: 1001,
  size: 10_000,
  mtimeMs: 1_700_000_000_000,
  ctimeMs: 1_700_000_000_100,
  birthtimeMs: 1_699_999_000_000,
};

const oldProbe = {
  format: {
    format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
    duration: '12.500000',
    size: '10000',
  },
  streams: [
    {
      index: 0,
      codec_type: 'video',
      codec_name: 'h264',
      codec_tag_string: 'avc1',
      time_base: '1/15360',
      width: 1920,
      height: 1080,
      has_b_frames: 2,
      disposition: { default: 1 },
      tags: { language: 'und' },
    },
    {
      index: 1,
      codec_type: 'audio',
      codec_name: 'aac',
      codec_tag_string: 'mp4a',
      time_base: '1/48000',
      sample_rate: '48000',
      channels: 2,
      disposition: { default: 1 },
      tags: { language: 'eng' },
    },
  ],
};

function makeIdentity(overrides: Partial<Parameters<typeof createSourceIdentity>[0]> = {}): SourceIdentity {
  return createSourceIdentity({
    path: '/sync/media/movie.mp4',
    stats: oldStats,
    probe: oldProbe,
    now: 1_700_000_001_000,
    instanceId: 'input-instance-old',
    ...overrides,
  });
}

describe('source identity', () => {
  it('captures stat and probe information and remains stable for read-only access', () => {
    const identity = makeIdentity();
    const reread = createSourceIdentity({
      path: '/sync/media/movie.mp4',
      stats: { ...oldStats, atimeMs: oldStats.mtimeMs + 9_999 },
      probe: oldProbe,
      now: 1_700_000_002_000,
      instanceId: 'input-instance-new',
    });

    expect(identity).toMatchObject({
      version: 1,
      instanceId: 'input-instance-old',
      path: '/sync/media/movie.mp4',
      fileName: 'movie.mp4',
      capturedAt: 1_700_000_001_000,
      stats: {
        fileId: '1:1001',
        sizeBytes: '10000',
        mtimeMs: 1_700_000_000_000,
      },
      probe: {
        formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
        formatDuration: '12.500000',
        durationSeconds: 12.5,
        streamCount: 2,
      },
    });
    expect(identity.fingerprint).toBe(reread.fingerprint);
    expect(isSourceIdentity(identity)).toBe(true);
  });

  it('detects a same-name synced replacement by stat and later track information', () => {
    const original = makeIdentity();

    const replacedBySync = createSourceIdentity({
      path: '/sync/media/movie.mp4',
      stats: {
        dev: 1,
        ino: 2002, // sync client replaced via temp file + rename
        size: 12_500,
        mtimeMs: 1_700_000_999_000, // new modification time
        ctimeMs: 1_700_000_999_100,
        birthtimeMs: 1_700_000_999_000,
      },
      probe: {
        ...oldProbe,
        format: { ...oldProbe.format, duration: '18.250000', size: '12500' },
        streams: [
          oldProbe.streams[0]!,
          {
            ...oldProbe.streams[1]!,
            codec_name: 'opus', // later track information
            sample_rate: '44100',
            channels: 6,
          },
          {
            index: 2,
            codec_type: 'subtitle',
            codec_name: 'subrip',
            codec_tag_string: 'subp',
            time_base: '1/1000',
            disposition: { default: 0 },
          },
        ],
      },
      now: 1_700_001_000_000,
      instanceId: 'input-instance-new',
    });

    expect(getIdentityMismatchReasons(original, replacedBySync)).toEqual(expect.arrayContaining([
      'file-id',
      'size',
      'modified-time',
      'status-time',
      'birth-time',
      'probe',
    ]));
    expect(() => assertSameSourceIdentity(original, replacedBySync)).toThrow(SourceIdentityMismatchError);

    const reconciliation = reconcileSourceIdentity({ persisted: original, current: replacedBySync });
    expect(reconciliation.status).toBe('replaced');
    if (reconciliation.status === 'replaced') {
      expect(reconciliation.expected.instanceId).toBe('input-instance-old');
      expect(reconciliation.current.instanceId).toBe('input-instance-new');
      expect(reconciliation.reasons).toContain('probe');
    }
  });

  it('preserves the original instance ID when restarting with the unchanged file', () => {
    const persisted = makeIdentity();
    const current = createSourceIdentity({
      path: '/sync/media/movie.mp4',
      stats: oldStats,
      probe: oldProbe,
      now: 1_700_010_000_000,
      instanceId: 'another-probe-call',
    });

    const reconciliation = reconcileSourceIdentity({ persisted, current });
    expect(reconciliation.status).toBe('unchanged');
    if (reconciliation.status === 'unchanged') {
      expect(reconciliation.identity.instanceId).toBe('input-instance-old');
      expect(reconciliation.identity.capturedAt).toBe(1_700_000_001_000);
      expect(reconciliation.identity.fingerprint).toBe(persisted.fingerprint);
    }
  });

  it('partitions old replaced records away from the active identity', () => {
    const oldIdentity = makeIdentity();
    const newIdentity = createSourceIdentity({
      path: oldIdentity.path,
      stats: { ...oldStats, ino: 3003, size: 20_000, mtimeMs: 1_700_002_000_000 },
      probe: { ...oldProbe, format: { ...oldProbe.format, duration: '20' } },
      instanceId: 'input-instance-new',
    });
    const records: SourceIdentityRecord[] = [
      { sourceIdentity: oldIdentity },
      { sourceIdentity: newIdentity },
      { sourceIdentity: makeIdentity({ path: '/other/clip.mp4', instanceId: 'other-input' }) },
      { sourceIdentity: undefined },
      {},
    ];

    const partition = partitionSourceRecords(records, newIdentity);
    expect(partition.bound).toHaveLength(1);
    expect(partition.bound[0]!.sourceIdentity?.instanceId).toBe('input-instance-new');
    expect(partition.replaced).toHaveLength(1);
    expect(partition.replaced[0]!.sourceIdentity?.instanceId).toBe('input-instance-old');
    expect(partition.unrelated).toHaveLength(1);
    expect(partition.unbound).toHaveLength(2);
  });

  it('keeps every output in an export batch tied to the same source identity', () => {
    const source = makeIdentity();
    const batch = createExportBatch(source, 1000, 'batch-1');
    const completed = completeExportBatch(batch, [
      { path: '/out/movie-001.mp4', created: true },
      { path: '/out/movie-002.mp4', created: false },
    ], 1001);

    expect(completed.status).toBe('completed');
    expect(completed.outputs).toEqual([
      {
        path: '/out/movie-001.mp4',
        created: true,
        sourceInstanceId: 'input-instance-old',
        sourceFingerprint: source.fingerprint,
        recordedAt: 1001,
      },
      {
        path: '/out/movie-002.mp4',
        created: false,
        sourceInstanceId: 'input-instance-old',
        sourceFingerprint: source.fingerprint,
        recordedAt: 1001,
      },
    ]);

    expect(() => assertSameSourceIdentity(completed.sourceIdentity, source)).not.toThrow();
    const replacement = createSourceIdentity({
      path: source.path,
      stats: { ...oldStats, mtimeMs: oldStats.mtimeMs + 1 },
      probe: oldProbe,
    });
    expect(() => assertSameSourceIdentity(completed.sourceIdentity, replacement)).toThrow(SourceIdentityMismatchError);
  });
});
