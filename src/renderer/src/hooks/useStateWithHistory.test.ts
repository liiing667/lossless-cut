import { describe, expect, it } from 'vitest';

import { createSnapshot, goToSnapshotPosition, pushSnapshotState } from './useStateWithHistory';

describe('state history', () => {
  it('pushes new states and moves between them', () => {
    let snapshot = createSnapshot<string[]>([]);
    snapshot = pushSnapshotState(snapshot, ['a'], 100);
    snapshot = pushSnapshotState(snapshot, ['a', 'b'], 100);

    expect(snapshot.history).toEqual([[], ['a'], ['a', 'b']]);
    expect(snapshot.position).toBe(2);
    expect(snapshot.history[snapshot.position]).toEqual(['a', 'b']);

    snapshot = goToSnapshotPosition(snapshot, 1);
    expect(snapshot.history[snapshot.position]).toEqual(['a']);

    snapshot = goToSnapshotPosition(snapshot, 2);
    expect(snapshot.history[snapshot.position]).toEqual(['a', 'b']);
  });

  it('discards redo states when pushing after going back', () => {
    let snapshot = createSnapshot<string[]>([]);
    snapshot = pushSnapshotState(snapshot, ['a'], 100);
    snapshot = pushSnapshotState(snapshot, ['a', 'b'], 100);
    snapshot = goToSnapshotPosition(snapshot, 1);
    snapshot = pushSnapshotState(snapshot, ['a', 'c'], 100);

    expect(snapshot.history).toEqual([[], ['a'], ['a', 'c']]);
    expect(snapshot.position).toBe(2);
  });

  it('ignores pushing the same state reference', () => {
    const state = ['a'];
    let snapshot = createSnapshot<string[]>([]);
    snapshot = pushSnapshotState(snapshot, state, 100);
    snapshot = pushSnapshotState(snapshot, state, 100);

    expect(snapshot.history).toEqual([[], ['a']]);
    expect(snapshot.position).toBe(1);
  });

  it('drops the oldest states when capacity is exceeded', () => {
    let snapshot = createSnapshot<number>(0);
    snapshot = pushSnapshotState(snapshot, 1, 3);
    snapshot = pushSnapshotState(snapshot, 2, 3);
    snapshot = pushSnapshotState(snapshot, 3, 3);

    expect(snapshot.history).toEqual([1, 2, 3]);
    expect(snapshot.position).toBe(2);
  });

  it('clamps navigation to the history bounds', () => {
    let snapshot = createSnapshot<number>(0);
    snapshot = pushSnapshotState(snapshot, 1, 100);

    expect(goToSnapshotPosition(snapshot, -1)).toBe(snapshot);
    expect(goToSnapshotPosition(snapshot, 2)).toBe(snapshot);
    expect(goToSnapshotPosition(snapshot, 1)).toBe(snapshot);
    expect(goToSnapshotPosition(snapshot, 0).position).toBe(0);
  });

  it('can restore a saved snapshot without mutating it', () => {
    let snapshot = createSnapshot<string[]>([]);
    snapshot = pushSnapshotState(snapshot, ['a'], 100);
    snapshot = pushSnapshotState(snapshot, ['a', 'b'], 100);
    const saved = { history: [...snapshot.history], position: 0 };

    // restore the saved snapshot and keep editing: the saved snapshot must stay intact
    let restored = { history: [...saved.history], position: saved.position };
    restored = pushSnapshotState(restored, ['a', 'c'], 100);

    expect(restored.history).toEqual([[], ['a'], ['a', 'c']]);
    expect(saved).toEqual({ history: [[], ['a'], ['a', 'b']], position: 0 });
  });
});
