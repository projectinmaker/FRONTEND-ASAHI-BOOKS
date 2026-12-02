import { api } from '@/lib/api';
import { formatNumberIDR, trimDecimalString } from '@/lib/money';
import type { SalesOrderResponse, PurchaseOrderResponse, PurchaseOrderDetailResponse } from '@/types/api';

export type OrderKind = 'sales' | 'purchase';
export type OrderResponse = SalesOrderResponse | PurchaseOrderResponse;
// Fallback bila API /master/mata-uang tidak tersedia — nilai seed backend
// (update ASAHI #3: + EUR, China Yuan, SGD).
export const ORDER_CURRENCY_OPTIONS = [
  { id: 'IDR', label: 'IDR — Rupiah' },
  { id: 'USD', label: 'USD — US Dollar' },
  { id: 'EUR', label: 'EUR — Euro' },
  { id: 'CNY', label: 'CNY — China Yuan' },
  { id: 'SGD', label: 'SGD — Singapore Dollar' }
];
export const orderEndpoint = (kind: OrderKind) => (kind === 'sales' ? '/penjualan/sales-order' : '/pembelian/purchase-order');
// Update #045 — DIPROSES ikut bisa diedit: SO/PO hasil form langsung
// difinalisasi backend (status DRAFT → DIPROSES saat approve); edit tetap
// diizinkan selama belum SELESAI/DIBATALKAN (guard sama dengan backend).
// === Update #076 — PO (kind purchase) kini hanya DRAFT yang bisa diedit:
// PO tidak lagi auto-finalisasi saat dibuat/diedit — user memfinalisasi
// lewat tombol "Finalisasi" (POST /purchase-order/{id}/finalize) → status
// DIPROSES + workflow terkunci (require_unposted). SO tetap perilaku lama. ===
export const canEditOrder = (status?: string | null, kind?: OrderKind) => (kind === 'purchase' ? status === 'DRAFT' : status === 'DRAFT' || status === 'DIPROSES');
export function formatOrderMoney(value: number | string, currency?: string | null) {
  const amount = formatNumberIDR(value);
  // IDR adalah mata uang dasar — tanpa prefix, cukup angka terformat.
  return currency && currency !== 'IDR' ? `${currency} ${amount}` : amount;
}

