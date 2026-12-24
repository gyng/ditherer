import { useCallback, useEffect, useState } from "react";
import { replaceObjectUrl, revokeObjectUrl } from "../export/exportArtifacts";
import type { FrameResult } from "../export/exportFrames";

export const useSaveAsResults = () => {
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [frameResult, setFrameResultState] = useState<FrameResult | null>(null);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);

  const setRecordedResult = useCallback((blob: Blob | null) => {
    setRecordedBlob(blob);
    setRecordedUrl((prev) => replaceObjectUrl(prev, blob));
  }, []);

  const setFrameResult = useCallback((result: FrameResult | null) => {
    setFrameResultState(result);
    setFrameUrl((prev) => replaceObjectUrl(prev, result?.blob ?? null));
  }, []);

  useEffect(() => () => revokeObjectUrl(recordedUrl), [recordedUrl]);
  useEffect(() => () => revokeObjectUrl(frameUrl), [frameUrl]);

  return { recordedBlob, recordedUrl, frameResult, frameUrl, setRecordedResult, setFrameResult };
};
