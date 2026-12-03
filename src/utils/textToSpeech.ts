/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { stripWordColorMarkup } from './coloredText';

export interface ActiveSpeechState {
  nodeId?: string;
  label?: string;
  text?: string;
  isSpeaking: boolean;
}

/**
 * Normalizes node description and label text for natural, smooth speech synthesis.
 * Strips formatting markup, parses tag lines into natural speech, and formats script calls.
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

    // Convert @type name: value tags to natural phrases
    // e.g. "@number shares: asset('TSLA', 10, 'USD')" -> "shares: asset TSLA, 10, USD"
    const tagMatch = line.match(/^@(text|number|date)\s+([^:\r\n]+?)\s*:\s*(.+)$/i);
    if (tagMatch) {
      const fieldName = tagMatch[2].trim();
      let val = tagMatch[3].trim();

      // Clean up script call quotes like asset('TSLA', 10, 'USD') -> asset TSLA, 10, USD
      val = val.replace(/([a-zA-Z0-9_-]+)\s*\((.*?)\)/g, (_m, fn, args) => {
        const cleanArgs = args.replace(/['"]/g, '').replace(/,/g, ', ');
        return `${fn} ${cleanArgs}`;
      });

      speechParts.push(`${fieldName}: ${val}`);
      continue;
    }

    // Clean up standalone script expressions if any
    line = line.replace(/([a-zA-Z0-9_-]+)\s*\((.*?)\)/g, (_m, fn, args) => {
      const cleanArgs = args.replace(/['"]/g, '').replace(/,/g, ', ');
      return `${fn} ${cleanArgs}`;
    });

    speechParts.push(line);
  }

  const combinedDesc = speechParts.join('. ');

  if (label && label.trim()) {
    const cleanLabel = label.trim();
    // Only prefix label if description doesn't already start with the same label
    if (!combinedDesc.toLowerCase().startsWith(cleanLabel.toLowerCase())) {
      return `${cleanLabel}. ${combinedDesc}`;
    }
  }

  return combinedDesc;
}

/**
 * Splits text into natural sentence/clause chunks.
 * Chunking prevents Chrome's 15-second SpeechSynthesis timeout and allows
 * instant recovery if a chunk gets interrupted by blur or element unmount.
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

/**
 * Checks if browser supports SpeechSynthesis.
 */
export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

/**
 * Audio keep-alive via Web Audio API.
 * An active AudioContext signals to Chrome/Chromium that the iframe is producing audio,
 * preventing Chrome from suspending the background audio/speech pipeline on blur or unmount.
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
        // Near-silent audio gain keeps audio pipeline open without audible noise
        this.gain.gain.value = 0.00005;
        this.osc = this.ctx.createOscillator();
        this.osc.frequency.value = 220;
        this.osc.connect(this.gain);
        this.gain.connect(this.ctx.destination);
        this.osc.start();
      }
    } catch {
      // Gracefully ignore autoplay restrictions if any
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
  private activeState: ActiveSpeechState = { isSpeaking: false };
  private listeners: Array<(state: ActiveSpeechState) => void> = [];
  private chunks: string[] = [];
  private currentChunkIndex = 0;
  private retryCount = 0;
  private isExplicitlyStopped = true;
  private keepAliveAudio = new WebAudioKeepAlive();
  private heartbeatTimer: number | null = null;
  private currentRate = 1.0;
  private currentPitch = 1.0;
  private preferredVoice: SpeechSynthesisVoice | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => this.stop());

      // Chrome triggers blur when the popup unmounts or mouse leaves the iframe.
      // Resume immediately so audio never cuts off mid-speech.
      window.addEventListener('blur', () => {
        if (!this.isExplicitlyStopped && this.activeState.isSpeaking) {
          window.setTimeout(() => this.kickstart(), 40);
        }
      });

      window.addEventListener('focus', () => {
        if (!this.isExplicitlyStopped && this.activeState.isSpeaking) {
          this.kickstart();
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !this.isExplicitlyStopped && this.activeState.isSpeaking) {
          this.kickstart();
        }
      });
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
    this.chunks = [];
    this.currentChunkIndex = 0;
    this.retryCount = 0;
    this.stopHeartbeat();
    this.keepAliveAudio.stop();

    if (isSpeechSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (typeof window !== 'undefined') {
      window.__aisSpeechUtterance = null;
    }

    if (this.activeState.isSpeaking) {
      this.activeState = { isSpeaking: false };
      this.notify();
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (this.isExplicitlyStopped || !this.activeState.isSpeaking) {
        this.stopHeartbeat();
        return;
      }
      this.kickstart();
    }, 400);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private kickstart(): void {
    if (!isSpeechSupported() || this.isExplicitlyStopped) return;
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

    this.chunks = splitIntoSentenceChunks(cleanText);
    if (this.chunks.length === 0) return;

    this.isExplicitlyStopped = false;
    this.currentChunkIndex = 0;
    this.retryCount = 0;
    this.currentRate = params.rate ?? 1.0;
    this.currentPitch = params.pitch ?? 1.0;
    this.preferredVoice = this.pickVoice();

    this.activeState = {
      nodeId: params.nodeId,
      label: params.label || 'Node Description',
      text: cleanText,
      isSpeaking: true,
    };
    this.notify();

    // Start background keep-alive audio so Chrome keeps audio thread running through blurs and unmounts
    this.keepAliveAudio.start();
    this.startHeartbeat();

    this.speakCurrentChunk();
  }

  private pickVoice(): SpeechSynthesisVoice | null {
    try {
      const voices = window.speechSynthesis.getVoices();
      if (!voices || voices.length === 0) return null;
      return (
        voices.find(
          v =>
            v.lang.startsWith('en') &&
            (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Enhanced'))
        ) ||
        voices.find(v => v.lang.startsWith('en')) ||
        voices[0]
      );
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

      // Strong window reference prevents V8 GC from collecting utterance when popup unmounts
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

        // When focus shifts, popup unmounts, or window blurs, Chrome triggers 'interrupted' or 'canceled'.
        // DO NOT stop playback; recover immediately and continue speaking.
        if (e?.error === 'interrupted' || e?.error === 'canceled') {
          this.kickstart();

          if (this.retryCount < 4) {
            this.retryCount++;
            window.setTimeout(() => {
              if (!this.isExplicitlyStopped && this.activeState.isSpeaking) {
                this.speakCurrentChunk();
              }
            }, 60);
            return;
          }

          // If a chunk is repeatedly interrupted, advance to the next chunk rather than dying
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
    this.stopHeartbeat();
    this.keepAliveAudio.stop();
    if (typeof window !== 'undefined') {
      window.__aisSpeechUtterance = null;
    }
    this.activeState = { isSpeaking: false };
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
 * Stops any active speech synthesis.
 */
export function stopSpeaking(): void {
  speechManager.stop();
}