export interface OrderLine {
  key: string;
  barangId: string;
  satuanId: string;
  harga: string;
  qty: string;
  diskon: string;
  // === Update #042 — field `dp` per baris DIHAPUS: SO kini dokumen nilai
  // PENUH (tanpa DP); DP bertahap & pelunasan lewat pembuatan Invoice
  // (bisa berkali-kali) dengan field DP/Pelunasan. ===
  // === Update #002 — tracking per baris (khusus PO): SO asal + jenis belanja ===
  salesOrderId: string;
  jenisPembelian: string;
  // === Update #037 — jejak baris ROP sumber (khusus PO hasil alur Detail
  //  ROP). ropItemId round-trip saat edit supaya link tidak lepas; ropNo
  //  hanya untuk display chip "dari ROP …" (tidak dikirim ke backend). ===
  ropItemId: string;
  ropNo?: string;
  // === Update #032 — baris ITEM BEBAS (khusus SO): nama + satuan diketik
  // manual / ditarik dari penawaran; tidak ada di master barang (tidak
  // menyentuh gudang; bisa difakturkan sebagai jasa/custom). ===
  bebas: boolean;
  itemNama: string;
  itemSatuan: string;
  // === Update #086 — jejak MULTI-PENAWARAN (internal, TIDAK dikirim ke
  // backend — serializeOrderLines membangun payload eksplisit field demi
  // field): dipakai form SO untuk menghapus baris milik penawaran yang
  // di-lepas dari pilihan multi-select (merge beberapa penawaran → 1 SO). ===
  _penawaranId?: string;
  // === Update #076 — PPh23 PER ITEM (khusus PO, Opsi 1): baris ber-flag
  //  kena PPh23 dengan tarif barisnya sendiri; baris tanpa flag mengikuti
  //  tarif dokumen (bila aktif). total_pph23 = Σ PPh23 per baris. ===
  pph23Applicable: boolean;
  pph23: string;
}
export const newOrderLine = (): OrderLine => ({ key: crypto.randomUUID(), barangId: '', satuanId: '', harga: '', qty: '1', diskon: '0', salesOrderId: '', jenisPembelian: '', ropItemId: '', bebas: false, itemNama: '', itemSatuan: '', pph23Applicable: false, pph23: '2' });
export function orderLinesFromResponse(order: OrderResponse): OrderLine[] {
  return order.details.map((line) => {
    // Update #002: salesOrderId/jenisPembelian hanya ada di detail PO —
    // cast aman; sisi sales selalu string kosong.
    const poLine = line as PurchaseOrderDetailResponse;
    // Update #032: baris item bebas (barangId null) dipetakan ke mode bebas
    // supaya form edit/detail menampilkan nama + satuan itemnya.
    const soLine = line as SalesOrderResponse['details'][number];
    const bebas = !line.barangId && !!(soLine.itemNama || '').trim();
    // === Update #061 — diskon per baris dipangkas desimalnya ("0.00" Decimal
    // backend → "0"): tanpa ini kolom Diskon di form edit/detail PO tampil
    // "0,00". Harga aman (CurrencyInput memangkas ".00"); qty backend int. ===
    return { key: line.id, barangId: line.barangId || '', satuanId: line.satuanId || '', harga: String(line.harga), qty: String(line.qty), diskon: trimDecimalString(line.diskon ?? 0, '0'), salesOrderId: poLine.salesOrderId || '', jenisPembelian: poLine.jenisPembelian || '', ropItemId: poLine.ropItemId || '', ropNo: poLine.ropItem?.ropNo || '', bebas, itemNama: soLine.itemNama || '', itemSatuan: soLine.itemSatuan || '', pph23Applicable: !!poLine.pph23Applicable, pph23: trimDecimalString(poLine.pph23 ?? 2, '2') };
  });
}
export function serializeOrderLines(lines: OrderLine[], kind?: OrderKind) {
  // Update #002: subTotal WAJIB ikut terkirim — backend PUT /purchase-order
  // membaca d["sub_total"] langsung (KeyError bila absen); salesOrderId &
  // jenisPembelian untuk tracking item ke SO + tujuan posting per baris.
  // Update #032: baris ITEM BEBAS (khusus SO) ikut terkirim — barangId null
  // + itemNama/itemSatuan; baris tetap wajib punya salah satu sumber.
  // Update #076: item bebas kini dipakai JUGA oleh PO; PPh23 per baris
  // (khusus PO) ikut terkirim (pph23Applicable + pph23).
  return lines
    .filter((line) => line.barangId || line.bebas)
    .map((line) => {
      const qty = Number(line.qty);
      const harga = Number(line.harga);
      // === Update #086 — diskon baris NOMINAL Rp (semula persen): subtotal
      // baris = harga × qty − diskon. Backend (document_totals.refresh_totals)
      // memvalidasi diskon tidak melebihi nilai bruto baris. ===
      const diskon = Number(line.diskon);
      // === Update #042 — DP per baris DIHAPUS: baris SO selalu nilai penuh
      // (subTotal = qty × harga − diskon nominal); nilai tagih bertahap kini
      // dikendalikan field DP/Pelunasan di header INVOICE. ===
      return {
        barangId: line.bebas ? null : line.barangId,
        // === Update #077 — itemNama juga terkirim untuk BARIS MASTER (bukan
        // hanya bebas) selama diisi: override nama item dokumen (SO hasil
        // tarikan penawaran mengikuti penamaan PO pelanggan; PO hasil alur
        // Detail ROP mengikuti penamaan pabrikan) — barang tetap ter-link
        // untuk stok/pengiriman. Kosong → null (nama mengikuti master). ===
        itemNama: line.bebas ? line.itemNama.trim() : line.itemNama.trim() || null,
        itemSatuan: line.bebas ? line.itemSatuan.trim() || null : null,
        satuanId: line.bebas ? null : line.satuanId || null,
        harga,
        qty,
        diskon,
        // === Update #086 — diskon NOMINAL Rp: subTotal = harga × qty − diskon
        // (semula qty × harga × (1 − diskon%)). ===
        subTotal: qty * harga - diskon,
        salesOrderId: line.salesOrderId || null,
        jenisPembelian: line.jenisPembelian || null,
        // Update #037 — jejak baris ROP ikut terkirim (round-trip) supaya
        // link tidak lepas saat PO draft di-edit (backend replace-all details).
        ropItemId: line.ropItemId || null,
        // === Update #076 — PPh23 per item (Opsi 1, khusus PO; schema SO
        // mengabaikan field ini — BaseSchema drop extra). ===
        ...(kind === 'purchase' ? { pph23Applicable: !!line.pph23Applicable, pph23: Number(line.pph23) || 2 } : {})
      };
    });
}

