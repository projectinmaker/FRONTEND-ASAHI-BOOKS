'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SearchableDropdown } from '@/components/ui/searchable-dropdown';
import { useERPStore } from '@/store/erp-store';
import { useTabStore } from '@/store/tab-store';
import { useReportExportStore } from '@/store/report-export-store';
import { api, ApiError, downloadFile } from '@/lib/api';
import { formatRp as formatRpIDR } from '@/lib/money';
// === Uniform tanggal: pakai formatDate sentral (sadar preferensi FORMAT_TANGGAL,
// default DD/MM/YYYY) — sebelumnya laporan memakai id-ID "3 Okt 2026" sendiri. ===
import { formatDate as formatDateUtil } from '@/lib/pdf-utils';
// === Update #101 — export PDF laporan: snapshot tabel terlihat → jsPDF. ===
import { exportTablesToPdf, periodeLabelFromEndpoint } from '@/lib/pdf-table-export';
// === Update #104 — nama usaha (Profil Perusahaan) untuk kop PDF laporan. ===
import { useCompanyInfo } from '@/store/company-store';
import type { LabaRugiLaporanResponse, NeracaLaporanResponse, ArusKasLaporanResponse, ArusKasItem, BukuBesarLaporanResponse, RekapKasBankLaporanResponse, COADropdownResponse, NeracaSaldoResponse, PerubahanModalResponse, UmurPiutangResponse, UmurHutangResponse, LaporanAkunItem, RekapPpnResponse, RekapPpnMasaItem, RekapPph23Response } from '@/types/api';
import { FileSpreadsheet, Loader2, AlertCircle, RefreshCw, FileText, CheckCircle2, XCircle, Clock, TrendingUp, Scale, Wallet, BookOpen, PieChart, ArrowLeftRight, Calendar, FileBarChart, Activity, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadingState } from '@/components/ui/loading-state';
import dynamic from 'next/dynamic';
import { toast } from 'sonner';

const PenutupanPeriodePage = dynamic(() => import('@/components/erp/reports/penutupan-periode'), { ssr: false });
// Tahap 3: Rekonsiliasi & Audit Persediaan
const RekonsiliasiPersediaanPage = dynamic(() => import('@/components/erp/reports/rekonsiliasi-persediaan'), { ssr: false });
const AuditPersediaanPage = dynamic(() => import('@/components/erp/reports/audit-persediaan'), { ssr: false });
// Tahap 7: Rekonsiliasi Asset Register vs GL
const AssetReconciliationPage = dynamic(() => import('@/components/erp/reports/asset-reconciliation'), { ssr: false });
// Phase 9: Accounting Health + Reconciliation Detail (GRNI / Cash Flow vs BS / Equity vs BS)
const AccountingHealthPage = dynamic(() => import('@/components/erp/reports/accounting-health'), { ssr: false });
const HistoriDokumenTerhapusPage = dynamic(() => import('@/components/erp/reports/histori-dokumen-terhapus'), { ssr: false });
const ReconciliationDetailPage = dynamic(() => import('@/components/erp/reports/reconciliation-detail'), { ssr: false });

// ─── Helpers ────────────────────────────────────────────────────────────────

// Format nominal terpusat di @/lib/money — menerima number maupun string Decimal
// dari backend (Pydantic), output "Rp 20.000.000".
const formatRp = (val: number | string): string => formatRpIDR(val);
// === Uniform tanggal (fix laporan): delegasi ke formatDate sentral pdf-utils
// (preferensi FORMAT_TANGGAL, default DD/MM/YYYY). Null/undefined tetap '—'
// (perilaku lama) — sentral mengembalikan string kosong untuk nilai kosong. ===
const formatDate = (d: string | null | undefined) => (d ? formatDateUtil(d) : '—');

function getFirstDayOfYear(): string {
  const d = new Date();
  return `${d.getFullYear()}-01-01`;
}

function getFirstDayOfMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

function getToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// === Update #078 — preset periode cepat untuk laporan ber-rentang. ===
// === Update #079 — preset 7 / 30 / 90 hari terakhir DIHAPUS dari semua
// laporan (permintaan user); chip "Bulan Ini" tetap tersedia di samping
// input Dari–Sampai. ===
interface ReportPreset {
  key: string;
  label: string;
  dari: string;
  sampai: string;
}

function reportPresetOptions(): ReportPreset[] {
  return [{ key: 'bulan-ini', label: 'Bulan Ini', dari: getFirstDayOfMonth(), sampai: getToday() }];
}

// ─── Local types for raw snake_case responses ─────────────────────────────

interface MutasiRawTransaksi {
  tanggal: string;
  noJurnal: string;
  deskripsi: string;
  debit: number;
  kredit: number;
  saldo: number;
  akun: string;
}

interface MutasiRawResponse {
  periode: { dari: string; sampai: string };
  transaksi: MutasiRawTransaksi[];
}

// ─── Sub-page titles ────────────────────────────────────────────────────────

const subPageTitles: Record<string, string> = {
  'laba-rugi': 'Laporan Laba / Rugi',
  neraca: 'Neraca',
  'arus-kas': 'Laporan Arus Kas',
  'neraca-saldo': 'Neraca Saldo',
  'perubahan-modal': 'Perubahan Modal',
  'rincian-buku-besar': 'Rincian Buku Besar',
  'umur-piutang': 'Umur Piutang',
  'umur-hutang': 'Umur Hutang',
  'mutasi-kas': 'Mutasi Kas',
  'mutasi-bank': 'Mutasi Bank',
  'rekap-kas-bank': 'Rekap Kas & Bank',
  'penutupan-periode': 'Penutupan Periode',
  'rekonsiliasi-persediaan': 'Rekonsiliasi Persediaan',
  'audit-persediaan': 'Audit Persediaan',
  'rekonsiliasi-aset': 'Rekonsiliasi Aset',
  'accounting-health': 'Accounting Health',
  'histori-dokumen-terhapus': 'Histori Dokumen Terhapus',
  'rekonsiliasi-grni': 'GRNI vs GL',
  'rekonsiliasi-cf-bs': 'Cash Flow vs Neraca',
  'rekonsiliasi-eq-bs': 'Ekuitas vs Neraca',
  'laporan-lainnya': 'Laporan Lainnya',
  // === Update AUD-17 — rekap pajak ===
  'rekap-ppn': 'Rekap PPN (Masa Pajak)',
  'rekap-pph23': 'Rekap PPh 23'
};

// ─── Shared: Report Actions (Export Excel + PDF) ─────────────────────────

function ReportActions({ reportName = 'laporan' }: { reportName?: string }) {
  // === Update ASAHI #024 — tombol Cetak DIHAPUS (output laporan kini
  // Excel saja, mengikuti permintaan user; window.print tidak dipakai lagi).
  // === Update ASAHI #023 — Export Excel via backend (.xlsx), menggantikan
  // export CSV scraping DOM (angka jadi teks & hanya tabel pertama di halaman).
  // Spec endpoint dibaca dari registry report-export-store yang ditulis
  // komponen laporan aktif — tombol Excel hanya muncul bila laporan tersebut
  // sudah pernah ditampilkan (spec teregistrasi). ===
  // === Update #101 — tombol PDF: snapshot tabel laporan yang sedang
  // ditampilkan → jsPDF A4 (auto landscape untuk tabel lebar). Mengikuti
  // filter yang sama dengan tombol Excel karena membaca tabel + periode
  // yang sedang tampil. ===
  const spec = useReportExportStore((s) => s.specs[reportName] ?? null);
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  // === Update #104 — nama usaha dari Profil Perusahaan (fail-open default). ===
  const company = useCompanyInfo();

  const handleExportExcel = async () => {
    if (!spec) return;
    setExporting(true);
    try {
      const filename = await downloadFile(spec.endpoint, spec.filename);
      toast.success('Export Excel berhasil', { description: `File "${filename}" telah diunduh.` });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : 'Gagal export Excel');
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = async () => {
    // === Update #101 — tabel laporan aktif ditandai data-report-table="<id>"
    // oleh komponen laporan; PDF membaca tabel yang SEDANG ditampilkan. ===
    const container = document.querySelector<HTMLElement>(`[data-report-table="${reportName}"]`);
    if (!container) {
      toast.error('Tidak ada tabel untuk diexport — tampilkan laporan terlebih dahulu.');
      return;
    }
    setExportingPdf(true);
    try {
      const base = (spec?.filename ?? `laporan-${reportName}`).replace(/\.xlsx$/i, '');
      await exportTablesToPdf(container, {
        companyName: company.name,
        title: subPageTitles[reportName] || 'Laporan',
        subtitle: spec ? periodeLabelFromEndpoint(spec.endpoint) : undefined,
        filename: `${base}.pdf`
      });
      toast.success('Export PDF berhasil');
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Gagal export PDF');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      {spec && (
        <Button size="sm" variant="outline" className="gap-2" onClick={handleExportExcel} disabled={exporting}>
          {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">Excel</span>
        </Button>
      )}
      {spec && (
        /* === Update #101 — tombol Export PDF laporan (tampil bersama Excel). === */
        <Button size="sm" variant="outline" className="gap-2" onClick={handleExportPdf} disabled={exportingPdf}>
          {exportingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">PDF</span>
        </Button>
      )}
    </div>
  );
}

// ─── Shared: Date Range Filter ─────────────────────────────────────────────

function DateRangeFilter({ dari, sampai, onDariChange, onSampaiChange, onSubmit, loading }: { dari: string; sampai: string; onDariChange: (v: string) => void; onSampaiChange: (v: string) => void; onSubmit: () => void; loading: boolean }) {
  // === Update #078 — chip preset cepat "Bulan Ini" (klik = ganti tanggal
  // state parents; fetch ulang otomatis lewat effect [fetchData]).
  // === Update #079 — chip 7 / 30 / 90 hari terakhir dihapus (permintaan
  // user); tombol Tampilkan tetap untuk re-run manual. ===
  const presets = reportPresetOptions();
  const activeKey = presets.find((p) => p.dari === dari && p.sampai === sampai)?.key;
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/30 p-4">
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs font-medium text-muted-foreground">Periode</Label>
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <Button
              key={p.key}
              type="button"
              size="sm"
              variant={activeKey === p.key ? 'default' : 'outline'}
              className="h-8 text-xs"
              disabled={loading}
              onClick={() => {
                onDariChange(p.dari);
                onSampaiChange(p.sampai);
              }}>
              {p.label}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs font-medium text-muted-foreground">Dari Tanggal</Label>
        <Input type="date" value={dari} onChange={(e) => onDariChange(e.target.value)} className="w-44" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs font-medium text-muted-foreground">Sampai Tanggal</Label>
        <Input type="date" value={sampai} onChange={(e) => onSampaiChange(e.target.value)} className="w-44" />
      </div>
      <Button onClick={onSubmit} disabled={loading} size="sm">
        {loading ? 'Memuat...' : 'Tampilkan'}
      </Button>
    </div>
  );
}

// ─── Shared: Single Date Filter ─────────────────────────────────────────────

function SingleDateFilter({ tanggal, onTanggalChange, onSubmit, loading }: { tanggal: string; onTanggalChange: (v: string) => void; onSubmit: () => void; loading: boolean }) {
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/30 p-4">
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs font-medium text-muted-foreground">Tanggal</Label>
        <Input type="date" value={tanggal} onChange={(e) => onTanggalChange(e.target.value)} className="w-44" />
      </div>
      <Button onClick={onSubmit} disabled={loading} size="sm">
        {loading ? 'Memuat...' : 'Tampilkan'}
      </Button>
    </div>
  );
}

