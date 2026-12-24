/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { stripWordColorMarkup } from './coloredText';

export type TtsVoiceName = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export const TTS_VOICES: Array<{ id: TtsVoiceName; label: string; description: string }> = [
  { id: 'Kore', label: 'Kore', description: 'Clear & warm' },
  { id: 'Zephyr', label: 'Zephyr', description: 'Bright & friendly' },
  { id: 'Puck', label: 'Puck', description: 'Upbeat & expressive' },
  { id: 'Charon', label: 'Charon', description: 'Calm & deep' },
  { id: 'Fenrir', label: 'Fenrir', description: 'Crisp & steady' },
];

const VOICE_STORAGE_KEY = 'omnimind_tts_voice';
const CLIENT_AUDIO_CACHE_MAX = 20;

export interface ActiveSpeechState {
  nodeId?: string;
  label?: string;
  text?: string;
  isSpeaking: boolean;
  isLoading?: boolean;
  source?: 'neural' | 'browser';
  voice?: TtsVoiceName;
  fallbackMessage?: string;
}

function loadSavedVoice(): TtsVoiceName {
  if (typeof window === 'undefined') return 'Kore';
  try {
    const saved = window.localStorage.getItem(VOICE_STORAGE_KEY) as TtsVoiceName | null;
    if (saved && TTS_VOICES.some(v => v.id === saved)) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return 'Kore';
}

function saveVoice(voice: TtsVoiceName): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VOICE_STORAGE_KEY, voice);
  } catch {
    // ignore storage errors
  }
}

/**
 * Normalizes node description and label text for natural, smooth speech synthesis.
 * Strips formatting markup, markdown punctuation, parses tag lines into natural speech,
 * and cleans up script calls.
 */
export function cleanTextForSpeech(label?: string, description?: string): string {
  const cleanDesc = stripWordColorMarkup(description || '').trim();

  if (!cleanDesc) {
    return label ? `${label}. No description provided.` : 'No description provided.';
  }

  const lines = cleanDesc.split(/\r?\n/);
  const speechParts: string[] = [];

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line) continue;

    // Strip markdown heading markers and bullet prefixes
    line = line.replace(/^#{1,6}\s+/, '').replace(/^[-*•]\s+/, '');

    // Convert @type name: value tags to natural phrases
    // e.g. "@number shares: asset('TSLA', 10, 'USD')" -> "shares: asset TSLA, 10, USD"
    const tagMatch = line.match(/^@(text|number|date)\s+([^:\r\n]+?)\s*:\s*(.+)$/i);
    if (tagMatch) {
      const fieldName = tagMatch[2].trim();
      let val = tagMatch[3].trim();

      val = val.replace(/([a-zA-Z0-9_-]+)\s*\((.*?)\)/g, (_m, fn, args) => {
        const cleanArgs = args.replace(/['"]/g, '').replace(/,/g, ', ');
        return `${fn} ${cleanArgs}`;
      });

      speechParts.push(`${fieldName}: ${val}`);
      continue;
    }

    // Strip simple markdown emphasis/code wrappers
    line = line
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/https?:\/\/\S+/g, 'link');

    // Clean up standalone script expressions if any
    line = line.replace(/([a-zA-Z0-9_-]+)\s*\((.*?)\)/g, (_m, fn, args) => {
      const cleanArgs = args.replace(/['"]/g, '').replace(/,/g, ', ');
      return `${fn} ${cleanArgs}`;
    });

    if (line.trim()) {
      speechParts.push(line.trim());
    }
  }

  const combinedDesc = speechParts.join('. ').replace(/\.{2,}/g, '.').replace(/\s+/g, ' ').trim();

  if (label && label.trim()) {
    const cleanLabel = label.trim();
    if (!combinedDesc.toLowerCase().startsWith(cleanLabel.toLowerCase())) {
      return `${cleanLabel}. ${combinedDesc}`;
    }
  }

  return combinedDesc;
}

/**
 * Splits text into natural sentence/clause chunks for browser SpeechSynthesis fallback.
 */
function splitIntoSentenceChunks(text: string): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const rawSentences = normalized.match(/[^.!?]+[.!?]+|[^.!?]+$/g);
  if (!rawSentences) return [normalized];

  const chunks: string[] = [];
  for (const raw of rawSentences) {
    const s = raw.trim();
    if (!s) continue;
    if (s.length > 180) {
      const subParts = s.split(/(?<=[,;:])\s+/);
      for (const sub of subParts) {
        const trimmed = sub.trim();
        if (trimmed) chunks.push(trimmed);
      }
    } else {
      chunks.push(s);
    }
  }

  return chunks.length > 0 ? chunks : [normalized];
}

function isBrowserSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

/**
 * Checks if audio reading is supported (true in browsers with HTML Audio or SpeechSynthesis).
 */
export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && (typeof Audio !== 'undefined' || isBrowserSpeechSynthesisSupported());
}