// === Update #042 — ppn DIHAPUS dari SO (pajak hanya di INVOICE); ppn kini
// key KHUSUS PURCHASE (PO tetap ber-PPN). ===
const commonKeys = ['tanggal', 'syaratBayarId', 'currency', 'diskonGlobal', 'keterangan'] as const;
// Update ASAHI (revisi SO): ekspedisi & penjual dihapus dari dokumen SO;
// customerCode = singkatan customer (input manual) → segmen nomor "SO ASI/TBI/2026/001".
// customerCode hanya efektif saat create — backend mengabaikannya saat update
// (bagian dari nomor dokumen, immutable).
const salesKeys = ['pelangganId', 'customerCode', 'tanggalPengiriman', 'alamatPengiriman', 'customerPoNumber', 'customerPoDate'] as const;
// Update ASAHI #3: alamatPengirimanId (gudang tujuan, wajib pilih satu).
// Update #003: ppic dihapus dari form PO.
// Update ASAHI (PPh23/PPN opsional): pilihan pajak hanya untuk PO — boleh
// keduanya, salah satu, atau tidak sama sekali.
// Update #067: picSupplier/picSupplierTelepon — kontak pihak SUPPLIER (field
// aktif saat buat PO; terisi otomatis dari master, bisa disunting per PO).
// picGudang/picGudangTelepon tetap seperti versi sebelumnya (PIC internal).
const purchaseKeys = ['supplierId', 'tanggalKirim', 'alamat', 'alamatPengirimanId', 'ppn', 'ppnApplicable', 'pph23Applicable', 'pph23', 'picGudang', 'picGudangTelepon', 'picSupplier', 'picSupplierTelepon'] as const;

