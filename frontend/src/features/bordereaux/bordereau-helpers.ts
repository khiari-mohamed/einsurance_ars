import { useEffect, useState } from 'react';

/** Debounces a fast-changing value (search boxes) so we do not fire one request per keystroke. */
export function useDebouncedValue<T>(value: T, delayMs = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

/** Saves a Blob as a file download. */
export function saveBlob(blob: Blob, fileName: string) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

/** File-name safe version of a bordereau number. */
export const pdfFileName = (numero: string | undefined, fallback: string) =>
  `Bordereau_${(numero ?? fallback).replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;

/**
 * Turns any thrown value into readable messages. Handles Nest validation arrays and
 * `responseType: 'blob'` requests, whose JSON error body arrives as a Blob.
 */
export async function toErrorMessages(error: unknown, fallback = 'Une erreur est survenue. Veuillez réessayer.'): Promise<string[]> {
  const err = error as any;
  let data = err?.response?.data;
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    try {
      data = JSON.parse(await data.text());
    } catch {
      data = undefined;
    }
  }
  if (Array.isArray(data?.errors) && data.errors.length > 0) return data.errors.map(String);
  const message = data?.message;
  if (Array.isArray(message) && message.length > 0) return message.map(String);
  if (typeof message === 'string' && message) return [message];
  if (err?.response?.status === 403) return ["Vous n'avez pas les droits nécessaires pour cette action."];
  if (err?.response?.status === 413) return ['Fichier trop volumineux (10 Mo maximum).'];
  if (!err?.response && err?.message) return [err.message === 'Network Error' ? 'Serveur injoignable. Vérifiez votre connexion.' : err.message];
  return [fallback];
}

/** `YYYY-MM-DD` from an ISO string/Date (for <input type="date">); '' when absent. */
export const toDateInput = (value?: string | Date | null): string => {
  if (!value) return '';
  const s = typeof value === 'string' ? value : value.toISOString();
  return s.slice(0, 10);
};

/** Locale date (fr-FR) — '—' when absent/invalid. */
export const formatDateFr = (value?: string | Date | null, withTime = false): string => {
  if (!value) return '—';
  const d = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return '—';
  return withTime ? d.toLocaleString('fr-FR') : d.toLocaleDateString('fr-FR');
};

/** Today as YYYY-MM-DD in the user's local time zone (toISOString would give the UTC day). */
export const todayLocal = (): string => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