// ─── Shared: Loading Skeleton ───────────────────────────────────────────────

function ReportSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <Card>
      <CardContent className="p-4 space-y-3">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-36" />
        <div className="space-y-2 pt-2">
          {Array.from({ length: rows }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
        <Skeleton className="h-4 w-60" />
      </CardContent>
    </Card>
  );
}

// ─── Shared: Error State ────────────────────────────────────────────────────

function ReportError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center gap-4 py-12">
        <AlertCircle className="h-10 w-10 text-destructive" />
        <p className="text-sm text-muted-foreground text-center max-w-md">{message}</p>
        <Button variant="outline" size="sm" onClick={onRetry} className="gap-2">
          <RefreshCw className="h-3.5 w-3.5" />
          Coba Lagi
        </Button>
      </CardContent>
    </Card>
  );
}

// ─── Shared: Empty Table ───────────────────────────────────────────────────

function EmptyTable({ message }: { message: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center py-12 text-muted-foreground">
        <FileText className="h-10 w-10 mb-2 opacity-40" />
        <p className="text-sm">{message}</p>
      </CardContent>
    </Card>
  );
}

// ─── Total Row Helper ──────────────────────────────────────────────────────

function TotalRow({ label, value, colSpan = 2 }: { label: string; value: number; colSpan?: number }) {
  return (
    <TableRow className="bg-muted/50 font-semibold">
      <TableCell colSpan={colSpan} className="text-right">
        {label}
      </TableCell>
      <TableCell className="text-right font-semibold">{formatRp(value)}</TableCell>
    </TableRow>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Laba / Rugi
// ═════════════════════════════════════════════════════════════════════════════

function LabaRugiReport() {
  const [dari, setDari] = useState(getFirstDayOfMonth());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<LabaRugiLaporanResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('laba-rugi', {
      endpoint: `/laporan/laba-rugi/export?dari=${dari}&sampai=${sampai}`,
      filename: `laba-rugi_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<LabaRugiLaporanResponse>(`/laporan/laba-rugi?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat data laporan.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #078 — auto-fetch saat dari/sampai berubah: perubahan filter
  // (termasuk preset "Bulan Ini") langsung tampil tanpa perlu klik
  // "Tampilkan". Guard tanggal kosong mencegah fetch saat input tanggal
  // masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  // ── M-02 (Update #7): section & total baru dari backend ──
  // `pendapatanLain` = akun pendapatan report_group OTHER_INCOME (bunga, pendapatan
  // non-operasional) yang dipisah dari pendapatan usaha; `labaUsaha` = laba kotor −
  // beban operasional (sebelum pendapatan lain-lain). Semua field opsional (backend
  // lama tidak mengirim) dan dibaca dengan fallback kunci snake_case mentah bila
  // respons tidak memakai alias camelCase. Semua nilai total dibungkus Number()
  // karena backend mengirim Decimal sebagai string.
  const pendapatanLainItems = (data?.pendapatanLain ?? data?.pendapatan_lain ?? []).map((it) => {
    const raw = it as LaporanAkunItem & { kode_akun?: string; nama_akun?: string };
    return { kodeAkun: raw.kodeAkun ?? raw.kode_akun ?? '—', namaAkun: raw.namaAkun ?? raw.nama_akun ?? '—', total: raw.total };
  });
  const totalPendapatanLainRaw = data?.totalPendapatanLain ?? data?.total_pendapatan_lain ?? null;
  const totalPendapatanLain = totalPendapatanLainRaw != null ? Number(totalPendapatanLainRaw) : pendapatanLainItems.reduce((s, it) => s + Number(it.total ?? 0), 0);
  const labaUsahaRaw = data?.labaUsaha ?? data?.laba_usaha ?? null;
  // Backend lama tidak mengirim laba_usaha → fallback laba kotor − beban (identik laba bersih lama).
  const labaUsaha = labaUsahaRaw != null ? Number(labaUsahaRaw) : Number(data?.labaKotor ?? 0) - Number(data?.totalBeban ?? 0);

  return (
    <div className="space-y-4" data-report-table="laba-rugi">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />

      {loading && <ReportSkeleton rows={8} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          {data.periode.dari && data.periode.sampai && (
            <p className="text-xs text-muted-foreground">
              Periode: {formatDate(data.periode.dari)} — {formatDate(data.periode.sampai)}
            </p>
          )}

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">No</TableHead>
                      <TableHead>Kode Akun</TableHead>
                      <TableHead>Nama Akun</TableHead>
                      <TableHead className="text-right">Jumlah</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {/* PENDAPATAN */}
                    <TableRow className="bg-muted/30">
                      <TableCell colSpan={4} className="font-semibold text-xs uppercase tracking-wide">
                        Pendapatan
                      </TableCell>
                    </TableRow>
                    {data.pendapatan.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-muted-foreground text-sm py-4">
                          Tidak ada pendapatan
                        </TableCell>
                      </TableRow>
                    )}
                    {data.pendapatan.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-xs">{item.kodeAkun}</TableCell>
                        <TableCell className="pl-6">{item.namaAkun}</TableCell>
                        <TableCell className="text-right">{formatRp(item.total)}</TableCell>
                      </TableRow>
                    ))}
                    <TotalRow label="Total Pendapatan" value={Number(data.totalPendapatan)} colSpan={3} />

                    {/* HPP */}
                    <TableRow className="bg-muted/30">
                      <TableCell colSpan={4} className="font-semibold text-xs uppercase tracking-wide">
                        Harga Pokok Penjualan
                      </TableCell>
                    </TableRow>
                    {data.hpp.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-muted-foreground text-sm py-4">
                          Tidak ada HPP
                        </TableCell>
                      </TableRow>
                    )}
                    {data.hpp.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-xs">{item.kodeAkun}</TableCell>
                        <TableCell className="pl-6">{item.namaAkun}</TableCell>
                        <TableCell className="text-right">{formatRp(item.total)}</TableCell>
                      </TableRow>
                    ))}
                    <TotalRow label="Total HPP" value={Number(data.totalHpp)} colSpan={3} />

                    {/* LABA KOTOR */}
                    <TableRow className="bg-primary/5">
                      <TableCell colSpan={3} className="text-right font-bold">
                        Laba Kotor
                      </TableCell>
                      <TableCell className="text-right font-bold">{formatRp(Number(data.labaKotor))}</TableCell>
                    </TableRow>

                    {/* BEBAN */}
                    <TableRow className="bg-muted/30">
                      <TableCell colSpan={4} className="font-semibold text-xs uppercase tracking-wide">
                        Beban Operasional
                      </TableCell>
                    </TableRow>
                    {data.beban.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-muted-foreground text-sm py-4">
                          Tidak ada beban
                        </TableCell>
                      </TableRow>
                    )}
                    {data.beban.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-xs">{item.kodeAkun}</TableCell>
                        <TableCell className="pl-6">{item.namaAkun}</TableCell>
                        <TableCell className="text-right">{formatRp(item.total)}</TableCell>
                      </TableRow>
                    ))}
                    <TotalRow label="Total Beban" value={Number(data.totalBeban)} colSpan={3} />

                    {/* LABA USAHA (M-02) — highlight, di atas pendapatan lain-lain */}
                    <TableRow className="bg-primary/5">
                      <TableCell colSpan={3} className="text-right font-bold">
                        Laba Usaha
                      </TableCell>
                      <TableCell className="text-right font-bold">{formatRp(labaUsaha)}</TableCell>
                    </TableRow>

                    {/* PENDAPATAN LAIN-LAIN (M-02) — hanya bila backend mengirim section ini */}
                    {pendapatanLainItems.length > 0 && (
                      <>
                        <TableRow className="bg-muted/30">
                          <TableCell colSpan={4} className="font-semibold text-xs uppercase tracking-wide">
                            Pendapatan Lain-lain
                          </TableCell>
                        </TableRow>
                        {pendapatanLainItems.map((item, idx) => (
                          <TableRow key={`pl-${idx}`}>
                            <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                            <TableCell className="font-mono text-xs">{item.kodeAkun}</TableCell>
                            <TableCell className="pl-6">{item.namaAkun}</TableCell>
                            <TableCell className="text-right">{formatRp(item.total)}</TableCell>
                          </TableRow>
                        ))}
                        <TotalRow label="Total Pendapatan Lain-lain" value={totalPendapatanLain} colSpan={3} />
                      </>
                    )}

                    {/* LABA BERSIH */}
                    <TableRow className="bg-primary/10">
                      <TableCell colSpan={3} className="text-right font-bold text-base">
                        Laba (Rugi) Bersih
                      </TableCell>
                      <TableCell className="text-right font-bold text-base">{formatRp(Number(data.labaBersih))}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Neraca
// ═════════════════════════════════════════════════════════════════════════════

