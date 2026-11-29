'use client';

import { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent } from '@/components/ui/card';
import { Printer, Download, AlertCircle } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { generatePDF, fileSafeNo } from '@/lib/pdf-utils';
// Update #002: label jenis belanja (CONSUMABLE → "Consumable") untuk kolom cetak PO
import { jenisPembelianLabel } from '@/lib/order-documents';
import { FormTabShell } from '@/components/erp/form-tab-shell';
import { PembelianPDFTemplate, PenerimaanPDFTemplate, InvoicePembelianPDFTemplate, ReturPembelianPDFTemplate, LppbPDFTemplate, type PembelianData, type PenerimaanData, type InvoicePembelianData, type ReturPembelianData, type PembelianDetailRow, type PenerimaanDetailRow, type ReturDetailRow, type BiayaTambahan, type LppbData, type LppbDetailRow } from '@/components/erp/purchasing/pdf-templates';
import type { PurchaseOrderResponse, PurchaseInvoiceResponse, PurchaseReturResponse, PenerimaanBarangResponse, MataUangResponse, LppbResponse } from '@/types/api';

// ─── Shared error card ──────────────────────────────────────────────────────

function CetakError({ message }: { message: string }) {
  return (
    <Card className="border-destructive">
      <CardContent className="flex items-start gap-3 p-4">
        <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-medium text-destructive">Gagal memuat dokumen</p>
          <p className="text-xs text-muted-foreground mt-1">{message}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function CetakLoading() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-[600px] w-full" />
    </div>
  );
}

// ─── 1. Pesanan Pembelian Cetak ─────────────────────────────────────────────

function mapPembelianData(d: PurchaseOrderResponse): PembelianData {
  return {
    nomor: d.noPesanan || '',
    tanggal: d.tanggal || '',
    tanggalKirim: d.tanggalKirim || '',
    kepada: d.supplier?.nama || '',
    alamat: d.alamat || '',
    // Update ASAHI (cetak PO): kontak supplier di bawah "Nama Pemasok".
    // === Update #067 — pakai SNAPSHOT PIC Supplier & No. HP per-PO (field
    // aktif di form PO saat ini); PO lama yang belum punya snapshot fallback
    // ke Kontak Person / Telepon live master supplier (tampilan lama tetap). ===
    kontakPerson: d.picSupplier || d.supplier?.kontakPerson || '',
    noContact: d.picSupplierTelepon || d.supplier?.telepon || '',
    // Update ASAHI #3: mata uang pilihan saat input PO + alamat pengiriman
    mataUang: d.currency || 'IDR',
    alamatPengiriman: d.alamatPengiriman || '',
    // Update #003: ppic dihapus dari form/cetak PO
    // Update #002: snapshot PIC Gudang untuk cetak PO
    picGudang: d.picGudang || '',
    picGudangTelepon: d.picGudangTelepon || '',
    detail: (d.details || []).map<PembelianDetailRow>((r) => ({
      id: r.id,
      // === Update #076 — baris item bebas (barang NULL): tampilkan nama
      // snapshot itemNama (jasa/teks bebas di luar master barang).
      // === Update #077 — PREFERENSI OVERRIDE item_nama: baris PO hasil alur
      // Detail ROP bisa punya nama khusus (beda dari nama master barang) —
      // nama master hanya fallback. ===
      barang: r.itemNama || r.barang?.nama || '',
      harga: Number(r.harga) || 0,
      qty: Number(r.qty) || 0,
      diskon: Number(r.diskon) || 0,
      satuan: r.satuan?.nama || r.itemSatuan || '',
      // Update #002: kolom Ket. SO + Jenis Belanja per baris
      so: r.salesOrder?.noPesanan || '',
      jenis: jenisPembelianLabel(r.jenisPembelian)
    })),
    biayaTambahan: (d.biayaTambahan || []).map<BiayaTambahan>((b) => ({
      id: b.id,
      nama: b.nama || '',
      jumlah: Number(b.jumlah) || 0
    })),
    keterangan: d.keterangan || '',
    diskonGlobal: Number(d.diskonGlobal) || 0,
    ppn: Number(d.ppn) || 0,
    // === Update ASAHI — pilihan PPh23/PPN saat input PO (opsional) ===
    ppnApplicable: d.ppnApplicable ?? true,
    pph23Applicable: d.pph23Applicable ?? false,
    pph23: Number(d.pph23) || 0,
    // === Update #076 — total TERSIMPAN backend (PPh23 per item akurat). ===
    subTotal: Number(d.subTotal) || 0,
    totalDiskon: Number(d.totalDiskon) || 0,
    totalPpn: Number(d.totalPpn) || 0,
    totalPph23: Number(d.totalPph23) || 0,
    totalBiayaTambahan: Number(d.totalBiayaTambahan) || 0,
    grandTotal: Number(d.grandTotal) || 0
  };
}

