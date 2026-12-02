'use client';

/**
 * PRODUKSI — Modul ERP Asahi Books.
 *
 * Sub-page:
 * - 'request-order-part' (ROP): form pre-PO yang diajukan Engineering
 *   sebelum masuk ke Purchasing.
 *
 * Arsitektur MDI tabbed SPA: komponen ini menerima { subPage, refreshKey,
 * formMode, formProps } dari shell (src/app/page.tsx). formMode = formKey
 * tab form ('rop-create' | 'rop-edit' | 'rop-view' | 'rop-cetak').
 *
 * === Update #085 — dashboard ROP: ===
 * - Kolom NO SO digeser ke posisi PERTAMA (sebelum No ROP).
 * - Kolom baru DIBELANJAKAN PO "x/y item" — tampil untuk SEMUA status.
 *   x = item yang seluruh kekurangannya sudah tertutup PO aktif (non-BATAL,
 *   termasuk draft — Opsi A) atau stok gudang mencukupi.
 * - Status baru: DRAFT → PROSES ("Buat ROP") → SELESAI otomatis saat semua
 *   item dibelanjakan. ROP lama DIBUAT (legacy) ditampilkan sebagai Selesai.
 * - Nomor menampilkan revisi: "ROP ASI/2026/001 Rev.2".
 * - Edit: tombol pensil tampil untuk DRAFT dan PROSES (SELESAI terkunci).
 * - Export PDF daftar ROP (mengikuti filter aktif — mirror export Excel,
 *   pola export-rows Pesanan Pembelian #080: render off-screen → jsPDF
 *   A4 landscape).
 */

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Search, Plus, ChevronLeft, ChevronRight, Pencil, Printer, Trash2, Eye, ClipboardList, FileSpreadsheet, FileDown, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, PaginatedResponse, ApiError } from '@/lib/api';
// === Update #076 — export daftar ROP tersimpan ke Excel. ===
import { downloadExcelFile } from '@/lib/excel';
// === Update #085 — export daftar ROP ke PDF (generatePDF A4 landscape). ===
import { formatDate, generatePDF } from '@/lib/pdf-utils';
import { useCompanyInfo } from '@/store/company-store';
import { useERPStore } from '@/store/erp-store';
import { useTabStore } from '@/store/tab-store';
import { useAccessStore } from '@/store/access-store';
import { HardDeleteCancelDialog } from '@/components/erp/hard-delete-cancel-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { RequestOrderPartForm } from '@/components/erp/production/request-order-part-form';
import { RequestOrderPartCetakTab } from '@/components/erp/production/request-order-part-print';
import type { RequestOrderPartListRow, RequestOrderPartStatus, RopExportRow } from '@/types/api';

// ─── Konstanta ───────────────────────────────────────────────────────────────

const PAGE_SIZE = 100;

const PERM = {
  create: 'production.request_order_part.create',
  edit: 'production.request_order_part.edit',
  cancel: 'production.request_order_part.cancel',
  print: 'production.request_order_part.print'
} as const;

// ─── Helpers bersama ─────────────────────────────────────────────────────────

/** === Update #085 — badge status: DRAFT / PROSES / SELESAI. ===
 * DIBUAT = legacy pra-#085 → ditampilkan sebagai "Selesai" (data tidak
 * diubah — hanya tampilan). */
export function RopStatusBadge({ status }: { status: RequestOrderPartStatus }) {
  if (status === 'PROSES') {
    return <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-700">Proses</span>;
  }
  if (status === 'SELESAI' || status === 'DIBUAT') {
    return <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-700">Selesai</span>;
  }
  return <span className="inline-flex items-center rounded-full border border-gray-200 bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-600">Draft</span>;
}

/** === Update #085 — nomor ROP tampilan dengan revisi:
 * "ROP ASI/2026/001" + (rev > 0 → " Rev.N"). Nomor dasar tidak berubah. === */
export function formatRopNo(noRop: string, rev?: number): string {
  return rev && rev > 0 ? `${noRop} Rev.${rev}` : noRop;
}