// ── Update #002 — jenis belanja per baris PO (dasar posting COA) ──
export const JENIS_PEMBELIAN_OPTIONS = [
  { id: 'CONSUMABLE', label: 'Consumable' },
  { id: 'PROJECT', label: 'Project' },
  { id: 'ASSET', label: 'Asset' },
  { id: 'ATK', label: 'ATK' }
];
export function jenisPembelianLabel(v?: string | null) {
  return JENIS_PEMBELIAN_OPTIONS.find((o) => o.id === v)?.label ?? v ?? '';
}
export type OrderHeaderKey = (typeof commonKeys)[number] | (typeof salesKeys)[number] | (typeof purchaseKeys)[number];
export type OrderHeader = Record<OrderHeaderKey, string>;
export function newOrderHeader(rates?: { ppn?: string; pph23?: string }): OrderHeader {
  // === Update #050 — tanggal KOSONG saat membuat dokumen baru: user harus
  // memilih sendiri (jangan otomatis terisi tanggal hari ini). Validasi form
  // menuntut tanggal diisi sebelum simpan; orderHeaderFromResponse tetap
  // mengisi tanggal tersimpan saat form edit dibuka. ===
  // AUD-10 (update #04): default ppn/pph23 dari setting global (RATE_PPN /
  // RATE_PPH23) bila caller menyuplai hasil useDefaultTaxRates(); fallback 11/2.
  return Object.fromEntries([...commonKeys, ...salesKeys, ...purchaseKeys].map((key) => [key, key === 'tanggal' ? '' : key === 'currency' ? 'IDR' : key === 'ppn' ? (rates?.ppn ?? '11') : key === 'ppnApplicable' ? 'true' : key === 'pph23Applicable' ? 'false' : key === 'pph23' ? (rates?.pph23 ?? '2') : ''])) as OrderHeader;
}
export function orderHeaderFromResponse(order: OrderResponse): OrderHeader {
  const header = newOrderHeader();
  const record = order as unknown as Record<string, unknown>;
  // === Update #061 — field tarif/persentase dipangkas desimalnya (diskonGlobal
  // kini NOMINAL Rp — Update #086 — pemangkasan tetap aman: backend
  // (Pydantic) menserialisasi Decimal sebagai string "250000.00"; tanpa
  // pemangkasan, input number di form edit/detail tampil desimal locale
  // id-ID). serializeOrderHeader tetap memakai Number() sehingga perbandingan
  // di buildOrderUpdate / orderSaveMismatches tidak berubah perilaku. ===
  const rateKeys: ReadonlySet<string> = new Set(['ppn', 'pph23', 'diskonGlobal']);
  for (const key of Object.keys(header) as OrderHeaderKey[]) {
    const value = record[key];
    header[key] = value == null ? '' : rateKeys.has(key) ? trimDecimalString(value as string | number) : String(value);
    if (key === 'tanggal' || key === 'tanggalPengiriman' || key === 'tanggalKirim' || key === 'customerPoDate') header[key] = header[key].slice(0, 10);
  }
  return header;
}
export function serializeOrderHeader(kind: OrderKind, header: OrderHeader) {
  const result: Record<string, string | number | boolean | null> = {};
  for (const key of [...commonKeys, ...(kind === 'sales' ? salesKeys : purchaseKeys)]) {
    if (key === 'ppn' || key === 'diskonGlobal' || key === 'pph23') {
      // Update #086 — diskonGlobal nominal Rp (tetap Number; tarif ppn/pph23
      // persen seperti sebelumnya).
      if (header[key] !== '') result[key] = Number(header[key]);
    } else if (key === 'ppnApplicable' || key === 'pph23Applicable') {
      // Update ASAHI PPh23-PPN: boolean fields (bukan string).
      result[key] = header[key] === 'true';
    } else if (key === 'picGudang' || key === 'picGudangTelepon' || key === 'picSupplier' || key === 'picSupplierTelepon') {
      // Update #002: kirim string kosong (BUKAN null) — null dianggap "tidak
      // dikirim" oleh backend sehingga pengosongan PIC saat update tidak
      // diproses; '' benar-benar menghapus nilai (strip → None di server).
      // Update #067: PIC Supplier & No. HP Supplier memakai perilaku yang sama.
      result[key] = header[key].trim();
    } else result[key] = header[key].trim() || null;
  }
  return result as Record<string, string | number | boolean | null>;
}

