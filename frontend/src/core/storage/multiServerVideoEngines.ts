import type { SemanticIconName } from '@/shared/ui/Icon/types';

export type VideoServerId =
  | 'server1'
  | 'server2'
  | 'server3'
  | 'server4'
  | 'server5'
  | 'server6';

export interface VideoServerConfig {
  id: VideoServerId;
  label: string;
  shortDesc: string;
  icon: SemanticIconName;
  isFullDownloadWait?: boolean;
}

export const VIDEO_SERVERS: readonly VideoServerConfig[] = [
  {
    id: 'server1',
    label: 'سيرفر 1',
    shortDesc: 'بث مباشر سريع',
    icon: 'zap',
  },
  {
    id: 'server2',
    label: 'سيرفر 2',
    shortDesc: 'بث ذكي MSE',
    icon: 'server',
  },
  {
    id: 'server3',
    label: 'سيرفر 3',
    shortDesc: 'بث متصل',
    icon: 'radio',
  },
  {
    id: 'server4',
    label: 'سيرفر 4',
    shortDesc: 'تقطيع متدرج',
    icon: 'layers',
  },
  {
    id: 'server5',
    label: 'سيرفر 5',
    shortDesc: 'تشفير مضاد للحجب',
    icon: 'shield',
  },
  {
    id: 'server6',
    label: 'سيرفر 6 (ينتظر بعض الوقت)',
    shortDesc: 'تحميل كامل قبل التشغيل',
    icon: 'download',
    isFullDownloadWait: true,
  },
] as const;

export interface VideoDownloadProgressState {
  active: boolean;
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  speedMbps: number;
  isWaitingForFullDownload: boolean;
  statusText: string;
}

export const INITIAL_DOWNLOAD_PROGRESS: VideoDownloadProgressState = {
  active: false,
  percent: 0,
  loadedBytes: 0,
  totalBytes: 0,
  speedMbps: 0,
  isWaitingForFullDownload: false,
  statusText: '',
};

interface Mp4TrackInfo {
  id: number;
  type: string;
  codec: string;
}

interface Mp4ReadyInfo {
  duration: number;
  timescale: number;
  tracks: Mp4TrackInfo[];
}

interface Mp4InitSegment {
  id: number;
  user: SourceBufferWithQueue;
  buffer: ArrayBuffer;
}

interface Mp4BoxBuffer extends ArrayBuffer {
  fileStart: number;
}

interface Mp4BoxFileInstance {
  onReady?: (info: Mp4ReadyInfo) => void;
  onSegment?: (
    id: number,
    user: SourceBufferWithQueue,
    buffer: ArrayBuffer,
    sampleNumber: number,
    isLast: boolean
  ) => void;
  onError?: (err: unknown) => void;
  stream?: {
    buffers?: ArrayBuffer[];
    cleanBuffers?: () => void;
  };
  mdats?: unknown[];
  setSegmentOptions: (
    trackId: number,
    user: SourceBufferWithQueue,
    options: { nbSamples: number }
  ) => void;
  initializeSegmentation: () => Mp4InitSegment[];
  start: () => void;
  flush: () => void;
  appendBuffer: (ab: Mp4BoxBuffer) => number | undefined;
  seek: (timeSeconds: number, useRap: boolean) => { offset: number; time: number } | undefined;
  releaseUsedSamples?: (trackId: number, sampleNumber: number) => void;
}

interface Mp4BoxGlobal {
  createFile: () => Mp4BoxFileInstance;
}

interface SourceBufferWithQueue extends SourceBuffer {
  queue: ArrayBuffer[];
}

declare global {
  interface Window {
    MP4Box?: Mp4BoxGlobal;
  }
}

let mp4BoxLoadPromise: Promise<Mp4BoxGlobal> | null = null;

export function ensureMp4BoxLoaded(): Promise<Mp4BoxGlobal> {
  if (typeof window !== 'undefined' && window.MP4Box) {
    return Promise.resolve(window.MP4Box);
  }
  if (mp4BoxLoadPromise) {
    return mp4BoxLoadPromise;
  }
  mp4BoxLoadPromise = new Promise<Mp4BoxGlobal>((resolve, reject) => {
    if (typeof document === 'undefined') {
      mp4BoxLoadPromise = null;
      reject(new Error('DOCUMENT_UNAVAILABLE'));
      return;
    }
    const script = document.createElement('script');
    script.src = '/vendor/mp4box.all.min.js';
    script.async = true;
    script.onload = () => {
      if (window.MP4Box) {
        resolve(window.MP4Box);
      } else {
        mp4BoxLoadPromise = null;
        reject(new Error('MP4BOX_GLOBAL_MISSING'));
      }
    };
    script.onerror = () => {
      mp4BoxLoadPromise = null;
      reject(new Error('MP4BOX_SCRIPT_LOAD_FAILED'));
    };
    document.head.appendChild(script);
  });
  return mp4BoxLoadPromise;
}

export function appendQueryParam(url: string, key: string, value: string): string {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}

