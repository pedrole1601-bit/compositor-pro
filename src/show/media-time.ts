export function alignVideo(video: HTMLVideoElement, startedAt: number | null | undefined) {
  const length = video.duration;
  if (startedAt == null || !Number.isFinite(length) || length <= 0) return;
  const position = Math.max(0, (Date.now() - startedAt) * video.playbackRate / 1000);
  const time = video.loop ? position % length : Math.min(position, length);
  const difference = Math.abs(time - video.currentTime);
  if (Math.min(difference, video.loop ? length - difference : difference) > 0.28) video.currentTime = time;
}
