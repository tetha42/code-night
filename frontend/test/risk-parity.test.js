// Risk motoru eşliği: tarayıcı kuralları (risk/risk-rules.js) ↔ sunucu referans çıktıları.
// Referans: backend/internal/risk/testdata (Go golden) varsa o, yoksa fixtures/risk-parity.json
// (legacy Node risk.js + graf.js'ten üretildi: 30 yol × 24 saat, 16 köy × 2 araç × 24 saat).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as rules from '../public/js/risk/risk-rules.js';
import { readJson } from './helpers/seed-fixtures.js';

const YOLLAR = readJson('data/seed/yollar.json');
const YER = readJson('data/seed/yerlesimler.json');
const HAVA = readJson('data/seed/hava.json');
const TUM_YER = [...YER.merkezler, ...YER.koyler];
const GOLDEN = readJson('frontend/test/fixtures/risk-parity.json');
const indeks = rules.havaIndeksi(HAVA);

describe('tarayıcı kopyası ↔ sunucu eşliği (gerçek veri)', () => {
  test('30 yol × 24 saat: skor, bileşenler ve durum aynı', () => {
    assert.equal(GOLDEN.risk.length, 720);
    const bySaat = new Map();
    for (const [id, saat, skor, durum, hesaplanan, bilesenler] of GOLDEN.risk) {
      if (!bySaat.has(saat)) bySaat.set(saat, Object.fromEntries(rules.saatlikRisk(YOLLAR, indeks, saat).map((r) => [r.id, r])));
      const t = bySaat.get(saat)[id];
      assert.equal(t.skor, skor, `${id} saat ${saat}: skor`);
      assert.deepEqual(t.bilesenler, bilesenler, `${id} saat ${saat}: bileşenler`);
      assert.equal(t.durum, durum, `${id} saat ${saat}: durum`);
      assert.equal(t.hesaplanan_durum, hesaplanan, `${id} saat ${saat}: hesaplanan`);
    }
  });

  test('16 köy × 2 araç × 24 saat: hedef, maliyet ve yol listesi aynı', () => {
    assert.equal(GOLDEN.rota.length, 768);
    const yollarBySaat = new Map();
    let ulasilamaz = 0;
    for (const [kaynak, arac, saat, ulasilabilir, hedef, maliyet, yollar] of GOLDEN.rota) {
      if (!yollarBySaat.has(saat)) {
        const etkin = new Map(rules.saatlikRisk(YOLLAR, indeks, saat).map((r) => [r.id, r.durum]));
        yollarBySaat.set(saat, YOLLAR.map((y) => ({ ...y, durum: etkin.get(y.id) })));
      }
      const t = rules.enYakinHastane(TUM_YER, yollarBySaat.get(saat), kaynak, arac);
      const ad = `${kaynak} ${arac} saat ${saat}`;
      assert.equal(t.ulasilabilir, ulasilabilir, `${ad}: ulaşılabilirlik`);
      assert.equal(t.hedef?.id ?? null, hedef, `${ad}: hedef`);
      assert.equal(t.maliyet, maliyet, `${ad}: maliyet`);
      assert.deepEqual(t.yollar, yollar, `${ad}: yol listesi`);
      if (!ulasilabilir) ulasilamaz++;
    }
    assert.ok(ulasilamaz < GOLDEN.rota.length, 'hiçbir sorgu ulaşılabilir değil; test anlamsız');
  });
});

describe('ornek_testler.json (tarayıcı kurallarıyla)', () => {
  const ornekler = readJson('data/seed/ornek_testler.json');
  const S4_SAPMA = { 'Y26|01:00': [5, 'kapali'], 'Y29|03:00': [7, 'kapali'] }; // S4 gece kuralı
  const etkin = (saat) => {
    const m = new Map(rules.saatlikRisk(YOLLAR, indeks, saat).map((r) => [r.id, r.durum]));
    return YOLLAR.map((y) => ({ ...y, durum: m.get(y.id) }));
  };

  for (const o of ornekler.filter((x) => x.yol)) {
    test(`${o.yol} saat ${o.saat} → skor/durum`, () => {
      const r = rules.saatlikRisk(YOLLAR, indeks, rules.saatNo(o.saat)).find((x) => x.id === o.yol);
      const [skor, durum] = S4_SAPMA[`${o.yol}|${o.saat}`] ?? [o.beklenen_skor, o.beklenen_durum];
      assert.deepEqual([r.skor, r.durum], [skor, durum]);
    });
  }

  for (const o of ornekler.filter((x) => x.sorgu)) {
    test(`${o.sorgu} (${o.arac}, ${o.saat}) → ${o.beklenen_hedef} ${o.beklenen_maliyet}`, () => {
      const r = rules.enYakinHastane(TUM_YER, etkin(rules.saatNo(o.saat)), o.sorgu.split(' ')[0], o.arac === '4x4' ? '4x4' : 'standart');
      assert.equal(r.hedef?.id, o.beklenen_hedef);
      assert.equal(r.maliyet, o.beklenen_maliyet);
      assert.deepEqual(r.yollar, o.beklenen_yollar);
    });
  }

  test('saat ayrıştırma ve eşikler', () => {
    assert.equal(rules.saatNo('07:00'), 7); assert.equal(rules.saatNo('24'), null); assert.equal(rules.saatNo(''), null);
    assert.equal(rules.skordanDurum(2), 'acik'); assert.equal(rules.skordanDurum(3), 'riskli'); assert.equal(rules.skordanDurum(5), 'kapali');
    assert.equal(rules.geceMi(22), true); assert.equal(rules.geceMi(6), false);
  });
});