type DetailLike = { barangId?: string | null; itemNama?: string | null; itemSatuan?: string | null; satuanId?: string | null; harga: number | string; qty: number | string; diskon?: number | string | null; salesOrderId?: string | null; jenisPembelian?: string | null; ropItemId?: string | null; pph23Applicable?: boolean | null; pph23?: number | string | null };
function detailSignature(lines: DetailLike[]) {
  // There is no sequence field in the API; response ordering is not a detail edit.
  // Update #002: salesOrderId + jenisPembelian ikut signature — perubahan
  // relasi SO / jenis belanja dihitung sebagai detail change (payload.details dikirim).
  // Update #032: itemNama/itemSatuan/barangId-null ikut signature — perubahan
  // mode baris (master ↔ bebas) dihitung sebagai detail change.
  // Update #037: ropItemId ikut signature — hilangnya link ROP (mis. baris
  // dihapus & ditambah ulang) terdeteksi sebagai detail change.
  // Update #042: field dp per-baris dihapus (baris SO selalu nilai penuh).
  // Update #076: pph23Applicable/pph23 per baris ikut signature — perubahan
  // PPh23 per item terdeteksi sebagai detail change (payload.details dikirim).
  return JSON.stringify(lines.map((line) => JSON.stringify([line.barangId || null, line.itemNama || null, line.itemSatuan || null, line.satuanId || null, Number(line.harga), Number(line.qty), Number(line.diskon ?? 0), line.salesOrderId || null, line.jenisPembelian || null, line.ropItemId || null, !!line.pph23Applicable, Number(line.pph23 ?? 2)])).sort());
}
export function buildOrderUpdate(kind: OrderKind, header: OrderHeader, lines: OrderLine[], original: OrderResponse) {
  const previous = serializeOrderHeader(kind, orderHeaderFromResponse(original));
  const current = serializeOrderHeader(kind, header);
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(current)) if (value !== previous[key]) payload[key] = value;
  const details = serializeOrderLines(lines, kind);
  if (detailSignature(details) !== detailSignature(original.details)) payload.details = details;
  return payload;
}
export function orderSaveMismatches(kind: OrderKind, requested: Record<string, unknown>, saved: OrderResponse): string[] {
  const labels: Record<string, string> = { customerPoNumber: 'Customer PO Number', customerPoDate: 'Customer PO Date', customerCode: 'Singkatan Customer', currency: 'Currency', syaratBayarId: 'Syarat Bayar', alamatPengirimanId: 'Alamat Pengiriman', ppn: 'Tarif PPN', ppnApplicable: 'PPN', pph23Applicable: 'PPh23', pph23: 'Tarif PPh23', picGudang: 'PIC', picGudangTelepon: 'No. Hp', picSupplier: 'PIC Supplier', picSupplierTelepon: 'No. HP Supplier' };
  const actual = serializeOrderHeader(kind, orderHeaderFromResponse(saved));
  const issues: string[] = [];
  for (const [key, value] of Object.entries(requested)) {
    if (key in actual && value !== actual[key]) issues.push(labels[key] || key);
  }
  if (Array.isArray(requested.details) && detailSignature(requested.details as DetailLike[]) !== detailSignature(saved.details)) issues.push('Detail barang / satuan');
  return issues;
}

export async function persistOrder(kind: OrderKind, payload: Record<string, unknown>, id?: string, onSaved?: (order: OrderResponse) => void) {
  const endpoint = orderEndpoint(kind);
  // === Update #086 — payload create SO boleh membawa `penawaranIds: string[]`
  // (multi-penawaran → 1 SO; camelCase alias dari `penawaran_ids` backend)
  // di samping `penawaranId` (sumber primer) — payload dibangun oleh form
  // (order-document-form.tsx) dan diteruskan apa adanya ke endpoint. ===
  if (id) {
    const latest = await api.get<OrderResponse>(`${endpoint}/${id}`);
    if (!canEditOrder(latest.status, kind)) throw new Error(`Dokumen berstatus ${latest.status}. Hanya dokumen DRAFT yang dapat diedit. Muat ulang dokumen.`);
  }
  const saved = id ? await api.put<OrderResponse>(`${endpoint}/${id}`, payload) : await api.post<OrderResponse>(endpoint, { ...payload, autoPostJurnal: false });
  // Keep the ID even if the server ignored fields, so retry cannot create a duplicate.
  onSaved?.(saved);
  return { saved, mismatches: orderSaveMismatches(kind, payload, saved) };
}

export function summarizeOrderTotals(orders: { grandTotal: number | string; currency?: string | null }[]) {
  const totals = new Map<string, number>();
  for (const order of orders) {
    const currency = order.currency || '';
    totals.set(currency, (totals.get(currency) || 0) + Number(order.grandTotal));
  }
  return [...totals].map(([currency, amount]) => (currency ? formatOrderMoney(amount, currency) : `${formatOrderMoney(amount)} (mata uang tidak tersedia)`)).join(' / ') || '-';
}