export function unmaskXorBytes(ab: ArrayBuffer): ArrayBuffer {
  const copy = ab.slice(0);
  const len32 = Math.floor(copy.byteLength / 4);
  const u32 = new Uint32Array(copy, 0, len32);
  for (let i = 0; i < len32; i += 1) {
    u32[i] ^= 0x5a5a5a5a;
  }
  const u8 = new Uint8Array(copy);
  for (let i = len32 * 4; i < copy.byteLength; i += 1) {
    u8[i] ^= 0x5a;
  }
  return copy;
}

export interface StreamProbeInfo {
  size: number;
  moov: 'FASTSTART' | 'MOOV_AT_END';
  moovEnd: number;
}

export async function probeMediaStreamInfo(
  rawUrl: string,
  signal: AbortSignal
): Promise<StreamProbeInfo> {
  try {
    const infoUrl = appendQueryParam(rawUrl, 'mode', 'info');
    const res = await fetch(infoUrl, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-MetroLMS-Stream': '1' },
      signal,
    });
    if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
      const data = (await res.json()) as {
        size?: unknown;
        moov?: unknown;
        moovEnd?: unknown;
      };
      const size = typeof data.size === 'number' && data.size > 0 ? data.size : 0;
      const moov = data.moov === 'MOOV_AT_END' ? 'MOOV_AT_END' : 'FASTSTART';
      const moovEnd = typeof data.moovEnd === 'number' && data.moovEnd >= 0 ? data.moovEnd : 0;
      if (size > 0) {
        return { size, moov, moovEnd };
      }
    }
  } catch {
    // Fallback to HEAD below
  }

  try {
    const headRes = await fetch(rawUrl, {
      method: 'HEAD',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-MetroLMS-Stream': '1' },
      signal,
    });
    const clen = Number(headRes.headers.get('Content-Length') || 0);
    if (Number.isFinite(clen) && clen > 0) {
      return { size: clen, moov: 'FASTSTART', moovEnd: 0 };
    }
  } catch {
    // Ignore probe errors
  }

  return { size: 0, moov: 'FASTSTART', moovEnd: 0 };
}

function getBufferedAheadSeconds(videoEl: HTMLVideoElement | null, currentTime: number): number {
  if (!videoEl || !videoEl.buffered) return 0;
  try {
    const buf = videoEl.buffered;
    for (let i = 0; i < buf.length; i += 1) {
      if (currentTime >= buf.start(i) - 0.5 && currentTime <= buf.end(i) + 0.5) {
        return Math.max(0, buf.end(i) - currentTime);
      }
    }
  } catch {
    // Ignore index errors
  }
  return 0;
}

export interface MultiServerEngineCallbacks {
  rawUrl: string;
  getVideoElement: () => HTMLVideoElement | null;
  onAttachBlobUrl: (url: string, options: { preserveTime: boolean; isFinal?: boolean }) => void;
  onProgress: (state: VideoDownloadProgressState) => void;
  onError: () => void;
  onDurationResolved?: (durationSeconds: number) => void;
}

export interface ActiveServerEngineHandle {
  cleanup: () => void;
  onUserSeek?: (targetSeconds: number) => void;
  onVideoWaitingOrEnded?: () => void;
}

function clearMp4BoxInternalCache(mp4: Mp4BoxFileInstance | null): void {
  if (!mp4) return;
  try {
    if (mp4.stream) {
      mp4.stream.cleanBuffers?.();
      if (Array.isArray(mp4.stream.buffers)) {
        mp4.stream.buffers.length = 0;
      }
    }
    if (Array.isArray(mp4.mdats)) {
      mp4.mdats.length = 0;
    }
  } catch {
    // Ignore internal cleanup errors
  }
}

function purgeMediaSourceBuffers(
  ms: MediaSource | null,
  sbs: SourceBufferWithQueue[]
): void {
  sbs.forEach((sb) => {
    try {
      sb.queue.length = 0;
      if (sb.updating) {
        sb.abort();
      }
      if (ms && ms.readyState === 'open') {
        ms.removeSourceBuffer(sb);
      }
    } catch {
      // Ignore teardown errors
    }
  });
  sbs.length = 0;
}

/**
 * Server 2 (`range`) & Server 3 (`stream`): Fetch + MediaSource Extensions (MSE) + MP4Box.js
 */
