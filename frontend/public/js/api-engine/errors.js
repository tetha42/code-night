// errors.js — API engine hata tipleri. Her iki sürücü (remote, local) AYNI hataları fırlatır;
// ekranlar hangisinin çalıştığını bilmez. Sunucu hata gövdesi: { hata: { kod, mesaj } }.
//   .status = HTTP kodu (0 = ağ/zaman aşımı/iptal), .kod = makine kodu, .message = Türkçe mesaj

export class ApiError extends Error {
  constructor(status, message, kod) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.kod = kod;
  }
}

/** 404 — yol/yerleşim bulunamadı */
export class NotFoundError extends ApiError {
  constructor(message, kod = 404) {
    super(404, message, kod);
    this.name = 'NotFoundError';
  }
}

/** 400 — geçersiz parametre/gövde (ör. bilinmeyen durum değeri) */
export class ValidationError extends ApiError {
  constructor(message, kod = 400) {
    super(400, message, kod);
    this.name = 'ValidationError';
  }
}

/** Sunucuya ulaşılamadı (ağ hatası) */
export class NetworkError extends ApiError {
  constructor(message = 'Sunucuya ulaşılamadı. Backend çalışıyor mu?', kod = 'AG_HATASI') {
    super(0, message, kod);
    this.name = 'NetworkError';
  }
}

/** İstek zaman aşımına uğradı */
export class TimeoutError extends NetworkError {
  constructor(message = 'Sunucu zamanında cevap vermedi.') {
    super(message, 'ZAMAN_ASIMI');
    this.name = 'TimeoutError';
  }
}

/** Çağıran isteği iptal etti (AbortSignal) */
export class AbortedError extends ApiError {
  constructor(message = 'İstek iptal edildi.') {
    super(0, message, 'IPTAL');
    this.name = 'AbortedError';
  }
}

/** HTTP cevabı + (varsa) çözülmüş JSON gövdesinden uygun hata tipini üretir */
export function errorFromResponse(status, body) {
  const message = body?.hata?.mesaj || `İstek başarısız (HTTP ${status})`;
  const kod = body?.hata?.kod ?? status;
  if (status === 404) return new NotFoundError(message, kod);
  if (status === 400) return new ValidationError(message, kod);
  return new ApiError(status, message, kod);
}