/**
 * Scores browser voices so fallback speech picks the most natural voice installed on the OS/browser.
 */
function scoreBrowserVoice(v: SpeechSynthesisVoice): number {
  const name = v.name.toLowerCase();
  const lang = v.lang.toLowerCase();
  let score = 0;

  if (lang === 'en-gb') score += 30;
  else if (lang === 'en-us') score += 26;
  else if (lang.startsWith('en')) score += 18;
  else return -100;

  // Strongly prefer modern neural/natural/enhanced voices
  if (name.includes('natural')) score += 60;
  if (name.includes('neural')) score += 55;
  if (name.includes('online')) score += 35;
  if (name.includes('enhanced')) score += 45;
  if (name.includes('premium')) score += 45;
  if (name.includes('google uk english female') || name.includes('google us english')) score += 42;
  else if (name.includes('google')) score += 32;
  if (name.includes('aria') || name.includes('sonia') || name.includes('libby') || name.includes('ryan') || name.includes('jenny') || name.includes('guy')) score += 28;
  if (name.includes('samantha') || name.includes('karen') || name.includes('daniel') || name.includes('moira') || name.includes('serena')) score += 24;

  // Penalize robotic legacy synthesizers
  if (name.includes('espeak') || name.includes('festival') || name.includes('compact') || name.includes('mbrola')) score -= 50;
  if (name.includes('david') || name.includes('zira') || name.includes('mark')) score -= 12;

  return score;
}

