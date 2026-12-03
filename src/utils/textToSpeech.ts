/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { stripWordColorMarkup } from './coloredText';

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

/**
 * Speaks text using the browser's native Web Speech API.
 */
export function speakText(
  text: string,
  options?: {
    rate?: number;
    pitch?: number;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (err?: any) => void;
  }
): SpeechSynthesisUtterance | null {
  if (!isSpeechSupported()) return null;

  try {
    window.speechSynthesis.cancel();

    const trimmed = text.trim();
    if (!trimmed) {
      options?.onEnd?.();
      return null;
    }

    const utterance = new SpeechSynthesisUtterance(trimmed);
    utterance.rate = options?.rate ?? 1.0;
    utterance.pitch = options?.pitch ?? 1.0;

    // Pick best English voice if available
    try {
      const voices = window.speechSynthesis.getVoices();
      if (voices && voices.length > 0) {
        const englishVoice =
          voices.find(v => v.lang.startsWith('en') && (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Enhanced'))) ||
          voices.find(v => v.lang.startsWith('en')) ||
          voices[0];
        if (englishVoice) {
          utterance.voice = englishVoice;
        }
      }
    } catch {
      // Ignore voice selection errors
    }

    utterance.onstart = () => {
      options?.onStart?.();
    };

    utterance.onend = () => {
      options?.onEnd?.();
    };

    utterance.onerror = (e) => {
      // 'canceled' or 'interrupted' are normal when user clicks stop
      if (e?.error !== 'canceled' && e?.error !== 'interrupted') {
        console.warn('[TextToSpeech] Utterance error:', e?.error);
      }
      options?.onEnd?.();
      options?.onError?.(e);
    };

    window.speechSynthesis.speak(utterance);
    return utterance;
  } catch (err) {
    console.warn('[TextToSpeech] speakText failed:', err);
    options?.onError?.(err);
    return null;
  }
}

/**
 * Stops any active speech synthesis.
 */
export function stopSpeaking(): void {
  if (isSpeechSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}