export function startMseMp4BoxEngine(
  transportMode: 'range' | 'stream',
  callbacks: MultiServerEngineCallbacks
): ActiveServerEngineHandle {
  const { rawUrl, getVideoElement, onAttachBlobUrl, onProgress, onError } = callbacks;
  const masterCtrl = new AbortController();
  let stopped = false;
  let chunkCtrl: AbortController | null = null;
  let seekWakeup: (() => void) | null = null;
  let objectUrl: string | null = null;
  let mp4boxfile: Mp4BoxFileInstance | null = null;
  let msInstance: MediaSource | null = null;
  const activeSbs: SourceBufferWithQueue[] = [];
  let readyFired = false;
  let pendingSeekSeconds: number | null = null;
  let nextOffset = 0;
  let knownDurationSeconds = 0;
  let eofFlushed = false;
  let switchedStreamToRange = transportMode === 'range';
  let streamReaderCancel: (() => void) | null = null;

  const cleanup = () => {
    stopped = true;
    masterCtrl.abort();
    if (streamReaderCancel) {
      streamReaderCancel();
      streamReaderCancel = null;
    }
    if (chunkCtrl) {
      try {
        chunkCtrl.abort();
      } catch {
        // Ignore
      }
    }
    if (seekWakeup) {
      seekWakeup();
      seekWakeup = null;
    }
    purgeMediaSourceBuffers(msInstance, activeSbs);
    clearMp4BoxInternalCache(mp4boxfile);
    if (mp4boxfile) {
      mp4boxfile.onReady = undefined;
      mp4boxfile.onSegment = undefined;
      mp4boxfile = null;
    }
    msInstance = null;
    if (objectUrl) {
      const urlToRevoke = objectUrl;
      objectUrl = null;
      setTimeout(() => URL.revokeObjectURL(urlToRevoke), 50);
    }
  };

  const onUserSeek = (targetSeconds: number) => {
    if (stopped) return;
    if (!readyFired || !mp4boxfile) {
      pendingSeekSeconds = targetSeconds;
      return;
    }
    const videoEl = getVideoElement();
    const bufAhead = getBufferedAheadSeconds(videoEl, targetSeconds);

    // Even if targetSeconds is inside a currently buffered range, if that range has < 60s ahead,
    // realign nextOffset to the END of that buffered range so playback never hits an unbuffered gap!
    if (bufAhead > 2.0) {
      if (bufAhead < 60 && switchedStreamToRange) {
        try {
          clearMp4BoxInternalCache(mp4boxfile);
          const endSeek = mp4boxfile.seek(targetSeconds + bufAhead - 0.5, true);
          if (endSeek && typeof endSeek.offset === 'number' && endSeek.offset >= 0) {
            nextOffset = endSeek.offset;
            if (seekWakeup) seekWakeup();
          }
        } catch {
          // Ignore
        }
      }
      return;
    }

    try {
      // Clear stale unappended segments and MP4Box leftover buffers before seeking so MP4Box returns the exact keyframe offset
      activeSbs.forEach((sb) => {
        sb.queue.length = 0;
      });
      clearMp4BoxInternalCache(mp4boxfile);
      const seekInfo = mp4boxfile.seek(targetSeconds, true);
      if (seekInfo && typeof seekInfo.offset === 'number' && seekInfo.offset >= 0) {
        eofFlushed = false;
        nextOffset = seekInfo.offset;
        switchedStreamToRange = true;
        if (streamReaderCancel) {
          streamReaderCancel();
          streamReaderCancel = null;
        }
        if (chunkCtrl) {
          try {
            chunkCtrl.abort();
          } catch {
            // Ignore
          }
        }
        if (seekWakeup) {
          seekWakeup();
        }
      }
    } catch {
      // Ignore seek errors
    }
  };

  void (async () => {
    try {
      const serverTitle = transportMode === 'range' ? 'سيرفر 2' : 'سيرفر 3';
      onProgress({
        active: true,
        percent: 0,
        loadedBytes: 0,
        totalBytes: 0,
        speedMbps: 0,
        isWaitingForFullDownload: false,
        statusText: `${serverTitle} — 0%`,
      });

      const [MP4Box, info] = await Promise.all([
        ensureMp4BoxLoaded(),
        probeMediaStreamInfo(rawUrl, masterCtrl.signal),
      ]);
      if (stopped) return;

      if (typeof window === 'undefined' || typeof window.MediaSource === 'undefined') {
        onError();
        return;
      }

      const ms = new window.MediaSource();
      msInstance = ms;
      mp4boxfile = MP4Box.createFile();
      const t0 = performance.now();
      let fetchedBytes = 0;
      const CHUNK_SIZE = 2 * 1024 * 1024;

      const syncMseDurationAndEof = () => {
        if (stopped || !ms || activeSbs.length === 0) return;
        const allIdle = activeSbs.every((s) => !s.updating && s.queue.length === 0);
        if (!allIdle) return;
        if (
          knownDurationSeconds > 0 &&
          ms.readyState === 'open' &&
          (!Number.isFinite(ms.duration) || Math.abs(ms.duration - knownDurationSeconds) > 0.5)
        ) {
          try {
            ms.duration = knownDurationSeconds;
          } catch {
            // Ignore duration sync errors
          }
        }
        if (eofFlushed && ms.readyState === 'open') {
          try {
            ms.endOfStream();
          } catch {
            // Ignore endOfStream errors
          }
        }
      };

      const drainSb = (sb: SourceBufferWithQueue) => {
        if (stopped || sb.updating) return;
        if (sb.queue.length === 0) {
          syncMseDurationAndEof();
          return;
        }
        const nextBuf = sb.queue.shift();
        if (!nextBuf) return;
        try {
          sb.appendBuffer(nextBuf);
        } catch (err) {
          const videoEl = getVideoElement();
          const cur = videoEl?.currentTime || 0;
          if ((err as { name?: string })?.name === 'QuotaExceededError' && cur > 10) {
            try {
              sb.queue.unshift(nextBuf);
              sb.remove(0, Math.max(0, cur - 8));
            } catch {
              // Ignore buffer eviction errors
            }
          }
        }
      };

      const enqueueSb = (sb: SourceBufferWithQueue, buf: ArrayBuffer) => {
        sb.queue.push(buf);
        drainSb(sb);
      };

      mp4boxfile.onReady = (readyInfo) => {
        readyFired = true;
        try {
          if (readyInfo.duration && readyInfo.timescale) {
            const durSec = readyInfo.duration / readyInfo.timescale;
            if (Number.isFinite(durSec) && durSec > 0) {
              knownDurationSeconds = durSec;
              callbacks.onDurationResolved?.(durSec);
              ms.duration = durSec;
            }
          }
        } catch {
          // Ignore duration assignment errors
        }
        readyInfo.tracks.forEach((t) => {
          const mime = `${t.type === 'audio' ? 'audio/mp4' : 'video/mp4'}; codecs="${t.codec}"`;
          if (window.MediaSource.isTypeSupported(mime)) {
            const sb = ms.addSourceBuffer(mime) as SourceBufferWithQueue;
            sb.queue = [];
            activeSbs.push(sb);
            sb.addEventListener('updateend', () => {
              drainSb(sb);
            });
            mp4boxfile!.setSegmentOptions(t.id, sb, { nbSamples: 100 });
          }
        });
        const initSegs = mp4boxfile!.initializeSegmentation();
        initSegs.forEach((seg) => enqueueSb(seg.user, seg.buffer));
        mp4boxfile!.start();
        if (pendingSeekSeconds !== null && pendingSeekSeconds > 1.5) {
          const target = pendingSeekSeconds;
          pendingSeekSeconds = null;
          setTimeout(() => onUserSeek(target), 0);
        }
      };

      mp4boxfile.onSegment = (id, userSb, buffer, sampleNumber) => {
        enqueueSb(userSb, buffer);
        try {
          mp4boxfile?.releaseUsedSamples?.(id, sampleNumber);
        } catch {
          // Ignore
        }
      };

      ms.addEventListener(
        'sourceopen',
        async () => {
          if (stopped || !mp4boxfile) return;
          let totalSize = info.size;

          if (transportMode === 'stream' && !switchedStreamToRange) {
            try {
              const streamCutCtrl = new AbortController();
              const onMasterAbort = () => streamCutCtrl.abort();
              masterCtrl.signal.addEventListener('abort', onMasterAbort, { once: true });
              streamReaderCancel = () => {
                try {
                  streamCutCtrl.abort();
                } catch {
                  // Ignore
                }
              };
              const streamUrl = appendQueryParam(rawUrl, 'mode', 'disguised_full');
              const res = await fetch(streamUrl, {
                method: 'GET',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { 'X-MetroLMS-Stream': '1' },
                signal: streamCutCtrl.signal,
              });
              if (!res.ok || !res.body) {
                onError();
                return;
              }
              totalSize = Number(res.headers.get('Content-Length') || info.size || 0);
              const reader = res.body.getReader();
              streamReaderCancel = () => {
                try {
                  streamCutCtrl.abort();
                  void reader.cancel();
                } catch {
                  // Ignore
                }
              };
              let streamOffset = 0;

              while (!stopped && !switchedStreamToRange) {
                const { done, value } = await reader.read();
                if (done || switchedStreamToRange) break;
                if (!value || value.byteLength === 0) continue;

                const ab = value.buffer.slice(
                  value.byteOffset,
                  value.byteOffset + value.byteLength
                ) as Mp4BoxBuffer;
                ab.fileStart = streamOffset;
                streamOffset += ab.byteLength;
                nextOffset = streamOffset;
                fetchedBytes += ab.byteLength;
                mp4boxfile.appendBuffer(ab);

                const elapsedSec = Math.max(0.05, (performance.now() - t0) / 1000);
                const speedMbps = fetchedBytes / 1048576 / elapsedSec;
                const percent =
                  totalSize > 0 ? Math.min(100, Math.round((fetchedBytes / totalSize) * 100)) : 50;

                onProgress({
                  active: percent < 100,
                  percent,
                  loadedBytes: fetchedBytes,
                  totalBytes: totalSize,
                  speedMbps,
                  isWaitingForFullDownload: false,
                  statusText: `سيرفر 3 — ${percent}%`,
                });

                while (
                  !stopped &&
                  !switchedStreamToRange &&
                  readyFired &&
                  getBufferedAheadSeconds(getVideoElement(), getVideoElement()?.currentTime || 0) > 90
                ) {
                  await new Promise<void>((resolve) => {
                    const tm = setTimeout(resolve, 250);
                    seekWakeup = () => {
                      clearTimeout(tm);
                      resolve();
                    };
                  });
                  seekWakeup = null;
                }
              }
              streamReaderCancel = null;
              if (!stopped && !switchedStreamToRange) {
                eofFlushed = true;
                mp4boxfile.flush();
                syncMseDurationAndEof();
                onProgress({ ...INITIAL_DOWNLOAD_PROGRESS, active: false });
                return;
              }
            } catch {
              streamReaderCancel = null;
              if (!stopped && !switchedStreamToRange) {
                onError();
                return;
              }
            }
          }

          // Range loop (used by Server 2 always, and by Server 3 after any unbuffered user seek)
          if (totalSize <= 0) {
            onError();
            return;
          }

          while (!stopped) {
            const videoEl = getVideoElement();
            const curTime = videoEl?.currentTime || 0;
            const bufAhead = getBufferedAheadSeconds(videoEl, curTime);

            if ((readyFired && bufAhead > 90) || nextOffset >= totalSize) {
              if (nextOffset >= totalSize) {
                if (!eofFlushed) {
                  eofFlushed = true;
                  try {
                    mp4boxfile.flush();
                  } catch {
                    // Ignore flush errors
                  }
                  syncMseDurationAndEof();
                }
                onProgress({ ...INITIAL_DOWNLOAD_PROGRESS, active: false });
              }
              await new Promise<void>((resolve) => {
                const tm = setTimeout(resolve, 300);
                seekWakeup = () => {
                  clearTimeout(tm);
                  resolve();
                };
              });
              seekWakeup = null;
              if (stopped) return;
              // If playback reached an unbuffered gap while nextOffset was at EOF, realign to curTime
              const latestEl = getVideoElement();
              const latestCur = latestEl?.currentTime || 0;
              const latestAhead = getBufferedAheadSeconds(latestEl, latestCur);
              if (readyFired && latestAhead < 1.5 && mp4boxfile && latestEl && !latestEl.ended) {
                try {
                  const sk = mp4boxfile.seek(latestCur, true);
                  if (sk && typeof sk.offset === 'number' && sk.offset < totalSize) {
                    eofFlushed = false;
                    nextOffset = sk.offset;
                  }
                } catch {
                  // Ignore
                }
              }
              continue;
            }

            const start = nextOffset;
            const step =
              start === 0 && info.moovEnd > 0
                ? Math.min(totalSize, Math.max(CHUNK_SIZE, info.moovEnd + 2 * 1024 * 1024))
                : CHUNK_SIZE;
            const end = Math.min(totalSize - 1, start + step - 1);

            chunkCtrl = new AbortController();
            try {
              const rangeUrl = appendQueryParam(rawUrl, 'mode', 'disguised_range');
              const res = await fetch(rangeUrl, {
                method: 'GET',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: {
                  Range: `bytes=${start}-${end}`,
                  'X-MetroLMS-Stream': '1',
                },
                signal: chunkCtrl.signal,
              });
              if (!res.ok && res.status !== 206) {
                onError();
                return;
              }
              const ab = (await res.arrayBuffer()) as Mp4BoxBuffer;
              if (stopped) return;
              ab.fileStart = start;
              fetchedBytes += ab.byteLength;
              const next = mp4boxfile.appendBuffer(ab);
              mp4boxfile.stream?.cleanBuffers?.();
              if (typeof next === 'number' && next >= 0) {
                nextOffset = next;
              } else {
                nextOffset = end + 1;
              }

              const elapsedSec = Math.max(0.05, (performance.now() - t0) / 1000);
              const speedMbps = fetchedBytes / 1048576 / elapsedSec;
              const percent = Math.min(100, Math.round(((end + 1) / totalSize) * 100));

              onProgress({
                active: percent < 100,
                percent,
                loadedBytes: Math.min(totalSize, end + 1),
                totalBytes: totalSize,
                speedMbps,
                isWaitingForFullDownload: false,
                statusText: `سيرفر 2 — ${percent}%`,
              });
            } catch (err) {
              if (stopped) return;
              if ((err as { name?: string })?.name === 'AbortError') {
                continue; // User seek interrupted current chunk
              }
              onError();
              return;
            }
          }

          if (!stopped) {
            try {
              mp4boxfile.flush();
            } catch {
              // Ignore
            }
            onProgress({ ...INITIAL_DOWNLOAD_PROGRESS, active: false });
          }
        },
        { once: true }
      );

      objectUrl = URL.createObjectURL(ms);
      onAttachBlobUrl(objectUrl, { preserveTime: true, isFinal: false });
    } catch {
      if (!stopped) onError();
    }
  })();

  return { cleanup, onUserSeek };
}

