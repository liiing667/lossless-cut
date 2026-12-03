import { useCallback, useMemo, useRef, useState } from 'react';

export interface StateHistorySnapshot<S> {
  history: S[],
  position: number,
}

export const createSnapshot = <S>(initialState: S): StateHistorySnapshot<S> => ({
  history: [initialState],
  position: 0,
});

// Push a new state onto the history, discarding any "redo" states after the current position
// and dropping the oldest states when capacity is exceeded
export const pushSnapshotState = <S>(snapshot: StateHistorySnapshot<S>, newState: S, capacity: number): StateHistorySnapshot<S> => {
  if (newState === snapshot.history[snapshot.position]) return snapshot;
  let newHistory = [...snapshot.history.slice(0, snapshot.position + 1), newState];
  if (newHistory.length > capacity) newHistory = newHistory.slice(newHistory.length - capacity);
  return { history: newHistory, position: newHistory.length - 1 };
};

export const goToSnapshotPosition = <S>(snapshot: StateHistorySnapshot<S>, position: number): StateHistorySnapshot<S> => {
  if (position === snapshot.position || position < 0 || position >= snapshot.history.length) return snapshot;
  return { ...snapshot, position };
};

// Like react-use's useStateWithHistory, but with pure (StrictMode-safe) state updates,
// and with support for resetting and for restoring a previously saved snapshot,
// so that each opened file can keep its own undo history
export default function useStateWithHistory<S>(initialState: S, capacity: number) {
  const [snapshot, setSnapshot] = useState<StateHistorySnapshot<S>>(() => createSnapshot(initialState));
  const initialStateRef = useRef(initialState);

  const setState = useCallback((newStateOrFn: S | ((prevState: S) => S)) => {
    setSnapshot((existing) => {
      const currentState = existing.history[existing.position]!;
      const newState = typeof newStateOrFn === 'function' ? (newStateOrFn as (prevState: S) => S)(currentState) : newStateOrFn;
      return pushSnapshotState(existing, newState, capacity);
    });
  }, [capacity]);

  const go = useCallback((position: number) => {
    setSnapshot((existing) => goToSnapshotPosition(existing, position));
  }, []);

  const back = useCallback((amount = 1) => {
    setSnapshot((existing) => goToSnapshotPosition(existing, Math.max(0, existing.position - amount)));
  }, []);

  const forward = useCallback((amount = 1) => {
    setSnapshot((existing) => goToSnapshotPosition(existing, Math.min(existing.history.length - 1, existing.position + amount)));
  }, []);

  const reset = useCallback(() => {
    setSnapshot(createSnapshot(initialStateRef.current));
  }, []);

  const restoreSnapshot = useCallback((newSnapshot: StateHistorySnapshot<S>) => {
    setSnapshot({ history: [...newSnapshot.history], position: newSnapshot.position });
  }, []);

  const state = snapshot.history[snapshot.position]!;

  const controls = useMemo(() => ({
    snapshot,
    back,
    forward,
    go,
    reset,
    restoreSnapshot,
  }), [snapshot, back, forward, go, reset, restoreSnapshot]);

  return [state, setState, controls] as const;
}
