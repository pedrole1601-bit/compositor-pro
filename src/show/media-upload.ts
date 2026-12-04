export async function uploadVideo(file: File): Promise<{ url: string }> {
  if (!/\.(mp4|webm)$/i.test(file.name)) throw new Error('Escolha um vídeo MP4 ou WebM.');
  const body = new FormData();
  body.append('file', file);
  const headers = { 'x-auth-pin': new URLSearchParams(location.search).get('pin') ?? '1234' };
  const response = await fetch('/api/upload', { method: 'POST', body, headers });
  const result = await response.json();
  if (!response.ok || !result.tipo?.startsWith('video/') || typeof result.url !== 'string') {
    throw new Error(result.error ?? 'O arquivo não é um vídeo compatível.');
  }
  return { url: result.url };
}
