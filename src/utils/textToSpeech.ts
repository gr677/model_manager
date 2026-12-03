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
 * Checks if browser supports SpeechSynthesis.
 */
export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

class SpeechManager {
  private activeState: ActiveSpeechState = { isSpeaking: false };
  private listeners: Array<(state: ActiveSpeechState) => void> = [];
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private resumeTimer: number | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => {
        this.stop();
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

  private clearResumeInterval(): void {
    if (this.resumeTimer !== null) {
      window.clearInterval(this.resumeTimer);
      this.resumeTimer = null;
    }
  }

  public stop(): void {
    this.clearResumeInterval();
    if (isSpeechSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.activeUtterance = null;
    if (this.activeState.isSpeaking) {
      this.activeState = { isSpeaking: false };
      this.notify();
    }
  }

  public speak(params: {
    nodeId?: string;
    label?: string;
    text: string;
    rate?: number;
    pitch?: number;
  }): SpeechSynthesisUtterance | null {
    if (!isSpeechSupported()) return null;

    this.stop();

    const cleanText = cleanTextForSpeech(params.label, params.text).trim();
    if (!cleanText) {
      return null;
    }

    try {
      const utterance = new SpeechSynthesisUtterance(cleanText);
      utterance.rate = params.rate ?? 1.0;
      utterance.pitch = params.pitch ?? 1.0;

      // Pick preferred English voice
      try {
        const voices = window.speechSynthesis.getVoices();
        if (voices && voices.length > 0) {
          const englishVoice =
            voices.find(
              v =>
                v.lang.startsWith('en') &&
                (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Enhanced'))
            ) ||
            voices.find(v => v.lang.startsWith('en')) ||
            voices[0];
          if (englishVoice) {
            utterance.voice = englishVoice;
          }
        }
      } catch {
        // ignore voice errors
      }

      utterance.onstart = () => {
        this.activeState = {
          nodeId: params.nodeId,
          label: params.label || 'Node Description',
          text: cleanText,
          isSpeaking: true,
        };
        this.notify();

        // Chrome SpeechSynthesis keep-alive workaround (prevents unexpected pause on long text)
        this.clearResumeInterval();
        this.resumeTimer = window.setInterval(() => {
          if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
            window.speechSynthesis.pause();
            window.speechSynthesis.resume();
          } else {
            this.clearResumeInterval();
          }
        }, 12000);
      };

      utterance.onend = () => {
        this.clearResumeInterval();
        this.activeUtterance = null;
        this.activeState = { isSpeaking: false };
        this.notify();
      };

      utterance.onerror = e => {
        this.clearResumeInterval();
        this.activeUtterance = null;
        if (e?.error !== 'canceled' && e?.error !== 'interrupted') {
          console.warn('[TextToSpeech] Utterance error:', e?.error);
        }
        this.activeState = { isSpeaking: false };
        this.notify();
      };

      this.activeUtterance = utterance;
      window.speechSynthesis.speak(utterance);
      return utterance;
    } catch (err) {
      console.warn('[TextToSpeech] Failed to speak utterance:', err);
      this.stop();
      return null;
    }
  }
}

export const speechManager = new SpeechManager();

/**
 * Helper to speak node description and keep reading even when mouse leaves popup.
 */
export function speakNodeDescription(nodeId: string | undefined, label: string | undefined, description: string | undefined): void {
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
