import type { Look, ShowState } from '../shared/show.js';

export interface PairLink { address: string; remote: string; stages: Record<string, string>; qr: string }
export interface Message {
  state?: ShowState;
  links?: PairLink[];
  enabled?: boolean;
  saved?: boolean;
  screensSaved?: boolean;
  visualSaved?: { id: string; look: Look };
  libraryAdded?: { id: string; ids: string[]; count: number };
  libraryUndone?: boolean;
  libraryBlockSaved?: { id: string };
  libraryBlockDeleted?: { id: string };
  stageMessageSaved?: boolean;
  backdropSaved?: boolean;
  error?: string;
}

export function connect(role: string, onMessage: (message: Message) => void, onStatus: (online: boolean, invalid?: boolean) => void) {
  const pageToken = location.hash.slice(1);
  if (pageToken) {
    sessionStorage.setItem(`show-${role}`, pageToken);
    history.replaceState(null, '', location.pathname + location.search);
  }
  const key = pageToken || sessionStorage.getItem(`show-${role}`);
  let socket: WebSocket;
  let authenticated = false;
  function open() {
    authenticated = false;
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/show-live`);
    socket.onopen = () => socket.send(JSON.stringify({ role, key, profile: new URLSearchParams(location.search).get('retorno') }));
    socket.onmessage = ({ data }) => {
      const message: Message = JSON.parse(data);
      if (message.state && !authenticated) {
        authenticated = true;
        onStatus(true);
      }
      onMessage(message);
    };
    socket.onclose = ({ code }) => {
      const invalid = code === 1008;
      authenticated = false;
      onStatus(false, invalid);
      if (!invalid) setTimeout(open, 900);
    };
  }
  open();
  return (action: string, values: object = {}) => {
    if (!authenticated || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ action, ...values }));
    return true;
  };
}

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}
