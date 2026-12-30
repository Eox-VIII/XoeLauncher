// ============================================================
//  XoeLauncher — console/consoleStore.ts
//  Journal de la Console : sortie du jeu (stdout / stderr), traces du launcher
//  ([LAUNCHER]) et séparateurs lancement / fermeture. Vit pendant toute la
//  session, quelle que soit la page affichée (ou même fenêtre masquée).
// ============================================================
import { listen } from '@tauri-apps/api/event';

export type LogType = 'LAUNCHER' | 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
export const LOG_TYPES: LogType[] = ['LAUNCHER', 'INFO', 'WARN', 'ERROR', 'DEBUG'];

export interface LogEntry {
  id:    number;
  kind:  'line' | 'sep';
  type:  LogType;
  /** Gravité d'une trace [LAUNCHER] (colore le texte). */
  sev?:  'info' | 'warn' | 'error';
  sep?:  'start' | 'end';
  ts:    number;
  text:  string;
}

/** Nombre maximal d'entrées conservées (les plus anciennes sont éliminées). */
const MAX_ENTRIES = 20000;

let entries: LogEntry[] = [];
let nextId = 1;
/** Appelé avec les entrées ajoutées, ou `null` si la liste a été vidée / tronquée. */
type Listener = (added: LogEntry[] | null) => void;
const listeners = new Set<Listener>();

export function getEntries(): readonly LogEntry[] { return entries; }

export function subscribeConsole(cb: Listener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function push(list: LogEntry[]): void {
  if (list.length === 0) return;
  entries.push(...list);
  let trimmed = false;
  if (entries.length > MAX_ENTRIES) {
    entries = entries.slice(entries.length - MAX_ENTRIES);
    trimmed = true;
  }
  listeners.forEach(l => l(trimmed ? null : list));
}

export function clearConsole(): void {
  entries = [];
  lastLevel.clear();
  listeners.forEach(l => l(null));
}

// ─── Détection du niveau d'une ligne du jeu ──────────────────

const BRACKET_LEVEL = /[/[ ](TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL|SEVERE)]/;
const PLAIN_LEVEL   = /^\s*(DEBUG|INFO|WARN|WARNING|ERROR|SEVERE|FATAL)\b[:\s]/;
const CONTINUATION  = /^(\s+at\s|\s*\.\.\. \d+ (more|common frames omitted)|Caused by:|\s*Suppressed:|\t)/;

function mapLevel(raw: string): LogType {
  switch (raw) {
    case 'TRACE': case 'DEBUG': return 'DEBUG';
    case 'WARN': case 'WARNING': return 'WARN';
    case 'ERROR': case 'FATAL': case 'SEVERE': return 'ERROR';
    default: return 'INFO';
  }
}

/** Dernier niveau vu, par instance : les lignes de suite (traces de pile…) en héritent. */
const lastLevel = new Map<string, LogType>();

export function detectLevel(text: string, stream: 'stdout' | 'stderr', previous: LogType | undefined): LogType {
  const m = BRACKET_LEVEL.exec(text) ?? PLAIN_LEVEL.exec(text);
  if (m) return mapLevel(m[1]!);
  if (CONTINUATION.test(text) && previous) return previous;
  if (/^Exception in thread|^\S*(Exception|Error)\b.*:/.test(text)) return 'ERROR';
  if (stream === 'stderr') return /warn/i.test(text) ? 'WARN' : 'ERROR';
  return previous && text.trim() === '' ? previous : 'INFO';
}

// ─── Ajout d'entrées ─────────────────────────────────────────

export function addGameLines(instanceId: string, lines: { stream: 'stdout' | 'stderr'; text: string }[]): void {
  const ts = Date.now();
  const list: LogEntry[] = [];
  for (const l of lines) {
    const type = detectLevel(l.text, l.stream, lastLevel.get(instanceId));
    lastLevel.set(instanceId, type);
    list.push({ id: nextId++, kind: 'line', type, ts, text: l.text });
  }
  push(list);
}

/** Trace du launcher : [LAUNCHER] … */
export function addLauncherLog(message: string, sev: 'info' | 'warn' | 'error' = 'info'): void {
  push([{ id: nextId++, kind: 'line', type: 'LAUNCHER', sev, ts: Date.now(), text: message }]);
}

export function addSeparator(sep: 'start' | 'end', text: string): void {
  push([{ id: nextId++, kind: 'sep', type: 'LAUNCHER', sep, ts: Date.now(), text }]);
}

// ─── Export ──────────────────────────────────────────────────

function pad(n: number): string { return String(n).padStart(2, '0'); }
export function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Contenu du fichier .log exporté (toutes les entrées, quels que soient les filtres). */
export function toLogText(): string {
  return entries.map(e => {
    if (e.kind === 'sep') return `========== ${e.text} ==========`;
    if (e.type === 'LAUNCHER') {
      const tag = e.sev === 'error' ? 'LAUNCHER/ERROR' : e.sev === 'warn' ? 'LAUNCHER/WARN' : 'LAUNCHER';
      return `[${formatTime(e.ts)}] [${tag}] ${e.text}`;
    }
    return e.text;
  }).join('\n') + '\n';
}

// ─── Événements venant de Rust ───────────────────────────────

interface GameLogPayload { instance_id: string; lines: { stream: 'stdout' | 'stderr'; text: string }[]; }
interface LauncherLogPayload { instance_id: string; level: string; message: string; }

void listen<GameLogPayload>('game-log', ev => addGameLines(ev.payload.instance_id, ev.payload.lines));
void listen<LauncherLogPayload>('launcher-log', ev => {
  const sev = ev.payload.level === 'error' ? 'error' : ev.payload.level === 'warn' ? 'warn' : 'info';
  addLauncherLog(ev.payload.message, sev);
});