/**
 * Server 4 (`4 MB Chunked Fetch + MSE`) & Server 5 (`XOR-0x5A Scrambled + 2x Parallel Fetch + MSE`)
 *
 * Uses MSE + MP4Box.js (`SourceBuffer.appendBuffer`) with full forward AND backward random seeking
 * (`onUserSeek`) so `video.src` is attached ONLY ONCE, never stutters during download, and jumps
 * immediately to any seeked timestamp without disconnecting.
 */
export function startRollingChunkedEngine(
  options: { useXor: boolean; parallelWorkers: number },
  callbacks: MultiServerEngineCallbacks
): ActiveServerEngineHandle {
  const { useXor, parallelWorkers } = options;
  const { rawUrl, getVideoElement, onAttachBlobUrl, onProgress, onError } = callbacks;
  const masterCtrl = new AbortController();
  let stopped = false;
  let currentBlobUrl: string | null = null;
  let mp4boxfile: Mp4BoxFileInstance | null = null;
  let msInstance: MediaSource | null = null;
  const activeSbs: SourceBufferWithQueue[] = [];
  let readyFired = false;
  let pendingSeekSeconds: number | null = null;
  let nextOffset = 0;
  let totalSize = 0;
  let knownDurationSeconds = 0;
  let eofFlushed = false;
  let activeChunkCtrls: AbortController[] = [];
  let seekWakeup: (() => void) | null = null;
  let seekEpoch = 0;

  const abortInFlightChunks = () => {
    const ctrls = activeChunkCtrls;
    activeChunkCtrls = [];
    ctrls.forEach((c) => {
      try {
        c.abort();
      } catch {
        // Ignore
      }
    });
  };

  const cleanup = () => {
    stopped = true;
    masterCtrl.abort();
    abortInFlightChunks();
    if (seekWakeup) {
      seekWakeup();
      seekWakeup = null;
    }
    purgeMediaSourceBuffers(msInstance, activeSbs);
    clearMp4BoxInternalCache(mp4boxfile);
    if (mp4boxfile) {
      mp4boxfile.onReady = undefined;
      mp4boxfile.onSegment = undefined;
      mp4boxfile = null;
    }
    msInstance = null;
    if (currentBlobUrl) {
      const urlToRevoke = currentBlobUrl;
      currentBlobUrl = null;
      setTimeout(() => URL.revokeObjectURL(urlToRevoke), 50);
    }
  };

  const onUserSeek = (targetSeconds: number) => {
    if (stopped) return;
    if (!readyFired || !mp4boxfile) {
      pendingSeekSeconds = targetSeconds;
      return;
    }
    const videoEl = getVideoElement();
    const bufAhead = getBufferedAheadSeconds(videoEl, targetSeconds);

    // If user seeked backward/forward into an already-buffered segment that ends before EOF,
    // align nextOffset to the end of that buffered segment so playback continues seamlessly.
    if (bufAhead > 2.0) {
      if (bufAhead < 60) {
        try {
          clearMp4BoxInternalCache(mp4boxfile);
          const endSeek = mp4boxfile.seek(targetSeconds + bufAhead - 0.5, true);
          if (endSeek && typeof endSeek.offset === 'number' && endSeek.offset >= 0) {
            seekEpoch += 1;
            eofFlushed = false;
            nextOffset = endSeek.offset;
            abortInFlightChunks();
            if (seekWakeup) seekWakeup();
          }
        } catch {
          // Ignore
        }
      }
      return;
    }

    try {
      activeSbs.forEach((sb) => {
        sb.queue.length = 0;
      });
      clearMp4BoxInternalCache(mp4boxfile);
      const seekInfo = mp4boxfile.seek(targetSeconds, true);
      if (seekInfo && typeof seekInfo.offset === 'number' && seekInfo.offset >= 0) {
        seekEpoch += 1;
        eofFlushed = false;
        nextOffset = seekInfo.offset;
        abortInFlightChunks();
        if (seekWakeup) seekWakeup();
      }
    } catch {
      // Ignore
    }
  };

  void (async () => {
    try {
      const serverLabel = useXor ? 'سيرفر 5' : 'سيرفر 4';
      onProgress({
        active: true,
        percent: 0,
        loadedBytes: 0,
        totalBytes: 0,
        speedMbps: 0,
        isWaitingForFullDownload: false,
        statusText: `${serverLabel} — 0%`,
      });

      const [MP4Box, info] = await Promise.all([
        ensureMp4BoxLoaded(),
        probeMediaStreamInfo(rawUrl, masterCtrl.signal),
      ]);
      if (stopped) return;

      totalSize = info.size;
      if (totalSize <= 0 || typeof window === 'undefined' || typeof window.MediaSource === 'undefined') {
        onError();
        return;
      }

      const ms = new window.MediaSource();
      msInstance = ms;
      mp4boxfile = MP4Box.createFile();
      const t0 = performance.now();
      let completedBytes = 0;
      const modeParam = useXor ? 'xor_range' : 'disguised_range';
      const targetUrl = appendQueryParam(rawUrl, 'mode', modeParam);

      const syncMseDurationAndEof = () => {
        if (stopped || !ms || activeSbs.length === 0) return;
        const allIdle = activeSbs.every((s) => !s.updating && s.queue.length === 0);
        if (!allIdle) return;
        if (
          knownDurationSeconds > 0 &&
          ms.readyState === 'open' &&
          (!Number.isFinite(ms.duration) || Math.abs(ms.duration - knownDurationSeconds) > 0.5)
        ) {
          try {
            ms.duration = knownDurationSeconds;
          } catch {
            // Ignore duration sync errors
          }
        }
        if (eofFlushed && ms.readyState === 'open') {
          try {
            ms.endOfStream();
          } catch {
            // Ignore endOfStream errors
          }
        }
      };

      const drainSb = (sb: SourceBufferWithQueue) => {
        if (stopped || sb.updating) return;
        if (sb.queue.length === 0) {
          syncMseDurationAndEof();
          return;
        }
        const nextBuf = sb.queue.shift();
        if (!nextBuf) return;
        try {
          sb.appendBuffer(nextBuf);
        } catch (err) {
          if ((err as { name?: string })?.name === 'QuotaExceededError') {
            const videoEl = getVideoElement();
            const cur = videoEl?.currentTime || 0;
            if (cur > 10) {
              try {
                sb.queue.unshift(nextBuf);
                sb.remove(0, Math.max(0, cur - 8));
              } catch {
                // Ignore
              }
            }
          }
        }
      };

      const enqueueSb = (sb: SourceBufferWithQueue, buf: ArrayBuffer) => {
        sb.queue.push(buf);
        drainSb(sb);
      };

      mp4boxfile.onReady = (readyInfo) => {
        readyFired = true;
        try {
          if (readyInfo.duration && readyInfo.timescale) {
            const durSec = readyInfo.duration / readyInfo.timescale;
            if (Number.isFinite(durSec) && durSec > 0) {
              knownDurationSeconds = durSec;
              callbacks.onDurationResolved?.(durSec);
              ms.duration = durSec;
            }
          }
        } catch {
          // Ignore
        }
        readyInfo.tracks.forEach((t) => {
          const mime = `${t.type === 'audio' ? 'audio/mp4' : 'video/mp4'}; codecs="${t.codec}"`;
          if (window.MediaSource.isTypeSupported(mime)) {
            const sb = ms.addSourceBuffer(mime) as SourceBufferWithQueue;
            sb.queue = [];
            activeSbs.push(sb);
            sb.addEventListener('updateend', () => drainSb(sb));
            mp4boxfile!.setSegmentOptions(t.id, sb, { nbSamples: 100 });
          }
        });
        const initSegs = mp4boxfile!.initializeSegmentation();
        initSegs.forEach((seg) => enqueueSb(seg.user, seg.buffer));
        mp4boxfile!.start();
        if (pendingSeekSeconds !== null && pendingSeekSeconds > 1.5) {
          const target = pendingSeekSeconds;
          pendingSeekSeconds = null;
          setTimeout(() => onUserSeek(target), 0);
        }
      };

      mp4boxfile.onSegment = (id, userSb, buffer, sampleNumber) => {
        enqueueSb(userSb, buffer);
        try {
          mp4boxfile?.releaseUsedSamples?.(id, sampleNumber);
        } catch {
          // Ignore
        }
      };

      const fetchChunkRange = async (
        start: number,
        end: number,
        epoch: number
      ): Promise<ArrayBuffer | null> => {
        const cCtrl = new AbortController();
        activeChunkCtrls.push(cCtrl);
        try {
          const res = await fetch(targetUrl, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
              Range: `bytes=${start}-${end}`,
              'X-MetroLMS-Stream': '1',
            },
            signal: cCtrl.signal,
          });
          if (!res.ok && res.status !== 206) {
            throw new Error(`HTTP_${res.status}`);
          }
          const ab = await res.arrayBuffer();
          if (stopped || epoch !== seekEpoch) return null;
          return useXor ? unmaskXorBytes(ab) : ab;
        } finally {
          activeChunkCtrls = activeChunkCtrls.filter((c) => c !== cCtrl);
        }
      };

      ms.addEventListener(
        'sourceopen',
        async () => {
          const firstStep = Math.min(
            totalSize,
            Math.max(3 * 1024 * 1024, (info.moovEnd || 0) + 2 * 1024 * 1024)
          );
          const chunkStep = 3 * 1024 * 1024;

          while (!stopped) {
            const videoEl = getVideoElement();
            const curTime = videoEl?.currentTime || 0;
            const bufAhead = getBufferedAheadSeconds(videoEl, curTime);

            // Pause prefetching when > 120s is buffered ahead or we reached EOF, waking immediately on seek
            if ((readyFired && bufAhead > 120) || nextOffset >= totalSize) {
              if (nextOffset >= totalSize) {
                if (!eofFlushed && mp4boxfile) {
                  eofFlushed = true;
                  try {
                    mp4boxfile.flush();
                  } catch {
                    // Ignore flush errors
                  }
                  syncMseDurationAndEof();
                }
                onProgress({ ...INITIAL_DOWNLOAD_PROGRESS, active: false });
              }
              await new Promise<void>((resolve) => {
                const tm = setTimeout(resolve, 300);
                seekWakeup = () => {
                  clearTimeout(tm);
                  resolve();
                };
              });
              seekWakeup = null;
              if (stopped) return;
              const latestEl = getVideoElement();
              const latestCur = latestEl?.currentTime || 0;
              const latestAhead = getBufferedAheadSeconds(latestEl, latestCur);
              if (readyFired && latestAhead < 1.5 && mp4boxfile && latestEl && !latestEl.ended) {
                try {
                  const sk = mp4boxfile.seek(latestCur, true);
                  if (sk && typeof sk.offset === 'number' && sk.offset < totalSize) {
                    eofFlushed = false;
                    nextOffset = sk.offset;
                  }
                } catch {
                  // Ignore
                }
              }
              continue;
            }

            const myEpoch = seekEpoch;
            const start1 = nextOffset;
            const step1 = start1 === 0 ? firstStep : chunkStep;
            const end1 = Math.min(totalSize - 1, start1 + step1 - 1);

            try {
              if (parallelWorkers >= 2 && start1 > 0 && end1 + 1 < totalSize) {
                // Parallel 2-chunk burst for Server 5 (XOR Parallel)
                const start2 = end1 + 1;
                const end2 = Math.min(totalSize - 1, start2 + chunkStep - 1);
                const [buf1, buf2] = await Promise.all([
                  fetchChunkRange(start1, end1, myEpoch),
                  fetchChunkRange(start2, end2, myEpoch),
                ]);
                if (stopped || myEpoch !== seekEpoch || !buf1) continue;

                const ab1 = buf1 as Mp4BoxBuffer;
                ab1.fileStart = start1;
                completedBytes += ab1.byteLength;
                const next1 = mp4boxfile!.appendBuffer(ab1);
                mp4boxfile!.stream?.cleanBuffers?.();

                if (buf2 && myEpoch === seekEpoch) {
                  const ab2 = buf2 as Mp4BoxBuffer;
                  ab2.fileStart = start2;
                  completedBytes += ab2.byteLength;
                  const next2 = mp4boxfile!.appendBuffer(ab2);
                  mp4boxfile!.stream?.cleanBuffers?.();
                  nextOffset = typeof next2 === 'number' && next2 >= 0 ? next2 : end2 + 1;
                } else {
                  nextOffset = typeof next1 === 'number' && next1 >= 0 ? next1 : end1 + 1;
                }
              } else {
                // Single chunk fetch (initial moov chunk or Server 4 sequential)
                const buf1 = await fetchChunkRange(start1, end1, myEpoch);
                if (stopped || myEpoch !== seekEpoch || !buf1) continue;
                const ab1 = buf1 as Mp4BoxBuffer;
                ab1.fileStart = start1;
                completedBytes += ab1.byteLength;
                const next1 = mp4boxfile!.appendBuffer(ab1);
                mp4boxfile!.stream?.cleanBuffers?.();
                nextOffset = typeof next1 === 'number' && next1 >= 0 ? next1 : end1 + 1;
              }

              const elapsedSec = Math.max(0.05, (performance.now() - t0) / 1000);
              const speedMbps = completedBytes / 1048576 / elapsedSec;
              const progressBytes = Math.min(totalSize, Math.max(completedBytes, nextOffset));
              const percent = Math.min(100, Math.round((progressBytes / totalSize) * 100));

              onProgress({
                active: percent < 100,
                percent,
                loadedBytes: progressBytes,
                totalBytes: totalSize,
                speedMbps,
                isWaitingForFullDownload: false,
                statusText: `${serverLabel} — ${percent}%`,
              });
            } catch (err) {
              if (stopped) return;
              if ((err as { name?: string })?.name === 'AbortError' || myEpoch !== seekEpoch) {
                continue;
              }
              onError();
              return;
            }
          }
        },
        { once: true }
      );

      currentBlobUrl = URL.createObjectURL(ms);
      onAttachBlobUrl(currentBlobUrl, { preserveTime: true, isFinal: false });
    } catch {
      if (!stopped) onError();
    }
  })();

  return { cleanup, onUserSeek };
}