function base64ToWavBlobUrl(base64: string, mimeType: string): string {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

/**
 * Audio keep-alive via Web Audio API for browser SpeechSynthesis fallback only.
 */
class WebAudioKeepAlive {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private gain: GainNode | null = null;

  public start(): void {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      if (!this.ctx || this.ctx.state === 'closed') {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (!this.osc && this.ctx) {
        this.gain = this.ctx.createGain();
        this.gain.gain.value = 0.00005;
        this.osc = this.ctx.createOscillator();
        this.osc.frequency.value = 220;
        this.osc.connect(this.gain);
        this.gain.connect(this.ctx.destination);
        this.osc.start();
      }
    } catch {
      // ignore autoplay restrictions
    }
  }

  public stop(): void {
    try {
      if (this.osc) {
        this.osc.stop();
        this.osc.disconnect();
        this.osc = null;
      }
      if (this.gain) {
        this.gain.disconnect();
        this.gain = null;
      }
      if (this.ctx && this.ctx.state !== 'closed') {
        void this.ctx.close();
        this.ctx = null;
      }
    } catch {
      // ignore
    }
  }
}

declare global {
  interface Window {
    __aisSpeechUtterance?: SpeechSynthesisUtterance | null;
  }
}

class SpeechManager {
  private activeState: ActiveSpeechState = { isSpeaking: false, voice: loadSavedVoice() };
  private listeners: Array<(state: ActiveSpeechState) => void> = [];
  private currentVoice: TtsVoiceName = loadSavedVoice();
  private lastParams: { nodeId?: string; label?: string; text: string; rate?: number; pitch?: number } | null = null;

  // Neural audio playback state
  private activeAudio: HTMLAudioElement | null = null;
  private abortController: AbortController | null = null;
  private requestSeq = 0;
  private audioUrlCache = new Map<string, string>();

  // Browser SpeechSynthesis fallback state
  private chunks: string[] = [];
  private currentChunkIndex = 0;
  private retryCount = 0;
  private isExplicitlyStopped = true;
  private keepAliveAudio = new WebAudioKeepAlive();
  private heartbeatTimer: number | null = null;
  private currentRate = 0.96;
  private currentPitch = 1.0;
  private preferredVoice: SpeechSynthesisVoice | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => this.stop());

      window.addEventListener('blur', () => {
        if (!this.isExplicitlyStopped && this.activeState.isSpeaking && this.activeState.source === 'browser') {
          window.setTimeout(() => this.kickstartBrowserFallback(), 40);
        }
      });

      window.addEventListener('focus', () => {
        if (!this.isExplicitlyStopped && this.activeState.isSpeaking && this.activeState.source === 'browser') {
          this.kickstartBrowserFallback();
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !this.isExplicitlyStopped && this.activeState.isSpeaking && this.activeState.source === 'browser') {
          this.kickstartBrowserFallback();
        }
      });
    }
  }

  public getVoice(): TtsVoiceName {
    return this.currentVoice;
  }

  public setVoice(voice: TtsVoiceName): void {
    if (!TTS_VOICES.some(v => v.id === voice)) return;
    this.currentVoice = voice;
    saveVoice(voice);
    if (this.activeState.isSpeaking && this.lastParams) {
      // Immediately replay the active popup with the newly chosen voice
      this.speak({ ...this.lastParams });
    } else {
      this.activeState = { ...this.activeState, voice };
      this.notify();
    }
  }

  public getState(): ActiveSpeechState {
    return this.activeState;
  }

  public subscribe(listener: (state: ActiveSpeechState) => void): () => void {
    this.listeners.push(listener);
    listener(this.activeState);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  private notify(): void {
    const state = { ...this.activeState };
    this.listeners.forEach(l => l(state));
  }

  public stop(): void {
    this.isExplicitlyStopped = true;
    this.requestSeq++;

    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }

    if (this.activeAudio) {
      const oldAudio = this.activeAudio;
      this.activeAudio = null;
      try {
        oldAudio.onended = null;
        oldAudio.onerror = null;
        oldAudio.pause();
        oldAudio.removeAttribute('src');
        oldAudio.load();
      } catch {
        // ignore
      }
    }

    this.chunks = [];
    this.currentChunkIndex = 0;
    this.retryCount = 0;
    this.stopHeartbeat();
    this.keepAliveAudio.stop();

    if (isBrowserSpeechSynthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined') {
      window.__aisSpeechUtterance = null;
    }

    if (this.activeState.isSpeaking || this.activeState.isLoading) {
      this.activeState = { isSpeaking: false, voice: this.currentVoice };
      this.notify();
    }
  }

  private cacheBlobUrl(key: string, url: string): void {
    if (this.audioUrlCache.has(key)) {
      this.audioUrlCache.delete(key);
    } else if (this.audioUrlCache.size >= CLIENT_AUDIO_CACHE_MAX) {
      const oldestKey = this.audioUrlCache.keys().next().value;
      if (oldestKey) {
        const oldestUrl = this.audioUrlCache.get(oldestKey);
        this.audioUrlCache.delete(oldestKey);
        if (oldestUrl) {
          try {
            URL.revokeObjectURL(oldestUrl);
          } catch {
            // ignore
          }
        }
      }
    }
    this.audioUrlCache.set(key, url);
  }

  public speak(params: {
    nodeId?: string;
    label?: string;
    text: string;
    rate?: number;
    pitch?: number;
  }): void {
    if (!isSpeechSupported()) return;

    this.stop();

    const cleanText = cleanTextForSpeech(params.label, params.text).trim();
    if (!cleanText) return;

    this.lastParams = { ...params };
    this.isExplicitlyStopped = false;
    this.currentRate = params.rate ?? 0.96;
    this.currentPitch = params.pitch ?? 1.0;

    const mySeq = ++this.requestSeq;
    const voice = this.currentVoice;
    const cacheKey = `${voice}::${cleanText}`;

    // Instant replay if already synthesized in this session
    const cachedUrl = this.audioUrlCache.get(cacheKey);
    if (cachedUrl && typeof Audio !== 'undefined') {
      this.activeState = {
        nodeId: params.nodeId,
        label: params.label || 'Node Description',
        text: cleanText,
        isSpeaking: true,
        isLoading: false,
        source: 'neural',
        voice,
      };
      this.notify();
      this.playNeuralAudioUrl(cachedUrl, mySeq, cleanText, params);
      return;
    }

    // Show loading state while natural speech audio is prepared
    this.activeState = {
      nodeId: params.nodeId,
      label: params.label || 'Node Description',
      text: cleanText,
      isSpeaking: true,
      isLoading: true,
      source: 'neural',
      voice,
    };
    this.notify();

    void this.fetchAndPlayNeuralTts(cleanText, voice, cacheKey, mySeq, params);
  }

  private async fetchAndPlayNeuralTts(
    cleanText: string,
    voice: TtsVoiceName,
    cacheKey: string,
    mySeq: number,
    params: { nodeId?: string; label?: string; text: string }
  ): Promise<void> {
    if (typeof Audio === 'undefined') {
      this.startBrowserFallback(cleanText, params, mySeq, 'Audio playback unavailable; using browser voice.');
      return;
    }

    const controller = new AbortController();
    this.abortController = controller;

    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText, voice }),
        signal: controller.signal,
      });

      if (this.isExplicitlyStopped || mySeq !== this.requestSeq) return;

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        throw new Error('Speech endpoint returned an unexpected response.');
      }

      const data = await resp.json();
      if (!resp.ok || !data?.audioBase64) {
        throw new Error(data?.error || `Speech request failed (HTTP ${resp.status})`);
      }

      if (this.isExplicitlyStopped || mySeq !== this.requestSeq) return;

      const blobUrl = base64ToWavBlobUrl(data.audioBase64, data.mimeType || 'audio/wav');
      this.cacheBlobUrl(cacheKey, blobUrl);

      this.activeState = {
        ...this.activeState,
        isLoading: false,
        source: 'neural',
        voice,
        fallbackMessage: undefined,
      };
      this.notify();

      this.playNeuralAudioUrl(blobUrl, mySeq, cleanText, params);
    } catch (err: any) {
      if (this.isExplicitlyStopped || mySeq !== this.requestSeq || err?.name === 'AbortError') {
        return;
      }
      const msg = err?.message || 'Natural voice unavailable';
      console.warn('[TextToSpeech] Falling back to browser voice:', msg);
      this.startBrowserFallback(cleanText, params, mySeq, msg);
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  private playNeuralAudioUrl(
    blobUrl: string,
    mySeq: number,
    cleanText: string,
    params: { nodeId?: string; label?: string; text: string }
  ): void {
    let completed = false;
    let fallbackTriggered = false;

    const triggerFallbackOnce = (reason: string) => {
      if (completed || fallbackTriggered || this.isExplicitlyStopped || mySeq !== this.requestSeq) {
        return;
      }
      fallbackTriggered = true;
      if (this.activeAudio) {
        const oldAudio = this.activeAudio;
        this.activeAudio = null;
        try {
          oldAudio.onended = null;
          oldAudio.onerror = null;
          oldAudio.pause();
          oldAudio.removeAttribute('src');
        } catch {
          // ignore
        }
      }
      this.startBrowserFallback(cleanText, params, mySeq, reason);
    };

    try {
      const audio = new Audio(blobUrl);
      this.activeAudio = audio;

      audio.onended = () => {
        if (completed || this.isExplicitlyStopped || mySeq !== this.requestSeq) return;
        completed = true;
        this.finish();
      };

      audio.onerror = () => {
        // Ignore empty-src cleanup errors triggered by stop()/finish()
        if (completed || !audio.getAttribute('src') || this.isExplicitlyStopped || mySeq !== this.requestSeq) {
          return;
        }
        console.warn('[TextToSpeech] HTMLAudio playback failed, falling back to browser voice');
        triggerFallbackOnce('Audio playback error; using browser voice.');
      };

      void audio.play().catch(err => {
        if (completed || err?.name === 'AbortError' || this.isExplicitlyStopped || mySeq !== this.requestSeq) {
          return;
        }
        console.warn('[TextToSpeech] Audio play rejected, falling back to browser voice:', err);
        triggerFallbackOnce('Autoplay blocked; using browser voice.');
      });
    } catch (err) {
      console.warn('[TextToSpeech] Failed to create audio element:', err);
      triggerFallbackOnce('Audio error; using browser voice.');
    }
  }

  private startBrowserFallback(
    cleanText: string,
    params: { nodeId?: string; label?: string },
    mySeq: number,
    fallbackMessage?: string
  ): void {
    if (this.isExplicitlyStopped || mySeq !== this.requestSeq) return;
    if (!isBrowserSpeechSynthesisSupported()) {
      this.finish();
      return;
    }

    this.chunks = splitIntoSentenceChunks(cleanText);
    if (this.chunks.length === 0) {
      this.finish();
      return;
    }

    this.currentChunkIndex = 0;
    this.retryCount = 0;
    this.preferredVoice = this.pickBestBrowserVoice();

    this.activeState = {
      nodeId: params.nodeId,
      label: params.label || 'Node Description',
      text: cleanText,
      isSpeaking: true,
      isLoading: false,
      source: 'browser',
      voice: this.currentVoice,
      fallbackMessage,
    };
    this.notify();

    this.keepAliveAudio.start();
    this.startHeartbeat();
    this.speakCurrentChunk();
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (this.isExplicitlyStopped || !this.activeState.isSpeaking || this.activeState.source !== 'browser') {
        this.stopHeartbeat();
        return;
      }
      this.kickstartBrowserFallback();
    }, 400);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private kickstartBrowserFallback(): void {
    if (!isBrowserSpeechSynthesisSupported() || this.isExplicitlyStopped || this.activeState.source !== 'browser') return;
    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      } else if (!window.speechSynthesis.speaking && this.currentChunkIndex < this.chunks.length) {
        this.speakCurrentChunk();
      }
    } catch {
      // ignore
    }
  }

  private pickBestBrowserVoice(): SpeechSynthesisVoice | null {
    try {
      const voices = window.speechSynthesis.getVoices();
      if (!voices || voices.length === 0) return null;

      let best: SpeechSynthesisVoice | null = null;
      let bestScore = -Infinity;
      for (const v of voices) {
        const s = scoreBrowserVoice(v);
        if (s > bestScore) {
          bestScore = s;
          best = v;
        }
      }
      return best || voices.find(v => v.lang.startsWith('en')) || voices[0];
    } catch {
      return null;
    }
  }

  private speakCurrentChunk(): void {
    if (this.isExplicitlyStopped) return;
    if (this.currentChunkIndex >= this.chunks.length) {
      this.finish();
      return;
    }

    const chunkText = this.chunks[this.currentChunkIndex];
    if (!chunkText || !chunkText.trim()) {
      this.currentChunkIndex++;
      this.speakCurrentChunk();
      return;
    }

    try {
      const utterance = new SpeechSynthesisUtterance(chunkText);
      utterance.rate = this.currentRate;
      utterance.pitch = this.currentPitch;
      if (this.preferredVoice) {
        utterance.voice = this.preferredVoice;
      }

      if (typeof window !== 'undefined') {
        window.__aisSpeechUtterance = utterance;
      }

      utterance.onend = () => {
        if (this.isExplicitlyStopped) return;
        this.retryCount = 0;
        this.currentChunkIndex++;
        if (this.currentChunkIndex < this.chunks.length) {
          this.speakCurrentChunk();
        } else {
          this.finish();
        }
      };

      utterance.onerror = (e: SpeechSynthesisErrorEvent) => {
        if (this.isExplicitlyStopped) return;

        if (e?.error === 'interrupted' || e?.error === 'canceled') {
          this.kickstartBrowserFallback();
          if (this.retryCount < 4) {
            this.retryCount++;
            window.setTimeout(() => {
              if (!this.isExplicitlyStopped && this.activeState.isSpeaking) {
                this.speakCurrentChunk();
              }
            }, 60);
            return;
          }
          this.retryCount = 0;
          this.currentChunkIndex++;
          window.setTimeout(() => {
            if (!this.isExplicitlyStopped && this.activeState.isSpeaking) {
              this.speakCurrentChunk();
            }
          }, 60);
          return;
        }

        console.warn('[TextToSpeech] Utterance error:', e?.error);
        this.currentChunkIndex++;
        if (this.currentChunkIndex < this.chunks.length) {
          this.speakCurrentChunk();
        } else {
          this.finish();
        }
      };

      window.speechSynthesis.speak(utterance);
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    } catch (err) {
      console.warn('[TextToSpeech] Failed to speak chunk:', err);
      this.finish();
    }
  }

  private finish(): void {
    this.isExplicitlyStopped = true;
    this.requestSeq++;
    this.stopHeartbeat();
    this.keepAliveAudio.stop();
    if (this.activeAudio) {
      const oldAudio = this.activeAudio;
      this.activeAudio = null;
      try {
        oldAudio.onended = null;
        oldAudio.onerror = null;
        oldAudio.pause();
        oldAudio.removeAttribute('src');
        oldAudio.load();
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined') {
      window.__aisSpeechUtterance = null;
    }
    this.activeState = { isSpeaking: false, voice: this.currentVoice };
    this.notify();
  }
}

export const speechManager = new SpeechManager();

/**
 * Helper to speak node description and keep reading even when mouse leaves popup.
 */
export function speakNodeDescription(
  nodeId: string | undefined,
  label: string | undefined,
  description: string | undefined
): void {
  speechManager.speak({
    nodeId,
    label,
    text: description || '',
  });
}

/**
 * Stops any active speech synthesis or playback.
 */
export function stopSpeaking(): void {
  speechManager.stop();
}