/** === Update #085 — sel "x/y item" Dibelanjakan PO (semua status). === */
function DibelanjakanCell({ dibelanjakan, total }: { dibelanjakan: number; total: number }) {
  const lengkap = total > 0 && dibelanjakan >= total;
  const mulai = dibelanjakan > 0;
  const cls = lengkap ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : mulai ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-gray-200 bg-gray-50 text-gray-500';
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums ${cls}`} title={`${dibelanjakan} dari ${total} item sudah dibelanjakan PO aktif / tertutup stok gudang`}>
      {dibelanjakan}/{total} item
    </span>
  );
}

function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card className="border-destructive">
      <CardContent className="p-4">
        <p className="text-sm font-medium text-destructive">{message}</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
          Coba Lagi
        </Button>
      </CardContent>
    </Card>
  );
}

function TableSkeletonRows({ cols }: { cols: number }) {
  return (
    <>
      {Array.from({ length: 6 }).map((_, i) => (
        <TableRow key={i}>
          {Array.from({ length: cols }).map((_, j) => (
            <TableCell key={j}>
              <Skeleton className="h-4 w-24" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

function Pagination({ skip, total, onNext, onPrev }: { skip: number; total: number; onNext: () => void; onPrev: () => void }) {
  const currentPage = Math.floor(skip / PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasNext = skip + PAGE_SIZE < total;
  const hasPrev = skip > 0;
  return (
    <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
      <p className="text-sm text-muted-foreground">
        Menampilkan {total === 0 ? 0 : skip + 1}–{Math.min(skip + PAGE_SIZE, total)} dari {total} (Halaman {currentPage} dari {totalPages})
      </p>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={!hasPrev} onClick={onPrev} className="gap-1">
          <ChevronLeft className="h-4 w-4" /> Sebelumnya
        </Button>
        <Button variant="outline" size="sm" disabled={!hasNext} onClick={onNext} className="gap-1">
          Selanjutnya <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function useDebounce(value: string, delay: number) {
  const [debounced, setDebounced] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    timer.current = setTimeout(() => setDebounced(value), delay);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [value, delay]);
  return debounced;
}

// ═════════════════════════════════════════════════════════════════════════════
// List: Request Order Part
// ═════════════════════════════════════════════════════════════════════════════

function RequestOrderPartTab({ refreshKey }: { refreshKey?: number }) {
  const openFormTab = useTabStore((s) => s.openFormTab);
  const refreshListTab = useTabStore((s) => s.refreshListTab);
  const can = useAccessStore((s) => s.can);
  const company = useCompanyInfo();

  const [data, setData] = useState<RequestOrderPartListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  // === Update #076 — export daftar ROP (loading state tombol). ===
  // === Update #085 — bertambah tombol PDF (exportBusy 'excel' | 'pdf'). ===
  const [exportBusy, setExportBusy] = useState<'excel' | 'pdf' | null>(null);
  // Baris untuk render off-screen PDF (non-null hanya selama generate).
  const [pdfRows, setPdfRows] = useState<RopExportRow[] | null>(null);
  const [skip, setSkip] = useState(0);

  const [cancelTarget, setCancelTarget] = useState<RequestOrderPartListRow | null>(null);
  const [canceling, setCanceling] = useState(false);

  const debouncedSearch = useDebounce(search, 300);

  useEffect(() => {
    setSkip(0);
  }, [debouncedSearch, statusFilter]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('skip', String(skip));
      params.set('limit', String(PAGE_SIZE));
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (statusFilter) params.set('status', statusFilter);
      const res = await api.get<PaginatedResponse<RequestOrderPartListRow>>(`/produksi/request-order-part?${params.toString()}`);
      setData(res.data);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Gagal memuat data Request Order Part');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter, skip]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  const openView = useCallback(
    (row: RequestOrderPartListRow) => {
      openFormTab({
        title: formatRopNo(row.noRop, row.rev),
        module: 'production',
        subPage: 'request-order-part',
        formKey: 'rop-view',
        formProps: { ropId: row.id }
      });
    },
    [openFormTab]
  );

  const openEdit = useCallback(
    (row: RequestOrderPartListRow) => {
      openFormTab({
        title: `Edit ${formatRopNo(row.noRop, row.rev)}`,
        module: 'production',
        subPage: 'request-order-part',
        formKey: 'rop-edit',
        formProps: { ropId: row.id }
      });
    },
    [openFormTab]
  );

  const openCetak = useCallback(
    (row: RequestOrderPartListRow) => {
      openFormTab({
        title: `Cetak ${formatRopNo(row.noRop, row.rev)}`,
        module: 'production',
        subPage: 'request-order-part',
        formKey: 'rop-cetak',
        formProps: { ropId: row.id }
      });
    },
    [openFormTab]
  );

  // Hapus / batalkan dokumen dari list (hard delete + alasan).
  const handleCancelDoc = async (reason: string) => {
    if (!cancelTarget) return;
    setCanceling(true);
    try {
      await api.post(`/produksi/request-order-part/${cancelTarget.id}/cancel`, { reason });
      toast.success('Dokumen ROP dibatalkan', { description: `${cancelTarget.noRop} dihapus permanen; jejak tersimpan di modul Histori.` });
      setCancelTarget(null);
      refreshListTab('production', 'request-order-part');
      fetchData();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : 'Gagal membatalkan dokumen');
    } finally {
      setCanceling(false);
    }
  };

  // ═════════════════════════════════════════════════════════════════════
  // === Update #085 — EXPORT DAFTAR ROP KE PDF (mengikuti filter aktif,
  // sama seperti tombol Excel; pola #080: GET export-rows (JSON) → tabel
  // dirender off-screen → generatePDF A4 LANDSCAPE). ===
  // ═════════════════════════════════════════════════════════════════════
  const handleExportPdf = useCallback(async () => {
    if (exportBusy) return;
    setExportBusy('pdf');
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const rows = await api.get<RopExportRow[]>(`/produksi/request-order-part/export-rows${qs}`);
      if (!rows.length) {
        toast.error('Tidak ada data ROP untuk diexport (sesuai filter aktif)');
        return;
      }
      setPdfRows(rows);
      // Tunggu React commit render container off-screen sebelum capture.
      await new Promise((r) => setTimeout(r, 400));
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      await generatePDF('rop-export-pdf-root', `daftar-rop-${stamp}.pdf`, { orientation: 'landscape' });
      toast.success(`Export PDF tersimpan: daftar-rop-${stamp}.pdf`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.detail : 'Gagal export PDF');
    } finally {
      setPdfRows(null);
      setExportBusy(null);
    }
  }, [exportBusy, statusFilter]);

  /** Edit diperbolehkan untuk DRAFT dan PROSES (Update #085 — semua user
   *  dengan permission edit modul Produksi; SELESAI/DIBUAT terkunci). */
  const canEditRow = useCallback((row: RequestOrderPartListRow) => row.status === 'DRAFT' || row.status === 'PROSES', []);

  const LIST_COLS = 10; // NO SO + NO ROP + TANGGAL + PROJECT + MODEL + CUSTOMER + TOTAL ITEM + DIBELANJAKAN + STATUS + AKSI

  return (
    <>
      {/* Toolbar: search + filter status + buat ROP */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-base">Daftar Request Order Part</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              {/* === Update #076 — export daftar ROP tersimpan ke Excel (satu
                  baris per item, semua kolom; mengikuti filter status aktif). === */}
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={exportBusy !== null}
                onClick={() => {
                  setExportBusy('excel');
                  const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
                  downloadExcelFile(`/produksi/request-order-part/export${qs}`, `daftar-rop.xlsx`)
                    .then(() => toast.success('Export daftar ROP berhasil diunduh'))
                    .catch((e: unknown) => toast.error(e instanceof Error ? e.message : 'Gagal mengunduh export'))
                    .finally(() => setExportBusy(null));
                }}
                title="Export semua ROP tersimpan ke Excel (mengikuti filter status)">
                {exportBusy === 'excel' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />} Excel
              </Button>
              {/* === Update #085 — export daftar ROP ke PDF (ringkas per
                  dokumen + kolom Dibelanjakan PO; mengikuti filter status). === */}
              <Button variant="outline" size="sm" className="gap-1.5" disabled={exportBusy !== null} onClick={() => void handleExportPdf()} title="Export daftar ROP (filter aktif) ke PDF — satu baris per dokumen + Dibelanjakan PO">
                {exportBusy === 'pdf' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />} PDF
              </Button>
              {can(PERM.create) && (
                <Button
                  size="sm"
                  className="gap-2"
                  onClick={() =>
                    openFormTab({
                      title: 'ROP Baru',
                      module: 'production',
                      subPage: 'request-order-part',
                      formKey: 'rop-create'
                    })
                  }>
                  <Plus className="h-4 w-4" /> Buat ROP
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 p-0">
          <div className="flex flex-col gap-3 px-6 pb-2 pt-4 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="Cari no ROP / project / model / no SO / customer..." className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Cari Request Order Part" />
            </div>
            {/* === Update #085 — filter status: Draft / Proses / Selesai
                (Selesai mengikutkan dokumen lama DIBUAT). === */}
            <Select value={statusFilter || 'semua'} onValueChange={(v) => setStatusFilter(v === 'semua' ? '' : v)}>
              <SelectTrigger className="w-full sm:w-[160px]" aria-label="Filter status">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="semua">Semua Status</SelectItem>
                <SelectItem value="DRAFT">Draft</SelectItem>
                <SelectItem value="PROSES">Proses</SelectItem>
                <SelectItem value="SELESAI">Selesai</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {/* === Update #085 — NO SO digeser ke posisi PERTAMA
                      (sebelum No ROP — permintaan user). === */}
                  <TableHead className="whitespace-nowrap">No SO</TableHead>
                  <TableHead className="whitespace-nowrap">No ROP</TableHead>
                  <TableHead className="whitespace-nowrap">Tanggal</TableHead>
                  <TableHead className="whitespace-nowrap">Project Name</TableHead>
                  <TableHead className="whitespace-nowrap">Model</TableHead>
                  <TableHead className="whitespace-nowrap">Customer</TableHead>
                  <TableHead className="whitespace-nowrap text-right">Total Item</TableHead>
                  {/* === Update #085 — kolom DIBELANJAKAN PO "x/y item"
                      (tampil untuk semua status). === */}
                  <TableHead className="whitespace-nowrap text-center">Dibelanjakan PO</TableHead>
                  <TableHead className="whitespace-nowrap">Status</TableHead>
                  <TableHead className="whitespace-nowrap text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && <TableSkeletonRows cols={LIST_COLS} />}
                {error && (
                  <TableRow>
                    <TableCell colSpan={LIST_COLS}>
                      <ErrorCard message={error} onRetry={fetchData} />
                    </TableCell>
                  </TableRow>
                )}
                {!loading && !error && data.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={LIST_COLS}>
                      <EmptyState icon={ClipboardList} title="Belum ada Request Order Part" description={search || statusFilter ? 'Tidak ada dokumen yang cocok dengan filter.' : 'Dokumen pre-PO dari Engineering akan tampil di sini.'} action={can(PERM.create) ? { label: 'Buat ROP', onClick: () => openFormTab({ title: 'ROP Baru', module: 'production', subPage: 'request-order-part', formKey: 'rop-create' }) } : undefined} />
                    </TableCell>
                  </TableRow>
                )}
                {!loading &&
                  !error &&
                  data.map((row) => (
                    <TableRow key={row.id} className="cursor-pointer" onClick={() => openView(row)}>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{row.salesOrder?.noPesanan || '-'}</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs font-medium">{formatRopNo(row.noRop, row.rev)}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDate(row.tanggal)}</TableCell>
                      <TableCell className="max-w-[220px] truncate font-medium" title={row.projectName}>
                        {row.projectName || '-'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{row.model || '-'}</TableCell>
                      <TableCell className="max-w-[200px] truncate" title={row.pelanggan?.nama || ''}>
                        {row.pelanggan?.nama || '-'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{row.totalItem}</TableCell>
                      {/* === Update #085 — "x/y item" untuk SEMUA status === */}
                      <TableCell className="whitespace-nowrap text-center">
                        <DibelanjakanCell dibelanjakan={row.itemDibelanjakan ?? 0} total={row.totalItem} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <RopStatusBadge status={row.status} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1">
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground" onClick={() => openView(row)} title="Lihat" aria-label={`Lihat ${row.noRop}`}>
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          {/* === Update #085 — edit untuk DRAFT dan PROSES
                              (SELESAI/DIBUAT terkunci read-only). === */}
                          {canEditRow(row) && can(PERM.edit) && (
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground" onClick={() => openEdit(row)} title="Edit" aria-label={`Edit ${row.noRop}`}>
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {can(PERM.print) && (
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground" onClick={() => openCetak(row)} title="Cetak" aria-label={`Cetak ${row.noRop}`}>
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {can(PERM.cancel) && (
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive" onClick={() => setCancelTarget(row)} title="Hapus / Batalkan Dokumen" aria-label={`Hapus ${row.noRop}`}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>

          {/* Pagination */}
          <div className="border-t px-6 py-4">
            <Pagination skip={skip} total={total} onPrev={() => setSkip(Math.max(0, skip - PAGE_SIZE))} onNext={() => setSkip(skip + PAGE_SIZE)} />
          </div>
        </CardContent>
      </Card>

      {/* Dialog alasan pembatalan dari list */}
      <HardDeleteCancelDialog
        open={!!cancelTarget}
        onOpenChange={(o) => {
          if (!o) setCancelTarget(null);
        }}
        title="Batalkan Dokumen ROP?"
        formLabel={`ROP ${cancelTarget?.noRop || ''}`}
        submitting={canceling}
        onConfirm={handleCancelDoc}
      />

      {/* === Update #085 — container render off-screen untuk export PDF
          daftar ROP (html2canvas capture; absolute jauh di kiri supaya tidak
          terlihat). Hanya ada di DOM saat generatePDF berjalan — mirror
          pola export daftar PO #080. === */}
      {pdfRows && (
        <div id="rop-export-pdf-root" aria-hidden style={{ position: 'absolute', left: '-99999px', top: 0, width: '1400px', background: '#ffffff', padding: '28px 32px', fontFamily: 'Arial, Helvetica, sans-serif' }}>
          {/* Kop laporan */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>{company.name}</div>
            <div style={{ fontSize: 15, fontWeight: 700, marginTop: 8 }}>DAFTAR REQUEST ORDER PART</div>
            <div style={{ fontSize: 11, color: '#555555', marginTop: 4 }}>
              Status: {statusFilter ? (statusFilter === 'DRAFT' ? 'Draft' : statusFilter === 'PROSES' ? 'Proses' : 'Selesai') : 'Semua'} · Total dokumen: {pdfRows.length}
            </div>
            <div style={{ fontSize: 10, color: '#888888', marginTop: 2 }}>Dibelanjakan PO = item dengan seluruh kekurangan tertutup PO aktif (non-BATAL, termasuk draft) atau stok gudang mencukupi · Dicetak: {formatDate(new Date().toISOString())}</div>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <thead>
              <tr>
                {[
                  { t: 'NO SO', w: 130 },
                  { t: 'NO ROP', w: 165 },
                  { t: 'TANGGAL', w: 85 },
                  { t: 'PROJECT NAME', w: 180 },
                  { t: 'MODEL', w: 110 },
                  { t: 'CUSTOMER', w: 180 },
                  { t: 'TOTAL ITEM', w: 80 },
                  { t: 'DIBELANJAKAN PO', w: 115 },
                  { t: 'STATUS', w: 75 }
                ].map((c) => (
                  <th key={c.t} style={{ width: c.w || undefined, border: '1px solid #999999', background: '#F2F2F2', padding: '6px 8px', fontSize: 11, fontWeight: 700, textAlign: c.t === 'TOTAL ITEM' || c.t === 'DIBELANJAKAN PO' ? 'center' : 'left' }}>
                    {c.t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pdfRows.map((r, i) => (
                <tr key={i}>
                  <td style={{ border: '1px solid #CCCCCC', padding: '4px 8px', fontSize: 11, fontFamily: 'monospace' }}>{r.no_so || ''}</td>
                  <td style={{ border: '1px solid #CCCCCC', padding: '4px 8px', fontSize: 11, fontFamily: 'monospace' }}>{r.no_rop || ''}</td>
                  <td style={{ border: '1px solid #CCCCCC', padding: '4px 8px', fontSize: 11 }}>{r.tanggal || ''}</td>
                  <td style={{ border: '1px solid #CCCCCC', padding: '4px 8px', fontSize: 11, wordBreak: 'break-word' }}>{r.project_name || ''}</td>
                  <td style={{ border: '1px solid #CCCCCC', padding: '4px 8px', fontSize: 11, wordBreak: 'break-word' }}>{r.model || ''}</td>
                  <td style={{ border: '1px solid #CCCCCC', padding: '4px 8px', fontSize: 11, wordBreak: 'break-word' }}>{r.customer || ''}</td>
                  <td style={{ border: '1px solid #CCCCCC', padding: '4px 8px', fontSize: 11, textAlign: 'right' }}>{r.total_item}</td>
                  <td style={{ border: '1px solid #CCCCCC', padding: '4px 8px', fontSize: 11, textAlign: 'center' }}>
                    {r.item_dibelanjakan}/{r.total_item} item
                  </td>
                  <td style={{ border: '1px solid #CCCCCC', padding: '4px 8px', fontSize: 11, textAlign: 'center' }}>{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Main Component
// ═════════════════════════════════════════════════════════════════════════════

interface ProductionModuleProps {
  subPage?: string;
  refreshKey?: number;
  formMode?: string;
  formProps?: Record<string, unknown>;
}

export default function ProductionModule({ subPage: propsSubPage, refreshKey, formMode, formProps }: ProductionModuleProps) {
  const activeSubPage = useERPStore((s) => s.activeSubPage);
  const subPage = propsSubPage || activeSubPage || 'request-order-part';

  // ── Form mode: render form di dalam tab ──
  if (formMode) {
    const ropId = formProps?.ropId as string | undefined;

    if (formMode === 'rop-create') {
      return <RequestOrderPartForm mode="create" />;
    }
    if (formMode === 'rop-edit') {
      if (!ropId) {
        return <div className="p-6 text-sm text-muted-foreground">ID ROP tidak ditemukan. Tutup tab ini dan coba lagi.</div>;
      }
      return <RequestOrderPartForm mode="edit" ropId={ropId} />;
    }
    if (formMode === 'rop-view') {
      if (!ropId) {
        return <div className="p-6 text-sm text-muted-foreground">ID ROP tidak ditemukan. Tutup tab ini dan coba lagi.</div>;
      }
      return <RequestOrderPartForm mode="view" ropId={ropId} />;
    }
    if (formMode === 'rop-cetak') {
      if (!ropId) {
        return <div className="p-6 text-sm text-muted-foreground">ID ROP tidak ditemukan. Tutup tab ini dan coba lagi.</div>;
      }
      return <RequestOrderPartCetakTab id={ropId} />;
    }
    return null;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Request Order Part</h1>
        <p className="text-muted-foreground">Form pre-PO yang diajukan Engineering sebelum masuk ke Purchasing</p>
      </div>

      {subPage === 'request-order-part' && <RequestOrderPartTab refreshKey={refreshKey} />}
    </div>
  );
}
