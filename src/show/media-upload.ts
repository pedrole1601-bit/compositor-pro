async function upload(file: File, kind: 'video' | 'image'): Promise<{ url: string }> {
  const body = new FormData();
  body.append('file', file);
  const headers = { 'x-auth-pin': new URLSearchParams(location.search).get('pin') ?? '1234' };
  const response = await fetch('/api/upload', { method: 'POST', body, headers });
  const result = await response.json();
  if (!response.ok || !result.tipo?.startsWith(kind + '/') || typeof result.url !== 'string') {
    throw new Error(result.error ?? (kind === 'video' ? 'O arquivo não é um vídeo compatível.' : 'O arquivo não é uma imagem compatível.'));
  }
  return { url: result.url };
}

export async function uploadVideo(file: File): Promise<{ url: string }> {
  if (!/\.(mp4|webm)$/i.test(file.name)) throw new Error('Escolha um vídeo MP4 ou WebM.');
  return upload(file, 'video');
}

export async function uploadImage(file: File): Promise<{ url: string }> {
  if (!/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error('Escolha uma imagem JPG, PNG ou WebP.');
  return upload(file, 'image');
}
