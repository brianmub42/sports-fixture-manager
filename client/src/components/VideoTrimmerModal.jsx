import React, { useState, useRef, useEffect } from 'react';
import { Scissors, Play, Pause, RotateCcw, Check, X, AlertTriangle, Film, Clock } from 'lucide-react';
import { uploadApi } from '../api.js';

/**
 * Format seconds into mm:ss or mm:ss.s
 */
function formatTime(seconds, includeDecimals = true) {
  if (isNaN(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (includeDecimals) {
    return `${mins}:${secs < 10 ? '0' : ''}${secs.toFixed(1)}`;
  }
  const intSecs = Math.floor(secs);
  return `${mins}:${intSecs < 10 ? '0' : ''}${intSecs}`;
}

export default function VideoTrimmerModal({
  isOpen,
  videoFile,
  videoUrl,
  maxDuration = 15,
  onTrimComplete,
  onClose
}) {
  const videoRef = useRef(null);
  const [videoSrc, setVideoSrc] = useState('');
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  // Trimming range in seconds
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(maxDuration);

  // State
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Load video source from File object or existing URL
  useEffect(() => {
    if (!isOpen) return;
    setErrorMessage('');
    setIsProcessing(false);

    if (videoFile) {
      const objectUrl = URL.createObjectURL(videoFile);
      setVideoSrc(objectUrl);
      return () => {
        URL.revokeObjectURL(objectUrl);
      };
    } else if (videoUrl) {
      setVideoSrc(videoUrl);
    }
  }, [isOpen, videoFile, videoUrl]);

  // Handle video metadata loaded
  const handleLoadedMetadata = () => {
    if (!videoRef.current) return;
    const dur = videoRef.current.duration;
    if (isNaN(dur) || dur <= 0) return;
    setDuration(dur);
    setStartTime(0);
    setEndTime(Math.min(dur, maxDuration));
    videoRef.current.currentTime = 0;
  };

  // Keep track of current playback time and loop selection during preview
  const handleTimeUpdate = () => {
    if (!videoRef.current) return;
    const time = videoRef.current.currentTime;
    setCurrentTime(time);

    // If playback exceeds endTime, loop back to startTime
    if (time >= endTime) {
      videoRef.current.currentTime = startTime;
      if (!isPlaying) {
        videoRef.current.pause();
      }
    }
  };

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (isPlaying) {
      videoRef.current.pause();
      setIsPlaying(false);
    } else {
      if (videoRef.current.currentTime < startTime || videoRef.current.currentTime >= endTime) {
        videoRef.current.currentTime = startTime;
      }
      videoRef.current.play();
      setIsPlaying(true);
    }
  };

  const handlePreviewSelection = () => {
    if (!videoRef.current) return;
    videoRef.current.currentTime = startTime;
    videoRef.current.play();
    setIsPlaying(true);
  };

  // Adjust Start Time slider
  const handleStartTimeChange = (val) => {
    const newStart = Math.max(0, Math.min(val, duration - 1));
    setStartTime(newStart);
    if (endTime - newStart > maxDuration) {
      setEndTime(Math.min(duration, newStart + maxDuration));
    } else if (endTime <= newStart) {
      setEndTime(Math.min(duration, newStart + 1));
    }
    if (videoRef.current) {
      videoRef.current.currentTime = newStart;
    }
  };

  // Adjust End Time slider
  const handleEndTimeChange = (val) => {
    const newEnd = Math.max(1, Math.min(val, duration));
    setEndTime(newEnd);
    if (newEnd - startTime > maxDuration) {
      setStartTime(Math.max(0, newEnd - maxDuration));
    } else if (newEnd <= startTime) {
      setStartTime(Math.max(0, newEnd - 1));
    }
    if (videoRef.current) {
      videoRef.current.currentTime = newEnd;
    }
  };

  // Client-side Canvas + MediaRecorder Fallback Trimmer
  const trimClientSide = async () => {
    return new Promise((resolve, reject) => {
      try {
        const video = videoRef.current;
        if (!video) throw new Error('Video element not available');

        // Check if captureStream is supported
        const stream = video.captureStream ? video.captureStream() : (video.mozCaptureStream ? video.mozCaptureStream() : null);
        if (!stream) {
          throw new Error('Browser captureStream not supported');
        }

        const mimeType = MediaRecorder.isTypeSupported('video/mp4')
          ? 'video/mp4'
          : MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
          ? 'video/webm;codecs=vp9'
          : 'video/webm';

        const recorder = new MediaRecorder(stream, { mimeType });
        const chunks = [];

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };

        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: mimeType });
          const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
          const trimmedFile = new File([blob], `trimmed_${Date.now()}.${ext}`, { type: mimeType });
          resolve(trimmedFile);
        };

        video.currentTime = startTime;
        video.muted = true; // prevent audio echo while background recording
        video.onseeked = () => {
          video.onseeked = null;
          recorder.start();
          video.play();

          const checkEndInterval = setInterval(() => {
            if (video.currentTime >= endTime || video.ended) {
              clearInterval(checkEndInterval);
              video.pause();
              video.muted = false;
              recorder.stop();
            }
          }, 50);
        };
      } catch (err) {
        reject(err);
      }
    });
  };

  // Perform Trimming (Server ffmpeg first with instant stream copy, client-side fallback)
  const handleApplyTrim = async () => {
    setIsProcessing(true);
    setErrorMessage('');
    try {
      let sourceUrl = videoUrl;

      // 1. If we have a local File object and no server URL yet, upload the file first
      if (!sourceUrl && videoFile) {
        setProcessingStatus('Uploading source video to server...');
        const uploadRes = await uploadApi.uploadFeedMedia(videoFile);
        sourceUrl = uploadRes.data?.mediaUrl;
      }

      if (sourceUrl) {
        // 2. Call server ffmpeg trimmer
        setProcessingStatus('Applying fast frame-accurate trim...');
        const trimRes = await uploadApi.trimVideo({
          videoUrl: sourceUrl,
          startTime,
          endTime
        });

        if (trimRes.data?.success && trimRes.data?.mediaUrl) {
          onTrimComplete({
            mediaUrl: trimRes.data.mediaUrl,
            duration: trimRes.data.duration || Math.round(endTime - startTime)
          });
          onClose();
          return;
        }
      }

      // 3. Fallback to client-side recorder if server trim failed or unavailable
      setProcessingStatus('Trimming in browser...');
      const trimmedFile = await trimClientSide();
      setProcessingStatus('Uploading trimmed clip...');
      const uploadRes = await uploadApi.uploadFeedMedia(trimmedFile);
      onTrimComplete({
        mediaUrl: uploadRes.data.mediaUrl,
        duration: Math.round(endTime - startTime),
        file: trimmedFile
      });
      onClose();
    } catch (err) {
      console.error('Trim error:', err);
      setErrorMessage(err.response?.data?.error || err.message || 'Failed to trim video');
    } finally {
      setIsProcessing(false);
      setProcessingStatus('');
    }
  };

  if (!isOpen) return null;

  const currentSelectionDuration = Math.max(0, endTime - startTime);
  const exceedsMax = currentSelectionDuration > maxDuration + 0.1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div className="relative w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col text-white">
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-400">
              <Scissors className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Trim FanZone Short Video</h3>
              <p className="text-xs text-slate-400">
                FanZone clips are limited to short moments (max {maxDuration}s).
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={isProcessing}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Video Player Display */}
        <div className="relative bg-black flex items-center justify-center aspect-video max-h-[340px] overflow-hidden group">
          <video
            ref={videoRef}
            src={videoSrc}
            playsInline
            onLoadedMetadata={handleLoadedMetadata}
            onTimeUpdate={handleTimeUpdate}
            onEnded={() => setIsPlaying(false)}
            onPause={() => setIsPlaying(false)}
            onPlay={() => setIsPlaying(true)}
            className="w-full h-full object-contain"
          />

          {/* Center Play/Pause Overlay */}
          <button
            type="button"
            onClick={togglePlay}
            disabled={isProcessing}
            className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-black/60 backdrop-blur-md text-white flex items-center justify-center hover:scale-110 active:scale-95 transition-all shadow-xl cursor-pointer"
          >
            {isPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6 ml-0.5" />}
          </button>

          {/* Timecode badge */}
          <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur-md text-[11px] font-mono text-slate-200 border border-white/10">
            {formatTime(currentTime)} / {formatTime(duration)}
          </div>

          {/* Selection indicator badge */}
          <div className={`absolute bottom-3 right-3 px-2.5 py-1 rounded-lg backdrop-blur-md text-[11px] font-bold border ${
            exceedsMax ? 'bg-red-500/30 border-red-500 text-red-200' : 'bg-blue-500/30 border-blue-400 text-blue-200'
          }`}>
            Selection: {formatTime(currentSelectionDuration)} (Max {maxDuration}s)
          </div>
        </div>

        {/* Trimming Controls & Timeline */}
        <div className="p-6 space-y-5 bg-slate-900">
          
          {/* Dual Handle Visual Timeline */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-blue-400" />
                Start: <strong className="text-white font-mono">{formatTime(startTime)}</strong>
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                Duration: {currentSelectionDuration.toFixed(1)}s
              </span>
              <span>
                End: <strong className="text-white font-mono">{formatTime(endTime)}</strong>
              </span>
            </div>

            {/* Slider Bars */}
            <div className="space-y-3 pt-1">
              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                  <span>Start Timestamp</span>
                  <span className="font-mono text-blue-400">{formatTime(startTime)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, duration - 1)}
                  step={0.1}
                  value={startTime}
                  onChange={(e) => handleStartTimeChange(parseFloat(e.target.value))}
                  disabled={isProcessing || duration === 0}
                  className="w-full accent-blue-500 h-2 bg-slate-800 rounded-lg cursor-pointer"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                  <span>End Timestamp</span>
                  <span className="font-mono text-indigo-400">{formatTime(endTime)}</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={Math.max(1, duration)}
                  step={0.1}
                  value={endTime}
                  onChange={(e) => handleEndTimeChange(parseFloat(e.target.value))}
                  disabled={isProcessing || duration === 0}
                  className="w-full accent-indigo-500 h-2 bg-slate-800 rounded-lg cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* Warning notice if original was long */}
          {duration > maxDuration && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
              <span>Original video is {duration.toFixed(1)}s. Selected segment is trimmed to {currentSelectionDuration.toFixed(1)}s.</span>
            </div>
          )}

          {errorMessage && (
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 text-xs">
              {errorMessage}
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={handlePreviewSelection}
              disabled={isProcessing}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-all cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-blue-400" />
              <span>Preview Clip ({currentSelectionDuration.toFixed(1)}s)</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isProcessing}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-semibold transition-all cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleApplyTrim}
                disabled={isProcessing || currentSelectionDuration <= 0 || exceedsMax}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs shadow-lg shadow-blue-600/30 transition-all cursor-pointer disabled:opacity-50"
              >
                {isProcessing ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>{processingStatus || 'Trimming Clip...'}</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Trim &amp; Attach Clip</span>
                  </>
                )}
              </button>
            </div>
          </div>

        </div>

      </div>
    </div>
  );
}
