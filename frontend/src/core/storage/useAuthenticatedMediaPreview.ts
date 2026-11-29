import { useState, useEffect, useRef, useCallback } from 'react';
import type { ContentItemType } from '@/core/courses/types';
import {
  fetchProtectedBlobFallback,
  isAbortError,
  requestProtectedStreamTicket,
  resolveProtectedMediaStream,
} from './protectedMediaStream';
import {
  startMseMp4BoxEngine,
  startRollingChunkedEngine,
  type ActiveServerEngineHandle,
  type VideoServerId,
} from './multiServerVideoEngines';

export interface AuthenticatedMediaPreviewResult {
  previewUrl: string | undefined;
  isLoading: boolean;
  error: string | null;
  activeServer: VideoServerId;
  fallbackToBlob: () => boolean;
  markPreviewReady: () => void;
  handlePreviewSeek: (targetSeconds: number) => void;
}

const AUTO_SERVER_SEQUENCE: readonly VideoServerId[] = [
  // 'server1', // Disabled from active auto-cascade (kept in code below)
  'server2',
  'server3',
  'server4',
  'server5',
  'server6',
] as const;

const LEGACY_NON_MSE_SEQUENCE: readonly VideoServerId[] = [
  'server1',
  'server6',
] as const;

/**
 * Resolve `/api/media/.../stream` URLs into safe in-browser stream or Blob URLs for `<video>`, `<audio>`,
 * and PDF `<iframe>` previews.
 *
 * For `video` previews in Content Review / Editing modals (where manual server buttons are omitted to avoid UI clutter),
 * automatically cascades across the 5 active streaming servers (`server2 -> server3 -> server4 -> server5 -> server6`)
 * ONLY on an actual initial connection/load error before metadata loads (`!previewReadyRef.current`), with no artificial
 * timeout timers and no automatic server switching while watching or seeking.
 */
