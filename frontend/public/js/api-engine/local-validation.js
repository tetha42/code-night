// local-validation.js — Sorgu/gövde doğrulama (backend server.js ile aynı kurallar ve Türkçe mesajlar).
// Hatalar ValidationError (400) olarak fırlar; sürücüler aynı hata tiplerini kullanır.

import { saatNo } from '../risk/risk-rules.js';
import { ValidationError } from './errors.js';

export const DURUMLAR = ['acik', 'riskli', 'kapali'];
export const TIPLER = ['asfalt', 'stabilize', 'toprak'];
export const TURLER = ['merkez', 'koy'];
export const SIRALAMALAR = ['rakim', 'nufus', 'ad'];
export const YONLER = ['asc', 'desc'];

// Boş metin "filtre yok" demektir; değer kırpılır
export function sorguDegeri(params, ad) {
  const v = params?.[ad];
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s === '' ? undefined : s;
}

// Değer verilmişse izin verilen listede olmalı; değilse 400
export function listedeOlmali(deger, liste, alan) {
  if (deger !== undefined && !liste.includes(deger)) {
    throw new ValidationError(`Geçersiz ${alan} değeri: "${deger}". Geçerli değerler: ${liste.join(', ')}.`);
  }
  return deger;
}

// Zorunlu metin alanı: string, boş değil, en fazla enFazla karakter
export function zorunluMetin(govde, alan, enFazla) {
  const deger = govde[alan];
  if (typeof deger !== 'string' || deger.trim() === '') {
    throw new ValidationError(`"${alan}" alanı zorunludur ve boş olamaz.`);
  }
  if (deger.trim().length > enFazla) {
    throw new ValidationError(`"${alan}" alanı en fazla ${enFazla} karakter olabilir.`);
  }
  return deger.trim();
}

// Saat: "07", "7", "07:00" kabul; zorunluysa boş geçilemez; geçersiz → 400
export function saatParam(deger, zorunlu = true) {
  if ((deger === undefined || deger === null || deger === '') && !zorunlu) return null;
  const s = saatNo(deger);
  if (s === null) throw new ValidationError(`Geçersiz saat: ${JSON.stringify(deger ?? null)}. 00–23 arası olmalı (ör. 07).`);
  return s;
}
