import { useCallback, useEffect, useRef, useState } from 'react';
export interface SpeakOptions {
  rate?: number;
  voiceURI?: string;
}

export function useTTS() {
  const isSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const charVoiceMapRef = useRef(new Map());
  const utteranceIdRef = useRef(0);

  useEffect(() => {
    if (!isSupported) return;

    const loadVoices = () => {
      const all = window.speechSynthesis.getVoices();
      const french = all.filter((v) => v.lang.toLowerCase().startsWith('fr'));
      const selected = french.length > 0 ? french : all;
      voicesRef.current = selected;
      setVoices(selected);
      voicesRef.current = french.length > 0 ? french : all;
    };

    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
      window.speechSynthesis.cancel();
    };
  }, [isSupported]);

  const stop = useCallback(() => {
    utteranceIdRef.current += 1;
    if (isSupported) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, [isSupported]);

  const speak = useCallback(
    (
      text: string,
      character: string,
      onEnd?: () => void,
      options?: SpeakOptions,
    ) => {
      if (!isSupported || !text.trim()) return;

      const currentId = ++utteranceIdRef.current;
      window.speechSynthesis.cancel();

      // Fallback load in case voices were not ready at mount time
      if (voicesRef.current.length === 0) {
        const all = window.speechSynthesis.getVoices();
        const french = all.filter((v) => v.lang.toLowerCase().startsWith('fr'));
        const selected = french.length > 0 ? french : all;
        voicesRef.current = selected;
        setVoices(selected);
      }

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'fr-FR';
      utterance.rate = options?.rate ?? 1;

      const availableVoices = voicesRef.current;
      if (availableVoices.length > 0) {
        const preferred = options?.voiceURI
          ? availableVoices.find((v) => v.voiceURI === options.voiceURI)
          : undefined;

        if (preferred) {
          utterance.voice = preferred;
          utterance.lang = preferred.lang;
        } else {
          let index = charVoiceMapRef.current.get(character);
          if (index === undefined) {
            index = charVoiceMapRef.current.size % availableVoices.length;
            charVoiceMapRef.current.set(character, index);
          }
          utterance.voice = availableVoices[index];
          utterance.lang = availableVoices[index].lang;
        }
      }

      utterance.onstart = () => {
        if (utteranceIdRef.current === currentId) {
          setIsSpeaking(true);
        }
      };

      utterance.onend = () => {
        if (utteranceIdRef.current !== currentId) return;
        setIsSpeaking(false);
        onEnd?.();
      };

      utterance.onerror = () => {
        if (utteranceIdRef.current === currentId) {
          setIsSpeaking(false);
        }
      };

      window.speechSynthesis.speak(utterance);
    },
    [isSupported],
  );

  return { isSupported, isSpeaking, voices, speak, stop };
}