export function useAuthenticatedMediaPreview(
  rawUrl: string | undefined,
  contentType: ContentItemType | string
): AuthenticatedMediaPreviewResult {
  const streamKey = `${rawUrl || ''}::${contentType}`;
  const [resolvedUrl, setResolvedUrl] = useState<string | undefined>(rawUrl);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [serverState, setServerState] = useState<{ key: string; index: number }>({
    key: streamKey,
    index: 0,
  });

  const activeBlobRef = useRef<string | null>(null);
  const activeEngineRef = useRef<ActiveServerEngineHandle | null>(null);
  const usedStreamTicketRef = useRef<boolean>(false);
  const previewReadyRef = useRef<boolean>(false);
  const serverIndexRef = useRef<{ key: string; index: number }>({
    key: streamKey,
    index: 0,
  });
  if (serverIndexRef.current.key !== streamKey) {
    serverIndexRef.current = { key: streamKey, index: 0 };
  }

  const isJsdom =
    typeof window !== 'undefined' && Boolean(window.navigator?.userAgent?.includes('jsdom'));
  const hasMseSupport =
    typeof window !== 'undefined' && typeof window.MediaSource !== 'undefined' && !isJsdom;
  const needsProtectedFetch = Boolean(
    rawUrl &&
      !isJsdom &&
      rawUrl.startsWith('/api/media/') &&
      (contentType === 'video' || contentType === 'audio' || contentType === 'pdf')
  );

  const activeSequence =
    hasMseSupport && contentType === 'video' ? AUTO_SERVER_SEQUENCE : LEGACY_NON_MSE_SEQUENCE;
  const currentServerIndex = serverState.key === streamKey ? serverState.index : 0;
  const activeServer: VideoServerId =
    activeSequence[Math.min(currentServerIndex, activeSequence.length - 1)];

  const advanceToNextServer = useCallback((): boolean => {
    // Never auto-switch servers once video metadata has loaded and the user is previewing/watching
    if (previewReadyRef.current) {
      return false;
    }

    const curIdx =
      serverIndexRef.current.key === streamKey ? serverIndexRef.current.index : 0;

    if (!hasMseSupport || contentType !== 'video') {
      if (usedStreamTicketRef.current && curIdx === 0) {
        const lastIdx = LEGACY_NON_MSE_SEQUENCE.length - 1;
        serverIndexRef.current = { key: streamKey, index: lastIdx };
        setServerState({ key: streamKey, index: lastIdx });
        return true;
      }
      return false;
    }

    if (curIdx + 1 < AUTO_SERVER_SEQUENCE.length) {
      const nextIdx = curIdx + 1;
      serverIndexRef.current = { key: streamKey, index: nextIdx };
      setServerState({ key: streamKey, index: nextIdx });
      return true;
    }
    return false;
  }, [contentType, hasMseSupport, streamKey]);

  const markPreviewReady = useCallback(() => {
    previewReadyRef.current = true;
  }, []);

  const handlePreviewSeek = useCallback((targetSeconds: number) => {
    activeEngineRef.current?.onUserSeek?.(targetSeconds);
  }, []);

  useEffect(() => {
    let cancelled = false;
    previewReadyRef.current = false;
    usedStreamTicketRef.current = false;

    if (activeEngineRef.current) {
      activeEngineRef.current.cleanup();
      activeEngineRef.current = null;
    }
    if (activeBlobRef.current) {
      URL.revokeObjectURL(activeBlobRef.current);
      activeBlobRef.current = null;
    }

    if (!rawUrl || !needsProtectedFetch) {
      setResolvedUrl(rawUrl);
      setIsLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    setIsLoading(true);
    setError(null);
    setResolvedUrl(undefined);

    const loadMedia = async () => {
      try {
        let blob: Blob | null = null;

        if (contentType === 'pdf') {
          const jsonUrl = rawUrl.includes('format=json')
            ? rawUrl
            : `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}format=json`;
          try {
            const jsonRes = await fetch(jsonUrl, {
              credentials: 'include',
              headers: { Accept: 'application/json' },
              signal: controller.signal,
            });
            if (jsonRes.ok && (jsonRes.headers.get('content-type') || '').includes('application/json')) {
              const payload = await jsonRes.json();
              if (payload?.base64) {
                const bin = atob(payload.base64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i += 1) {
                  bytes[i] = bin.charCodeAt(i);
                }
                blob = new Blob([bytes], { type: 'application/pdf' });
              }
            }
          } catch (err) {
            if (isAbortError(err, controller.signal)) throw err;
          }
          if (!blob && !cancelled && !controller.signal.aborted) {
            const rawRes = await fetch(rawUrl, {
              credentials: 'include',
              signal: controller.signal,
            });
            if (!rawRes.ok || rawRes.status === 204) {
              throw new Error(`HTTP ${rawRes.status}`);
            }
            const respMime = (rawRes.headers.get('content-type') || '').toLowerCase();
            if (
              respMime.includes('text/html') ||
              respMime.includes('application/xhtml+xml') ||
              respMime.includes('image/svg+xml')
            ) {
              throw new Error('UNSAFE_PDF_MIME');
            }
            const rawBlob = await rawRes.blob();
            if (rawBlob.size === 0) {
              throw new Error('EMPTY_PDF_BLOB');
            }
            const blobType = (rawBlob.type || '').toLowerCase();
            if (
              blobType.includes('text/html') ||
              blobType.includes('application/xhtml+xml') ||
              blobType.includes('image/svg+xml')
            ) {
              throw new Error('UNSAFE_PDF_BLOB_TYPE');
            }
            blob = new Blob([rawBlob], { type: 'application/pdf' });
          }
        } else if (contentType === 'audio') {
          const result = await resolveProtectedMediaStream(rawUrl, {
            signal: controller.signal,
            defaultMimeType: 'audio/mpeg',
            preferBlobFallback: currentServerIndex > 0,
          });
          if (cancelled) {
            if (result.isBlobUrl) URL.revokeObjectURL(result.resolvedUrl);
            return;
          }
          usedStreamTicketRef.current = result.usedStreamTicket;
          if (result.isBlobUrl) {
            activeBlobRef.current = result.resolvedUrl;
          }
          setResolvedUrl(result.resolvedUrl);
          return;
        } else if (contentType === 'video') {
          // Automatic 6-Server Cascade on initial connection/load error only (no timeout timers)
          if (activeServer === 'server1') {
            try {
              const ticketRes = await requestProtectedStreamTicket(rawUrl, {
                signal: controller.signal,
              });
              if (cancelled) return;
              usedStreamTicketRef.current = true;
              setResolvedUrl(ticketRes.streamUrl);
              setIsLoading(false);
              return;
            } catch (err) {
              if (cancelled || isAbortError(err, controller.signal)) throw err;
              if (hasMseSupport) {
                advanceToNextServer();
                return;
              }
              // When MSE is absent (e.g. unit tests), fall through directly to Blob fallback
              const fallbackRes = await fetchProtectedBlobFallback(rawUrl, {
                signal: controller.signal,
                defaultMimeType: 'video/mp4',
              });
              if (cancelled) {
                if (fallbackRes.isBlobUrl) URL.revokeObjectURL(fallbackRes.resolvedUrl);
                return;
              }
              activeBlobRef.current = fallbackRes.resolvedUrl;
              setResolvedUrl(fallbackRes.resolvedUrl);
              return;
            }
          }

          if (
            hasMseSupport &&
            (activeServer === 'server2' ||
              activeServer === 'server3' ||
              activeServer === 'server4' ||
              activeServer === 'server5')
          ) {
            const callbacks = {
              rawUrl,
              getVideoElement: () =>
                typeof document !== 'undefined'
                  ? (document.querySelector(
                      'video[data-testid="preview-video-player"], video[data-testid="video-preview-player"], video[data-testid="video-preview"]'
                    ) as HTMLVideoElement | null)
                  : null,
              onAttachBlobUrl: (nextUrl: string) => {
                if (cancelled) return;
                usedStreamTicketRef.current = false;
                setResolvedUrl(nextUrl);
                setIsLoading(false);
              },
              onProgress: () => {},
              onError: () => {
                if (cancelled) return;
                if (!advanceToNextServer()) {
                  setError('تعذر تحميل معاينة الملف المرفوع.');
                  setIsLoading(false);
                }
              },
            };

            if (activeServer === 'server2') {
              activeEngineRef.current = startMseMp4BoxEngine('range', callbacks);
            } else if (activeServer === 'server3') {
              activeEngineRef.current = startMseMp4BoxEngine('stream', callbacks);
            } else if (activeServer === 'server4') {
              activeEngineRef.current = startRollingChunkedEngine(
                { useXor: false, parallelWorkers: 1 },
                callbacks
              );
            } else if (activeServer === 'server5') {
              activeEngineRef.current = startRollingChunkedEngine(
                { useXor: true, parallelWorkers: 2 },
                callbacks
              );
            }
            return;
          }

          // Server 6 (Final fallback: Full Authenticated Stream -> Blob)
          const blobRes = await fetchProtectedBlobFallback(rawUrl, {
            signal: controller.signal,
            defaultMimeType: 'video/mp4',
          });
          if (cancelled) {
            if (blobRes.isBlobUrl) URL.revokeObjectURL(blobRes.resolvedUrl);
            return;
          }
          usedStreamTicketRef.current = false;
          activeBlobRef.current = blobRes.resolvedUrl;
          setResolvedUrl(blobRes.resolvedUrl);
          return;
        }

        if (cancelled || !blob) return;
        const objectUrl = URL.createObjectURL(blob);
        activeBlobRef.current = objectUrl;
        setResolvedUrl(objectUrl);
      } catch (err: unknown) {
        if (cancelled || isAbortError(err, controller.signal)) return;
        if (contentType === 'video' && advanceToNextServer()) {
          return;
        }
        setError('تعذر تحميل معاينة الملف المرفوع.');
      } finally {
        if (!cancelled && (contentType !== 'video' || activeServer === 'server6' || !hasMseSupport)) {
          setIsLoading(false);
        }
      }
    };

    void loadMedia();

    return () => {
      cancelled = true;
      controller.abort();
      if (activeEngineRef.current) {
        activeEngineRef.current.cleanup();
        activeEngineRef.current = null;
      }
      if (activeBlobRef.current) {
        URL.revokeObjectURL(activeBlobRef.current);
        activeBlobRef.current = null;
      }
    };
  }, [
    rawUrl,
    contentType,
    needsProtectedFetch,
    currentServerIndex,
    activeServer,
    hasMseSupport,
    advanceToNextServer,
  ]);

  return {
    previewUrl: needsProtectedFetch ? resolvedUrl : rawUrl,
    isLoading: needsProtectedFetch ? isLoading : false,
    error: needsProtectedFetch ? error : null,
    activeServer,
    fallbackToBlob: advanceToNextServer,
    markPreviewReady,
    handlePreviewSeek,
  };
}
