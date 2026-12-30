import { describe, expect, it } from 'vitest';
import {
  DICTIONARIES,
  LANG_STORAGE_KEY,
  detectInitialLang,
  localizeHostText,
  localizeQueueError,
  t,
  type LangStorageLike
} from './i18n.js';

function memoryStorage(initial: Record<string, string> = {}): LangStorageLike {
  return {
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(initial, key) ? initial[key] : null;
    }
  };
}

function extractPlaceholders(text: string): string[] {
  return Array.from(text.matchAll(/\{(\w+)\}/g), (m) => m[1]).sort();
}

describe('i18n', () => {
  it('keeps identical translation keys and placeholders in es and en', () => {
    const esKeys = Object.keys(DICTIONARIES.es).sort();
    const enKeys = Object.keys(DICTIONARIES.en).sort();
    expect(enKeys).toEqual(esKeys);

    for (const key of esKeys) {
      const k = key as keyof typeof DICTIONARIES.es;
      expect(DICTIONARIES.es[k].length, `es.${k} is empty`).toBeGreaterThan(0);
      expect(DICTIONARIES.en[k].length, `en.${k} is empty`).toBeGreaterThan(0);
      expect(
        extractPlaceholders(DICTIONARIES.en[k]),
        `placeholder mismatch for ${k}`
      ).toEqual(extractPlaceholders(DICTIONARIES.es[k]));
    }
  });

  it('detectInitialLang honors saved preference and falls back to navigator language', () => {
    expect(detectInitialLang(memoryStorage({ [LANG_STORAGE_KEY]: 'en' }), 'es-VE')).toBe('en');
    expect(detectInitialLang(memoryStorage({ [LANG_STORAGE_KEY]: 'es' }), 'en-US')).toBe('es');
    expect(detectInitialLang(memoryStorage({ [LANG_STORAGE_KEY]: 'fr' }), 'es-ES')).toBe('es');
    expect(detectInitialLang(memoryStorage(), 'en-GB')).toBe('en');
    expect(detectInitialLang(memoryStorage(), '')).toBe('en');
  });

  it('interpolates variables and localizes queue errors', () => {
    expect(t('es', 'bannerPendingMany', { n: 3 })).toBe('3 comandos esperando aprobación');
    expect(t('en', 'bannerPendingMany', { n: 3 })).toBe('3 commands waiting for approval');
    expect(t('en', 'filesDiffBlockedErr', { path: '.env' })).toBe(
      'Diff blocked for security: .env'
    );
    expect(localizeQueueError('es', 'Escribe un prompt antes de enviar o encolar.')).toBe(
      'Escribe un prompt antes de enviar o encolar.'
    );
    expect(localizeQueueError('en', 'Escribe un prompt antes de enviar o encolar.')).toBe(
      'Write a prompt before sending or queuing.'
    );
    expect(localizeQueueError('en', 'Prompt demasiado largo (máximo 16000 caracteres).')).toBe(
      'Prompt too long (max 16000 characters).'
    );
    expect(localizeQueueError('en', 'Cola llena (máximo 50 elementos).')).toBe(
      'Queue full (max 50 items).'
    );
    expect(
      localizeQueueError('en', 'La app se cerró antes de confirmar el envío.')
    ).toBe('The app closed before confirming delivery.');
  });

  it('localizes known host-generated strings into English', () => {
    expect(localizeHostText('es', 'Ejecutar: git status')).toBe('Ejecutar: git status');
    expect(localizeHostText('en', 'Ejecutar: git status')).toBe('Run: git status');
    expect(localizeHostText('en', '⚠️ Aprobación requerida')).toBe('⚠️ Approval required');
    expect(localizeHostText('en', 'Comando propuesto por el agente')).toBe(
      'Command proposed by agent'
    );
    expect(localizeHostText('en', 'VS Code (sincronizado)')).toBe('VS Code (synced)');
    expect(
      localizeHostText('en', '[Enlazado a la terminal de VS Code · PowerShell Extension]')
    ).toBe('[Linked to VS Code terminal · PowerShell Extension]');
  });
});
