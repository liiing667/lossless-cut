import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { abortFfmpegs } from '../ffmpeg';


export interface WorkingState {
  text: string,
  abortController?: AbortController | undefined,
}

export default function useLoading() {
  const { t } = useTranslation();

  const [working, setWorkingState] = useState<WorkingState | undefined>();

  // Store "working" in a ref so we can avoid race conditions
  const workingRef = useRef(Boolean(working));
  // True while we are waiting for ffmpeg processes to actually terminate (the termination boundary)
  const [aborting, setAborting] = useState(false);

  const setWorking = useCallback((valOrBool?: WorkingState | true | undefined) => {
    workingRef.current = Boolean(valOrBool);
    const val = valOrBool === true ? { text: t('Loading') } : valOrBool;
    setWorkingState(val);
  }, [t]);

  const abortWorking = useCallback(async () => {
    if (aborting) return;
    console.log('User clicked abort');
    setAborting(true);
    try {
      // Wait for every ffmpeg process to exit and for partial output files to be cleaned up,
      // so the UI only becomes idle once the background work has really stopped and a retry
      // starts from a clean output directory.
      await abortFfmpegs();
    } finally {
      setAborting(false);
    }
    working?.abortController?.abort();
  }, [aborting, working?.abortController]);

  return {
    working,
    workingRef,
    setWorking,
    aborting,
    abortWorking,
  };
}

export type SetWorking = ReturnType<typeof useLoading>['setWorking'];
