type CopyOverlayBase = {
  title: string;
  body: string;
  position: 'lower' | 'upper' | 'center' | 'right';
  seconds: number;
};
export type CopyOverlayDraft = (CopyOverlayBase & { type: 'notice' }) | (CopyOverlayBase & { type: 'qr'; value?: string });

export type TimerOverlayDraft = {
  type: 'timer'; title: string; body: string; position: 'lower' | 'upper' | 'center';
  seconds: number; timerMode: 'countdown' | 'stopwatch' | 'clock'; running: boolean; elapsedMs: number;
};
export type ScoreOverlayDraft = {
  type: 'score'; title: string; body: string; position: 'lower' | 'upper' | 'center'; seconds: number;
  teamA: string; teamB: string; scoreA: number; scoreB: number;
};
export type TestScreenOverlayDraft = { type: 'testscreen'; title: string; body: string; position: 'center'; seconds: number };
export type OverlayDraft = CopyOverlayDraft | TimerOverlayDraft | ScoreOverlayDraft | TestScreenOverlayDraft;

export type OnAirOverlay = Pick<OverlayDraft, 'type' | 'title' | 'body' | 'position'> & {
  id: string;
  expiresAt: number | null;
  png?: string;
} & Partial<Omit<TimerOverlayDraft, 'type' | 'title' | 'body' | 'position' | 'seconds'>>
  & Partial<Omit<ScoreOverlayDraft, 'type' | 'title' | 'body' | 'position' | 'seconds'>>
  & { seconds?: number; startedAt?: number | null };