/**
 * Server 6 (Red Emergency Full-Download Mode with Visual Progress Bar):
 * Downloads 100% of the video stream with real-time % / MB / MB/s progress before starting playback.
 */
export function startFullDownloadEngine(
  callbacks: MultiServerEngineCallbacks
): ActiveServerEngineHandle {
  const { rawUrl, onAttachBlobUrl, onProgress, onError } = callbacks;
  const ctrl = new AbortController();
  let stopped = false;
  let blobUrl: string | null = null;

  const cleanup = () => {
    stopped = true;
    ctrl.abort();
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
  };

  void (async () => {
    try {
      onProgress({
        active: true,
        percent: 0,
        loadedBytes: 0,
        totalBytes: 0,
        speedMbps: 0,
        isWaitingForFullDownload: true,
        statusText: 'سيرفر 6 — 0%',
      });

      const targetUrl = appendQueryParam(rawUrl, 'mode', 'disguised_full');
      const res = await fetch(targetUrl, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'X-MetroLMS-Stream': '1' },
        signal: ctrl.signal,
      });

      if (!res.ok || res.status === 204) {
        onError();
        return;
      }

      const totalBytes = Number(res.headers.get('Content-Length') || 0);
      const t0 = performance.now();
      const chunks: BlobPart[] = [];
      let loadedBytes = 0;

      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          chunks.push(new Uint8Array(value));
          loadedBytes += value.byteLength;

          const elapsedSec = Math.max(0.05, (performance.now() - t0) / 1000);
          const speedMbps = loadedBytes / 1048576 / elapsedSec;
          const percent =
            totalBytes > 0
              ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100))
              : Math.min(95, Math.round(loadedBytes / 1048576));

          onProgress({
            active: true,
            percent,
            loadedBytes,
            totalBytes,
            speedMbps,
            isWaitingForFullDownload: true,
            statusText: `سيرفر 6 — ${percent}%`,
          });
        }
      } else {
        const ab = await res.arrayBuffer();
        chunks.push(ab);
        loadedBytes = ab.byteLength;
      }

      if (stopped) return;
      if (loadedBytes === 0) {
        onError();
        return;
      }

      blobUrl = URL.createObjectURL(new Blob(chunks, { type: 'video/mp4' }));
      onProgress({
        active: false,
        percent: 100,
        loadedBytes,
        totalBytes: totalBytes || loadedBytes,
        speedMbps: 0,
        isWaitingForFullDownload: false,
        statusText: 'اكتمل التحميل بنجاح!',
      });
      onAttachBlobUrl(blobUrl, { preserveTime: true, isFinal: true });
    } catch {
      if (!stopped) onError();
    }
  })();

  return { cleanup };
}
