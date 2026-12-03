export type OverlayDraft = {
  type: 'notice' | 'qr';
  title: string;
  body: string;
  position: 'lower' | 'upper' | 'center' | 'right';
  seconds: number;
  value?: string;
};

export type OnAirOverlay = Pick<OverlayDraft, 'type' | 'title' | 'body' | 'position'> & {
  id: string;
  expiresAt: number | null;
  png?: string;
};