function NeracaReport() {
  // === Update #079 — filter rentang dari–sampai (pola Laporan Laba/Rugi,
  // permintaan user). Neraca adalah laporan POSISI, maka rentang disajikan
  // sebagai dua kolom berdampingan: Posisi Awal (saldo sebelum tanggal
  // dari) dan Posisi Akhir (saldo s.d. tanggal sampai) — backend
  // /laporan/neraca kini menerima `dari` & `sampai`. Default: bulan ini. ===
  const [dari, setDari] = useState(getFirstDayOfMonth());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<NeracaLaporanResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    if (!dari || !sampai) return;
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan).
    // Update #079 — export ikut mode rentang dari–sampai.
    registerExport('neraca', {
      endpoint: `/laporan/neraca/export?dari=${dari}&sampai=${sampai}`,
      filename: `neraca_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<NeracaLaporanResponse>(`/laporan/neraca?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat data neraca.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #079 — auto-fetch saat dari/sampai berubah (perilaku konsisten
  // dengan laporan lain). Guard tanggal kosong mencegah fetch saat input
  // tanggal masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  // Nilai kolom: totalAwal default 0; totalAkhir fallback ke `total`
  // (mode legacy) — backend Decimal bisa dikirim sebagai string.
  const awal = (v: number | string | undefined) => formatRp(v ?? 0);
  const akhir = (item: { total?: number | string; totalAkhir?: number | string }) => formatRp(item.totalAkhir ?? item.total ?? 0);
  const isEmpty = data && data.aset.length === 0 && data.kewajiban.length === 0 && data.ekuitas.length === 0;

  return (
    <div className="space-y-4" data-report-table="neraca">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />

      {loading && <ReportSkeleton rows={8} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          <div className="flex flex-col gap-0.5">
            <p className="text-xs text-muted-foreground">
              Periode: {formatDate(data.periode?.dari ?? dari)} — {formatDate(data.periode?.sampai ?? sampai)}
            </p>
            <p className="text-[11px] text-muted-foreground/80">Posisi awal = saldo sebelum tanggal dari · Posisi akhir = saldo s.d. tanggal sampai</p>
          </div>

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">No</TableHead>
                      <TableHead>Kode Akun</TableHead>
                      <TableHead>Nama Akun</TableHead>
                      <TableHead className="text-right">Posisi Awal</TableHead>
                      <TableHead className="text-right">Posisi Akhir</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isEmpty && (
                      <TableRow>
                        <TableCell colSpan={5} className="p-0">
                          <EmptyState icon={FileBarChart} title="Tidak ada saldo pada periode ini" description="Belum ada transaksi atau saldo yang tercatat hingga akhir periode ini. Coba ubah periode laporan." />
                        </TableCell>
                      </TableRow>
                    )}
                    {/* ASET */}
                    <TableRow className="bg-muted/30">
                      <TableCell colSpan={5} className="font-semibold text-xs uppercase tracking-wide">
                        Aset
                      </TableCell>
                    </TableRow>
                    {data.aset.map((item, idx) => (
                      <TableRow key={`aset-${idx}`}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-xs">{item.kodeAkun}</TableCell>
                        <TableCell className="pl-6">{item.namaAkun}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{awal(item.totalAwal)}</TableCell>
                        <TableCell className="text-right">{akhir(item)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-muted/50 font-semibold">
                      <TableCell colSpan={3} className="text-right">
                        Total Aset
                      </TableCell>
                      <TableCell className="text-right font-semibold">{awal(data.totalAsetAwal)}</TableCell>
                      <TableCell className="text-right font-semibold">{formatRp(data.totalAset)}</TableCell>
                    </TableRow>

                    {/* KEWAJIBAN */}
                    <TableRow className="bg-muted/30">
                      <TableCell colSpan={5} className="font-semibold text-xs uppercase tracking-wide">
                        Kewajiban
                      </TableCell>
                    </TableRow>
                    {data.kewajiban.map((item, idx) => (
                      <TableRow key={`kewajiban-${idx}`}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-xs">{item.kodeAkun}</TableCell>
                        <TableCell className="pl-6">{item.namaAkun}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{awal(item.totalAwal)}</TableCell>
                        <TableCell className="text-right">{akhir(item)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-muted/50 font-semibold">
                      <TableCell colSpan={3} className="text-right">
                        Total Kewajiban
                      </TableCell>
                      <TableCell className="text-right font-semibold">{awal(data.totalKewajibanAwal)}</TableCell>
                      <TableCell className="text-right font-semibold">{formatRp(data.totalKewajiban)}</TableCell>
                    </TableRow>

                    {/* EKUITAS */}
                    <TableRow className="bg-muted/30">
                      <TableCell colSpan={5} className="font-semibold text-xs uppercase tracking-wide">
                        Ekuitas
                      </TableCell>
                    </TableRow>
                    {data.ekuitas.map((item, idx) => (
                      <TableRow key={`ekuitas-${idx}`}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-xs">{item.kodeAkun === 'LABA_BELUM_DITUTUP' ? '' : item.kodeAkun}</TableCell>
                        <TableCell className="pl-6">{item.namaAkun}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{awal(item.totalAwal)}</TableCell>
                        <TableCell className="text-right">{akhir(item)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-muted/50 font-semibold">
                      <TableCell colSpan={3} className="text-right">
                        Total Ekuitas
                      </TableCell>
                      <TableCell className="text-right font-semibold">{awal(data.totalEkuitasAwal)}</TableCell>
                      <TableCell className="text-right font-semibold">{formatRp(data.totalEkuitas)}</TableCell>
                    </TableRow>

                    {/* BALANCE CHECK */}
                    <TableRow className="bg-primary/10">
                      <TableCell colSpan={3} className="text-right font-bold text-base">
                        Total Kewajiban + Ekuitas
                      </TableCell>
                      {/* B-02: total API dikirim sebagai string Decimal — bungkus Number() agar tidak konkatenasi */}
                      <TableCell className="text-right font-bold text-base">{awal(Number(data.totalKewajibanAwal ?? 0) + Number(data.totalEkuitasAwal ?? 0))}</TableCell>
                      <TableCell className="text-right font-bold text-base">{formatRp(Number(data.totalKewajiban) + Number(data.totalEkuitas))}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Arus Kas
// ═════════════════════════════════════════════════════════════════════════════

// ─── Arus Kas: grouping per akun lawan ─────────────────────────────────────

interface ArusKasItemGroup {
  key: string;
  code: string | null;
  name: string;
  isMultiAccount: boolean;
  items: ArusKasItem[];
  net: number;
}

function arusKasItemLabel(item: ArusKasItem): string {
  if (item.accountCode) return `${item.accountCode} — ${item.accountName ?? item.nama}`;
  return item.accountName ?? item.nama;
}

function buildArusKasItemGroups(items: ArusKasItem[]): ArusKasItemGroup[] {
  const groups: ArusKasItemGroup[] = [];
  const byKey = new Map<string, ArusKasItemGroup>();
  for (const item of items) {
    const isMultiAccount = item.allocationStatus === 'MIXED_UNALLOCATED' || (!item.accountCode && !item.accountId);
    const key = isMultiAccount ? '__multi_akun__' : (item.accountCode ?? item.accountId ?? item.accountName ?? item.nama);
    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        code: isMultiAccount ? null : (item.accountCode ?? null),
        name: isMultiAccount ? 'Multi-akun' : (item.accountName ?? item.nama),
        isMultiAccount,
        items: [],
        net: 0
      };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
    // jumlah bisa string Decimal dari backend — koersi sebelum menjumlah.
    group.net += typeof item.jumlah === 'number' ? item.jumlah : Number(item.jumlah) || 0;
  }
  return groups;
}

function ArusKasAmount({ value, bold = false }: { value: number | string; bold?: boolean }) {
  // Nilai bisa string Decimal dari backend — koersi sekali di sini.
  const n = typeof value === 'number' ? value : Number(value);
  const safe = Number.isFinite(n) ? n : 0;
  return (
    <span className={`shrink-0 tabular-nums ${bold ? 'font-semibold' : 'font-medium'} ${safe >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
      {safe >= 0 ? '+' : ''}
      {formatRp(safe)}
    </span>
  );
}

function ArusKasItemRow({ item }: { item: ArusKasItem }) {
  const isMultiAccount = item.allocationStatus === 'MIXED_UNALLOCATED';
  const isUnclassified = item.category === 'BELUM_DIKLASIFIKASIKAN';
  const counterAccounts = item.counterAccounts ?? [];

  const metaParts: string[] = [];
  if (item.tanggal) metaParts.push(formatDate(item.tanggal));
  if (item.sourceNo) metaParts.push(item.sourceNo);
  if (item.transactionDescription) metaParts.push(item.transactionDescription);
  const kasBankParts = [item.cashAccountCode, item.cashAccountName].filter((v): v is string => Boolean(v));
  const hasMeta = metaParts.length > 0 || kasBankParts.length > 0 || Boolean(item.noJurnal) || Boolean(item.reversalOfNoJurnal);

  return (
    <div className="py-1">
      {/* Baris utama: akun lawan + nilai (negatif = arus kas keluar) */}
      <div className="flex items-start justify-between gap-3 pl-9 pr-2 text-sm">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="min-w-0 break-words text-muted-foreground">{arusKasItemLabel(item)}</span>
          {isMultiAccount && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" aria-label="Transaksi multi-akun" />}
          {isUnclassified && (
            <Badge variant="outline" className="gap-1 border-amber-300 bg-amber-50 text-[10px] text-amber-700">
              <AlertTriangle className="h-3 w-3" />
              Belum diklasifikasi
            </Badge>
          )}
        </span>
        <ArusKasAmount value={item.jumlah} />
      </div>

      {/* Subbaris: tanggal · no sumber · deskripsi · kas/bank · jurnal · pembalik */}
      {hasMeta && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-9 pr-2 pb-0.5 text-[11px] text-muted-foreground">
          {metaParts.length > 0 && <span>{metaParts.join(' · ')}</span>}
          {kasBankParts.length > 0 && <span>Kas/Bank: {kasBankParts.join(' ')}</span>}
          {item.noJurnal && (
            <span>
              Jurnal: <span className="font-mono">{item.noJurnal}</span>
            </span>
          )}
          {item.reversalOfNoJurnal && (
            <Badge variant="secondary" className="py-0 text-[10px] font-normal">
              Pembalik dari <span className="font-mono">{item.reversalOfNoJurnal}</span>
            </Badge>
          )}
        </div>
      )}

      {/* Rincian akun lawan untuk jurnal multi-akun yang belum teralokasi */}
      {isMultiAccount && counterAccounts.length > 0 && (
        <div className="space-y-0.5 py-1 pl-12 pr-2">
          {counterAccounts.map((ca, idx) => (
            <div key={`${ca.accountId ?? ca.accountCode ?? 'counter'}-${idx}`} className="flex flex-wrap items-baseline justify-between gap-x-3 text-[11px] text-muted-foreground">
              <span className="min-w-0">
                <span className="font-mono">{ca.accountCode ?? '—'}</span>
                <span> — {ca.accountName ?? 'Tanpa nama'}</span>
              </span>
              <span className={`shrink-0 tabular-nums ${ca.jumlah >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                {ca.jumlah >= 0 ? '+' : ''}
                {formatRp(ca.jumlah)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ArusKasSection({ title, items, total, warning = false, note }: { title: string; items: ArusKasItem[]; total: number; warning?: boolean; note?: string }) {
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const groups = useMemo(() => buildArusKasItemGroups(items), [items]);

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 mb-2">
        <h3 className={`flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wide ${warning ? 'text-amber-600' : 'text-muted-foreground'}`}>
          {warning && <AlertTriangle className="h-4 w-4" />}
          {title}
        </h3>
        {note && <span className={`text-xs ${warning ? 'text-amber-600' : 'text-muted-foreground'}`}>{note}</span>}
      </div>

      {items.length === 0 && <p className="py-1 pl-4 text-xs text-muted-foreground">{note ?? 'Tidak ada data'}</p>}

      {groups.map((group) => {
        const isExpanded = Boolean(expandedGroups[group.key]);
        return (
          <div key={group.key} className="rounded-md bg-muted/30">
            <button type="button" onClick={() => toggleGroup(group.key)} aria-expanded={isExpanded} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left transition-colors hover:bg-muted/60">
              {isExpanded ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
              <span className="flex min-w-0 flex-1 items-baseline gap-2">
                {group.code && <span className="shrink-0 font-mono text-xs">{group.code}</span>}
                <span className="min-w-0 truncate text-sm">{group.name}</span>
              </span>
              <Badge variant="outline" className="shrink-0 text-[10px] tabular-nums">
                {group.items.length} transaksi
              </Badge>
              <ArusKasAmount value={group.net} bold />
            </button>
            {isExpanded && (
              <div className="border-t pb-1 pt-0.5">
                {group.items.map((item, idx) => (
                  <ArusKasItemRow key={`${item.journalId ?? 'jurnal'}-${item.accountId ?? item.accountCode ?? 'akun'}-${idx}`} item={item} />
                ))}
              </div>
            )}
          </div>
        );
      })}

      <div className="flex items-center justify-between px-4 py-1.5 text-sm font-semibold border-t">
        <span>Total {title}</span>
        <ArusKasAmount value={total} bold />
      </div>
    </div>
  );
}

function ArusKasReport() {
  const [dari, setDari] = useState(getFirstDayOfMonth());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<ArusKasLaporanResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('arus-kas', {
      endpoint: `/laporan/arus-kas/export?dari=${dari}&sampai=${sampai}`,
      filename: `arus-kas_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<ArusKasLaporanResponse>(`/laporan/arus-kas?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat data arus kas.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #078 — auto-fetch saat dari/sampai berubah: perubahan filter
  // (termasuk preset "Bulan Ini") langsung tampil tanpa perlu klik
  // "Tampilkan". Guard tanggal kosong mencegah fetch saat input tanggal
  // masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  const belumDiklasifikasi = data?.belumDiklasifikasikan;
  const jumlahJurnalBelumDiklasifikasi = data?.jumlahJurnalBelumDiklasifikasi ?? 0;
  const tampilkanBelumDiklasifikasi = (belumDiklasifikasi?.items.length ?? 0) > 0 || jumlahJurnalBelumDiklasifikasi > 0;
  // Backend mengirim selisihRekonsiliasi sebagai string Decimal — koersi.
  const selisihRaw = data?.selisihRekonsiliasi;
  const selisihParsed = selisihRaw === undefined || selisihRaw === null ? null : Number(selisihRaw);
  const selisihRekonsiliasi = selisihParsed !== null && Number.isFinite(selisihParsed) ? selisihParsed : null;
  const rekonsiliasiSeimbang = selisihRekonsiliasi === 0;

  return (
    <div className="space-y-4" data-report-table="arus-kas">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />

      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          {data.periode.dari && data.periode.sampai && (
            <p className="text-xs text-muted-foreground">
              Periode: {formatDate(data.periode.dari)} — {formatDate(data.periode.sampai)}
            </p>
          )}

          <Card>
            <CardContent className="space-y-6 p-6">
              <ArusKasSection title="Arus Kas dari Aktivitas Operasional" items={data.operasional.items} total={data.operasional.total} />
              <ArusKasSection title="Arus Kas dari Aktivitas Investasi" items={data.investasi.items} total={data.investasi.total} />
              <ArusKasSection title="Arus Kas dari Aktivitas Pembiayaan" items={data.pembiayaan.items} total={data.pembiayaan.total} />

              {tampilkanBelumDiklasifikasi && <ArusKasSection title="Belum Diklasifikasi" warning note={jumlahJurnalBelumDiklasifikasi > 0 ? `${jumlahJurnalBelumDiklasifikasi} jurnal belum memiliki klasifikasi arus kas` : undefined} items={belumDiklasifikasi?.items ?? []} total={belumDiklasifikasi?.total ?? 0} />}

              <div className="border-t pt-4 space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Saldo Awal</span>
                  <span>{formatRp(data.saldoAwal)}</span>
                </div>
                <div className="flex items-center justify-between text-sm font-medium">
                  <span>Perubahan Bersih</span>
                  <span className={data.netChange >= 0 ? 'text-emerald-600' : 'text-red-500'}>
                    {data.netChange >= 0 ? '+' : ''}
                    {formatRp(data.netChange)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-base font-bold border-t pt-2">
                  <span>Saldo Akhir</span>
                  <span>{formatRp(data.saldoAkhir)}</span>
                </div>
                {selisihRekonsiliasi !== null && (
                  <div className="flex items-center justify-between gap-2 text-sm border-t pt-2">
                    <span className="text-muted-foreground">Selisih Rekonsiliasi</span>
                    {rekonsiliasiSeimbang ? (
                      <Badge className="gap-1 bg-emerald-600 text-white hover:bg-emerald-600">
                        <CheckCircle2 className="h-3 w-3" />0 · Seimbang
                      </Badge>
                    ) : (
                      <Badge className="gap-1 bg-amber-500 text-white hover:bg-amber-500">
                        <AlertTriangle className="h-3 w-3" />
                        {formatRp(selisihRekonsiliasi)} · Perlu diperiksa
                      </Badge>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Rincian Buku Besar
// ═════════════════════════════════════════════════════════════════════════════

function BukuBesarReport() {
  const [akunId, setAkunId] = useState('');
  const [dari, setDari] = useState(getFirstDayOfMonth());
  const [sampai, setSampai] = useState(getToday());
  const [coaOptions, setCoaOptions] = useState<COADropdownResponse[]>([]);
  const [coaLoading, setCoaLoading] = useState(false);
  const [data, setData] = useState<BukuBesarLaporanResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetched, setFetched] = useState(false);

  const fetchCOA = useCallback(async () => {
    setCoaLoading(true);
    try {
      const res = await api.get<COADropdownResponse[]>('/master/coa-dropdown');
      setCoaOptions(res);
    } catch {
      toast.error('Gagal memuat daftar akun.');
    } finally {
      setCoaLoading(false);
    }
  }, []);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    if (!akunId) {
      toast.error('Pilih akun terlebih dahulu.');
      return;
    }
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan;
    // hanya saat akun terpilih — mirror gerbang fetch di atas)
    const akunKode = coaOptions.find((c) => c.id === akunId)?.kode || akunId.slice(0, 8);
    registerExport('rincian-buku-besar', {
      endpoint: `/laporan/buku-besar/export?akun_id=${akunId}&dari=${dari}&sampai=${sampai}`,
      filename: `buku-besar_${akunKode.replace(/\s+/g, '-')}_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    setFetched(true);
    try {
      const res = await api.get<BukuBesarLaporanResponse>(`/laporan/buku-besar?akun_id=${akunId}&dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat data buku besar.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [akunId, dari, sampai, coaOptions, registerExport]);

  useEffect(() => {
    fetchCOA();
  }, [fetchCOA]);

  // === Update #078 — auto-fetch saat akun/dari/sampai berubah (preset
  // periode langsung tampil). Guard: minimal akun terpilih + tanggal
  // terisi lengkap — tidak fetch (dan tidak memunculkan toast error
  // "Pilih akun") saat dropdown COA selesai dimuat. ===
  useEffect(() => {
    if (akunId && dari && sampai) fetchData();
  }, [fetchData]);

  const dropdownOptions = coaOptions.map((c) => ({
    id: c.id,
    label: `${c.kode} — ${c.nama}`,
    subtitle: `${c.header} · ${c.tingkat}`
  }));

  // === Update #078 — preset periode mana yang aktif (chip disorot). ===
  const activePresetKey = reportPresetOptions().find((p) => p.dari === dari && p.sampai === sampai)?.key;

  return (
    <div className="space-y-4" data-report-table="rincian-buku-besar">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/30 p-4">
        <div className="flex flex-col gap-1.5 flex-1 min-w-[240px]">
          <Label className="text-xs font-medium text-muted-foreground">Akun Perkiraan</Label>
          <SearchableDropdown value={akunId} onValueChange={setAkunId} options={dropdownOptions} placeholder="Pilih akun..." loading={coaLoading} disabled={coaLoading} />
        </div>
        {/* === Update #078 — preset periode cepat "Bulan Ini" — mirror chip di
            DateRangeFilter. Update #079: chip 7/30/90 hari dihapus. === */}
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs font-medium text-muted-foreground">Periode</Label>
          <div className="flex flex-wrap gap-1.5">
            {reportPresetOptions().map((p) => (
              <Button
                key={p.key}
                type="button"
                size="sm"
                variant={activePresetKey === p.key ? 'default' : 'outline'}
                className="h-8 text-xs"
                disabled={loading || coaLoading}
                onClick={() => {
                  setDari(p.dari);
                  setSampai(p.sampai);
                }}>
                {p.label}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs font-medium text-muted-foreground">Dari Tanggal</Label>
          <Input type="date" value={dari} onChange={(e) => setDari(e.target.value)} className="w-44" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs font-medium text-muted-foreground">Sampai Tanggal</Label>
          <Input type="date" value={sampai} onChange={(e) => setSampai(e.target.value)} className="w-44" />
        </div>
        <Button onClick={fetchData} disabled={loading || !akunId} size="sm">
          {loading ? 'Memuat...' : 'Tampilkan'}
        </Button>
      </div>

      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && !fetched && <EmptyTable message="Pilih akun dan klik Tampilkan untuk melihat rincian buku besar." />}
      {!loading && !error && fetched && data && (
        <>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span>
              Akun: <strong>{data.akun.kode}</strong> — {data.akun.nama}
            </span>
            {data.periode.dari && data.periode.sampai && (
              <span>
                Periode: {formatDate(data.periode.dari)} — {formatDate(data.periode.sampai)}
              </span>
            )}
          </div>

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-24">Tanggal</TableHead>
                      <TableHead className="w-32">No. Jurnal</TableHead>
                      <TableHead>Deskripsi</TableHead>
                      <TableHead className="text-right w-32">Debit</TableHead>
                      <TableHead className="text-right w-32">Kredit</TableHead>
                      <TableHead className="text-right w-32">Saldo</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow className="bg-muted/50">
                      <TableCell colSpan={3} className="font-medium text-sm">
                        Saldo Awal
                      </TableCell>
                      <TableCell />
                      <TableCell />
                      <TableCell className="text-right font-medium">{formatRp(data.saldoAwal)}</TableCell>
                    </TableRow>

                    {data.transaksi.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={6} className="p-0">
                          <EmptyState icon={FileBarChart} title="Tidak ada transaksi pada periode ini" description="Coba ubah periode atau pilih akun lain." />
                        </TableCell>
                      </TableRow>
                    )}

                    {data.transaksi.map((t, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-xs">{formatDate(t.tanggal)}</TableCell>
                        <TableCell className="font-mono text-xs">{t.noJurnal}</TableCell>
                        <TableCell className="text-sm">{t.deskripsi}</TableCell>
                        <TableCell className="text-right">{t.debit > 0 ? formatRp(t.debit) : '-'}</TableCell>
                        <TableCell className="text-right">{t.kredit > 0 ? formatRp(t.kredit) : '-'}</TableCell>
                        <TableCell className="text-right font-medium">{formatRp(t.saldo)}</TableCell>
                      </TableRow>
                    ))}

                    <TableRow className="bg-muted/50 font-semibold">
                      <TableCell colSpan={3} className="text-right">
                        Total Debit
                      </TableCell>
                      <TableCell className="text-right font-semibold">{formatRp(data.totalDebit)}</TableCell>
                      <TableCell />
                      <TableCell />
                    </TableRow>
                    <TableRow className="bg-muted/50 font-semibold">
                      <TableCell colSpan={3} className="text-right">
                        Total Kredit
                      </TableCell>
                      <TableCell />
                      <TableCell className="text-right font-semibold">{formatRp(data.totalKredit)}</TableCell>
                      <TableCell />
                    </TableRow>
                    <TableRow className="bg-primary/10">
                      <TableCell colSpan={3} className="text-right font-bold">
                        Saldo Akhir
                      </TableCell>
                      <TableCell />
                      <TableCell />
                      <TableCell className="text-right font-bold">{formatRp(data.saldoAkhir)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Mutasi Kas (raw snake_case response)
// ═════════════════════════════════════════════════════════════════════════════

function MutasiKasReport() {
  const [dari, setDari] = useState(getFirstDayOfMonth());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<MutasiRawResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('mutasi-kas', {
      endpoint: `/laporan/mutasi-kas/export?dari=${dari}&sampai=${sampai}`,
      filename: `mutasi-kas_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<MutasiRawResponse>(`/laporan/mutasi-kas?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat data mutasi kas.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #078 — auto-fetch saat dari/sampai berubah: perubahan filter
  // (termasuk preset "Bulan Ini") langsung tampil tanpa perlu klik
  // "Tampilkan". Guard tanggal kosong mencegah fetch saat input tanggal
  // masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  return (
    <div className="space-y-4" data-report-table="mutasi-kas">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />

      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          {data.periode.dari && data.periode.sampai && (
            <p className="text-xs text-muted-foreground">
              Periode: {formatDate(data.periode.dari)} — {formatDate(data.periode.sampai)}
            </p>
          )}

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-24">Tanggal</TableHead>
                      <TableHead className="w-32">No. Jurnal</TableHead>
                      <TableHead>Akun</TableHead>
                      <TableHead>Deskripsi</TableHead>
                      <TableHead className="text-right w-32">Debit</TableHead>
                      <TableHead className="text-right w-32">Kredit</TableHead>
                      <TableHead className="text-right w-32">Saldo</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.transaksi.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="p-0">
                          <EmptyState icon={FileBarChart} title="Tidak ada transaksi mutasi kas" description="Tidak ada transaksi mutasi kas pada periode ini. Coba ubah periode laporan." />
                        </TableCell>
                      </TableRow>
                    )}

                    {data.transaksi.map((t, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-xs">{formatDate(t.tanggal)}</TableCell>
                        <TableCell className="font-mono text-xs">{t.noJurnal}</TableCell>
                        <TableCell className="text-sm">
                          <Badge variant="outline" className="font-mono text-xs">
                            {t.akun}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm">{t.deskripsi}</TableCell>
                        <TableCell className="text-right">{t.debit > 0 ? formatRp(t.debit) : '-'}</TableCell>
                        <TableCell className="text-right">{t.kredit > 0 ? formatRp(t.kredit) : '-'}</TableCell>
                        <TableCell className="text-right font-medium">{formatRp(t.saldo)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Mutasi Bank (raw snake_case response)
// ═════════════════════════════════════════════════════════════════════════════

function MutasiBankReport() {
  const [dari, setDari] = useState(getFirstDayOfMonth());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<MutasiRawResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('mutasi-bank', {
      endpoint: `/laporan/mutasi-bank/export?dari=${dari}&sampai=${sampai}`,
      filename: `mutasi-bank_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<MutasiRawResponse>(`/laporan/mutasi-bank?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat data mutasi bank.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #078 — auto-fetch saat dari/sampai berubah: perubahan filter
  // (termasuk preset "Bulan Ini") langsung tampil tanpa perlu klik
  // "Tampilkan". Guard tanggal kosong mencegah fetch saat input tanggal
  // masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  return (
    <div className="space-y-4" data-report-table="mutasi-bank">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />

      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          {data.periode.dari && data.periode.sampai && (
            <p className="text-xs text-muted-foreground">
              Periode: {formatDate(data.periode.dari)} — {formatDate(data.periode.sampai)}
            </p>
          )}

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-24">Tanggal</TableHead>
                      <TableHead className="w-32">No. Jurnal</TableHead>
                      <TableHead>Akun</TableHead>
                      <TableHead>Deskripsi</TableHead>
                      <TableHead className="text-right w-32">Debit</TableHead>
                      <TableHead className="text-right w-32">Kredit</TableHead>
                      <TableHead className="text-right w-32">Saldo</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.transaksi.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="p-0">
                          <EmptyState icon={FileBarChart} title="Tidak ada transaksi mutasi bank" description="Tidak ada transaksi mutasi bank pada periode ini. Coba ubah periode laporan." />
                        </TableCell>
                      </TableRow>
                    )}

                    {data.transaksi.map((t, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-xs">{formatDate(t.tanggal)}</TableCell>
                        <TableCell className="font-mono text-xs">{t.noJurnal}</TableCell>
                        <TableCell className="text-sm">
                          <Badge variant="outline" className="font-mono text-xs">
                            {t.akun}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm">{t.deskripsi}</TableCell>
                        <TableCell className="text-right">{t.debit > 0 ? formatRp(t.debit) : '-'}</TableCell>
                        <TableCell className="text-right">{t.kredit > 0 ? formatRp(t.kredit) : '-'}</TableCell>
                        <TableCell className="text-right font-medium">{formatRp(t.saldo)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Rekap Kas & Bank
// ═════════════════════════════════════════════════════════════════════════════

function RekapKasBankReport() {
  const [dari, setDari] = useState(getFirstDayOfMonth());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<RekapKasBankLaporanResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('rekap-kas-bank', {
      endpoint: `/laporan/rekap-kas-bank/export?dari=${dari}&sampai=${sampai}`,
      filename: `rekap-kas-bank_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<RekapKasBankLaporanResponse>(`/laporan/rekap-kas-bank?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat rekap kas & bank.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #078 — auto-fetch saat dari/sampai berubah: perubahan filter
  // (termasuk preset "Bulan Ini") langsung tampil tanpa perlu klik
  // "Tampilkan". Guard tanggal kosong mencegah fetch saat input tanggal
  // masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  // B-03: field API (saldoAwal/totalMasuk/totalKeluar/saldoAkhir) dikirim sebagai string
  // Decimal — reduce tanpa Number() menyebabkan konkatenasi string pada baris Total.
  const totalSaldoAwal = data ? data.akun.reduce((s, a) => s + Number(a.saldoAwal), 0) : 0;
  const totalMasuk = data ? data.akun.reduce((s, a) => s + Number(a.totalMasuk), 0) : 0;
  const totalKeluar = data ? data.akun.reduce((s, a) => s + Number(a.totalKeluar), 0) : 0;
  const totalSaldoAkhir = data ? data.akun.reduce((s, a) => s + Number(a.saldoAkhir), 0) : 0;

  return (
    <div className="space-y-4" data-report-table="rekap-kas-bank">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />

      {loading && <ReportSkeleton rows={4} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          {data.periode.dari && data.periode.sampai && (
            <p className="text-xs text-muted-foreground">
              Periode: {formatDate(data.periode.dari)} — {formatDate(data.periode.sampai)}
            </p>
          )}

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">No</TableHead>
                      <TableHead>Kode</TableHead>
                      <TableHead>Nama Akun</TableHead>
                      <TableHead className="w-20 text-center">Jenis</TableHead>
                      <TableHead className="text-right">Saldo Awal</TableHead>
                      <TableHead className="text-right">Total Masuk</TableHead>
                      <TableHead className="text-right">Total Keluar</TableHead>
                      <TableHead className="text-right">Saldo Akhir</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.akun.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={8} className="p-0">
                          <EmptyState icon={FileBarChart} title="Tidak ada data pada periode ini" description="Coba ubah periode laporan atau pilih kas/bank lain." />
                        </TableCell>
                      </TableRow>
                    )}

                    {data.akun.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-xs">{item.kode}</TableCell>
                        <TableCell className="text-sm">{item.nama}</TableCell>
                        <TableCell className="text-center">
                          <Badge variant={item.jenis.toUpperCase() === 'KAS' ? 'default' : 'secondary'} className="text-xs">
                            {item.jenis}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">{formatRp(item.saldoAwal)}</TableCell>
                        <TableCell className="text-right text-emerald-600">{formatRp(item.totalMasuk)}</TableCell>
                        <TableCell className="text-right text-red-500">{formatRp(item.totalKeluar)}</TableCell>
                        <TableCell className="text-right font-medium">{formatRp(item.saldoAkhir)}</TableCell>
                      </TableRow>
                    ))}

                    {/* Grand totals */}
                    <TableRow className="bg-muted/50 font-semibold">
                      <TableCell colSpan={4} className="text-right">
                        Total
                      </TableCell>
                      <TableCell className="text-right">{formatRp(totalSaldoAwal)}</TableCell>
                      <TableCell className="text-right text-emerald-600">{formatRp(totalMasuk)}</TableCell>
                      <TableCell className="text-right text-red-500">{formatRp(totalKeluar)}</TableCell>
                      <TableCell className="text-right font-bold">{formatRp(totalSaldoAkhir)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Neraca Saldo (Trial Balance)
// ═════════════════════════════════════════════════════════════════════════════

function NeracaSaldoReport() {
  const [dari, setDari] = useState(getFirstDayOfMonth());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<NeracaSaldoResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('neraca-saldo', {
      endpoint: `/laporan/neraca-saldo/export?dari=${dari}&sampai=${sampai}`,
      filename: `neraca-saldo_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<NeracaSaldoResponse>(`/laporan/neraca-saldo?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat neraca saldo.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #078 — auto-fetch saat dari/sampai berubah: perubahan filter
  // (termasuk preset "Bulan Ini") langsung tampil tanpa perlu klik
  // "Tampilkan". Guard tanggal kosong mencegah fetch saat input tanggal
  // masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  // Selisih dikirim backend sebagai string Decimal — koersi agar cek balance tidak selalu false.
  const isBalanced = data ? Number(data.selisih) === 0 : true;

  return (
    <div className="space-y-4" data-report-table="neraca-saldo">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />
      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              Periode: {formatDate(data.periode.dari)} — {formatDate(data.periode.sampai)}
            </p>
            <Badge variant={isBalanced ? 'default' : 'destructive'} className="gap-1">
              {isBalanced ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
              {isBalanced ? 'Balance' : `Selisih: ${formatRp(data.selisih)}`}
            </Badge>
          </div>
          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">No</TableHead>
                      <TableHead>Kode Akun</TableHead>
                      <TableHead>Nama Akun</TableHead>
                      <TableHead className="w-20 text-center">Normal</TableHead>
                      <TableHead className="text-right">Debit</TableHead>
                      <TableHead className="text-right">Kredit</TableHead>
                      <TableHead className="text-right">Saldo</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.akun.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="p-0">
                          <EmptyState icon={FileBarChart} title="Tidak ada transaksi pada periode ini" description="Belum ada transaksi yang tercatat untuk periode ini. Coba ubah periode laporan." />
                        </TableCell>
                      </TableRow>
                    )}
                    {data.akun.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-xs">{item.kodeAkun}</TableCell>
                        <TableCell>{item.namaAkun}</TableCell>
                        <TableCell className="text-center">
                          <Badge variant="outline" className="text-[10px] font-mono">
                            {item.saldoNormal}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">{item.totalDebit > 0 ? formatRp(item.totalDebit) : '-'}</TableCell>
                        <TableCell className="text-right">{item.totalKredit > 0 ? formatRp(item.totalKredit) : '-'}</TableCell>
                        <TableCell className="text-right font-medium">{formatRp(item.saldo)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-primary/10 font-bold">
                      <TableCell colSpan={4} className="text-right">
                        Grand Total
                      </TableCell>
                      <TableCell className="text-right">{formatRp(data.totalDebit)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalKredit)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalDebit - data.totalKredit)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Perubahan Modal (Statement of Changes in Equity)
// ═════════════════════════════════════════════════════════════════════════════

function PerubahanModalReport() {
  const [dari, setDari] = useState(getFirstDayOfMonth());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<PerubahanModalResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('perubahan-modal', {
      endpoint: `/laporan/perubahan-modal/export?dari=${dari}&sampai=${sampai}`,
      filename: `perubahan-modal_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<PerubahanModalResponse>(`/laporan/perubahan-modal?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat perubahan modal.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #078 — auto-fetch saat dari/sampai berubah: perubahan filter
  // (termasuk preset "Bulan Ini") langsung tampil tanpa perlu klik
  // "Tampilkan". Guard tanggal kosong mencegah fetch saat input tanggal
  // masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  return (
    <div className="space-y-4" data-report-table="perubahan-modal">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />
      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          <p className="text-xs text-muted-foreground">
            Periode: {formatDate(data.periode.dari)} — {formatDate(data.periode.sampai)}
          </p>
          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">No</TableHead>
                      <TableHead>Kode Akun</TableHead>
                      <TableHead>Nama Akun</TableHead>
                      <TableHead className="text-right">Saldo Awal</TableHead>
                      <TableHead className="text-right">Mutasi D</TableHead>
                      <TableHead className="text-right">Mutasi K</TableHead>
                      <TableHead className="text-right">Perubahan</TableHead>
                      <TableHead className="text-right">Saldo Akhir</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.akunModal.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={8} className="p-0">
                          <EmptyState icon={FileBarChart} title="Tidak ada akun modal" description="Tidak ada akun modal pada periode ini. Coba ubah periode laporan." />
                        </TableCell>
                      </TableRow>
                    )}
                    {data.akunModal.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="text-muted-foreground text-xs">{idx + 1}</TableCell>
                        <TableCell className="font-mono text-xs">{item.kodeAkun}</TableCell>
                        <TableCell className="pl-6">{item.namaAkun}</TableCell>
                        <TableCell className="text-right">{formatRp(item.saldoAwal)}</TableCell>
                        <TableCell className="text-right">{item.mutasiDebit > 0 ? formatRp(item.mutasiDebit) : '-'}</TableCell>
                        <TableCell className="text-right">{item.mutasiKredit > 0 ? formatRp(item.mutasiKredit) : '-'}</TableCell>
                        <TableCell className={`text-right font-medium ${item.perubahan >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>{formatRp(item.perubahan)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatRp(item.saldoAkhir)}</TableCell>
                      </TableRow>
                    ))}
                    {/* Laba/Rugi Berjalan */}
                    <TableRow className="bg-muted/30">
                      <TableCell colSpan={2}></TableCell>
                      <TableCell className="pl-6 font-medium">Laba/(Rugi) Berjalan</TableCell>
                      <TableCell></TableCell>
                      <TableCell></TableCell>
                      <TableCell></TableCell>
                      <TableCell className={`text-right font-medium ${data.labaRugiBerjalan >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>{formatRp(data.labaRugiBerjalan)}</TableCell>
                      <TableCell />
                    </TableRow>
                    <TableRow className="bg-primary/10">
                      <TableCell colSpan={7} className="text-right font-bold">
                        Total Modal Akhir
                      </TableCell>
                      <TableCell className="text-right font-bold">{formatRp(data.totalModalAkhir)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Umur Piutang (Aging Receivables)
// ═════════════════════════════════════════════════════════════════════════════

function UmurPiutangReport() {
  const [tanggal, setTanggal] = useState(getToday());
  const [data, setData] = useState<UmurPiutangResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('umur-piutang', {
      endpoint: `/laporan/umur-piutang/export?as_of=${tanggal}`,
      filename: `umur-piutang_${tanggal}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<UmurPiutangResponse>(`/laporan/umur-piutang?as_of=${tanggal}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat umur piutang.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [tanggal, registerExport]);

  useEffect(() => {
    fetchData();
  }, []);

  return (
    <div className="space-y-4" data-report-table="umur-piutang">
      <SingleDateFilter tanggal={tanggal} onTanggalChange={setTanggal} onSubmit={fetchData} loading={loading} />
      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          <p className="text-xs text-muted-foreground">Posisi: {formatDate(data.asOfDate)}</p>
          {/* Summary cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { label: 'Belum JT', value: data.totalBelumJatuhTempo, color: 'text-emerald-600' },
              { label: '1–30 Hari', value: data.totalUmur130, color: 'text-yellow-600' },
              { label: '31–60 Hari', value: data.totalUmur3160, color: 'text-orange-500' },
              { label: '61–90 Hari', value: data.totalUmur6190, color: 'text-red-500' },
              { label: '> 90 Hari', value: data.totalUmur91Plus, color: 'text-red-700' }
            ].map((b) => (
              <Card key={b.label}>
                <CardContent className="p-4 text-center">
                  <p className="text-xs text-muted-foreground mb-1">{b.label}</p>
                  <p className={`text-lg font-bold ${b.color}`}>{formatRp(b.value)}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pelanggan</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Belum JT</TableHead>
                      <TableHead className="text-right">1–30</TableHead>
                      <TableHead className="text-right">31–60</TableHead>
                      <TableHead className="text-right">61–90</TableHead>
                      <TableHead className="text-right">{'>'}90</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.items.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="p-0">
                          <EmptyState icon={FileBarChart} title="Tidak ada piutang" description="Belum ada data piutang untuk periode ini. Coba ubah periode laporan." />
                        </TableCell>
                      </TableRow>
                    )}
                    {data.items.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="font-medium">{item.nama}</TableCell>
                        <TableCell className="text-right font-semibold">{formatRp(item.total)}</TableCell>
                        <TableCell className="text-right text-emerald-600">{formatRp(item.belumJatuhTempo)}</TableCell>
                        <TableCell className="text-right text-yellow-600">{formatRp(item.umur130)}</TableCell>
                        <TableCell className="text-right text-orange-500">{formatRp(item.umur3160)}</TableCell>
                        <TableCell className="text-right text-red-500">{formatRp(item.umur6190)}</TableCell>
                        <TableCell className="text-right text-red-700">{formatRp(item.umur91Plus)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-primary/10 font-bold">
                      <TableCell>Total</TableCell>
                      <TableCell className="text-right">{formatRp(data.total)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalBelumJatuhTempo)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalUmur130)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalUmur3160)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalUmur6190)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalUmur91Plus)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Umur Hutang (Aging Payables)
// ═════════════════════════════════════════════════════════════════════════════

function UmurHutangReport() {
  const [tanggal, setTanggal] = useState(getToday());
  const [data, setData] = useState<UmurHutangResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('umur-hutang', {
      endpoint: `/laporan/umur-hutang/export?as_of=${tanggal}`,
      filename: `umur-hutang_${tanggal}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<UmurHutangResponse>(`/laporan/umur-hutang?as_of=${tanggal}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat umur hutang.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [tanggal, registerExport]);

  useEffect(() => {
    fetchData();
  }, []);

  return (
    <div className="space-y-4" data-report-table="umur-hutang">
      <SingleDateFilter tanggal={tanggal} onTanggalChange={setTanggal} onSubmit={fetchData} loading={loading} />
      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          <p className="text-xs text-muted-foreground">Posisi: {formatDate(data.asOfDate)}</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { label: 'Belum JT', value: data.totalBelumJatuhTempo, color: 'text-emerald-600' },
              { label: '1–30 Hari', value: data.totalUmur130, color: 'text-yellow-600' },
              { label: '31–60 Hari', value: data.totalUmur3160, color: 'text-orange-500' },
              { label: '61–90 Hari', value: data.totalUmur6190, color: 'text-red-500' },
              { label: '> 90 Hari', value: data.totalUmur91Plus, color: 'text-red-700' }
            ].map((b) => (
              <Card key={b.label}>
                <CardContent className="p-4 text-center">
                  <p className="text-xs text-muted-foreground mb-1">{b.label}</p>
                  <p className={`text-lg font-bold ${b.color}`}>{formatRp(b.value)}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          <Card>
            <CardContent className="p-0">
              <div className="max-h-[70vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Supplier</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Belum JT</TableHead>
                      <TableHead className="text-right">1–30</TableHead>
                      <TableHead className="text-right">31–60</TableHead>
                      <TableHead className="text-right">61–90</TableHead>
                      <TableHead className="text-right">{'>'}90</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.items.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="p-0">
                          <EmptyState icon={FileBarChart} title="Tidak ada hutang" description="Belum ada data hutang untuk periode ini. Coba ubah periode laporan." />
                        </TableCell>
                      </TableRow>
                    )}
                    {data.items.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="font-medium">{item.nama}</TableCell>
                        <TableCell className="text-right font-semibold">{formatRp(item.total)}</TableCell>
                        <TableCell className="text-right text-emerald-600">{formatRp(item.belumJatuhTempo)}</TableCell>
                        <TableCell className="text-right text-yellow-600">{formatRp(item.umur130)}</TableCell>
                        <TableCell className="text-right text-orange-500">{formatRp(item.umur3160)}</TableCell>
                        <TableCell className="text-right text-red-500">{formatRp(item.umur6190)}</TableCell>
                        <TableCell className="text-right text-red-700">{formatRp(item.umur91Plus)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-primary/10 font-bold">
                      <TableCell>Total</TableCell>
                      <TableCell className="text-right">{formatRp(data.total)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalBelumJatuhTempo)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalUmur130)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalUmur3160)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalUmur6190)}</TableCell>
                      <TableCell className="text-right">{formatRp(data.totalUmur91Plus)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Sub-page: Laporan Lainnya (quick links to all reports)
// ═════════════════════════════════════════════════════════════════════════════

function LaporanLainnya() {
  const openNavTab = useTabStore((s) => s.openNavTab);
  const reports = [
    { id: 'laba-rugi', title: 'Laporan Laba / Rugi', desc: 'Laporan pendapatan dan beban periode tertentu', icon: TrendingUp },
    { id: 'neraca', title: 'Neraca', desc: 'Posisi keuangan (aset, kewajiban, modal) per rentang tanggal', icon: Scale },
    { id: 'arus-kas', title: 'Laporan Arus Kas', desc: 'Arus kas masuk dan keluar per periode', icon: Wallet },
    { id: 'neraca-saldo', title: 'Neraca Saldo', desc: 'Daftar saldo semua akun perkiraan', icon: BookOpen },
    { id: 'perubahan-modal', title: 'Perubahan Modal', desc: 'Perubahan ekuitas pemilik per periode', icon: PieChart },
    { id: 'rincian-buku-besar', title: 'Rincian Buku Besar', desc: 'Transaksi detail per akun perkiraan', icon: FileText },
    { id: 'umur-piutang', title: 'Umur Piutang', desc: 'Analisa usia piutang pelanggan', icon: Clock },
    { id: 'umur-hutang', title: 'Umur Hutang', desc: 'Analisa usia hutang supplier', icon: Clock },
    { id: 'mutasi-kas', title: 'Mutasi Kas', desc: 'Mutasi transaksi kas per periode', icon: ArrowLeftRight },
    { id: 'mutasi-bank', title: 'Mutasi Bank', desc: 'Mutasi transaksi bank per periode', icon: ArrowLeftRight },
    { id: 'rekap-kas-bank', title: 'Rekap Kas & Bank', desc: 'Rekapitulasi saldo dan mutasi kas/bank', icon: FileSpreadsheet },
    { id: 'penutupan-periode', title: 'Penutupan Periode', desc: 'Tutup/buka periode akuntansi bulanan', icon: Calendar },
    { id: 'rekonsiliasi-aset', title: 'Rekonsiliasi Aset', desc: 'Rekonsiliasi Asset Register vs GL', icon: Scale },
    { id: 'rekonsiliasi-grni', title: 'GRNI vs GL', desc: 'Rekonsiliasi Open GRNI vs GRNI GL', icon: Scale },
    { id: 'rekonsiliasi-cf-bs', title: 'Cash Flow vs Neraca', desc: 'Cash Flow Ending vs Balance Sheet Cash', icon: Scale },
    { id: 'rekonsiliasi-eq-bs', title: 'Ekuitas vs Neraca', desc: 'Equity Closing vs Balance Sheet Equity', icon: Scale },
    { id: 'rekap-ppn', title: 'Rekap PPN', desc: 'Rekap DPP & PPN keluaran/masukan + koreksi retur per masa pajak', icon: FileBarChart },
    { id: 'rekap-pph23', title: 'Rekap PPh 23', desc: 'Rekap PPh 23 per pihak — dipotong pelanggan vs dipotong dari supplier', icon: FileBarChart },
    { id: 'accounting-health', title: 'Accounting Health', desc: 'Dashboard 11 reconciliation checks', icon: Activity }
  ];
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="p-4">
          <p className="text-sm text-muted-foreground">Pilih laporan dari daftar di bawah untuk melihat detail. Semua laporan mendukung pencetakan (Cetak) dan ekspor data (Export CSV).</p>
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {reports.map((r) => {
          const Icon = r.icon;
          return (
            <Card key={r.id} className="cursor-pointer hover:border-primary/50 hover:shadow-md transition-all" onClick={() => openNavTab('reports', r.id, r.title)}>
              <CardContent className="p-4 flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{r.title}</p>
                  <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{r.desc}</p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Update AUD-17 — Rekap PPN per masa pajak
// ═════════════════════════════════════════════════════════════════════════════

const JENIS_PPN_BADGE: Record<string, { label: string; cls: string }> = {
  KELUARAN: { label: 'Keluaran', cls: 'border-yellow-200 bg-yellow-100 text-yellow-700' },
  MASUKAN: { label: 'Masukan', cls: 'border-sky-200 bg-sky-100 text-sky-700' },
  RETUR_KELUARAN: { label: 'Retur Keluaran', cls: 'border-orange-200 bg-orange-100 text-orange-700' },
  RETUR_MASUKAN: { label: 'Retur Masukan', cls: 'border-amber-200 bg-amber-100 text-amber-700' }
};

function RekapPpnReport() {
  const [dari, setDari] = useState(getFirstDayOfYear());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<RekapPpnResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('rekap-ppn', {
      endpoint: `/laporan/rekap-ppn/export?dari=${dari}&sampai=${sampai}`,
      filename: `rekap-ppn_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<RekapPpnResponse>(`/laporan/rekap-ppn?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat rekap PPN.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #078 — auto-fetch saat dari/sampai berubah: perubahan filter
  // (termasuk preset "Bulan Ini") langsung tampil tanpa perlu klik
  // "Tampilkan". Guard tanggal kosong mencegah fetch saat input tanggal
  // masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  const total = data?.total;

  return (
    <div className="space-y-4" data-report-table="rekap-ppn">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />
      <p className="text-xs text-muted-foreground">Dokumen yang dibatalkan (jurnal pembalik) otomatis dikecualikan. Data terikat perusahaan aktif (ASAHI).</p>

      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          <Card>
            <CardContent className="p-0">
              <div className="max-h-[40vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Masa</TableHead>
                      <TableHead className="text-right">DPP Keluaran</TableHead>
                      <TableHead className="text-right">PPN Keluaran</TableHead>
                      <TableHead className="text-right">DPP Masukan</TableHead>
                      <TableHead className="text-right">PPN Masukan</TableHead>
                      <TableHead className="text-right">PPN Neto</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.ringkasanMasa.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={6} className="p-0">
                          <EmptyState icon={FileBarChart} title="Belum ada transaksi PPN" description="Tidak ada invoice ber-PPN pada periode ini." />
                        </TableCell>
                      </TableRow>
                    )}
                    {data.ringkasanMasa.map((m) => (
                      <TableRow key={m.masa}>
                        <TableCell className="font-medium">{m.masa}</TableCell>
                        <TableCell className="text-right">{formatRpIDR(m.dppKeluaran)}</TableCell>
                        <TableCell className="text-right text-yellow-700">{formatRpIDR(m.ppnKeluaran)}</TableCell>
                        <TableCell className="text-right">{formatRpIDR(m.dppMasukan)}</TableCell>
                        <TableCell className="text-right text-sky-700">{formatRpIDR(m.ppnMasukan)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatRpIDR(m.ppnNeto)}</TableCell>
                      </TableRow>
                    ))}
                    {total && (
                      <TableRow className="bg-primary/10 font-bold">
                        <TableCell>Total</TableCell>
                        <TableCell className="text-right">{formatRpIDR(total.dppKeluaran)}</TableCell>
                        <TableCell className="text-right">{formatRpIDR(total.ppnKeluaran)}</TableCell>
                        <TableCell className="text-right">{formatRpIDR(total.dppMasukan)}</TableCell>
                        <TableCell className="text-right">{formatRpIDR(total.ppnMasukan)}</TableCell>
                        <TableCell className="text-right">{formatRpIDR(total.ppnNeto)}</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[50vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tanggal</TableHead>
                      <TableHead>No Dokumen</TableHead>
                      <TableHead>Pihak</TableHead>
                      <TableHead>Jenis</TableHead>
                      <TableHead className="text-right">DPP</TableHead>
                      <TableHead className="text-right">PPN</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rincian.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={6} className="p-0">
                          <EmptyState icon={FileText} title="Belum ada rincian" description="Rincian dokumen pajak akan tampil di sini." />
                        </TableCell>
                      </TableRow>
                    )}
                    {data.rincian.map((r, idx) => {
                      const b = JENIS_PPN_BADGE[r.jenis] ?? { label: r.jenis, cls: '' };
                      return (
                        <TableRow key={idx}>
                          <TableCell>{formatDate(r.tanggal)}</TableCell>
                          <TableCell className="font-medium">{r.noDokumen}</TableCell>
                          <TableCell>{r.pihak ?? '—'}</TableCell>
                          <TableCell>
                            <Badge className={b.cls}>{b.label}</Badge>
                          </TableCell>
                          <TableCell className="text-right">{formatRpIDR(r.dpp)}</TableCell>
                          <TableCell className="text-right">{formatRpIDR(r.ppn)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Update AUD-17 — Rekap PPh 23 per pihak
// ═════════════════════════════════════════════════════════════════════════════

function RekapPph23Report() {
  const [dari, setDari] = useState(getFirstDayOfYear());
  const [sampai, setSampai] = useState(getToday());
  const [data, setData] = useState<RekapPph23Response | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const registerExport = useReportExportStore((s) => s.register);

  const fetchData = useCallback(async () => {
    // Update ASAHI #023 — daftarkan spec export Excel (sinkron filter tampilan)
    registerExport('rekap-pph23', {
      endpoint: `/laporan/rekap-pph23/export?dari=${dari}&sampai=${sampai}`,
      filename: `rekap-pph23_${dari}_sd_${sampai}.xlsx`
    });
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<RekapPph23Response>(`/laporan/rekap-pph23?dari=${dari}&sampai=${sampai}`);
      setData(res);
    } catch (err) {
      const msg = err instanceof ApiError ? err.detail : 'Gagal memuat rekap PPh 23.';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [dari, sampai, registerExport]);

  // === Update #078 — auto-fetch saat dari/sampai berubah: perubahan filter
  // (termasuk preset "Bulan Ini") langsung tampil tanpa perlu klik
  // "Tampilkan". Guard tanggal kosong mencegah fetch saat input tanggal
  // masih setengah terisi. ===
  useEffect(() => {
    if (dari && sampai) fetchData();
  }, [fetchData]);

  return (
    <div className="space-y-4" data-report-table="rekap-pph23">
      <DateRangeFilter dari={dari} sampai={sampai} onDariChange={setDari} onSampaiChange={setSampai} onSubmit={fetchData} loading={loading} />

      {loading && <ReportSkeleton rows={6} />}
      {error && <ReportError message={error} onRetry={fetchData} />}
      {!loading && !error && data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">PPh 23 Dipotong Pelanggan dari Kita (Dr PPh23 Dibayar di Muka)</p>
                <p className="text-xl font-bold text-yellow-700 mt-1">{formatRpIDR(data.totalDipotongDariKita)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">PPh 23 Dipotong Kita dari Supplier (Cr Hutang PPh 23)</p>
                <p className="text-xl font-bold text-sky-700 mt-1">{formatRpIDR(data.totalKitaPotong)}</p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[40vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Pihak</TableHead>
                      <TableHead>NPWP</TableHead>
                      <TableHead>Sisi</TableHead>
                      <TableHead className="text-right">Total Dasar</TableHead>
                      <TableHead className="text-right">Total PPh 23</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.perPihak.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="p-0">
                          <EmptyState icon={FileText} title="Belum ada pemotongan PPh 23" description="Tidak ada PPh 23 pada periode ini." />
                        </TableCell>
                      </TableRow>
                    )}
                    {data.perPihak.map((p, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="font-medium">{p.pihak ?? '(tanpa nama)'}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">{p.npwp ?? '—'}</TableCell>
                        <TableCell>
                          <Badge className={p.sisi === 'KITA_POTONG' ? 'border-sky-200 bg-sky-100 text-sky-700' : 'border-yellow-200 bg-yellow-100 text-yellow-700'}>{p.sisi === 'KITA_POTONG' ? 'Kita Potong (AP)' : 'Dipotong dari Kita (AR)'}</Badge>
                        </TableCell>
                        <TableCell className="text-right">{formatRpIDR(p.totalDasar)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatRpIDR(p.totalPph23)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[50vh] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tanggal</TableHead>
                      <TableHead>Pihak</TableHead>
                      <TableHead>No Bukti</TableHead>
                      <TableHead>No Invoice</TableHead>
                      <TableHead>Sumber</TableHead>
                      <TableHead className="text-right">Dasar</TableHead>
                      <TableHead className="text-right">PPh 23</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rincian.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} className="p-0">
                          <EmptyState icon={FileText} title="Belum ada rincian" description="Rincian pemotongan PPh 23 akan tampil di sini." />
                        </TableCell>
                      </TableRow>
                    )}
                    {data.rincian.map((r, idx) => (
                      <TableRow key={idx}>
                        <TableCell>{formatDate(r.tanggal)}</TableCell>
                        <TableCell>{r.pihak ?? '—'}</TableCell>
                        <TableCell className="font-medium">{r.noBukti}</TableCell>
                        <TableCell>{r.noInvoice ?? '—'}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{r.sumber}</Badge>
                        </TableCell>
                        <TableCell className="text-right">{formatRpIDR(r.dasar)}</TableCell>
                        <TableCell className="text-right font-semibold">{formatRpIDR(r.pph23)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// Main Component
// ═════════════════════════════════════════════════════════════════════════════

// ═════════════════════════════════════════════════════════════════════════════
// Main Component
// ═════════════════════════════════════════════════════════════════════════════

export default function ReportsModule({ subPage: propsSubPage, refreshKey, formMode, formProps }: { subPage?: string; refreshKey?: number; formMode?: string; formProps?: Record<string, unknown> }) {
  const { activeSubPage } = useERPStore();
  const subPage = propsSubPage || activeSubPage || 'laba-rugi';

  // === Update ASAHI #027 — Export Excel Laporan Lainnya (Fase 2) ===
  // Register spec export DEFAULT untuk 6 sub-menu Laporan Lainnya yang
  // endpoint backend-nya kini tersedia (rekonsiliasi persediaan, audit
  // persediaan, GRNI vs GL, Cash Flow vs Neraca, Ekuitas vs Neraca,
  // Accounting Health). ReportActions di judul halaman membaca store ini —
  // tombol Excel muncul otomatis di keenam sub-menu tersebut.
  //
  // Catatan batasan: state filter DI DALAM halaman (rentang tanggal audit
  // persediaan & rekonsiliasi CF/Ekuitas) belum terbaca dari sini — export
  // memakai parameter default berikut. Untuk rekonsiliasi-persediaan, GRNI,
  // dan accounting-health, default endpoint memang sama dengan tampilan
  // awal halaman (posisi hari ini); audit-persediaan tanpa parameter =
  // seluruh periode (sama seperti default halaman); CF & Ekuitas memakai
  // rentang bulan berjalan.
  const registerExport = useReportExportStore((s) => s.register);
  useEffect(() => {
    const now = new Date();
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const bulanIni = iso(new Date(now.getFullYear(), now.getMonth(), 1));
    const hariIni = iso(now);
    const specDefaults: Record<string, { endpoint: string; filename: string }> = {
      'rekonsiliasi-persediaan': { endpoint: '/laporan/rekonsiliasi-persediaan/export', filename: 'rekonsiliasi-persediaan.xlsx' },
      'audit-persediaan': { endpoint: '/laporan/audit-persediaan/export', filename: 'audit-persediaan.xlsx' },
      'rekonsiliasi-grni': { endpoint: '/laporan/rekonsiliasi/grni/export', filename: 'rekonsiliasi-grni.xlsx' },
      'rekonsiliasi-cf-bs': { endpoint: `/laporan/rekonsiliasi/cashflow-vs-bs/export?dari=${bulanIni}&sampai=${hariIni}`, filename: 'rekonsiliasi-cashflow-vs-bs.xlsx' },
      'rekonsiliasi-eq-bs': { endpoint: `/laporan/rekonsiliasi/equity-vs-bs/export?dari=${bulanIni}&sampai=${hariIni}`, filename: 'rekonsiliasi-equity-vs-bs.xlsx' },
      'accounting-health': { endpoint: '/laporan/accounting-health/export', filename: 'accounting-health.xlsx' }
    };
    const spec = specDefaults[subPage];
    if (spec) registerExport(subPage, spec);
  }, [subPage, registerExport]);

  const renderSubPage = () => {
    switch (subPage) {
      case 'laba-rugi':
        return <LabaRugiReport />;
      case 'neraca':
        return <NeracaReport />;
      case 'arus-kas':
        return <ArusKasReport />;
      case 'neraca-saldo':
        return <NeracaSaldoReport />;
      case 'perubahan-modal':
        return <PerubahanModalReport />;
      case 'rincian-buku-besar':
        return <BukuBesarReport />;
      case 'umur-piutang':
        return <UmurPiutangReport />;
      case 'umur-hutang':
        return <UmurHutangReport />;
      case 'mutasi-kas':
        return <MutasiKasReport />;
      case 'mutasi-bank':
        return <MutasiBankReport />;
      case 'rekap-kas-bank':
        return <RekapKasBankReport />;
      case 'penutupan-periode':
        return <PenutupanPeriodePage refreshKey={refreshKey} formMode={formMode} formProps={formProps} />;
      case 'rekonsiliasi-persediaan':
        return <RekonsiliasiPersediaanPage />;
      case 'audit-persediaan':
        return <AuditPersediaanPage />;
      case 'rekonsiliasi-aset':
        return <AssetReconciliationPage />;
      case 'accounting-health':
        return <AccountingHealthPage />;
      case 'histori-dokumen-terhapus':
        return <HistoriDokumenTerhapusPage />;
      case 'rekonsiliasi-grni':
        return <ReconciliationDetailPage subPage="rekonsiliasi-grni" />;
      case 'rekonsiliasi-cf-bs':
        return <ReconciliationDetailPage subPage="rekonsiliasi-cf-bs" />;
      case 'rekonsiliasi-eq-bs':
        return <ReconciliationDetailPage subPage="rekonsiliasi-eq-bs" />;
      case 'laporan-lainnya':
        return <LaporanLainnya />;
      // === Update AUD-17 — rekap pajak ===
      case 'rekap-ppn':
        return <RekapPpnReport />;
      case 'rekap-pph23':
        return <RekapPph23Report />;
      default:
        return <LabaRugiReport />;
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Laporan</h1>
        <p className="text-muted-foreground">Laporan keuangan dan operasional perusahaan</p>
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{subPageTitles[subPage] || 'Laporan'}</h2>
          <ReportActions reportName={subPage} />
        </div>
        {renderSubPage()}
      </div>
    </div>
  );
}
