'use client';
import { loadSystemCOA } from '@/lib/coa';

import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { useERPStore } from '@/store/erp-store';
import { useTabStore } from '@/store/tab-store';
import { useAccessStore } from '@/store/access-store';
// Dialog is only used for PDF preview (not create/edit)
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchableDropdown } from '@/components/ui/searchable-dropdown';
import { Skeleton } from '@/components/ui/skeleton';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
// === Update #081 — CurrencyInput untuk dialog edit nominal Pembayaran ===
import { CurrencyInput } from '@/components/ui/currency-input';
// === Update #082 — normalisasi Decimal-string backend ("50000.00" → "50000")
// untuk nilai rincian dialog Edit Nominal. ===
import { trimDecimalString } from '@/lib/money';
import { formatRp, formatDate, generatePDF } from '@/lib/pdf-utils';
import { TransferBankPDFTemplate, PembayaranKasPDFTemplate, PenerimaanKasPDFTemplate, RincianPembayaranPDFTemplate, RincianPenerimaanPDFTemplate, VoucherMemorialPDFTemplate, type TransferBankData, type PembayaranKasData, type PenerimaanKasData, type RincianPembayaranData, type RincianPembayaranItem, type RincianPenerimaanData, type RincianPenerimaanItem, type VoucherMemorialData } from '@/components/erp/cash-bank/pdf-templates';
import { FormTabShell } from '@/components/erp/form-tab-shell';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { api, PaginatedResponse, ApiError, downloadFile } from '@/lib/api';
// === Update #044 — Voucher Memorial (Gagal Tagih / penghapusan piutang) ===
import { voucherMemorialApi } from '@/lib/voucher-memorial-api';
import type { KasBankAkunResponse, COADropdownResponse, PembayaranKasResponse, PenerimaanKasResponse, TransferBankResponse, HardDeleteResponse, VoucherMemorialResponse, PembayaranEditNominalRequest } from '@/types/api';
import { HardDeleteCancelDialog } from '@/components/erp/hard-delete-cancel-dialog';
import { Wallet, Building2, ArrowRightLeft, Plus, Download, Printer, X, Search, ChevronLeft, ChevronRight, Loader2, Pencil, Undo2, BookX, FileSpreadsheet, CheckCircle2, Coins, type LucideIcon } from 'lucide-react';
import RekonsiliasiBankTab from '@/components/erp/cash-bank/rekonsiliasi-bank';
// === Update #072 — Outstanding Memorial (uraian hutang & piutang;
// pengganti tab Voucher Memorial). ===
import OutstandingMemorialTab from '@/components/erp/cash-bank/outstanding-memorial';
import PembayaranForm from '@/components/erp/cash-bank/forms/pembayaran-form';
import PenerimaanForm from '@/components/erp/cash-bank/forms/penerimaan-form';
import TransferBankForm from '@/components/erp/cash-bank/forms/transfer-bank-form';
import { JenisTransaksiBadge } from '@/components/erp/cash-bank/forms/jenis-transaksi-selector';
import { WorkflowStateBadge, WorkflowActionsCell, WorkflowBadgeWithHistory } from '@/components/erp/workflow-components';
import { useWorkflowStates } from '@/lib/use-workflow-states';
import type { WorkflowResponse } from '@/types/api';

// ─── Constants ───────────────────────────────────────────────────────────

const PAGE_SIZE = 100;

// === Update #082 — FIX bug perhitungan dialog Edit Nominal (#081). ===
// Rincian dari backend memuat Decimal-string ("50000.00"); parse lama
// parseInt(nilai.replace(/\D/g, '')) ikut membuang TITIK DESIMAL sehingga
// "50000.00" → 5000000 (×100). Akibatnya "Total baru" di dialog salah
// (mis. 50.000 + 20.000 + 150.000 tampil Rp 22.000.000) DAN nilai yang
// dikirim ke backend ikut ×100 — termasuk saat salah satu baris
// dikurangi/ditambah (baris yang tidak disentuh tetap salah). Parse
// canonical ini menjaga desimal dan dipakai di total, validasi & submit.
const parseNilaiCanonical = (v: string | null | undefined): number => {
  const n = parseFloat(String(v ?? '').replace(/,/g, '.'));
  return Number.isFinite(n) ? n : 0;
};

// ─── Shared UI ─────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case 'SELESAI':
      return <Badge className="border-emerald-200 bg-emerald-100 text-emerald-700 hover:bg-emerald-100">Selesai</Badge>;
    case 'DRAFT':
      return <Badge className="border-yellow-200 bg-yellow-100 text-yellow-700 hover:bg-yellow-100">Draft</Badge>;
    case 'DIPROSES':
      return <Badge className="border-blue-200 bg-blue-100 text-blue-700 hover:bg-blue-100">Diproses</Badge>;
    case 'BATAL':
      return <Badge className="border-red-200 bg-red-100 text-red-700 hover:bg-red-100">Batal</Badge>;
    default:
      return <Badge variant="secondary">{status}</Badge>;
  }
}

interface SummaryCardProps {
  icon: LucideIcon;
  label: string;
  value: string;
  iconBgColor: string;
  iconColor: string;
  loading?: boolean;
}

function SummaryCard({ icon: Icon, label, value, iconBgColor, iconColor, loading }: SummaryCardProps) {
  return (
    <Card>
      <CardContent className="flex items-center gap-4 py-4">
        <div className={cn(`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${iconBgColor}`)}>
          <Icon className={cn(`h-6 w-6 ${iconColor}`)} />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground truncate">{label}</p>
          {loading ? <Skeleton className="mt-1 h-6 w-28" /> : <p className="mt-0.5 text-xl font-bold tracking-tight truncate">{value}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function Req({ label }: { label: string }) {
  return (
    <Label className="text-xs font-medium">
      {label} <span className="text-destructive">*</span>
    </Label>
  );
}

function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return <p className="text-xs text-destructive mt-1">{msg}</p>;
}

function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card className="border-destructive">
      <CardContent className="p-4">
        <p className="text-sm text-destructive font-medium">{message}</p>
        <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
          Coba Lagi
        </Button>
      </CardContent>
    </Card>
  );
}

// ─── Pagination Component ────────────────────────────────────────────────