export function PesananPembelianCetakTab({ id }: { id: string }) {
  const [data, setData] = useState<PembelianData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const elementId = `pdf-po-${id}`;

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<PurchaseOrderResponse>(`/pembelian/purchase-order/${id}`);
      // Update ASAHI #3: lengkapi label mata uang ("USD — US Dollar") bila
      // master mata uang tersedia; gagal memuat → tampilkan kode saja.
      const kodeMataUang = res.currency || 'IDR';
      let mataUangLabel = kodeMataUang;
      try {
        const currencies = await api.get<MataUangResponse[]>('/master/mata-uang');
        const found = currencies.find((row) => row.kode === kodeMataUang);
        if (found) mataUangLabel = found.nama ? `${found.kode} — ${found.nama}` : found.kode;
      } catch {
        /* label fallback: kode mata uang saja */
      }
      setData({ ...mapPembelianData(res), mataUang: kodeMataUang, mataUangLabel });
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Gagal memuat data');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleDownload = useCallback(async () => {
    if (!data) return;
    setDownloading(true);
    try {
      // Update ASAHI: judul "Purchase Order" + nomor baru "PO ASI/2026/001"
      // mengandung '/' yang tidak valid untuk nama file → strip prefix PO dan
      // ganti '/' dengan '-' (contoh: "Purchase-Order-ASI-2026-001.pdf").
      const fileNomor = data.nomor ? data.nomor.replace(/^PO\s+/, '').replace(/\//g, '-') : '';
      await generatePDF(elementId, `Purchase-Order-${fileNomor || id}.pdf`);
    } finally {
      setDownloading(false);
    }
  }, [data, elementId, id]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  return (
    <FormTabShell title={`Cetak Pesanan Pembelian${data ? ` — ${data.nomor}` : ''}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={handlePrint} disabled={loading || !!error}>
            <Printer className="mr-1.5 h-4 w-4" /> Cetak
          </Button>
          <Button size="sm" onClick={handleDownload} disabled={loading || !!error || downloading}>
            <Download className="mr-1.5 h-4 w-4" /> {downloading ? 'Memproses…' : 'Download PDF'}
          </Button>
        </div>
        {loading ? (
          <CetakLoading />
        ) : error ? (
          <CetakError message={error} />
        ) : (
          data && (
            <div className="overflow-x-auto border rounded-md bg-white">
              <div id={elementId} className="inline-block">
                <PembelianPDFTemplate data={data} />
              </div>
            </div>
          )
        )}
      </div>
    </FormTabShell>
  );
}

// ─── 2. Penerimaan Barang Cetak ─────────────────────────────────────────────

function mapPenerimaanData(d: PenerimaanBarangResponse): PenerimaanData {
  return {
    nomor: d.noForm || '',
    tanggal: d.tanggal || '',
    kepada: d.supplier?.nama || '',
    alamat: d.alamat || '',
    detail: (d.details || []).map<PenerimaanDetailRow>((r) => ({
      id: r.id,
      // === Update #077 — preferensi nama override item_nama (nama khusus
      // baris PO sumber — mis. hasil alur Detail ROP); fallback master. ===
      barang: r.itemNama || r.barang?.nama || '',
      qty: Number(r.qty) || 0,
      satuan: r.satuan?.nama || r.itemSatuan || ''
    })),
    keterangan: d.keterangan || ''
  };
}

export function PenerimaanCetakTab({ id }: { id: string }) {
  const [data, setData] = useState<PenerimaanData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const elementId = `pdf-penerimaan-${id}`;

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<PenerimaanBarangResponse>(`/pembelian/penerimaan/${id}`);
      setData(mapPenerimaanData(res));
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Gagal memuat data');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleDownload = useCallback(async () => {
    if (!data) return;
    setDownloading(true);
    try {
      // Update ASAHI: nomor pola baru "PB ASI/2026/001" → sanitasi nama file.
      await generatePDF(elementId, `Penerimaan-${fileSafeNo(data.nomor || id)}.pdf`);
    } finally {
      setDownloading(false);
    }
  }, [data, elementId, id]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  return (
    <FormTabShell title={`Cetak Penerimaan Barang${data ? ` — ${data.nomor}` : ''}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={handlePrint} disabled={loading || !!error}>
            <Printer className="mr-1.5 h-4 w-4" /> Cetak
          </Button>
          <Button size="sm" onClick={handleDownload} disabled={loading || !!error || downloading}>
            <Download className="mr-1.5 h-4 w-4" /> {downloading ? 'Memproses…' : 'Download PDF'}
          </Button>
        </div>
        {loading ? (
          <CetakLoading />
        ) : error ? (
          <CetakError message={error} />
        ) : (
          data && (
            <div className="overflow-x-auto border rounded-md bg-white">
              <div id={elementId} className="inline-block">
                <PenerimaanPDFTemplate data={data} />
              </div>
            </div>
          )
        )}
      </div>
    </FormTabShell>
  );
}

// ─── 3. Invoice Pembelian Cetak ─────────────────────────────────────────────

function mapInvoicePembelianData(d: PurchaseInvoiceResponse): InvoicePembelianData {
  return {
    nomor: d.noForm || '',
    noFaktur: d.noFaktur || '',
    tanggal: d.tanggal || '',
    dari: d.supplier?.nama || '',
    alamat: d.alamat || '',
    detail: (d.details || []).map<PembelianDetailRow>((r) => ({
      id: r.id,
      // === Update #077 — preferensi nama override item_nama (nama khusus
      // baris PO sumber — mis. hasil alur Detail ROP); fallback master. ===
      barang: r.itemNama || r.barang?.nama || '',
      harga: Number(r.harga) || 0,
      qty: Number(r.qty) || 0,
      diskon: Number(r.diskon) || 0,
      // Update #5: nama satuan per baris (PurchaseInvoiceDetailResponse.satuanNama;
      // fallback nested satuan objek Phase D).
      satuan: r.satuanNama ?? r.satuan?.nama ?? null
    })),
    biayaTambahan: (d.biayaTambahan || []).map<BiayaTambahan>((b) => ({
      id: b.id,
      nama: b.nama || '',
      jumlah: Number(b.jumlah) || 0
    })),
    keterangan: d.keterangan || '',
    diskonGlobal: Number(d.diskonGlobal) || 0,
    ppn: Number(d.ppn) || 0,
    // === Update #053 — PPh23 + total TERSIMPAN ikut dikirim ke template
    // cetak: baris PPh23 tampil bila invoice dibuat dengan PPh23 aktif,
    // baris PPN hilang bila PPN dimatikan, dan semua angka ringkasan
    // (termasuk terbilang) memakai nilai yang tersimpan di backend. ===
    ppnApplicable: d.ppnApplicable ?? true,
    pph23Applicable: d.pph23Applicable ?? false,
    pph23: Number(d.pph23) || 0,
    subTotal: Number(d.subTotal) || 0,
    totalDiskon: Number(d.totalDiskon) || 0,
    totalPpn: Number(d.totalPpn) || 0,
    totalPph23: Number(d.totalPph23) || 0,
    totalBiayaTambahan: Number(d.totalBiayaTambahan) || 0,
    grandTotal: Number(d.grandTotal) || 0
  };
}

export function InvoicePembelianCetakTab({ id }: { id: string }) {
  const [data, setData] = useState<InvoicePembelianData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const elementId = `pdf-invoice-pembelian-${id}`;

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<PurchaseInvoiceResponse>(`/pembelian/purchase-invoice/${id}`);
      setData(mapInvoicePembelianData(res));
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Gagal memuat data');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleDownload = useCallback(async () => {
    if (!data) return;
    setDownloading(true);
    try {
      // Update ASAHI: nomor pola baru "PINV ASI/2026/001" → sanitasi nama file.
      await generatePDF(elementId, `Invoice-Pembelian-${fileSafeNo(data.nomor || id)}.pdf`);
    } finally {
      setDownloading(false);
    }
  }, [data, elementId, id]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  return (
    <FormTabShell title={`Cetak Invoice Pembelian${data ? ` — ${data.nomor}` : ''}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={handlePrint} disabled={loading || !!error}>
            <Printer className="mr-1.5 h-4 w-4" /> Cetak
          </Button>
          <Button size="sm" onClick={handleDownload} disabled={loading || !!error || downloading}>
            <Download className="mr-1.5 h-4 w-4" /> {downloading ? 'Memproses…' : 'Download PDF'}
          </Button>
        </div>
        {loading ? (
          <CetakLoading />
        ) : error ? (
          <CetakError message={error} />
        ) : (
          data && (
            <div className="overflow-x-auto border rounded-md bg-white">
              <div id={elementId} className="inline-block">
                <InvoicePembelianPDFTemplate data={data} />
              </div>
            </div>
          )
        )}
      </div>
    </FormTabShell>
  );
}

// ─── 4. Retur Pembelian Cetak ───────────────────────────────────────────────

function mapReturPembelianData(d: PurchaseReturResponse): ReturPembelianData {
  return {
    nomor: d.noRetur || '',
    tanggal: d.tanggal || '',
    noReferensi: d.purchaseOrder?.noPesanan || '',
    kepada: d.supplier?.nama || '',
    alamat: d.alamat || '',
    detail: (d.details || []).map<ReturDetailRow>((r) => ({
      id: r.id,
      // === Update #077 — preferensi nama override item_nama bila ada. ===
      barang: r.itemNama || r.barang?.nama || '',
      harga: Number(r.harga) || 0,
      qty: Number(r.qty) || 0,
      // Update #5: nama satuan per baris dari backend (PurchaseReturDetailResponse.satuan).
      satuan: r.satuan ?? null
    })),
    keterangan: d.keterangan || '',
    ppn: Number(d.ppn) || 0
  };
}

export function ReturPembelianCetakTab({ id }: { id: string }) {
  const [data, setData] = useState<ReturPembelianData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const elementId = `pdf-retur-pembelian-${id}`;

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<PurchaseReturResponse>(`/pembelian/purchase-retur/${id}`);
      setData(mapReturPembelianData(res));
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Gagal memuat data');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleDownload = useCallback(async () => {
    if (!data) return;
    setDownloading(true);
    try {
      // Update ASAHI: nomor pola baru "RET-B ASI/2026/001" → sanitasi nama file.
      await generatePDF(elementId, `Retur-Pembelian-${fileSafeNo(data.nomor || id)}.pdf`);
    } finally {
      setDownloading(false);
    }
  }, [data, elementId, id]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  return (
    <FormTabShell title={`Cetak Retur Pembelian${data ? ` — ${data.nomor}` : ''}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={handlePrint} disabled={loading || !!error}>
            <Printer className="mr-1.5 h-4 w-4" /> Cetak
          </Button>
          <Button size="sm" onClick={handleDownload} disabled={loading || !!error || downloading}>
            <Download className="mr-1.5 h-4 w-4" /> {downloading ? 'Memproses…' : 'Download PDF'}
          </Button>
        </div>
        {loading ? (
          <CetakLoading />
        ) : error ? (
          <CetakError message={error} />
        ) : (
          data && (
            <div className="overflow-x-auto border rounded-md bg-white">
              <div id={elementId} className="inline-block">
                <ReturPembelianPDFTemplate data={data} />
              </div>
            </div>
          )
        )}
      </div>
    </FormTabShell>
  );
}

// ─── 5. LPPB Cetak (Update ASAHI #005) ──────────────────────────────────────

function mapLppbData(d: LppbResponse): LppbData {
  return {
    nomor: d.noForm || '',
    tanggal: d.tanggal || '',
    revisi: d.revisi || '',
    noFormat: d.noFormat || '',
    tanggalTerima: d.tanggalTerima || '',
    noPo: d.purchaseOrder?.noPesanan || '',
    noDo: d.nomorDo || '',
    noRi: d.nomorRi || '',
    proyek: d.proyek || '',
    supplier: d.supplier?.nama || '',
    keterangan: d.keterangan || '',
    mengetahuiJabatan: d.mengetahuiJabatan || '',
    mengetahuiNama: d.mengetahuiNama || '',
    detail: (d.details || [])
      .slice()
      .sort((a, b) => a.urutan - b.urutan)
      .map<LppbDetailRow>((r) => ({
        id: r.id,
        urutan: r.urutan,
        isJasa: !r.barangId && !r.purchaseOrderDetailId,
        kodeMaterial: r.kodeMaterial || '',
        deskripsiSpesifikasi: r.deskripsiSpesifikasi || '',
        satuan: r.satuan || '',
        qtyPo: Number(r.qtyPo) || 0,
        qtyPenerimaan: Number(r.qtyPenerimaan) || 0,
        qtyBaik: Number(r.qtyBaik) || 0,
        qtyTidakBaik: Number(r.qtyTidakBaik) || 0,
        qtySudahDiterima: Number(r.qtySudahDiterima) || 0,
        qtyBelumDiterima: Number(r.qtyBelumDiterima) || 0
      }))
  };
}

export function LppbCetakTab({ id }: { id: string }) {
  const [data, setData] = useState<LppbData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const elementId = `pdf-lppb-${id}`;

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<LppbResponse>(`/pembelian/lppb/${id}`);
      setData(mapLppbData(res));
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Gagal memuat data');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleDownload = useCallback(async () => {
    if (!data) return;
    setDownloading(true);
    try {
      await generatePDF(elementId, `LPPB-${fileSafeNo(data.nomor || id)}.pdf`);
    } finally {
      setDownloading(false);
    }
  }, [data, elementId, id]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  return (
    <FormTabShell title={`Cetak LPPB${data ? ` — ${data.nomor}` : ''}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={handlePrint} disabled={loading || !!error}>
            <Printer className="mr-1.5 h-4 w-4" /> Cetak
          </Button>
          <Button size="sm" onClick={handleDownload} disabled={loading || !!error || downloading}>
            <Download className="mr-1.5 h-4 w-4" /> {downloading ? 'Memproses…' : 'Download PDF'}
          </Button>
        </div>
        {loading ? (
          <CetakLoading />
        ) : error ? (
          <CetakError message={error} />
        ) : (
          data && (
            <div className="overflow-x-auto border rounded-md bg-white">
              <div id={elementId} className="inline-block">
                <LppbPDFTemplate data={data} />
              </div>
            </div>
          )
        )}
      </div>
    </FormTabShell>
  );
}