function Pagination({ skip, total, onNext, onPrev }: { skip: number; total: number; onNext: () => void; onPrev: () => void }) {
  const currentPage = Math.floor(skip / PAGE_SIZE) + 1;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const hasNext = skip + PAGE_SIZE < total;
  const hasPrev = skip > 0;
  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">
        Menampilkan {skip + 1}–{Math.min(skip + PAGE_SIZE, total)} dari {total} (Halaman {currentPage} dari {totalPages})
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

// ─── Table Skeleton ──────────────────────────────────────────────────────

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

// ─── History Table (Pembayaran / Penerimaan) ─────────────────────────────

function HistoryTable({
  type,
  data,
  loading,
  error,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  kasBankFilter,
  onKasBankFilterChange,
  dateFrom,
  onDateFromChange,
  dateTo,
  onDateToChange,
  skip,
  total,
  onPrev,
  onNext,
  onRetry,
  kasBankOptions,
  onCancel,
  onEdit,
  onCetak,
  onEditNominal,
  showAlasanEdit,
  workflowStates,
  onWorkflowDone,
  jenisFilter,
  onJenisFilterChange
}: {
  type: 'pembayaran' | 'penerimaan';
  data: PembayaranKasResponse[] | PenerimaanKasResponse[];
  loading: boolean;
  error: string | null;
  search: string;
  onSearchChange: (v: string) => void;
  statusFilter: string;
  onStatusFilterChange: (v: string) => void;
  kasBankFilter: string;
  onKasBankFilterChange: (v: string) => void;
  dateFrom: string;
  onDateFromChange: (v: string) => void;
  dateTo: string;
  onDateToChange: (v: string) => void;
  skip: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  onRetry: () => void;
  kasBankOptions: KasBankAkunResponse[];
  onCancel?: (id: string) => void;
  onEdit?: (id: string) => void;
  onCetak?: (id: string) => void;
  /** === Update #081 — edit nominal (rincian) + alasan edit di kolom Aksi. */
  onEditNominal?: (row: PembayaranKasResponse) => void;
  /** === Update #081 — kolom "Alasan Edit" (hanya tab Pembayaran). */
  showAlasanEdit?: boolean;
  workflowStates?: Record<string, WorkflowResponse>;
  onWorkflowDone?: () => void;
  /** Update #02 — filter jenis transaksi */
  jenisFilter?: string;
  onJenisFilterChange?: (v: string) => void;
}) {
  const label = type === 'pembayaran' ? 'Pembayaran' : 'Penerimaan';
  const hasActions = !!(onCancel || onEdit || onCetak || onEditNominal);
  const hasWorkflow = !!workflowStates;
  const hasJenis = !!onJenisFilterChange;
  const hasAlasanEdit = !!showAlasanEdit;
  const cols = (hasActions ? 1 : 0) + (hasWorkflow ? 1 : 0) + (hasAlasanEdit ? 1 : 0) + 5 + (hasJenis ? 1 : 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Riwayat {label}</CardTitle>
        <CardDescription>Daftar seluruh transaksi {label.toLowerCase()} yang telah dicatat</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Filters */}
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="flex-1 min-w-[200px]">
            <Label className="text-xs text-muted-foreground">Cari</Label>
            <div className="relative mt-1">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input placeholder="Cari no dokumen/bukti..." value={search} onChange={(e) => onSearchChange(e.target.value)} className="pl-8 h-9 text-sm" />
            </div>
          </div>
          <div className="w-full sm:w-36">
            <Label className="text-xs text-muted-foreground">Status</Label>
            <Select value={statusFilter} onValueChange={onStatusFilterChange}>
              <SelectTrigger className="mt-1 h-9 text-sm">
                <SelectValue placeholder="Semua" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua</SelectItem>
                <SelectItem value="DRAFT">Draft</SelectItem>
                <SelectItem value="SELESAI">Selesai</SelectItem>
                <SelectItem value="BATAL">Batal</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {/* Update #02 — filter jenis transaksi */}
          {hasJenis && (
            <div className="w-full sm:w-48">
              <Label className="text-xs text-muted-foreground">Jenis Transaksi</Label>
              <Select value={jenisFilter || 'ALL'} onValueChange={(v) => onJenisFilterChange?.(v === 'ALL' ? '' : v)}>
                <SelectTrigger className="mt-1 h-9 text-sm">
                  <SelectValue placeholder="Semua" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Semua</SelectItem>
                  <SelectItem value="PELUNASAN_INVOICE">Pembayaran Invoice</SelectItem>
                  <SelectItem value="TRANSAKSI_LAINNYA">Pembayaran Lainnya</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="w-full sm:w-40">
            <Label className="text-xs text-muted-foreground">Kas/Bank</Label>
            <SearchableDropdown value={kasBankFilter} onValueChange={onKasBankFilterChange} options={kasBankOptions.map((opt) => ({ id: opt.id, label: opt.akunPerkiraan?.nama || opt.nama }))} placeholder="Semua Kas/Bank" allOption={{ id: '', label: 'Semua Kas/Bank' }} className="h-8 text-xs w-[200px]" />
          </div>
          <div className="w-full sm:w-36">
            <Label className="text-xs text-muted-foreground">Dari Tanggal</Label>
            <Input type="date" value={dateFrom} onChange={(e) => onDateFromChange(e.target.value)} className="mt-1 h-9 text-sm" />
          </div>
          <div className="w-full sm:w-36">
            <Label className="text-xs text-muted-foreground">Sampai Tanggal</Label>
            <Input type="date" value={dateTo} onChange={(e) => onDateToChange(e.target.value)} className="mt-1 h-9 text-sm" />
          </div>
        </div>

        {/* Error */}
        {error && !loading && <ErrorCard message={error} onRetry={onRetry} />}

        {/* Table */}
        {!error && (
          <div className="max-h-96 overflow-y-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead className="whitespace-nowrap">Tanggal</TableHead>
                  <TableHead className="whitespace-nowrap">No. Dokumen</TableHead>
                  <TableHead className="whitespace-nowrap">Kas/Bank</TableHead>
                  <TableHead className="whitespace-nowrap text-right">Total Nilai</TableHead>
                  <TableHead className="whitespace-nowrap">Status</TableHead>
                  {/* Update #02 — kolom jenis transaksi */}
                  {hasJenis && <TableHead className="whitespace-nowrap">Jenis Transaksi</TableHead>}
                  {/* === Update #081 — kolom Alasan Edit (tab Pembayaran): alasan
                      kenapa nominal dokumen diedit (#081) + tanggal edit. */}
                  {hasAlasanEdit && <TableHead className="whitespace-nowrap">Alasan Edit</TableHead>}
                  {hasWorkflow && <TableHead className="whitespace-nowrap text-center">Persetujuan</TableHead>}
                  {hasActions && <TableHead className="whitespace-nowrap text-center">Aksi</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableSkeletonRows cols={cols} />
                ) : data.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={cols} className="h-24 text-center text-muted-foreground text-sm">
                      Belum ada data
                    </TableCell>
                  </TableRow>
                ) : (
                  data.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-nowrap text-sm">{formatDate(row.tanggal)}</TableCell>
                      <TableCell className="whitespace-nowrap font-medium text-sm">{row.noBukti}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm">{row.kasBank?.akunPerkiraan?.nama || row.kasBank?.nama || '-'}</TableCell>
                      <TableCell className="whitespace-nowrap text-right font-mono text-sm font-medium">{formatRp(Number(row.totalNilai) || 0)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusBadge status={row.status} />
                      </TableCell>
                      {/* Update #02 — kolom jenis transaksi */}
                      {hasJenis && (
                        <TableCell className="whitespace-nowrap">
                          <JenisTransaksiBadge jenis={row.jenisTransaksi || 'TRANSAKSI_LAINNYA'} />
                        </TableCell>
                      )}
                      {/* === Update #081 — kolom Alasan Edit: alasan + (tgl, pelaku).
                          Kosong = belum pernah diedit. */}
                      {hasAlasanEdit && (
                        <TableCell className="text-xs text-muted-foreground">
                          {(() => {
                            const p = row as PembayaranKasResponse;
                            if (!p.alasanEdit) return <span className="text-muted-foreground/60">—</span>;
                            return (
                              <div className="max-w-[220px]">
                                <div className="whitespace-normal" title={p.alasanEdit}>
                                  {p.alasanEdit}
                                </div>
                                {p.editedAt && (
                                  <div className="text-[10px] text-muted-foreground/70">
                                    {formatDate(p.editedAt)}
                                    {p.editedBy?.namaLengkap ? ` · ${p.editedBy.namaLengkap}` : ''}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </TableCell>
                      )}
                      {hasWorkflow && (
                        <TableCell className="whitespace-nowrap text-center">
                          {(() => {
                            const w = workflowStates?.[row.id];
                            if (!w) return <span className="text-xs text-muted-foreground">—</span>;
                            return (
                              <div className="flex flex-col items-center gap-1">
                                <WorkflowBadgeWithHistory state={w.state} documentType={w.documentType} documentId={w.documentId} />
                                <WorkflowActionsCell documentType={w.documentType} documentId={w.documentId} version={w.version} availableActions={w.availableActions} onDone={onWorkflowDone} />
                              </div>
                            );
                          })()}
                        </TableCell>
                      )}
                      {(onCancel || onEdit || onCetak || onEditNominal) && (
                        <TableCell className="whitespace-nowrap text-center">
                          <div className="flex items-center justify-center gap-1">
                            {onEdit && (row.status === 'DRAFT' || row.status === 'DIPROSES') && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs text-blue-600 hover:text-blue-700 hover:bg-blue-50" onClick={() => onEdit(row.id)}>
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {/* === Update #081 — EDIT NOMINAL (kolom Aksi): tersedia
                                untuk DRAFT maupun SELESAI (jurnal dibalik & diposting
                                ulang otomatis); disembunyikan untuk BATAL dan untuk
                                pelunasan invoice (punya alokasi faktur). */}
                            {onEditNominal && row.status !== 'BATAL' && !((row as PembayaranKasResponse).alokasi?.length ?? 0) && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs text-amber-600 hover:text-amber-700 hover:bg-amber-50" onClick={() => onEditNominal(row as PembayaranKasResponse)} title="Edit nominal pembayaran (wajib isi alasan edit)">
                                <Coins className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {onCetak && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50" onClick={() => onCetak(row.id)} title="Cetak">
                                <Printer className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {onCancel && row.status !== 'BATAL' && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => onCancel(row.id)}>
                                Batal
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {/* Pagination */}
        {!loading && !error && total > 0 && <Pagination skip={skip} total={total} onNext={onNext} onPrev={onPrev} />}
      </CardContent>
    </Card>
  );
}

// ─── PDFPreviewDialog ──────────────────────────────────────────────────────

function PDFPreviewDialog({ open, onClose, data }: { open: boolean; onClose: () => void; data: TransferBankData | null }) {
  const handleDownload = useCallback(() => {
    generatePDF('pdf-content', 'Bukti-Pindah-Buku.pdf');
  }, []);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Preview Bukti Pindah Buku</DialogTitle>
          <DialogDescription>Preview dokumen sebelum mencetak atau mengunduh.</DialogDescription>
        </DialogHeader>
        <div className="border rounded-md p-2 bg-white">{data && <TransferBankPDFTemplate data={data} />}</div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" size="sm" onClick={handleDownload}>
            <Download className="mr-1.5 h-4 w-4" /> Download PDF
          </Button>
          <Button variant="outline" size="sm" onClick={handlePrint}>
            <Printer className="mr-1.5 h-4 w-4" /> Cetak
          </Button>
          <Button variant="secondary" size="sm" onClick={onClose}>
            <X className="mr-1.5 h-4 w-4" /> Tutup
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Pindah Buku Tab (rename "Transfer Bank" — Update #072) ────────────────

function TransferBankTab({ kasBankOptions, onPreview, refreshKey }: { kasBankOptions: KasBankAkunResponse[]; onPreview: (data: TransferBankData) => void; refreshKey?: number }) {
  // ── History data state ──
  const [data, setData] = useState<TransferBankResponse[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [skip, setSkip] = useState(0);

  // ── Filter state ──
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const debounceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // ── Cancel dialog ──
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<TransferBankResponse | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);

  // ── Reverse dialog ──
  const [reverseTarget, setReverseTarget] = useState<TransferBankResponse | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);

  // ── Debounce search ──
  useEffect(() => {
    debounceTimer.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [search]);

  // ── Reset skip when filter changes ──
  useEffect(() => {
    setSkip(0);
  }, [debouncedSearch, statusFilter, dateFrom, dateTo]);

  // ── Fetch history ──
  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('skip', String(skip));
      params.set('limit', String(PAGE_SIZE));
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (statusFilter && statusFilter !== 'ALL') params.set('status', statusFilter);
      if (dateFrom) params.set('tanggal_from', dateFrom);
      if (dateTo) params.set('tanggal_to', dateTo);

      const res = await api.get<PaginatedResponse<TransferBankResponse>>(`/kas-bank/transfer?${params.toString()}`);
      setData(res.data);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Gagal memuat data pindah buku');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter, dateFrom, dateTo, skip]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  // ── Tab store ──
  const openFormTab = useTabStore((s) => s.openFormTab);

  // ── Cancel ──
  const confirmCancel = useCallback((row: TransferBankResponse) => {
    setCancelTarget(row);
    setCancelOpen(true);
  }, []);

  const handleCancel = useCallback(
    async (reason?: string) => {
      if (!cancelTarget) return;
      setCancelSubmitting(true);
      try {
        const res = await api.post<HardDeleteResponse>(`/kas-bank/transfer/${cancelTarget.id}/cancel`, {
          reason: reason || undefined
        });
        toast.success(res.message || `Transfer ${res.documentNumber ?? ''} dihapus permanen`);
        setCancelOpen(false);
        setCancelTarget(null);
        fetchData();
      } catch (err) {
        toast.error(err instanceof ApiError ? err.detail : 'Gagal menghapus transfer');
      } finally {
        setCancelSubmitting(false);
      }
    },
    [cancelTarget, fetchData]
  );

  // ── Reverse (Phase 6) ──
  const handleReverse = useCallback(async () => {
    if (!reverseTarget) return;
    setReversing(true);
    try {
      const reasonParam = reverseReason.trim() ? `?reason=${encodeURIComponent(reverseReason.trim())}` : '';
      await api.post<TransferBankResponse>(`/kas-bank/transfer/${reverseTarget.id}/reverse${reasonParam}`);
      toast.success(`Transfer ${reverseTarget.noTransfer} berhasil di-reverse`);
      setReverseTarget(null);
      setReverseReason('');
      fetchData();
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal reverse transfer';
      toast.error(msg, { duration: 6000 });
    } finally {
      setReversing(false);
    }
  }, [reverseTarget, reverseReason, fetchData]);

  // ── Edit → open form tab ──
  const openEditTab = useCallback(
    (row: TransferBankResponse) => {
      openFormTab({
        title: `Edit Transfer #${row.noTransfer}`,
        module: 'cash-bank',
        subPage: 'transfer-bank',
        formKey: 'transfer-bank-edit',
        formProps: { id: row.id, mode: 'edit' }
      });
    },
    [openFormTab]
  );

  // ── Create → open form tab ──
  const openCreateTab = useCallback(() => {
    openFormTab({
      title: 'Pindah Buku',
      module: 'cash-bank',
      subPage: 'transfer-bank',
      formKey: 'transfer-bank-create'
    });
  }, [openFormTab]);

  // === Update #081 — PINDAH BUKU MANUAL: tombol "Selesaikan" (posting
  // jurnal + status SELESAI) untuk dokumen DRAFT — create tidak lagi
  // auto-final. Mirror pola "Selesaikan" DO/Penerimaan (#068). ===
  const [finishTarget, setFinishTarget] = useState<TransferBankResponse | null>(null);
  const [finishing, setFinishing] = useState(false);

  const handleFinishTransfer = useCallback(async () => {
    if (!finishTarget) return;
    setFinishing(true);
    try {
      await api.post<TransferBankResponse>(`/kas-bank/transfer/${finishTarget.id}/selesaikan`);
      toast.success(`Pindah buku ${finishTarget.noTransfer} selesai — jurnal diposting`);
      setFinishTarget(null);
      fetchData();
    } catch (e) {
      const msg = e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Gagal menyelesaikan pindah buku';
      toast.error('Pindah buku belum bisa diselesaikan', { description: msg, duration: 8000 });
    } finally {
      setFinishing(false);
    }
  }, [finishTarget, fetchData]);

  // ── Cetak → open cetak tab ──
  const openCetakTab = useCallback(
    (row: TransferBankResponse) => {
      openFormTab({
        title: `Cetak Transfer #${row.noTransfer}`,
        module: 'cash-bank',
        subPage: 'transfer-bank',
        formKey: 'transfer-cetak',
        formProps: { id: row.id, type: 'transfer' }
      });
    },
    [openFormTab]
  );

  // === Update #071 — kolom "Persetujuan" kondisional: tampil bila jenis
  // dokumen ini diaktifkan di Preferensi ▸ Persetujuan, ATAU ada baris
  // non-final (dokumen lama yang masih menggantung). Bila non-aktif dan
  // semua final → status hanya di-fetch untuk baris non-final (biasanya
  // kosong → nol request); bila aktif → semua baris (SATU request batch). ===
  const approvalOn = useAccessStore((s) => s.approvalEnabled.includes('transfer_bank'));
  const wfStates = useWorkflowStates('transfer_bank', approvalOn ? data.map((d) => d.id) : data.filter((d) => d.status === 'DRAFT' || d.status === 'DIPROSES').map((d) => d.id), refreshKey);
  const showApprovalCol = approvalOn || Object.keys(wfStates.states).length > 0;
  const transferCols = showApprovalCol ? 9 : 8;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <ArrowRightLeft className="h-5 w-5 text-emerald-600" />
                Formulir Pindah Buku
              </CardTitle>
              <CardDescription>Pindahkan dana antar kas atau rekening bank</CardDescription>
            </div>
            <Button size="sm" className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={openCreateTab}>
              <Plus className="h-4 w-4" /> Buat Pindah Buku
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* History Table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Riwayat Pindah Buku</CardTitle>
          <CardDescription>Daftar seluruh pindah buku antar kas dan rekening bank yang telah diproses</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Filters */}
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="flex-1 min-w-[200px]">
              <Label className="text-xs text-muted-foreground">Cari</Label>
              <div className="relative mt-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input placeholder="Cari no transfer..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-8 h-9 text-sm" />
              </div>
            </div>
            <div className="w-full sm:w-36">
              <Label className="text-xs text-muted-foreground">Status</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="mt-1 h-9 text-sm">
                  <SelectValue placeholder="Semua" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Semua</SelectItem>
                  <SelectItem value="DRAFT">Draft</SelectItem>
                  <SelectItem value="SELESAI">Selesai</SelectItem>
                  <SelectItem value="BATAL">Batal</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="w-full sm:w-36">
              <Label className="text-xs text-muted-foreground">Dari Tanggal</Label>
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="mt-1 h-9 text-sm" />
            </div>
            <div className="w-full sm:w-36">
              <Label className="text-xs text-muted-foreground">Sampai Tanggal</Label>
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="mt-1 h-9 text-sm" />
            </div>
          </div>

          {/* Error */}
          {error && !loading && <ErrorCard message={error} onRetry={fetchData} />}

          {/* Table */}
          {!error && (
            <div className="max-h-96 overflow-y-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50">
                    <TableHead className="whitespace-nowrap">Tanggal</TableHead>
                    <TableHead className="whitespace-nowrap">No. Dokumen</TableHead>
                    <TableHead className="whitespace-nowrap">Dari</TableHead>
                    <TableHead className="whitespace-nowrap">Ke</TableHead>
                    <TableHead className="whitespace-nowrap text-right">Nilai</TableHead>
                    <TableHead className="whitespace-nowrap text-right">Biaya</TableHead>
                    <TableHead className="whitespace-nowrap">Status</TableHead>
                    {/* === Update #071 — kolom "Persetujuan" (dulu "Workflow")
                        tampil kondisional mengikuti konfigurasi persetujuan. === */}
                    {showApprovalCol && <TableHead className="whitespace-nowrap text-center">Persetujuan</TableHead>}
                    <TableHead className="whitespace-nowrap text-center">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableSkeletonRows cols={transferCols} />
                  ) : data.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={transferCols} className="h-24 text-center text-muted-foreground text-sm">
                        Belum ada data
                      </TableCell>
                    </TableRow>
                  ) : (
                    data.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="whitespace-nowrap text-sm">{formatDate(row.tanggal)}</TableCell>
                        <TableCell className="whitespace-nowrap font-medium text-sm">{row.noTransfer}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">{row.dariKasBank?.akunPerkiraan?.nama || row.dariKasBank?.nama || '-'}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">{row.keKasBank?.akunPerkiraan?.nama || row.keKasBank?.nama || '-'}</TableCell>
                        <TableCell className="whitespace-nowrap text-right font-mono text-sm font-medium">{formatRp(Number(row.nilaiTransfer) || 0)}</TableCell>
                        <TableCell className="whitespace-nowrap text-right font-mono text-sm text-muted-foreground">{Number(row.biayaTransfer) > 0 ? formatRp(Number(row.biayaTransfer)) : '-'}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <StatusBadge status={row.status} />
                        </TableCell>
                        {showApprovalCol && (
                          <TableCell className="whitespace-nowrap text-center">
                            {(() => {
                              const w = wfStates.states[row.id];
                              if (!w) return <span className="text-xs text-muted-foreground">—</span>;
                              return (
                                <div className="flex flex-col items-center gap-1">
                                  <WorkflowBadgeWithHistory state={w.state} documentType={w.documentType} documentId={w.documentId} />
                                  <WorkflowActionsCell documentType={w.documentType} documentId={w.documentId} version={w.version} availableActions={w.availableActions} onDone={wfStates.refresh} />
                                </div>
                              );
                            })()}
                          </TableCell>
                        )}
                        <TableCell className="whitespace-nowrap text-center">
                          <div className="flex items-center justify-center gap-1">
                            {/* === Update #081 — tombol "Selesaikan" untuk DRAFT
                                (status manual: jurnal diposting saat ini diklik). */}
                            {(row.status === 'DRAFT' || row.status === 'DIPROSES') && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50" onClick={() => setFinishTarget(row)} title="Selesaikan pindah buku (posting jurnal + status Selesai)" disabled={finishing}>
                                <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Selesaikan
                              </Button>
                            )}
                            {(row.status === 'DRAFT' || row.status === 'DIPROSES') && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs text-blue-600 hover:text-blue-700 hover:bg-blue-50" onClick={() => openEditTab(row)}>
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            <Button variant="ghost" size="sm" className="h-7 text-xs text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50" onClick={() => openCetakTab(row)} title="Cetak">
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                            {row.status === 'SELESAI' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 text-xs text-amber-600 hover:text-amber-700 hover:bg-amber-50"
                                onClick={() => {
                                  setReverseTarget(row);
                                  setReverseReason('');
                                }}
                                title="Reverse transfer (reverse jurnal & kembalikan saldo)"
                                aria-label="Reverse transfer">
                                <Undo2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {(row.status === 'DRAFT' || row.status === 'DIPROSES') && (
                              <Button variant="ghost" size="sm" className="h-7 text-xs text-red-600 hover:text-red-700 hover:bg-red-50" onClick={() => confirmCancel(row)}>
                                Batal
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}

          {/* Pagination */}
          {!loading && !error && total > 0 && <Pagination skip={skip} total={total} onNext={() => setSkip((s) => s + PAGE_SIZE)} onPrev={() => setSkip((s) => s - PAGE_SIZE)} />}
        </CardContent>
      </Card>

      {/* Cancel = Hard Delete (hapus permanen + histori) */}
      <HardDeleteCancelDialog
        open={cancelOpen}
        onOpenChange={(o) => {
          if (!o) {
            setCancelOpen(false);
            setCancelTarget(null);
          }
        }}
        title="Batalkan Transfer?"
        formLabel="transfer"
        submitting={cancelSubmitting}
        onConfirm={(reason) => handleCancel(reason)}
      />

      {/* === Update #081 — dialog konfirmasi "Selesaikan" Pindah Buku DRAFT
          (status manual: create tidak lagi auto-final). === */}
      <AlertDialog
        open={!!finishTarget}
        onOpenChange={(o) => {
          if (!o && !finishing) setFinishTarget(null);
        }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Selesaikan Pindah Buku {finishTarget?.noTransfer}?</AlertDialogTitle>
            <AlertDialogDescription>
              Jurnal pindah buku akan DIPPOSTING sekarang dan status dokumen naik menjadi Selesai.
              <br />• Dr {finishTarget?.dariKasBank?.akunPerkiraan?.nama || finishTarget?.dariKasBank?.nama || '-'} (nilai transfer)
              {Number(finishTarget?.biayaTransfer || 0) > 0 && (
                <>
                  <br />• Dr Beban Transfer (biaya)
                </>
              )}
              <br />• Cr {finishTarget?.keKasBank?.akunPerkiraan?.nama || finishTarget?.keKasBank?.nama || '-'} (nilai transfer)
              <br />
              Nilai: <span className="font-mono">{formatRp(Number(finishTarget?.nilaiTransfer) || 0)}</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={finishing}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleFinishTransfer();
              }}
              disabled={finishing}
              className="bg-emerald-600 text-white hover:bg-emerald-700 gap-2">
              {finishing && <Loader2 className="h-4 w-4 animate-spin" />}
              Ya, Selesaikan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reverse Confirmation AlertDialog — Phase 6 */}
      <AlertDialog
        open={!!reverseTarget}
        onOpenChange={(o) => {
          if (!o && !reversing) {
            setReverseTarget(null);
            setReverseReason('');
          }
        }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reverse Transfer {reverseTarget?.noTransfer}?</AlertDialogTitle>
            <AlertDialogDescription>
              Transfer ini sudah SELESAI (jurnal posted). Reverse akan:
              <br />• Reverse jurnal transfer (Dr Bank Asal / Cr Bank Tujuan / Cr Beban Transfer — pembalik)
              <br />• Mengubah status transfer menjadi BATAL
              <br />
              <br />
              <span className="text-amber-600">Catatan: Jika transfer sudah ada di periode rekonsiliasi SELESAI, saldo buku periode tsb bisa jadi tidak balance. Void rekonsiliasi SELESAI terlebih dahulu, baru reverse transfer, lalu re-rekonsiliasi.</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 px-6">
            <Label htmlFor="reverse-reason-transfer">Alasan Reversal (opsional)</Label>
            <Textarea id="reverse-reason-transfer" placeholder="Contoh: Salah input / transfer gagal di bank / double transfer / dll" rows={3} maxLength={200} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} disabled={reversing} />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reversing}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleReverse();
              }}
              disabled={reversing}
              className="bg-amber-600 text-white hover:bg-amber-700 gap-2">
              {reversing && <Loader2 className="h-4 w-4 animate-spin" />}
              Ya, Reverse Transfer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ─── Pembayaran Tab ──────────────────────────────────────────────────────

function PembayaranTab({ kasBankOptions, coaOptions, refreshKey }: { kasBankOptions: KasBankAkunResponse[]; coaOptions: COADropdownResponse[]; refreshKey?: number }) {
  // ── History data state ──
  const [data, setData] = useState<PembayaranKasResponse[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [skip, setSkip] = useState(0);

  // ── Filter state ──
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [kasBankFilter, setKasBankFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // Update #02 — filter jenis transaksi
  const [jenisFilter, setJenisFilter] = useState('');
  const debounceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // ── Cancel dialog ──
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);

  // ── Tab store ──
  const openFormTab = useTabStore((s) => s.openFormTab);

  // ── Debounce search ──
  useEffect(() => {
    debounceTimer.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [search]);

  // ── Reset skip when filter changes ──
  useEffect(() => {
    setSkip(0);
  }, [debouncedSearch, statusFilter, kasBankFilter, dateFrom, dateTo, jenisFilter]);

  // ── Fetch history ──
  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('skip', String(skip));
      params.set('limit', String(PAGE_SIZE));
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (statusFilter && statusFilter !== 'ALL') params.set('status', statusFilter);
      if (kasBankFilter) params.set('kas_bank_id', kasBankFilter);
      if (dateFrom) params.set('tanggal_from', dateFrom);
      if (dateTo) params.set('tanggal_to', dateTo);
      // Update #02 — filter jenis transaksi
      if (jenisFilter) params.set('jenis_transaksi', jenisFilter);

      const res = await api.get<PaginatedResponse<PembayaranKasResponse>>(`/kas-bank/pembayaran?${params.toString()}`);
      setData(res.data);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Gagal memuat data pembayaran');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter, kasBankFilter, dateFrom, dateTo, skip, jenisFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  // === Update #081 — EDIT NOMINAL (kolom Aksi): dialog ubah nominal rincian
  // + alasan wajib. Bisa untuk DRAFT maupun SELESAI (backend membalik jurnal
  // lama & memposting ulang jurnal baru otomatis). ===
  const [editNominalOpen, setEditNominalOpen] = useState(false);
  const [editNominalTarget, setEditNominalTarget] = useState<PembayaranKasResponse | null>(null);
  const [editNominalRows, setEditNominalRows] = useState<{ id: number; akunKode: string; akunNama: string; akunPerkiraanId: string; nilai: string; keterangan: string }[]>([]);
  const [editNominalAlasan, setEditNominalAlasan] = useState('');
  const [editNominalSubmitting, setEditNominalSubmitting] = useState(false);
  const [editNominalLoading, setEditNominalLoading] = useState(false);
  const [editNominalError, setEditNominalError] = useState<string | null>(null);

  const openEditNominal = useCallback(async (row: PembayaranKasResponse) => {
    setEditNominalTarget(row);
    setEditNominalAlasan('');
    setEditNominalError(null);
    setEditNominalOpen(true);
    setEditNominalRows([]);
    setEditNominalLoading(true);
    try {
      // Ambil rincian TERBARU dari detail (list hanya memuat ringkasan).
      const res = await api.get<PembayaranKasResponse>(`/kas-bank/pembayaran/${row.id}`);
      setEditNominalRows(
        (res.rincian || []).map((r, i) => ({
          id: Date.now() + i,
          akunKode: r.akunPerkiraan?.kode || '-',
          akunNama: r.akunPerkiraan?.nama || '-',
          akunPerkiraanId: r.akunPerkiraanId,
          // === Update #082 — normalisasi Decimal-string backend ("50000.00"
          // → "50000") agar tampilan CurrencyInput & perhitungan total benar
          // (bug #081: titik desimal ikut ter-strip → nilai ×100). ===
          nilai: trimDecimalString(r.nilai, '0'),
          keterangan: r.keterangan || ''
        }))
      );
    } catch (err) {
      setEditNominalError(err instanceof ApiError ? err.detail : 'Gagal memuat rincian pembayaran');
    } finally {
      setEditNominalLoading(false);
    }
  }, []);

  const handleEditNominalSubmit = useCallback(async () => {
    if (!editNominalTarget) return;
    setEditNominalError(null);
    if (!editNominalAlasan.trim()) {
      setEditNominalError('Alasan edit wajib diisi');
      return;
    }
    // === Update #082 — validasi memakai parse canonical (bukan strip-digit). ===
    const hasEmptyNilai = editNominalRows.some((r) => parseNilaiCanonical(r.nilai) <= 0);
    if (hasEmptyNilai) {
      setEditNominalError('Semua baris rincian harus bernilai lebih dari 0');
      return;
    }
    setEditNominalSubmitting(true);
    try {
      const payload: PembayaranEditNominalRequest = {
        rincian: editNominalRows.map((r) => ({
          akunPerkiraanId: r.akunPerkiraanId,
          // === Update #082 — nilai dikirim sesuai angka asli (bukan ×100). ===
          nilai: parseNilaiCanonical(r.nilai),
          keterangan: r.keterangan.trim() || undefined
        })),
        alasan: editNominalAlasan.trim()
      };
      await api.put<PembayaranKasResponse>(`/kas-bank/pembayaran/${editNominalTarget.id}/edit-nominal`, payload);
      toast.success('Nominal pembayaran berhasil diedit', {
        description: editNominalTarget.status === 'SELESAI' ? 'Jurnal lama dibalik & jurnal baru diposting ulang otomatis.' : 'Total pembayaran diperbarui.'
      });
      setEditNominalOpen(false);
      setEditNominalTarget(null);
      fetchData();
    } catch (err) {
      setEditNominalError(err instanceof ApiError ? err.detail : 'Gagal mengedit nominal pembayaran');
    } finally {
      setEditNominalSubmitting(false);
    }
  }, [editNominalTarget, editNominalRows, editNominalAlasan, fetchData]);

  // === Update #081 — EXPORT EXCEL daftar Pembayaran (filter aktif). ===
  const [exportBusy, setExportBusy] = useState(false);
  const exportParams = useMemo(() => {
    const params = new URLSearchParams();
    if (debouncedSearch) params.set('search', debouncedSearch);
    if (statusFilter && statusFilter !== 'ALL') params.set('status', statusFilter);
    if (kasBankFilter) params.set('kas_bank_id', kasBankFilter);
    if (dateFrom) params.set('tanggal_from', dateFrom);
    if (dateTo) params.set('tanggal_to', dateTo);
    if (jenisFilter) params.set('jenis_transaksi', jenisFilter);
    return params.toString();
  }, [debouncedSearch, statusFilter, kasBankFilter, dateFrom, dateTo, jenisFilter]);

  const handleExportExcel = useCallback(async () => {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const name = await downloadFile(`/kas-bank/pembayaran/export?${exportParams}`, `pembayaran-${stamp}.xlsx`);
      toast.success(`Export Excel tersimpan: ${name}`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.detail : 'Gagal export Excel');
    } finally {
      setExportBusy(false);
    }
  }, [exportBusy, exportParams]);

  // ── Cancel ──
  const confirmCancel = useCallback((id: string) => {
    setCancelTarget(id);
    setCancelOpen(true);
  }, []);

  const handleCancel = useCallback(
    async (reason?: string) => {
      if (!cancelTarget) return;
      setCancelSubmitting(true);
      try {
        const res = await api.post<HardDeleteResponse>(`/kas-bank/pembayaran/${cancelTarget}/cancel`, {
          reason: reason || undefined
        });
        toast.success(res.message || `Pembayaran ${res.documentNumber ?? ''} dihapus permanen`);
        setCancelOpen(false);
        setCancelTarget(null);
        fetchData();
      } catch (err) {
        toast.error(err instanceof ApiError ? err.detail : 'Gagal menghapus pembayaran');
      } finally {
        setCancelSubmitting(false);
      }
    },
    [cancelTarget, fetchData]
  );

  // ── Create → open form tab ──
  const openCreateTab = useCallback(() => {
    openFormTab({
      title: 'Tambah Pembayaran',
      module: 'cash-bank',
      subPage: 'pembayaran',
      formKey: 'pembayaran-create'
    });
  }, [openFormTab]);

  // ── Edit → open form tab ──
  const openEditTab = useCallback(
    (id: string) => {
      openFormTab({
        title: 'Edit Pembayaran',
        module: 'cash-bank',
        subPage: 'pembayaran',
        formKey: 'pembayaran-edit',
        formProps: { id, mode: 'edit' }
      });
    },
    [openFormTab]
  );

  // ── Cetak → open cetak tab ──
  const openCetakTab = useCallback(
    (id: string) => {
      openFormTab({
        title: 'Cetak Pembayaran',
        module: 'cash-bank',
        subPage: 'pembayaran',
        formKey: 'pembayaran-cetak',
        formProps: { id, type: 'pembayaran' }
      });
    },
    [openFormTab]
  );

  // ── Update cetak "Rincian Pembayaran": cetak daftar sesuai filter aktif ──
  const openRincianCetakTab = useCallback(() => {
    openFormTab({
      title: 'Cetak Rincian Pembayaran',
      module: 'cash-bank',
      subPage: 'pembayaran',
      formKey: 'pembayaran-rincian-cetak',
      formProps: {
        type: 'rincian-pembayaran',
        initialJenis: 'lain',
        filters: { search: debouncedSearch, status: statusFilter, kasBankId: kasBankFilter, dateFrom, dateTo }
      }
    });
  }, [openFormTab, debouncedSearch, statusFilter, kasBankFilter, dateFrom, dateTo]);

  // === Update #071 — kolom "Persetujuan" kondisional (lihat catatan Transfer):
  // tampil bila pembayaran_kas diaktifkan ATAU ada baris non-final. ===
  const approvalOn = useAccessStore((s) => s.approvalEnabled.includes('pembayaran_kas'));
  const wfStates = useWorkflowStates('pembayaran_kas', approvalOn ? data.map((d) => d.id) : data.filter((d) => d.status === 'DRAFT' || d.status === 'DIPROSES').map((d) => d.id), refreshKey);
  const showApprovalCol = approvalOn || Object.keys(wfStates.states).length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={openCreateTab}>
          <Plus className="h-4 w-4" /> Tambah Pembayaran
        </Button>
        {/* Update cetak "Rincian Pembayaran": cetak daftar pembayaran sesuai filter */}
        <Button size="sm" variant="outline" className="gap-2" onClick={openRincianCetakTab}>
          <Printer className="h-4 w-4" /> Cetak Daftar
        </Button>
        {/* === Update #081 — export Excel daftar Pembayaran (filter aktif) === */}
        <Button size="sm" variant="outline" className="gap-2" onClick={handleExportExcel} disabled={exportBusy || loading} title="Export daftar pembayaran (filter aktif) ke Excel">
          {exportBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />} Excel
        </Button>
      </div>

      <HistoryTable type="pembayaran" data={data} loading={loading} error={error} search={search} onSearchChange={setSearch} statusFilter={statusFilter} onStatusFilterChange={setStatusFilter} kasBankFilter={kasBankFilter} onKasBankFilterChange={setKasBankFilter} dateFrom={dateFrom} onDateFromChange={setDateFrom} dateTo={dateTo} onDateToChange={setDateTo} skip={skip} total={total} onPrev={() => setSkip((s) => s - PAGE_SIZE)} onNext={() => setSkip((s) => s + PAGE_SIZE)} onRetry={fetchData} kasBankOptions={kasBankOptions} onCancel={confirmCancel} onEdit={openEditTab} onCetak={openCetakTab} onEditNominal={openEditNominal} showAlasanEdit workflowStates={showApprovalCol ? wfStates.states : undefined} onWorkflowDone={wfStates.refresh} jenisFilter={jenisFilter} onJenisFilterChange={setJenisFilter} />

      {/* Cancel = Hard Delete (hapus permanen + histori) */}
      <HardDeleteCancelDialog
        open={cancelOpen}
        onOpenChange={(o) => {
          if (!o) {
            setCancelOpen(false);
            setCancelTarget(null);
          }
        }}
        title="Batalkan Pembayaran?"
        formLabel="pembayaran"
        submitting={cancelSubmitting}
        onConfirm={(reason) => handleCancel(reason)}
      />

      {/* === Update #081 — dialog EDIT NOMINAL pembayaran (kolom Aksi). === */}
      <Dialog
        open={editNominalOpen}
        onOpenChange={(o) => {
          if (!o && !editNominalSubmitting) {
            setEditNominalOpen(false);
            setEditNominalTarget(null);
          }
        }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit Nominal Pembayaran {editNominalTarget?.noBukti}</DialogTitle>
            <DialogDescription>Ubah nominal rincian pembayaran{editNominalTarget?.status === 'SELESAI' ? ' — jurnal lama otomatis dibalik & jurnal baru diposting ulang di tanggal dokumen' : ''}. Alasan edit wajib diisi.</DialogDescription>
          </DialogHeader>
          {editNominalLoading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-md border max-h-72 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead className="w-10 text-center">No</TableHead>
                      <TableHead>Akun</TableHead>
                      <TableHead className="text-right w-40">Nominal</TableHead>
                      <TableHead className="w-48">Keterangan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {editNominalRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="h-16 text-center text-sm text-muted-foreground">
                          Tidak ada rincian.
                        </TableCell>
                      </TableRow>
                    ) : (
                      editNominalRows.map((r, idx) => (
                        <TableRow key={r.id}>
                          <TableCell className="text-center text-xs text-muted-foreground">{idx + 1}</TableCell>
                          <TableCell>
                            <div className="font-mono text-xs">{r.akunKode}</div>
                            <div className="text-xs">{r.akunNama}</div>
                          </TableCell>
                          <TableCell className="text-right">
                            <CurrencyInput className="h-8 text-right font-mono text-sm" value={r.nilai} onValueChange={(v) => setEditNominalRows((prev) => prev.map((x) => (x.id === r.id ? { ...x, nilai: v } : x)))} />
                          </TableCell>
                          <TableCell>
                            <Input className="h-8 text-sm" value={r.keterangan} maxLength={255} onChange={(e) => setEditNominalRows((prev) => prev.map((x) => (x.id === r.id ? { ...x, keterangan: e.target.value } : x)))} />
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
              <div className="flex justify-end">
                <div className="w-full max-w-sm space-y-1 rounded-md bg-muted/40 px-3 py-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Total baru:</span>
                    {/* === Update #082 — total dihitung dengan parse canonical
                        (fix bug ×100 pada baris yang belum disentuh). === */}
                    <span className="font-mono font-semibold">{formatRp(editNominalRows.reduce((s, r) => s + parseNilaiCanonical(r.nilai), 0))}</span>
                  </div>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">
                  Alasan Edit <span className="text-destructive">*</span>
                </Label>
                <Textarea value={editNominalAlasan} onChange={(e) => setEditNominalAlasan(e.target.value)} placeholder="Kenapa nominal pembayaran ini diedit? (wajib — tampil di kolom Alasan Edit)" rows={2} maxLength={500} />
              </div>
              {editNominalError && <p className="text-sm text-destructive">{editNominalError}</p>}
            </div>
          )}
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setEditNominalOpen(false);
                setEditNominalTarget(null);
              }}
              disabled={editNominalSubmitting}>
              Batal
            </Button>
            <Button onClick={handleEditNominalSubmit} disabled={editNominalSubmitting || editNominalLoading || editNominalRows.length === 0}>
              {editNominalSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editNominalSubmitting ? 'Menyimpan...' : 'Simpan Edit'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Penerimaan Tab ──────────────────────────────────────────────────────

function PenerimaanTab({ kasBankOptions, coaOptions, refreshKey }: { kasBankOptions: KasBankAkunResponse[]; coaOptions: COADropdownResponse[]; refreshKey?: number }) {
  // ── History data state ──
  const [data, setData] = useState<PenerimaanKasResponse[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [skip, setSkip] = useState(0);

  // ── Filter state ──
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [kasBankFilter, setKasBankFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  // Update #02 — filter jenis transaksi
  const [jenisFilter, setJenisFilter] = useState('');
  const debounceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // ── Cancel dialog ──
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);

  // === Update #081 — EXPORT EXCEL daftar Penerimaan (filter aktif). ===
  const [exportBusy, setExportBusy] = useState(false);
  const exportParams = useMemo(() => {
    const params = new URLSearchParams();
    if (debouncedSearch) params.set('search', debouncedSearch);
    if (statusFilter && statusFilter !== 'ALL') params.set('status', statusFilter);
    if (kasBankFilter) params.set('kas_bank_id', kasBankFilter);
    if (dateFrom) params.set('tanggal_from', dateFrom);
    if (dateTo) params.set('tanggal_to', dateTo);
    if (jenisFilter) params.set('jenis_transaksi', jenisFilter);
    return params.toString();
  }, [debouncedSearch, statusFilter, kasBankFilter, dateFrom, dateTo, jenisFilter]);

  const handleExportExcel = useCallback(async () => {
    if (exportBusy) return;
    setExportBusy(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const name = await downloadFile(`/kas-bank/penerimaan/export?${exportParams}`, `penerimaan-${stamp}.xlsx`);
      toast.success(`Export Excel tersimpan: ${name}`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.detail : 'Gagal export Excel');
    } finally {
      setExportBusy(false);
    }
  }, [exportBusy, exportParams]);

  // ── Tab store ──
  const openFormTab = useTabStore((s) => s.openFormTab);

  // ── Debounce search ──
  useEffect(() => {
    debounceTimer.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [search]);

  // ── Reset skip when filter changes ──
  useEffect(() => {
    setSkip(0);
  }, [debouncedSearch, statusFilter, kasBankFilter, dateFrom, dateTo, jenisFilter]);

  // ── Fetch history ──
  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set('skip', String(skip));
      params.set('limit', String(PAGE_SIZE));
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (statusFilter && statusFilter !== 'ALL') params.set('status', statusFilter);
      if (kasBankFilter) params.set('kas_bank_id', kasBankFilter);
      if (dateFrom) params.set('tanggal_from', dateFrom);
      if (dateTo) params.set('tanggal_to', dateTo);
      // Update #02 — filter jenis transaksi
      if (jenisFilter) params.set('jenis_transaksi', jenisFilter);

      const res = await api.get<PaginatedResponse<PenerimaanKasResponse>>(`/kas-bank/penerimaan?${params.toString()}`);
      setData(res.data);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Gagal memuat data penerimaan');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter, kasBankFilter, dateFrom, dateTo, skip, jenisFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  // ── Cancel ──
  const confirmCancel = useCallback((id: string) => {
    setCancelTarget(id);
    setCancelOpen(true);
  }, []);

  const handleCancel = useCallback(
    async (reason?: string) => {
      if (!cancelTarget) return;
      setCancelSubmitting(true);
      try {
        const res = await api.post<HardDeleteResponse>(`/kas-bank/penerimaan/${cancelTarget}/cancel`, {
          reason: reason || undefined
        });
        toast.success(res.message || `Penerimaan ${res.documentNumber ?? ''} dihapus permanen`);
        setCancelOpen(false);
        setCancelTarget(null);
        fetchData();
      } catch (err) {
        toast.error(err instanceof ApiError ? err.detail : 'Gagal menghapus penerimaan');
      } finally {
        setCancelSubmitting(false);
      }
    },
    [cancelTarget, fetchData]
  );

  // ── Create → open form tab ──
  const openCreateTab = useCallback(() => {
    openFormTab({
      title: 'Tambah Penerimaan',
      module: 'cash-bank',
      subPage: 'penerimaan',
      formKey: 'penerimaan-create'
    });
  }, [openFormTab]);

  // ── Edit → open form tab ──
  const openEditTab = useCallback(
    (id: string) => {
      openFormTab({
        title: 'Edit Penerimaan',
        module: 'cash-bank',
        subPage: 'penerimaan',
        formKey: 'penerimaan-edit',
        formProps: { id, mode: 'edit' }
      });
    },
    [openFormTab]
  );

  // ── Cetak → open cetak tab ──
  const openCetakTab = useCallback(
    (id: string) => {
      openFormTab({
        title: 'Cetak Penerimaan',
        module: 'cash-bank',
        subPage: 'penerimaan',
        formKey: 'penerimaan-cetak',
        formProps: { id, type: 'penerimaan' }
      });
    },
    [openFormTab]
  );

  // ── Update #16 — "Cetak Daftar Penerimaan": cetak daftar sesuai filter aktif
  //    (paritas fitur Cetak Daftar pada tab Pembayaran) ──
  const openRincianCetakTab = useCallback(() => {
    openFormTab({
      title: 'Cetak Rincian Penerimaan',
      module: 'cash-bank',
      subPage: 'penerimaan',
      formKey: 'penerimaan-rincian-cetak',
      formProps: {
        type: 'rincian-penerimaan',
        initialJenisPenerimaan: 'lain',
        filters: { search: debouncedSearch, status: statusFilter, kasBankId: kasBankFilter, dateFrom, dateTo }
      }
    });
  }, [openFormTab, debouncedSearch, statusFilter, kasBankFilter, dateFrom, dateTo]);

  // === Update #071 — kolom "Persetujuan" kondisional (lihat catatan Transfer):
  // tampil bila penerimaan_kas diaktifkan ATAU ada baris non-final. ===
  const approvalOn = useAccessStore((s) => s.approvalEnabled.includes('penerimaan_kas'));
  const wfStates = useWorkflowStates('penerimaan_kas', approvalOn ? data.map((d) => d.id) : data.filter((d) => d.status === 'DRAFT' || d.status === 'DIPROSES').map((d) => d.id), refreshKey);
  const showApprovalCol = approvalOn || Object.keys(wfStates.states).length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={openCreateTab}>
          <Plus className="h-4 w-4" /> Tambah Penerimaan
        </Button>
        {/* Update #16 — "Cetak Daftar Penerimaan" sesuai filter aktif */}
        <Button size="sm" variant="outline" className="gap-2" onClick={openRincianCetakTab}>
          <Printer className="h-4 w-4" /> Cetak Daftar
        </Button>
        {/* === Update #081 — export Excel daftar Penerimaan (filter aktif) === */}
        <Button size="sm" variant="outline" className="gap-2" onClick={handleExportExcel} disabled={exportBusy || loading} title="Export daftar penerimaan (filter aktif) ke Excel">
          {exportBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />} Excel
        </Button>
      </div>

      <HistoryTable type="penerimaan" data={data} loading={loading} error={error} search={search} onSearchChange={setSearch} statusFilter={statusFilter} onStatusFilterChange={setStatusFilter} kasBankFilter={kasBankFilter} onKasBankFilterChange={setKasBankFilter} dateFrom={dateFrom} onDateFromChange={setDateFrom} dateTo={dateTo} onDateToChange={setDateTo} skip={skip} total={total} onPrev={() => setSkip((s) => s - PAGE_SIZE)} onNext={() => setSkip((s) => s + PAGE_SIZE)} onRetry={fetchData} kasBankOptions={kasBankOptions} onCancel={confirmCancel} onEdit={openEditTab} onCetak={openCetakTab} workflowStates={showApprovalCol ? wfStates.states : undefined} onWorkflowDone={wfStates.refresh} jenisFilter={jenisFilter} onJenisFilterChange={setJenisFilter} />

      {/* Cancel = Hard Delete (hapus permanen + histori) */}
      <HardDeleteCancelDialog
        open={cancelOpen}
        onOpenChange={(o) => {
          if (!o) {
            setCancelOpen(false);
            setCancelTarget(null);
          }
        }}
        title="Batalkan Penerimaan?"
        formLabel="penerimaan"
        submitting={cancelSubmitting}
        onConfirm={(reason) => handleCancel(reason)}
      />
    </div>
  );
}

// ─── Cetak Tab (PDF preview in its own tab) ──────────────────────────────

// Update cetak "Pembayaran Lain": tambah mode 'rincian-pembayaran' — laporan
// daftar pembayaran per periode (mengacu contoh klien "Rincian Data
// Pembayaran Lain", tanpa meniru tata letaknya).
// Update #16 — tambah mode 'rincian-penerimaan': "Cetak Daftar Penerimaan"
// (paritas fitur Cetak Daftar pada tab Pembayaran).
// === Update #044 — tambah mode 'voucher-memorial': "Cetak Voucher Memorial"
// (dokumen Gagal Tagih — penghapusan piutang non-kas). ===
type CetakType = 'pembayaran' | 'penerimaan' | 'transfer' | 'rincian-pembayaran' | 'rincian-penerimaan' | 'voucher-memorial';

/** Filter aktif tab Pembayaran/Penerimaan yang dibawa ke tab "Cetak Rincian". */
interface RincianPembayaranFilters {
  search: string;
  status: string;
  kasBankId: string;
  dateFrom: string;
  dateTo: string;
}

/** Filter tab Penerimaan — bentuknya identik dengan filter Pembayaran. */
type RincianPenerimaanFilters = RincianPembayaranFilters;

type RincianJenis = 'lain' | 'pemasok' | 'semua';
// Update #16 — jenis laporan Rincian Penerimaan (mirror RincianJenis pembayaran)
type RincianPenerimaanJenis = 'lain' | 'pelanggan' | 'semua';

const STATUS_LABELS: Record<string, string> = { DRAFT: 'Draft', DIPROSES: 'Diproses', SELESAI: 'Selesai', BATAL: 'Batal' };

function CetakTab({ type, id, filters, initialJenis, initialJenisPenerimaan }: { type: CetakType; id?: string; filters?: RincianPembayaranFilters; initialJenis?: RincianJenis; initialJenisPenerimaan?: RincianPenerimaanJenis }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  // PDF template data (only one of these will be populated depending on type)
  const [transferData, setTransferData] = useState<TransferBankData | null>(null);
  const [pembayaranData, setPembayaranData] = useState<PembayaranKasData | null>(null);
  const [penerimaanData, setPenerimaanData] = useState<PenerimaanKasData | null>(null);
  // === Update #044 — data cetak Voucher Memorial (Gagal Tagih) ===
  const [voucherMemorialData, setVoucherMemorialData] = useState<VoucherMemorialData | null>(null);
  // === Update #044 — jenis akun kas/bank penerimaan (KAS/BANK) untuk judul
  // voucher "Voucher Penerimaan Bank/Kas" (alur Penerimaan Piutang poin 5). ===
  const [penerimaanJenisAkun, setPenerimaanJenisAkun] = useState<string>('');

  // Update cetak "Pembayaran Lain": voucher pembayaran tanpa alokasi faktur/
  // pemasok dicetak sebagai "Pembayaran Lain" (bukan "Bayar Pemasok").
  const [pembayaranIsSettlement, setPembayaranIsSettlement] = useState(false);

  // Update cetak "Rincian Pembayaran": seluruh pembayaran sesuai filter + jenis
  const [allPembayaran, setAllPembayaran] = useState<PembayaranKasResponse[] | null>(null);
  const [filterKasBankNama, setFilterKasBankNama] = useState('');
  const [jenis, setJenis] = useState<RincianJenis>(initialJenis || 'lain');
  // Update #16 — "Cetak Daftar Penerimaan": seluruh penerimaan sesuai filter + jenis
  const [allPenerimaan, setAllPenerimaan] = useState<PenerimaanKasResponse[] | null>(null);
  const [jenisPenerimaan, setJenisPenerimaan] = useState<RincianPenerimaanJenis>(initialJenisPenerimaan || 'lain');

  // Unique element id for the PDF template (so multiple cetak tabs don't collide)
  const pdfElementId = useMemo(() => `pdf-content-${type}-${id || 'daftar'}`, [type, id]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (type === 'transfer') {
        const res = await api.get<TransferBankResponse>(`/kas-bank/transfer/${id}`);
        setTransferData({
          noTransfer: res.noTransfer || '-',
          tanggal: res.tanggal || '',
          dariKasBank: res.dariKasBank?.akunPerkiraan?.nama || res.dariKasBank?.nama || '-',
          keKasBank: res.keKasBank?.akunPerkiraan?.nama || res.keKasBank?.nama || '-',
          nilaiTransfer: Number(res.nilaiTransfer) || 0,
          biayaTransfer: Number(res.biayaTransfer) || 0,
          keterangan: res.informasi || '',
          // === Update #097 — penerima dana ke cetakan Bukti Pindah Buku. ===
          penerima: res.penerima || ''
        });
      } else if (type === 'rincian-pembayaran') {
        // Laporan daftar pembayaran: ambil SEMUA halaman sesuai filter aktif.
        const f: RincianPembayaranFilters = filters || { search: '', status: '', kasBankId: '', dateFrom: '', dateTo: '' };
        const all: PembayaranKasResponse[] = [];
        let skip = 0;
        const limit = 200; // backend max 500; guard 50 halaman (=10.000 baris)
        for (let page = 0; page < 50; page++) {
          const params = new URLSearchParams();
          params.set('skip', String(skip));
          params.set('limit', String(limit));
          if (f.search) params.set('search', f.search);
          if (f.status && f.status !== 'ALL') params.set('status', f.status);
          if (f.kasBankId) params.set('kas_bank_id', f.kasBankId);
          if (f.dateFrom) params.set('tanggal_from', f.dateFrom);
          if (f.dateTo) params.set('tanggal_to', f.dateTo);
          const res = await api.get<PaginatedResponse<PembayaranKasResponse>>(`/kas-bank/pembayaran?${params.toString()}`);
          all.push(...res.data);
          if (all.length >= res.total || res.data.length === 0) break;
          skip += limit;
        }
        setAllPembayaran(all);
        // Resolve nama kas/bank terpilih untuk baris info laporan
        if (f.kasBankId) {
          try {
            const kb = await api.get<KasBankAkunResponse[]>('/master/kas-bank-dropdown');
            const found = kb.find((k) => k.id === f.kasBankId);
            setFilterKasBankNama(found?.akunPerkiraan?.nama || found?.nama || '');
          } catch {
            setFilterKasBankNama('');
          }
        } else {
          setFilterKasBankNama('');
        }
      } else if (type === 'rincian-penerimaan') {
        // Update #16 — "Cetak Daftar Penerimaan": ambil SEMUA halaman sesuai
        // filter aktif tab Penerimaan (mirror alur rincian-pembayaran).
        const f: RincianPenerimaanFilters = filters || { search: '', status: '', kasBankId: '', dateFrom: '', dateTo: '' };
        const all: PenerimaanKasResponse[] = [];
        let skip = 0;
        const limit = 200; // backend max 500; guard 50 halaman (=10.000 baris)
        for (let page = 0; page < 50; page++) {
          const params = new URLSearchParams();
          params.set('skip', String(skip));
          params.set('limit', String(limit));
          if (f.search) params.set('search', f.search);
          if (f.status && f.status !== 'ALL') params.set('status', f.status);
          if (f.kasBankId) params.set('kas_bank_id', f.kasBankId);
          if (f.dateFrom) params.set('tanggal_from', f.dateFrom);
          if (f.dateTo) params.set('tanggal_to', f.dateTo);
          const res = await api.get<PaginatedResponse<PenerimaanKasResponse>>(`/kas-bank/penerimaan?${params.toString()}`);
          all.push(...res.data);
          if (all.length >= res.total || res.data.length === 0) break;
          skip += limit;
        }
        setAllPenerimaan(all);
        if (f.kasBankId) {
          try {
            const kb = await api.get<KasBankAkunResponse[]>('/master/kas-bank-dropdown');
            const found = kb.find((k) => k.id === f.kasBankId);
            setFilterKasBankNama(found?.akunPerkiraan?.nama || found?.nama || '');
          } catch {
            setFilterKasBankNama('');
          }
        } else {
          setFilterKasBankNama('');
        }
      } else if (type === 'pembayaran') {
        const res = await api.get<PembayaranKasResponse>(`/kas-bank/pembayaran/${id}`);
        setPembayaranIsSettlement(!!res.supplier || !!res.alokasi?.length);
        setPembayaranData({
          noBukti: res.noBukti || '-',
          noBuktiFisik: res.noNukti || '-',
          tanggal: res.tanggal || '',
          kasBankNama: res.kasBank?.akunPerkiraan?.nama || res.kasBank?.nama || '-',
          penerima: res.penerima || '-',
          noCek: res.noCek || '-',
          // === Update cetak "Bayar Pemasok" — info cek & mata uang ===
          tanggalCek: res.tanggalCek || '',
          jumlahCek: res.jumlahCek != null ? Number(res.jumlahCek) : null,
          mataUang: res.mataUang || 'IDR',
          nilaiTukar: res.nilaiTukar != null ? res.nilaiTukar : 1,
          // === Update cetak "Bayar Pemasok" — blok Pemasok ===
          supplierNama: res.supplier?.nama || '',
          supplierAlamat: res.supplier?.alamat || '',
          catatan: res.catatan || '',
          rincian: (res.rincian || []).map((r) => ({
            akunKode: r.akunPerkiraan?.kode || '-',
            akunNama: r.akunPerkiraan?.nama || '-',
            nilai: Number(r.nilai) || 0
          })),
          totalNilai: Number(res.totalNilai) || 0,
          penalti: res.penalti != null ? Number(res.penalti) : 0,
          // === Update cetak "Bayar Pemasok" — tabel faktur pelunasan ===
          faktur: (res.alokasi || []).map((a) => ({
            noFaktur: a.noFaktur || '-',
            tanggal: a.tanggalFaktur || '',
            jatuhTempo: a.jatuhTempo || '',
            jumlah: a.nilaiTagihan != null ? Number(a.nilaiTagihan) : 0,
            terutang: a.terutang != null ? Number(a.terutang) : 0,
            dibayar: (Number(a.nilai) || 0) - (Number(a.diskon) || 0),
            diskon: Number(a.diskon) || 0
          }))
        });
      } else if (type === 'voucher-memorial') {
        // === Update #044 — Cetak Voucher Memorial (Gagal Tagih): detail
        // dokumen + rincian per invoice (akun piutang Cr + snapshot terutang). ===
        const res = await voucherMemorialApi.getDetail(String(id));
        setVoucherMemorialData({
          noBukti: res.noBukti || '-',
          tanggal: res.tanggal || '',
          pelangganNama: res.pelanggan?.nama || '-',
          pelangganAlamat: res.pelanggan?.alamat || '-',
          akunBeban: res.akunBeban ? `${res.akunBeban.kode} — ${res.akunBeban.nama}` : '-',
          catatan: res.catatan || '',
          rincian: (res.rincian || []).map((r) => ({
            noInvoice: r.noInvoice || '-',
            akunPiutang: r.akunPiutang ? `${r.akunPiutang.kode} — ${r.akunPiutang.nama}` : '-',
            terutang: r.terutang != null ? Number(r.terutang) || 0 : 0,
            nilai: Number(r.nilai) || 0
          })),
          totalNilai: Number(res.totalNilai) || 0
        });
      } else {
        const res = await api.get<PenerimaanKasResponse>(`/kas-bank/penerimaan/${id}`);
        // === Update #044 — bawa jenis akun kas/bank (KAS/BANK) supaya judul
        // cetak menjadi "Voucher Penerimaan Bank" / "Voucher Penerimaan Kas". ===
        setPenerimaanJenisAkun(res.kasBank?.jenis || '');
        setPenerimaanData({
          noBukti: res.noBukti || '-',
          noBuktiFisik: res.noNukti || '-',
          tanggal: res.tanggal || '',
          kasBankNama: res.kasBank?.akunPerkiraan?.nama || res.kasBank?.nama || '-',
          pemberi: res.pemberi || '-',
          noCek: res.noCek || '-',
          catatan: res.catatan || '',
          rincian: (res.rincian || []).map((r) => ({
            akunKode: r.akunPerkiraan?.kode || '-',
            akunNama: r.akunPerkiraan?.nama || '-',
            nilai: Number(r.nilai) || 0
          })),
          totalNilai: Number(res.totalNilai) || 0,
          // Phase 1.B: pass alokasi supaya PDF bisa tampilkan badge "AR Settlement"
          alokasi: (res.alokasi || []).map((a) => ({
            invoiceId: a.invoiceId,
            nilai: a.nilai
          })),
          // === Update #044 — judul voucher per jenis akun ===
          kasBankJenis: res.kasBank?.jenis || ''
        });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Gagal memuat data untuk dicetak');
    } finally {
      setLoading(false);
    }
  }, [type, id, filters]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Update cetak "Pembayaran Lain": judul & nama file voucher dinamis sesuai
  // jenis dokumen (settlement = Bayar Pemasok, non-settlement = Pembayaran Lain).
  // === Update #044 — penerimaan: "Cetak Voucher Penerimaan Bank/Kas" sesuai
  // jenis akun tujuan; voucher-memorial: "Cetak Voucher Memorial". ===
  const title = type === 'pembayaran' ? (pembayaranIsSettlement ? 'Cetak Bayar Pemasok' : 'Cetak Pembayaran Lain') : type === 'rincian-pembayaran' ? 'Cetak Rincian Pembayaran' : type === 'rincian-penerimaan' ? 'Cetak Rincian Penerimaan' : type === 'voucher-memorial' ? 'Cetak Voucher Memorial' : type === 'penerimaan' ? (penerimaanJenisAkun === 'BANK' ? 'Cetak Voucher Penerimaan Bank' : penerimaanJenisAkun === 'KAS' ? 'Cetak Voucher Penerimaan Kas' : 'Cetak Bukti Penerimaan Kas') : 'Cetak Bukti Pindah Buku';

  const filename = type === 'pembayaran' ? (pembayaranIsSettlement ? 'Bayar-Pemasok.pdf' : 'Pembayaran-Lain.pdf') : type === 'rincian-pembayaran' ? (jenis === 'lain' ? 'Rincian-Pembayaran-Lain.pdf' : jenis === 'pemasok' ? 'Rincian-Bayar-Pemasok.pdf' : 'Rincian-Pembayaran.pdf') : type === 'rincian-penerimaan' ? (jenisPenerimaan === 'lain' ? 'Rincian-Penerimaan-Lain.pdf' : jenisPenerimaan === 'pelanggan' ? 'Rincian-Pelunasan-Piutang.pdf' : 'Rincian-Penerimaan.pdf') : type === 'voucher-memorial' ? 'Voucher-Memorial.pdf' : type === 'penerimaan' ? (penerimaanJenisAkun === 'BANK' ? 'Voucher-Penerimaan-Bank.pdf' : penerimaanJenisAkun === 'KAS' ? 'Voucher-Penerimaan-Kas.pdf' : 'Bukti-Penerimaan-Kas.pdf') : 'Bukti-Pindah-Buku.pdf';

  // Update cetak "Rincian Pembayaran": turunkan data laporan dari seluruh
  // pembayaran + pilihan jenis (filter client-side — tidak perlu refetch).
  const rincianData = useMemo<RincianPembayaranData | null>(() => {
    if (type !== 'rincian-pembayaran' || !allPembayaran) return null;
    const items: RincianPembayaranItem[] = allPembayaran
      .filter((r) => (jenis === 'semua' ? true : jenis === 'lain' ? !((r.alokasi?.length ?? 0) > 0) : (r.alokasi?.length ?? 0) > 0))
      .slice()
      .sort((a, b) => (a.tanggal === b.tanggal ? (a.noBukti || '').localeCompare(b.noBukti || '') : a.tanggal < b.tanggal ? -1 : 1))
      .map((r) => ({
        noBukti: r.noBukti || '-',
        noBuktiFisik: r.noNukti || '',
        tanggal: r.tanggal || '',
        kasBankNama: r.kasBank?.akunPerkiraan?.nama || r.kasBank?.nama || '-',
        penerima: r.supplier?.nama || r.penerima || '-',
        keterangan: r.catatan || '',
        nilai: Number(r.totalNilai) || 0,
        isSettlement: (r.alokasi?.length ?? 0) > 0
      }));
    return {
      periodeDari: filters?.dateFrom || '',
      periodeSampai: filters?.dateTo || '',
      filterKasBank: filterKasBankNama,
      filterStatus: filters?.status && filters.status !== 'ALL' ? STATUS_LABELS[filters.status] || filters.status : '',
      jenis,
      items,
      total: items.reduce((s, r) => s + r.nilai, 0)
    };
  }, [type, allPembayaran, jenis, filters, filterKasBankNama]);

  // Update #16 — turunkan data laporan "Rincian Penerimaan" dari seluruh
  // penerimaan + pilihan jenis (filter client-side — tidak perlu refetch).
  const rincianPenerimaanData = useMemo<RincianPenerimaanData | null>(() => {
    if (type !== 'rincian-penerimaan' || !allPenerimaan) return null;
    const items: RincianPenerimaanItem[] = allPenerimaan
      .filter((r) => (jenisPenerimaan === 'semua' ? true : jenisPenerimaan === 'lain' ? !((r.alokasi?.length ?? 0) > 0) : (r.alokasi?.length ?? 0) > 0))
      .slice()
      .sort((a, b) => (a.tanggal === b.tanggal ? (a.noBukti || '').localeCompare(b.noBukti || '') : a.tanggal < b.tanggal ? -1 : 1))
      .map((r) => ({
        noBukti: r.noBukti || '-',
        noBuktiFisik: r.noNukti || '',
        tanggal: r.tanggal || '',
        kasBankNama: r.kasBank?.akunPerkiraan?.nama || r.kasBank?.nama || '-',
        pihak: r.pelanggan?.nama || r.pemberi || '-',
        keterangan: r.catatan || '',
        nilai: Number(r.totalNilai) || 0,
        isSettlement: (r.alokasi?.length ?? 0) > 0
      }));
    return {
      periodeDari: filters?.dateFrom || '',
      periodeSampai: filters?.dateTo || '',
      filterKasBank: filterKasBankNama,
      filterStatus: filters?.status && filters.status !== 'ALL' ? STATUS_LABELS[filters.status] || filters.status : '',
      jenis: jenisPenerimaan,
      items,
      total: items.reduce((s, r) => s + r.nilai, 0)
    };
  }, [type, allPenerimaan, jenisPenerimaan, filters, filterKasBankNama]);

  const handleDownload = useCallback(async () => {
    setDownloading(true);
    try {
      await generatePDF(pdfElementId, filename);
      toast.success('PDF berhasil diunduh');
    } catch {
      toast.error('Gagal mengunduh PDF');
    } finally {
      setDownloading(false);
    }
  }, [pdfElementId, filename]);

  const handlePrint = useCallback(() => {
    window.print();
  }, []);

  return (
    <FormTabShell title={title}>
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <ErrorCard message={error} onRetry={fetchData} />
      ) : (
        <div className="space-y-4">
          {/* Action bar */}
          <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
            {/* Update cetak "Rincian Pembayaran": pilih jenis pembayaran yang
                ditampilkan (default Pembayaran Lain, bisa Bayar Pemasok / Semua). */}
            {type === 'rincian-pembayaran' && (
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground">Jenis</Label>
                <Select value={jenis} onValueChange={(v) => setJenis(v as RincianJenis)}>
                  <SelectTrigger className="h-8 w-[210px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="lain">Pembayaran Lain (non-pemasok)</SelectItem>
                    <SelectItem value="pemasok">Bayar Pemasok</SelectItem>
                    <SelectItem value="semua">Semua Pembayaran</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            {/* Update #16 — pilih jenis penerimaan yang ditampilkan pada
                laporan "Cetak Daftar Penerimaan". */}
            {type === 'rincian-penerimaan' && (
              <div className="flex items-center gap-2">
                <Label className="text-xs text-muted-foreground">Jenis</Label>
                <Select value={jenisPenerimaan} onValueChange={(v) => setJenisPenerimaan(v as RincianPenerimaanJenis)}>
                  <SelectTrigger className="h-8 w-[210px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="lain">Penerimaan Lain (non-pelanggan)</SelectItem>
                    <SelectItem value="pelanggan">Pelunasan Piutang</SelectItem>
                    <SelectItem value="semua">Semua Penerimaan</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <Button variant="outline" size="sm" onClick={handleDownload} disabled={downloading}>
              {downloading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
              Download PDF
            </Button>
            <Button variant="outline" size="sm" onClick={handlePrint}>
              <Printer className="mr-1.5 h-4 w-4" /> Cetak
            </Button>
          </div>

          {/* PDF preview */}
          <div className="border rounded-md p-2 bg-white overflow-x-auto">
            {type === 'transfer' && transferData && <TransferBankPDFTemplate data={transferData} elementId={pdfElementId} />}
            {type === 'pembayaran' && pembayaranData && <PembayaranKasPDFTemplate data={pembayaranData} elementId={pdfElementId} />}
            {type === 'penerimaan' && penerimaanData && <PenerimaanKasPDFTemplate data={penerimaanData} elementId={pdfElementId} />}
            {type === 'rincian-pembayaran' && rincianData && <RincianPembayaranPDFTemplate data={rincianData} elementId={pdfElementId} />}
            {type === 'rincian-penerimaan' && rincianPenerimaanData && <RincianPenerimaanPDFTemplate data={rincianPenerimaanData} elementId={pdfElementId} />}
            {/* === Update #044 — cetak Voucher Memorial (Gagal Tagih) === */}
            {type === 'voucher-memorial' && voucherMemorialData && <VoucherMemorialPDFTemplate data={voucherMemorialData} elementId={pdfElementId} />}
          </div>
        </div>
      )}
    </FormTabShell>
  );
}

// ─── === Update #072 — Outstanding Memorial Section ─────────────────────
// Modul "Voucher Memorial" diganti "Outstanding Memorial": tampilan utama
// = uraian hutang & piutang (aksi Penerimaan/Pembayaran Penuh, Sebagian,
// Gagal Tagih); daftar dokumen memorial (gagal tagih lama & baru) tetap
// tersedia lewat tombol "Dokumen Memorial".
// ─────────────────────────────────────────────────────────────────────────

function OutstandingMemorialSection({ refreshKey }: { refreshKey?: number }) {
  const [view, setView] = useState<'outstanding' | 'dokumen'>('outstanding');
  if (view === 'dokumen') {
    return <VoucherMemorialTab refreshKey={refreshKey} onBack={() => setView('outstanding')} />;
  }
  return <OutstandingMemorialTab refreshKey={refreshKey} onOpenDokumen={() => setView('dokumen')} />;
}

// ─── === Update #044 — Voucher Memorial Tab (Gagal Tagih) ─────────────────
// Daftar dokumen penghapusan non-kas (sejak #072 mencakup PIUTANG dan
// HUTANG). Kini menjadi sub-tampilan "Dokumen Memorial" di dalam modul
// Outstanding Memorial; dokumen baru dibuat lewat aksi "Gagal Tagih"
// pada baris uraian hutang/piutang.
// === Update #072 — kolom "Persetujuan" DIHAPUS (permintaan user); aksi
// persetujuan (bila konfigurasi persetujuan aktif) tampil ringkas di bawah
// badge Status. ─────────────────────────────────────────────────────────────

function VoucherMemorialTab({ refreshKey, onBack }: { refreshKey?: number; onBack?: () => void }) {
  // ── History data state ──
  const [data, setData] = useState<VoucherMemorialResponse[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [skip, setSkip] = useState(0);

  // ── Filter state ──
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const debounceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // ── Cancel dialog (hard delete / jurnal pembalik) ──
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<string | null>(null);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);

  // ── Tab store + workflow ──
  const openFormTab = useTabStore((s) => s.openFormTab);
  // === Update #071 — kolom "Persetujuan" kondisional (lihat catatan Transfer).
  // === Update #072 — kolom "Persetujuan" DIHAPUS dari tabel (permintaan
  // user); state workflow tetap dimuat supaya dokumen non-final (bila
  // persetujuan voucher_memorial diaktifkan) bisa disetujui lewat kontrol
  // ringkas di bawah badge Status. ===
  const approvalOn = useAccessStore((s) => s.approvalEnabled.includes('voucher_memorial'));
  const ids = useMemo(() => (approvalOn ? data.map((d) => d.id) : data.filter((d) => d.status === 'DRAFT' || d.status === 'DIPROSES').map((d) => d.id)), [data, approvalOn]);
  const wfStates = useWorkflowStates('voucher_memorial', ids, refreshKey);
  const showApprovalUi = approvalOn || Object.keys(wfStates.states).length > 0;
  const voucherCols = 8;

  // ── Debounce search ──
  useEffect(() => {
    debounceTimer.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [search]);

  // ── Reset skip when filter changes ──
  useEffect(() => {
    setSkip(0);
  }, [debouncedSearch, statusFilter, dateFrom, dateTo]);

  // ── Fetch history ──
  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await voucherMemorialApi.list({
        skip,
        limit: PAGE_SIZE,
        search: debouncedSearch || undefined,
        status: statusFilter || undefined,
        tanggalFrom: dateFrom || undefined,
        tanggalTo: dateTo || undefined
      });
      setData(res.data);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Gagal memuat data Dokumen Memorial');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter, dateFrom, dateTo, skip]);

  useEffect(() => {
    fetchData();
  }, [fetchData, refreshKey]);

  // ── Cancel (DRAFT → hard delete; posted → jurnal pembalik + BATAL) ──
  const confirmCancel = useCallback((id: string) => {
    setCancelTarget(id);
    setCancelOpen(true);
  }, []);

  const handleCancel = useCallback(
    async (reason?: string) => {
      if (!cancelTarget) return;
      setCancelSubmitting(true);
      try {
        const res = await voucherMemorialApi.cancel(cancelTarget, reason);
        toast.success(res.message || `Voucher Memorial ${res.documentNumber ?? ''} dibatalkan`);
        setCancelOpen(false);
        setCancelTarget(null);
        fetchData();
      } catch (err) {
        toast.error(err instanceof ApiError ? err.detail : 'Gagal membatalkan Dokumen Memorial');
      } finally {
        setCancelSubmitting(false);
      }
    },
    [cancelTarget, fetchData]
  );

  // ── Cetak → open cetak tab ──
  const openCetakTab = useCallback(
    (id: string) => {
      openFormTab({
        title: 'Cetak Voucher Memorial',
        module: 'cash-bank',
        subPage: 'voucher-memorial',
        formKey: 'voucher-memorial-cetak',
        formProps: { id, type: 'voucher-memorial' }
      });
    },
    [openFormTab]
  );

  const hasNext = skip + PAGE_SIZE < total;
  const hasPrev = skip > 0;
  const onWorkflowDone = useCallback(() => {
    fetchData();
    wfStates.refresh();
  }, [fetchData, wfStates]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <BookX className="h-4 w-4 text-amber-600" aria-hidden="true" />
              Dokumen Memorial (Gagal Tagih)
            </CardTitle>
            <CardDescription>
              Penghapusan non-kas piutang (Dr Beban Penghapusan Piutang, Cr Piutang Usaha) maupun hutang (Dr Hutang Usaha, Cr Pendapatan Penghapusan Hutang). Dibuat lewat aksi <strong>Gagal Tagih</strong> pada baris hutang/piutang di Outstanding Memorial.
            </CardDescription>
          </div>
          {onBack && (
            <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={onBack}>
              <ChevronLeft className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Kembali ke Outstanding
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Filter bar */}
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input placeholder="Cari no bukti / catatan…" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-8" aria-label="Cari Dokumen Memorial" />
          </div>
          <div className="w-full sm:w-36">
            <Select value={statusFilter || 'ALL'} onValueChange={(v) => setStatusFilter(v === 'ALL' ? '' : v)}>
              <SelectTrigger aria-label="Filter status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Semua Status</SelectItem>
                <SelectItem value="DRAFT">Draft</SelectItem>
                <SelectItem value="SELESAI">Selesai</SelectItem>
                <SelectItem value="BATAL">Batal</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="w-full sm:w-40" aria-label="Tanggal dari" />
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="w-full sm:w-40" aria-label="Tanggal sampai" />
        </div>

        {/* History table */}
        {error ? (
          <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" className="ml-auto" onClick={() => fetchData()}>
              Coba Lagi
            </Button>
          </div>
        ) : (
          <div className="rounded-md border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead className="w-[150px]">No Dokumen</TableHead>
                  <TableHead className="w-[100px]">Tanggal</TableHead>
                  {/* === Update #072 — kolom Pihak: pelanggan (piutang) atau
                      supplier (hutang) sesuai jenis dokumen. === */}
                  <TableHead>Pelanggan/Supplier</TableHead>
                  <TableHead className="hidden md:table-cell">Akun Beban (Dr)</TableHead>
                  <TableHead className="text-right w-[140px]">Total</TableHead>
                  <TableHead className="w-[110px] text-center">Status</TableHead>
                  {/* === Update #072 — kolom "Persetujuan" DIHAPUS
                      (permintaan user; aksi persetujuan yang aktif tampil
                      ringkas di bawah badge Status). === */}
                  <TableHead className="w-24 text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 8 }).map((_, j) => (
                        <TableCell key={j}>
                          <Skeleton className="h-5 w-full" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : data.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={voucherCols} className="h-24 text-center text-sm text-muted-foreground">
                      Belum ada Dokumen Memorial. Buat lewat aksi <strong>Gagal Tagih</strong> pada baris hutang/piutang di <strong>Kas &amp; Bank → Outstanding Memorial</strong>.
                    </TableCell>
                  </TableRow>
                ) : (
                  data.map((row) => (
                    <TableRow key={row.id} className={row.status === 'BATAL' ? 'opacity-60' : ''}>
                      <TableCell className="font-mono text-xs font-medium">{row.noBukti}</TableCell>
                      <TableCell className="text-xs">{formatDate(row.tanggal)}</TableCell>
                      {/* === Update #072 — pihak: pelanggan (PIUTANG) / supplier
                          (HUTANG). === */}
                      <TableCell className="text-xs">{row.jenis === 'HUTANG' ? row.supplier?.nama || '-' : row.pelanggan?.nama || '-'}</TableCell>
                      <TableCell className="hidden md:table-cell text-xs">{row.akunBeban ? `${row.akunBeban.kode} — ${row.akunBeban.nama}` : '-'}</TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold">{formatRp(Number(row.totalNilai) || 0)}</TableCell>
                      <TableCell className="text-center">
                        <StatusBadge status={row.status} />
                        {/* === Update #072 — aksi persetujuan ringkas (bila
                            persetujuan voucher_memorial aktif / ada dokumen
                            non-final) menggantikan kolom Persetujuan. === */}
                        {showApprovalUi && wfStates.states[row.id] && !['POSTED', 'EXECUTED', 'CANCELLED', 'APPROVED'].includes(wfStates.states[row.id].state) && (
                          <div className="mt-1 flex flex-col items-center gap-1">
                            <WorkflowBadgeWithHistory state={wfStates.states[row.id].state} documentType="voucher_memorial" documentId={row.id} />
                            <WorkflowActionsCell documentType="voucher_memorial" documentId={row.id} version={wfStates.states[row.id].version} availableActions={wfStates.states[row.id].availableActions} onDone={onWorkflowDone} />
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-center gap-1">
                          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => openCetakTab(row.id)} title="Cetak Voucher Memorial" aria-label={`Cetak ${row.noBukti}`}>
                            <Printer className="h-4 w-4" />
                          </Button>
                          {row.status !== 'BATAL' && (
                            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-red-500 hover:text-red-700 hover:bg-red-50" onClick={() => confirmCancel(row.id)} title="Batalkan Dokumen Memorial" aria-label={`Batalkan ${row.noBukti}`}>
                              <Undo2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {/* Pagination */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            Menampilkan {total === 0 ? 0 : skip + 1}–{Math.min(skip + PAGE_SIZE, total)} dari {total} dokumen
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={!hasPrev} onClick={() => setSkip((p) => Math.max(0, p - PAGE_SIZE))} className="h-8">
              <ChevronLeft className="h-4 w-4 mr-1" /> Sebelumnya
            </Button>
            <Button variant="outline" size="sm" disabled={!hasNext} onClick={() => setSkip((p) => p + PAGE_SIZE)} className="h-8">
              Berikutnya <ChevronRight className="h-4 w-4 ml-1" />
            </Button>
          </div>
        </div>
      </CardContent>

      {/* Hard-delete / cancel dialog (alasan + konfirmasi) */}
      <HardDeleteCancelDialog
        open={cancelOpen}
        onOpenChange={(o) => {
          if (!o) {
            setCancelOpen(false);
            setCancelTarget(null);
          }
        }}
        title="Batalkan Dokumen Memorial?"
        formLabel="Dokumen Memorial"
        submitting={cancelSubmitting}
        onConfirm={(reason) => handleCancel(reason)}
      />
    </Card>
  );
}

// ─── Main Component ────────────────────────────────────────────────────────

interface CashBankModuleProps {
  subPage?: string;
  refreshKey?: number;
  formMode?: string;
  formProps?: Record<string, unknown>;
}

export default function CashBankModule(props: CashBankModuleProps) {
  const { formMode, formProps } = props;

  // ── Cetak mode: render CetakTab in tab ──
  if (formMode && formMode.endsWith('-cetak')) {
    const id = formProps?.id as string | undefined;
    const typeRaw = formProps?.type as CetakType | undefined;
    // Derive type from formMode if not provided
    // === Update #044 — tambah derivasi 'voucher-memorial' ===
    const type: CetakType = typeRaw || (formMode.startsWith('transfer') ? 'transfer' : formMode.startsWith('pembayaran') ? 'pembayaran' : formMode.startsWith('voucher-memorial') ? 'voucher-memorial' : 'penerimaan');
    // Update cetak "Rincian Pembayaran": laporan daftar tidak punya id dokumen
    // Update #16 — begitu juga laporan daftar penerimaan.
    if (id || type === 'rincian-pembayaran' || type === 'rincian-penerimaan') {
      const filters = formProps?.filters as RincianPembayaranFilters | undefined;
      const initialJenis = formProps?.initialJenis as RincianJenis | undefined;
      const initialJenisPenerimaan = formProps?.initialJenisPenerimaan as RincianPenerimaanJenis | undefined;
      return <CetakTab type={type} id={id} filters={filters} initialJenis={initialJenis} initialJenisPenerimaan={initialJenisPenerimaan} />;
    }
  }

  // ── Form mode: render form component in tab (pembayaran, penerimaan, transfer) ──
  if (formMode) {
    const isEdit = formProps?.id as string | undefined;
    const mode: 'create' | 'edit' = isEdit ? 'edit' : 'create';
    if (formMode.includes('pembayaran')) {
      return <PembayaranForm mode={mode} id={isEdit} />;
    }
    if (formMode.includes('penerimaan')) {
      return <PenerimaanForm mode={mode} id={isEdit} />;
    }
    if (formMode.includes('transfer')) {
      return <TransferBankForm mode={mode} id={isEdit} />;
    }
    // rekonsiliasi-bank is handled by RekonsiliasiBankTab inside list content
  }

  return <CashBankListContent {...props} />;
}

function CashBankListContent({ subPage: subPageProp, refreshKey, formMode, formProps }: CashBankModuleProps) {
  const { activeSubPage } = useERPStore();
  const subPage = subPageProp || activeSubPage || 'pembayaran';

  // ── Dropdown data ──
  const [kasBankOptions, setKasBankOptions] = useState<KasBankAkunResponse[]>([]);
  const [coaOptions, setCoaOptions] = useState<COADropdownResponse[]>([]);
  const [dropdownLoading, setDropdownLoading] = useState(true);
  const [dropdownError, setDropdownError] = useState<string | null>(null);

  // ── Summary derived from kas-bank-dropdown (COA-based) ──
  const saldoKas = useMemo(() => kasBankOptions.filter((o) => o.jenis === 'KAS').reduce((s, o) => s + (Number(o.saldo) || 0), 0), [kasBankOptions]);
  const saldoBank = useMemo(() => kasBankOptions.filter((o) => o.jenis === 'BANK').reduce((s, o) => s + (Number(o.saldo) || 0), 0), [kasBankOptions]);
  const totalAkun = kasBankOptions.length;

  // ── Fetch dropdown data ──
  const fetchDropdowns = useCallback(async () => {
    setDropdownLoading(true);
    setDropdownError(null);
    try {
      const [kbRes, coaRes] = await Promise.all([api.get<KasBankAkunResponse[]>('/master/kas-bank-dropdown'), loadSystemCOA()]);
      setKasBankOptions(kbRes);
      setCoaOptions(coaRes);
    } catch (err) {
      setDropdownError(err instanceof ApiError ? err.detail : 'Gagal memuat data referensi');
    } finally {
      setDropdownLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDropdowns();
  }, [fetchDropdowns, refreshKey]);

  // ── PDF preview ──
  const [previewData, setPreviewData] = useState<TransferBankData | null>(null);
  const handleClosePreview = useCallback(() => {
    setPreviewData(null);
  }, []);

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Kas &amp; Bank</h1>
        <p className="text-muted-foreground mt-1 text-sm">Kelola arus kas, pembayaran, penerimaan, dan pindah buku antar kas/rekening</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard icon={Wallet} label="Total Saldo Kas" value={formatRp(saldoKas)} iconBgColor="bg-emerald-100" iconColor="text-emerald-600" loading={dropdownLoading} />
        <SummaryCard icon={Building2} label="Total Saldo Bank" value={formatRp(saldoBank)} iconBgColor="bg-teal-100" iconColor="text-teal-600" loading={dropdownLoading} />
        <SummaryCard icon={ArrowRightLeft} label="Total Akun Kas/Bank" value={`${totalAkun} akun`} iconBgColor="bg-amber-100" iconColor="text-amber-600" loading={dropdownLoading} />
      </div>

      {dropdownError && !dropdownLoading && <ErrorCard message={dropdownError} onRetry={fetchDropdowns} />}

      {!dropdownError && (
        <>
          {subPage === 'pembayaran' && <PembayaranTab kasBankOptions={kasBankOptions} coaOptions={coaOptions} refreshKey={refreshKey} />}
          {subPage === 'penerimaan' && <PenerimaanTab kasBankOptions={kasBankOptions} coaOptions={coaOptions} refreshKey={refreshKey} />}
          {subPage === 'transfer-bank' && <TransferBankTab kasBankOptions={kasBankOptions} onPreview={setPreviewData} refreshKey={refreshKey} />}
          {subPage === 'rekonsiliasi-bank' && <RekonsiliasiBankTab formMode={formMode} formProps={formProps} refreshKey={refreshKey} />}
          {/* === Update #072 — modul Voucher Memorial diganti Outstanding
              Memorial (uraian hutang & piutang + aksi); daftar dokumen
              memorial menjadi sub-tampilan di dalamnya. === */}
          {subPage === 'voucher-memorial' && <OutstandingMemorialSection refreshKey={refreshKey} />}
        </>
      )}

      <PDFPreviewDialog open={previewData !== null} onClose={handleClosePreview} data={previewData} />
    </div>
  );
}
