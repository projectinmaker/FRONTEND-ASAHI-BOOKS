'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RefreshCw, TrendingUp, DollarSign, ArrowUpRight, ArrowDownRight, Package, Clock, Scale, AlertTriangle, CheckCircle2, ChevronRight, Info, Factory, ShoppingCart, CalendarRange } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LineChart, Line } from 'recharts';
import { api, ApiError } from '@/lib/api';
import { formatRp as formatRpIDR } from '@/lib/money';
// === Uniform tanggal: formatDate sentral dari pdf-utils (sadar preferensi
// FORMAT_TANGGAL, default DD/MM/YYYY) — sebelumnya dashboard memakai id-ID
// "3 Okt 2026" sendiri. ===
import { formatDate } from '@/lib/pdf-utils';
import type { DashboardSummaryResponse, FakturJatuhTempoItem, AktivitasItem, RekonsiliasiPersediaanRingkasanResponse } from '@/types/api';
import { useTabStore } from '@/store/tab-store';
import { useAccessStore } from '@/store/access-store';
import { toast } from 'sonner';

// ─── Helpers ────────────────────────────────────────────────────────────────

function formatRp(value: number | string): string {
  return formatRpIDR(value);
}

function formatShort(value: number): string {
  if (Math.abs(value) >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}Jt`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}Rb`;
  return String(value);
}

function todayStr(): string {
  // Tanggal lokal (bukan UTC) — default filter dashboard harus "hari ini"
  // menurut zona waktu pengguna (WIB), bukan tanggal UTC.
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ══════════════════════════════════════════════════════════════════
// === Update #078 — FILTER RENTANG TANGGAL DASHBOARD (dari–sampai) ===
// Backend /dashboard/summary kini menerima `dari` & `sampai` (pola sama
// dengan /laporan/laba-rugi) sehingga transaksi di tanggal/bulan lain
// terbaca — sebelumnya widget dipatok bulan kalender "hari ini" sehingga
// pendapatan/penerimaan/beban tampil 0 saat transaksi berbeda tanggal.
// === Update #079 — preset cepat 7 / 30 / 90 hari terakhir DIHAPUS
// (permintaan user); chip "Bulan Ini" tetap tersedia. ===
// ══════════════════════════════════════════════════════════════════

function firstDayOfMonthStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

type PeriodePreset = 'bulan-ini' | 'kustom';

interface DashboardPeriode {
  dari: string;
  sampai: string;
}

/** Preset periode cepat (label + rentangnya hari ini). Update #079: cukup
 *  "Bulan Ini" — preset 7/30/90 hari terakhir dihapus. */
function presetOptions(): { key: PeriodePreset; label: string; range: DashboardPeriode }[] {
  return [{ key: 'bulan-ini', label: 'Bulan Ini', range: { dari: firstDayOfMonthStr(), sampai: todayStr() } }];
}

/** Preset mana yang sedang aktif (chip disorot) berdasarkan rentang terpasang. */
function detectPreset(applied: DashboardPeriode): PeriodePreset {
  const hit = presetOptions().find((p) => p.range.dari === applied.dari && p.range.sampai === applied.sampai);
  return hit ? hit.key : 'kustom';
}

/** Bar filter periode dashboard — mirror komponen DateRangeFilter di modul
 *  Laporan (dua input tanggal + tombol Tampilkan) + chip preset cepat. */
function DashboardPeriodeFilter({ dari, sampai, applied, loading, onDariChange, onSampaiChange, onPreset, onApply }: { dari: string; sampai: string; applied: DashboardPeriode; loading: boolean; onDariChange: (v: string) => void; onSampaiChange: (v: string) => void; onPreset: (range: DashboardPeriode) => void; onApply: () => void }) {
  const activePreset = detectPreset(applied);
  const presets = presetOptions();
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-muted/30 p-4">
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs font-medium text-muted-foreground">Periode</Label>
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <Button key={p.key} type="button" size="sm" variant={activePreset === p.key ? 'default' : 'outline'} className="h-8 text-xs" disabled={loading} onClick={() => onPreset(p.range)}>
              {p.label}
            </Button>
          ))}
          {activePreset === 'kustom' && (
            <Badge variant="outline" className="h-8 rounded-md border-primary/40 bg-primary/5 px-2.5 text-xs font-medium text-primary">
              <CalendarRange className="mr-1 h-3 w-3" /> Kustom
            </Badge>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs font-medium text-muted-foreground">Dari Tanggal</Label>
        <Input type="date" value={dari} onChange={(e) => onDariChange(e.target.value)} className="w-44" disabled={loading} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs font-medium text-muted-foreground">Sampai Tanggal</Label>
        <Input type="date" value={sampai} onChange={(e) => onSampaiChange(e.target.value)} className="w-44" disabled={loading} />
      </div>
      <Button onClick={onApply} disabled={loading || !dari || !sampai} size="sm">
        {loading ? 'Memuat...' : 'Tampilkan'}
      </Button>
    </div>
  );
}

// ─── Skeletons ─────────────────────────────────────────────────────────────

function WidgetSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-3">
        <Skeleton className="h-5 w-28" />
      </CardHeader>
      <CardContent className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex justify-between">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function ChartSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-3">
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-3 w-48" />
      </CardHeader>
      <CardContent>
        <div className="flex h-[200px] items-center justify-center">
          <Skeleton className="h-full w-full rounded" />
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Activity icon by tipe ─────────────────────────────────────────────────

function activityIcon(tipe: string) {
  const t = tipe.toUpperCase();
  // Penjualan / Pelunasan Piutang
  if (t.includes('PENJUALAN') || t.includes('PELUNASAN PIUTANG') || t.includes('PENGIRIMAN BARANG')) return <ArrowUpRight className="h-4 w-4 text-emerald-600" />;
  // Pembelian / Pelunasan Hutang / Penerimaan Barang
  if (t.includes('PEMBELIAN') || t.includes('PELUNASAN HUTANG') || t.includes('PENERIMAAN BARANG')) return <ArrowDownRight className="h-4 w-4 text-red-500" />;
  // Pembayaran (legacy) / Pelunasan Hutang
  if (t.includes('PEMBAYARAN') || t.includes('PELUNASAN')) return <DollarSign className="h-4 w-4 text-orange-500" />;
  // Penerimaan (legacy) / Pelunasan Piutang
  if (t.includes('PENERIMAAN')) return <DollarSign className="h-4 w-4 text-emerald-600" />;
  // Transfer Bank (canonical + legacy)
  if (t.includes('TRANSFER')) return <DollarSign className="h-4 w-4 text-cyan-600" />;
  // Persediaan
  if (t.includes('PENYESUAIAN') || t.includes('PEMINDAHAN') || t.includes('PERSEDIAAN')) return <ArrowDownRight className="h-4 w-4 text-teal-500" />;
  // Aset Tetap
  if (t.includes('KAPITALISASI') || t.includes('PENYUSUTAN ASET') || t.includes('PENGHENTIAN') || t.includes('ASET')) return <ArrowDownRight className="h-4 w-4 text-violet-500" />;
  // Rekonsiliasi Bank
  if (t.includes('REKONSILIASI')) return <DollarSign className="h-4 w-4 text-blue-500" />;
  return <Clock className="h-4 w-4 text-muted-foreground" />;
}

function activityBadgeColor(tipe: string) {
  const t = tipe.toUpperCase();
  if (t.includes('PENJUALAN') || t.includes('PELUNASAN PIUTANG') || t.includes('PENGIRIMAN BARANG')) return 'bg-emerald-100 text-emerald-700';
  if (t.includes('PEMBELIAN') || t.includes('PELUNASAN HUTANG') || t.includes('PENERIMAAN BARANG')) return 'bg-red-100 text-red-700';
  if (t.includes('PEMBAYARAN') || t.includes('PELUNASAN')) return 'bg-orange-100 text-orange-700';
  if (t.includes('PENERIMAAN')) return 'bg-emerald-100 text-emerald-700';
  if (t.includes('TRANSFER')) return 'bg-cyan-100 text-cyan-700';
  if (t.includes('PENYESUAIAN') || t.includes('PEMINDAHAN') || t.includes('PERSEDIAAN')) return 'bg-teal-100 text-teal-700';
  if (t.includes('KAPITALISASI') || t.includes('PENYUSUTAN ASET') || t.includes('PENGHENTIAN') || t.includes('ASET')) return 'bg-violet-100 text-violet-700';
  if (t.includes('REKONSILIASI')) return 'bg-blue-100 text-blue-700';
  return 'bg-gray-100 text-gray-600';
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

// ─── Tahap 3: Widget Rekonsiliasi Persediaan (pakai endpoint ringkasan) ───

function RekonsiliasiPersediaanWidget() {
  const openNavTab = useTabStore((s) => s.openNavTab);
  const [data, setData] = useState<RekonsiliasiPersediaanRingkasanResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const asOf = todayStr();
      const res = await api.get<RekonsiliasiPersediaanRingkasanResponse>(`/laporan/rekonsiliasi-persediaan/ringkasan?as_of=${asOf}`);
      setData(res);
    } catch (err) {
      // Silent fail — widget dashboard tidak boleh block UI kalau error
      if (err instanceof ApiError) setError(err.detail);
      else setError('Gagal memuat rekonsiliasi');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const ringkasan = data?.ringkasan;
  const matchPct = ringkasan && ringkasan.totalAkunDiperiksa > 0 ? Math.round((ringkasan.totalAkunMatch / ringkasan.totalAkunDiperiksa) * 100) : 0;
  const totalSelisih = ringkasan ? Number(ringkasan.totalSelisih) : 0;
  const hasMismatch = Math.abs(totalSelisih) >= 0.01 || (ringkasan?.totalAkunMismatch ?? 0) > 0;
  const hasUnmapped = (ringkasan?.totalAkunUnmapped ?? 0) > 0;
  const thresholdAlert = Math.abs(totalSelisih) > 1_000_000; // > 1 juta

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <Scale className="h-4 w-4" />
            Rekonsiliasi Persediaan
          </CardTitle>
          <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => openNavTab('reports', 'rekonsiliasi-persediaan', 'Rekonsiliasi Persediaan')}>
            Detail <ChevronRight className="h-3 w-3" />
          </Button>
        </div>
        <CardDescription className="text-xs">Konsistensi saldo akun Persediaan vs nilai stok (as of {data?.asOf || '—'})</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? (
          <Skeleton className="h-20 w-full" />
        ) : error ? (
          <div className="text-xs text-muted-foreground">{error}</div>
        ) : ringkasan ? (
          <>
            {/* Progress bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Akun Match</span>
                <span className="font-medium">
                  {ringkasan.totalAkunMatch} / {ringkasan.totalAkunDiperiksa} ({matchPct}%)
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                <div className={`h-full transition-all ${hasMismatch ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${matchPct}%` }} />
              </div>
            </div>

            {/* Stats grid */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md border bg-emerald-50/50 p-2">
                <p className="text-[10px] text-muted-foreground">Match</p>
                <p className="text-sm font-semibold text-emerald-700">{ringkasan.totalAkunMatch}</p>
              </div>
              <div className={`rounded-md border p-2 ${ringkasan.totalAkunMismatch > 0 ? 'bg-red-50/50' : 'bg-muted/30'}`}>
                <p className="text-[10px] text-muted-foreground">Mismatch</p>
                <p className={`text-sm font-semibold ${ringkasan.totalAkunMismatch > 0 ? 'text-red-700' : 'text-muted-foreground'}`}>{ringkasan.totalAkunMismatch}</p>
              </div>
              <div className={`rounded-md border p-2 ${hasUnmapped ? 'bg-amber-50/50' : 'bg-muted/30'}`}>
                <p className="text-[10px] text-muted-foreground">Unmapped</p>
                <p className={`text-sm font-semibold ${hasUnmapped ? 'text-amber-700' : 'text-muted-foreground'}`}>{ringkasan.totalAkunUnmapped}</p>
              </div>
            </div>

            {/* Total Selisih */}
            <div className={`rounded-md border px-3 py-2 ${thresholdAlert ? 'border-red-300 bg-red-50' : hasMismatch ? 'border-amber-300 bg-amber-50' : 'border-emerald-300 bg-emerald-50'}`}>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">Total Selisih</span>
                <span className={`text-sm font-semibold ${thresholdAlert ? 'text-red-700' : hasMismatch ? 'text-amber-700' : 'text-emerald-700'}`}>{formatRp(totalSelisih)}</span>
              </div>
              {thresholdAlert && (
                <p className="text-[10px] text-red-700 mt-0.5 flex items-center gap-1">
                  <AlertTriangle className="h-2.5 w-2.5" /> Selisih besar — perlu investigasi
                </p>
              )}
              {!hasMismatch && (
                <p className="text-[10px] text-emerald-700 mt-0.5 flex items-center gap-1">
                  <CheckCircle2 className="h-2.5 w-2.5" /> Saldo akun sesuai nilai stok
                </p>
              )}
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

// ─── Update #054 — widget Accounting Health DIHAPUS dari dashboard
// (laporan lengkapnya tetap tersedia di Laporan → Accounting Health).

// === Phase 10 — widget dari /dashboard/summary ============================
// Backend menyatukan inventory_value + low_stock ke dalam response
// GET /dashboard/summary, jadi widget di bawah cukup menerima prop `data` dari
// parent tanpa fetch terpisah (lebih hemat round-trip).

function InventoryValueWidget({ data }: { data: DashboardSummaryResponse | null }) {
  const inv = data?.inventoryValue;
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Package className="h-4 w-4" />
          Nilai Persediaan
        </CardTitle>
        <CardDescription className="text-xs">Total nilai stok dari StockBalance{inv?.asOf ? ` (as of ${inv.asOf})` : ''}</CardDescription>
      </CardHeader>
      <CardContent>
        {!inv ? (
          <div className="flex h-[100px] items-center justify-center">
            <p className="text-xs text-muted-foreground">Tidak ada data</p>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Total Nilai</span>
              <span className="text-lg font-bold font-mono">{formatRp(Number(inv.totalNilai) || 0)}</span>
            </div>
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Total Qty</span>
              <span className="text-sm font-medium">{inv.totalQty.toLocaleString('id-ID')} unit</span>
            </div>
            <div className="flex justify-between items-baseline">
              <span className="text-xs text-muted-foreground">Jumlah Barang</span>
              <span className="text-sm font-medium">{inv.barangCount} item</span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function LowStockWidget({ data }: { data: DashboardSummaryResponse | null }) {
  const lowStock = data?.lowStock;
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <AlertTriangle className="h-4 w-4" />
          Stok Menipis
          {lowStock && lowStock.count > 0 && <Badge className="bg-orange-100 text-orange-700 border-orange-200 hover:bg-orange-100 text-xs">{lowStock.count}</Badge>}
        </CardTitle>
        <CardDescription className="text-xs">Barang dengan stok di bawah minimum</CardDescription>
      </CardHeader>
      <CardContent>
        {!lowStock || lowStock.items.length === 0 ? (
          <div className="flex h-[100px] items-center justify-center">
            <p className="text-xs text-muted-foreground">Semua stok aman</p>
          </div>
        ) : (
          <div className="max-h-[200px] overflow-y-auto space-y-2">
            {lowStock.items.slice(0, 5).map((item) => (
              <div key={item.barangId} className="flex items-start gap-2 text-sm">
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">
                    <span className="font-mono text-xs text-muted-foreground mr-1.5">{item.kode}</span>
                    {item.nama}
                  </p>
                  <div className="flex gap-2 mt-0.5 text-xs">
                    <span className="text-red-600">Stok: {item.stok}</span>
                    <span className="text-muted-foreground">Min: {item.stokMinimum}</span>
                    <span className="text-destructive font-medium">Selisih: {item.selisih}</span>
                  </div>
                </div>
              </div>
            ))}
            {lowStock.items.length > 5 && <p className="text-xs text-muted-foreground text-center pt-1">+{lowStock.items.length - 5} lainnya</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Update #018 — Dashboard per role (widget per permission) ──────────────
// Pemetaan section → permission selaras dengan SECTION_PERMISSIONS backend
// (endpoints/dashboard.py): role berbeda melihat dashboard berbeda.
// Widget juga ikut tersembunyi bila backend tidak mengirim section-nya.
const WIDGET_PERM = {
  labaRugi: 'reports.financial.view', // Laba/Rugi + Beban + KPI neraca + margin
  cashflow: 'reports.cashbank.view', // Cashflow
  penjualan: 'sales.sales_invoice.view', // Tren penjualan + invoice jatuh tempo
  persediaan: 'inventory.stock.view', // Nilai persediaan + stok menipis
  rekonsiliasi: 'reports.inventory_report.view', // Rekonsiliasi persediaan (endpoint /laporan)
  produksi: 'production.request_order_part.view',
  pembelian: 'purchase.purchase_order.view'
} as const;

/** Badge status ROP untuk widget Produksi (update #085: DRAFT/PROSES/
 * SELESAI — legacy DIBUAT dinormalisasi Selesai oleh backend). */
function RopStatusBadge({ status }: { status: string }) {
  if (status === 'SELESAI' || status === 'DIBUAT') return <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 hover:bg-emerald-100 text-[10px]">Selesai</Badge>;
  if (status === 'PROSES') return <Badge className="bg-amber-100 text-amber-700 border-amber-200 hover:bg-amber-100 text-[10px]">Proses</Badge>;
  return (
    <Badge variant="outline" className="text-[10px]">
      Draft
    </Badge>
  );
}

function ProduksiWidget({ data }: { data: DashboardSummaryResponse | null }) {
  const openNavTab = useTabStore((s) => s.openNavTab);
  const prod = data?.produksi;
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <Factory className="h-4 w-4" />
            Produksi (Request Order Part)
          </CardTitle>
          <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => openNavTab('production', 'request-order-part', 'Request Order Part')}>
            Detail <ChevronRight className="h-3 w-3" />
          </Button>
        </div>
        <CardDescription className="text-xs">Ringkasan form pre-PO dari Engineering</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!prod ? (
          <div className="flex h-[100px] items-center justify-center">
            <p className="text-xs text-muted-foreground">Tidak ada data</p>
          </div>
        ) : (
          <>
            {/* === Update #085 — ringkasan status: Draft / Proses / Selesai
                (selesai termasuk dokumen lama DIBUAT). === */}
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-md border bg-muted/30 p-2">
                <p className="text-[10px] text-muted-foreground">Total ROP</p>
                <p className="text-lg font-bold">{prod.totalRop}</p>
              </div>
              <div className="rounded-md border bg-amber-50/50 p-2">
                <p className="text-[10px] text-muted-foreground">Draft</p>
                <p className="text-lg font-bold text-amber-700">{prod.draft}</p>
              </div>
              <div className="rounded-md border bg-blue-50/60 p-2">
                <p className="text-[10px] text-muted-foreground">Proses</p>
                <p className="text-lg font-bold text-blue-700">{prod.proses}</p>
              </div>
              <div className="rounded-md border bg-emerald-50/50 p-2">
                <p className="text-[10px] text-muted-foreground">Selesai</p>
                <p className="text-lg font-bold text-emerald-700">{prod.selesai}</p>
              </div>
            </div>
            <div className="flex items-center justify-between border-t pt-2 text-sm">
              <span className="text-xs text-muted-foreground">Total baris part</span>
              <span className="font-medium">{prod.totalPart} part</span>
            </div>
            <div className="space-y-1.5">
              {prod.terbaru.length === 0 ? (
                <p className="text-xs text-muted-foreground">Belum ada ROP</p>
              ) : (
                prod.terbaru.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs">{r.rev && r.rev > 0 ? `${r.noRop} Rev.${r.rev}` : r.noRop}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {r.projectName}
                        {r.model ? ` — ${r.model}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-[10px] text-muted-foreground">{r.totalItem} part</span>
                      <RopStatusBadge status={r.status} />
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Badge status PO untuk widget Pembelian. */
function PoStatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    DRAFT: 'bg-gray-100 text-gray-700 border-gray-200',
    DIPROSES: 'bg-amber-100 text-amber-700 border-amber-200',
    SELESAI: 'bg-emerald-100 text-emerald-700 border-emerald-200',
    DIBATALKAN: 'bg-red-100 text-red-700 border-red-200'
  };
  return (
    <Badge variant="outline" className={`text-[10px] ${map[status] || ''}`}>
      {status}
    </Badge>
  );
}

function PembelianWidget({ data }: { data: DashboardSummaryResponse | null }) {
  const openNavTab = useTabStore((s) => s.openNavTab);
  const beli = data?.pembelian;
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <ShoppingCart className="h-4 w-4" />
            Pembelian (Pesanan / PO)
          </CardTitle>
          <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => openNavTab('purchasing', 'pesanan', 'Pesanan Pembelian')}>
            Detail <ChevronRight className="h-3 w-3" />
          </Button>
        </div>
        <CardDescription className="text-xs">Ringkasan Purchase Order per status</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!beli ? (
          <div className="flex h-[100px] items-center justify-center">
            <p className="text-xs text-muted-foreground">Tidak ada data</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-md border bg-muted/30 p-2">
                <p className="text-[10px] text-muted-foreground">Total PO</p>
                <p className="text-lg font-bold">{beli.totalPo}</p>
              </div>
              <div className="rounded-md border bg-amber-50/50 p-2">
                <p className="text-[10px] text-muted-foreground">Draft</p>
                <p className="text-lg font-bold text-amber-700">{beli.draft}</p>
              </div>
              <div className="rounded-md border bg-sky-50/50 p-2">
                <p className="text-[10px] text-muted-foreground">Diproses</p>
                <p className="text-lg font-bold text-sky-700">{beli.diproses}</p>
              </div>
              <div className="rounded-md border bg-emerald-50/50 p-2">
                <p className="text-[10px] text-muted-foreground">Selesai</p>
                <p className="text-lg font-bold text-emerald-700">{beli.selesai}</p>
              </div>
            </div>
            <div className="flex items-center justify-between border-t pt-2 text-sm">
              <span className="text-xs text-muted-foreground">Nilai PO berjalan (draft + diproses)</span>
              <span className="font-mono font-semibold">{formatRp(beli.nilaiOpen)}</span>
            </div>
            <div className="space-y-1.5">
              {beli.terbaru.length === 0 ? (
                <p className="text-xs text-muted-foreground">Belum ada pesanan pembelian</p>
              ) : (
                beli.terbaru.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-xs">{p.noPesanan}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {p.supplier || '—'}
                        {p.tanggal ? ` • ${formatDate(p.tanggal)}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-xs">{formatRp(p.grandTotal)}</span>
                      <PoStatusBadge status={p.status} />
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default function Dashboard() {
  const [data, setData] = useState<DashboardSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // === Update #078 — filter rentang tanggal dashboard (dari–sampai).
  // `dari`/`sampai` = nilai input; `applied` = rentang yang benar-benar
  // dipakai fetch (preset & tombol Tampilkan menerapkannya eksplisit supaya
  // fetch tidak membaca state basi saat setState belum ter-commit). ===
  const [dari, setDari] = useState(firstDayOfMonthStr());
  const [sampai, setSampai] = useState(todayStr());
  const [applied, setApplied] = useState<DashboardPeriode>({ dari: firstDayOfMonthStr(), sampai: todayStr() });
  // Update #018 — permission user → widget tampil sesuai role
  const can = useAccessStore((s) => s.can);

  const showLabaRugi = can(WIDGET_PERM.labaRugi);
  const showCashflow = can(WIDGET_PERM.cashflow);
  const showPenjualan = can(WIDGET_PERM.penjualan);
  const showPersediaan = can(WIDGET_PERM.persediaan);
  const showRekonsiliasi = can(WIDGET_PERM.rekonsiliasi);
  const showProduksi = can(WIDGET_PERM.produksi);
  const showPembelian = can(WIDGET_PERM.pembelian);

  // === Update #078 — fetch membawa `dari` & `sampai` ke backend (widget
  // periode mengikuti rentang; widget as-of berpatok ke akhir rentang).
  // `range` eksplisit dipakai preset/Tampilkan; tanpa argumen memakai
  // `applied` terakhir (dipakai efek mount + tombol Refresh). ===
  const fetchDashboard = async (range?: DashboardPeriode) => {
    const r = range ?? applied;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<DashboardSummaryResponse>(`/dashboard/summary?tanggal=${todayStr()}&dari=${r.dari}&sampai=${r.sampai}`);
      setData(res);
      setApplied(r);
    } catch (err) {
      if (err instanceof ApiError) setError(err.detail);
      else setError('Gagal memuat data dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, []);

  // Chart colors
  const chartColors = useMemo(() => {
    const palette = ['#10b981', '#f59e0b', '#3b82f6', '#ef4444', '#8b5cf6', '#ec4899', '#06b6d4'];
    return palette;
  }, []);

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:p-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Dashboard</h1>
          <p className="text-muted-foreground mt-1 text-sm">Ringkasan bisnis perusahaan</p>
        </div>
        <div className="flex flex-wrap items-end justify-end gap-2">
          <Button variant="outline" size="sm" className="gap-2" onClick={() => fetchDashboard()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* === Update #078 — filter periode dashboard: rentang dari–sampai
          (mirror Laporan Laba/Rugi) + preset "Bulan Ini" (Update #079:
          preset 7/30/90 hari terakhir dihapus). Widget keuangan (laba/rugi,
          cashflow, beban, margin) mengikuti rentang; widget as-of
          berpatok ke akhir rentang. === */}
      <DashboardPeriodeFilter
        dari={dari}
        sampai={sampai}
        applied={applied}
        loading={loading}
        onDariChange={setDari}
        onSampaiChange={setSampai}
        onPreset={(range) => {
          setDari(range.dari);
          setSampai(range.sampai);
          void fetchDashboard(range);
        }}
        onApply={() => void fetchDashboard({ dari, sampai })}
      />

      {/* Error state */}
      {error && !loading && (
        <Card className="border-destructive">
          <CardContent className="p-4">
            <p className="text-sm text-destructive font-medium">{error}</p>
            <Button variant="outline" size="sm" className="mt-2" onClick={() => fetchDashboard()}>
              Coba Lagi
            </Button>
          </CardContent>
        </Card>
      )}

      {/* 2x2 Grid - 4 Main Widgets (Update #018: widget per permission — role
          tanpa akses keuangan/penjualan tidak melihat baris ini sama sekali) */}
      {(showLabaRugi || showCashflow || showPenjualan) && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Widget 1: Laba / Rugi */}
          {showLabaRugi &&
            (loading ? (
              <WidgetSkeleton />
            ) : data?.labaRugi ? (
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base flex items-center gap-2">
                      <TrendingUp className="h-4 w-4" />
                      Laba / Rugi
                    </CardTitle>
                    {data.labaRugi.labaBersih >= 0 ? <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100">Laba</Badge> : <Badge className="bg-red-100 text-red-700 hover:bg-red-100">Rugi</Badge>}
                  </div>
                  {/* === Update #078 — tampilkan periode rentang aktif (dulu
                      tersirat "bulan ini" tanpa info tanggal). === */}
                  <CardDescription className="text-xs">
                    Periode: {formatDate(applied.dari)} — {formatDate(applied.sampai)}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Pendapatan</span>
                      <span className="font-mono">{formatRp(data.labaRugi.pendapatan)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">HPP</span>
                      <span className="font-mono">{formatRp(data.labaRugi.hpp)}</span>
                    </div>
                    <div className="flex justify-between text-sm font-medium border-t pt-1">
                      <span>Laba Kotor</span>
                      <span className="font-mono">{formatRp(data.labaRugi.labaKotor)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Beban</span>
                      <span className="font-mono">{formatRp(data.labaRugi.beban)}</span>
                    </div>
                    {/* M-02 (Update #7): laba usaha — hanya bila backend mengirim field-nya */}
                    {data.labaRugi.labaUsaha !== undefined && data.labaRugi.labaUsaha !== null && (
                      <div className="flex justify-between text-sm font-medium border-t pt-1">
                        <span>Laba Usaha</span>
                        <span className="font-mono">{formatRp(data.labaRugi.labaUsaha)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-base font-bold border-t pt-2">
                      <span>Laba Bersih</span>
                      <span className={`font-mono ${data.labaRugi.labaBersih >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{formatRp(data.labaRugi.labaBersih)}</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : null)}

          {/* Widget 2: Cashflow */}
          {showCashflow &&
            (loading ? (
              <WidgetSkeleton />
            ) : data?.cashflow ? (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <DollarSign className="h-4 w-4" />
                    Cashflow
                  </CardTitle>
                  {/* === Update #078 — periode rentang aktif (dari–sampai). === */}
                  <CardDescription className="text-xs">
                    Periode: {formatDate(applied.dari)} — {formatDate(applied.sampai)}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Saldo Awal</span>
                      <span className="font-mono">{formatRp(data.cashflow.saldoAwal)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-emerald-600">Penerimaan</span>
                      <span className="font-mono text-emerald-600">+{formatRp(data.cashflow.penerimaan)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                      <span className="text-red-600">Pengeluaran</span>
                      <span className="font-mono text-red-600">-{formatRp(data.cashflow.pengeluaran)}</span>
                    </div>
                    {/* === Update #030 — input saldo awal kas/bank (jurnal
                        RefModule.SALDO_AWAL, dari ikon daftar Akun Perkiraan
                        maupun set global form Akun Perkiraan) TIDAK lagi
                        dihitung sebagai Penerimaan. Baris hanya muncul bila
                        ada set/batal saldo awal bulan ini (net, pembatalan
                        bertanda minus). === */}
                    {!!data.cashflow.inputSaldoAwal && (
                      <div className="flex justify-between text-sm">
                        <span className="text-amber-600 dark:text-amber-500" title="Jurnal kategori Saldo Awal (bukan transaksi operasional)">
                          Input Saldo Awal
                        </span>
                        <span className="font-mono text-amber-600 dark:text-amber-500">
                          {data.cashflow.inputSaldoAwal > 0 ? '+' : ''}
                          {formatRp(data.cashflow.inputSaldoAwal)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-base font-bold border-t pt-2">
                      <span>Saldo Akhir</span>
                      <span className="font-mono">{formatRp(data.cashflow.saldoAkhir)}</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : null)}

          {/* Widget 3: Beban Biaya (Bar Chart) */}
          {showLabaRugi &&
            (loading ? (
              <ChartSkeleton />
            ) : data?.bebanBiaya && data.bebanBiaya.items.length > 0 ? (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Beban Biaya</CardTitle>
                  <CardDescription className="text-xs">
                    Rincian beban operasional — {formatDate(applied.dari)} s/d {formatDate(applied.sampai)}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="h-[200px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.bebanBiaya.items} margin={{ top: 5, right: 10, left: 10, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                        <XAxis dataKey="namaBeban" tick={{ fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={50} />
                        <YAxis tick={{ fontSize: 11 }} tickFormatter={formatShort} />
                        <Tooltip formatter={(val: number) => [formatRp(val), 'Jumlah']} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                        <Bar dataKey="jumlah" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>
            ) : !loading ? (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Beban Biaya</CardTitle>
                  <CardDescription className="text-xs">
                    Rincian beban operasional — {formatDate(applied.dari)} s/d {formatDate(applied.sampai)}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex h-[160px] items-center justify-center">
                    <p className="text-muted-foreground">Belum ada data beban</p>
                  </div>
                </CardContent>
              </Card>
            ) : null)}

          {/* Widget 4: Tren Penjualan (Line Chart) */}
          {showPenjualan &&
            (loading ? (
              <ChartSkeleton />
            ) : data?.trenPenjualan && data.trenPenjualan.items.length > 0 ? (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-1.5">
                    Penjualan (Invoice)
                    {data.trenPenjualan.labelNote && (
                      <span title={data.trenPenjualan.labelNote} className="text-muted-foreground cursor-help">
                        <Info className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </CardTitle>
                  <CardDescription className="text-xs">{data.trenPenjualan.labelNote ? 'Invoice Turnover — bukan GL Revenue' : 'Penjualan 6 bulan terakhir'}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="h-[200px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.trenPenjualan.items} margin={{ top: 5, right: 10, left: 10, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                        <XAxis dataKey="bulan" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} tickFormatter={formatShort} />
                        <Tooltip formatter={(val: number) => [formatRp(val), 'Penjualan']} contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                        <Line type="monotone" dataKey="total" stroke="#10b981" strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 6 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>
            ) : !loading ? (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-1.5">
                    Penjualan (Invoice)
                    {data?.trenPenjualan?.labelNote && (
                      <span title={data.trenPenjualan.labelNote} className="text-muted-foreground cursor-help">
                        <Info className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </CardTitle>
                  <CardDescription className="text-xs">{data?.trenPenjualan?.labelNote ? 'Invoice Turnover — bukan GL Revenue' : 'Penjualan 6 bulan terakhir'}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex h-[200px] items-center justify-center">
                    <p className="text-muted-foreground">Belum ada data penjualan</p>
                  </div>
                </CardContent>
              </Card>
            ) : null)}
        </div>
      )}

      {/* Tahap 3 + Phase 10: 3 widget — Rekonsiliasi Persediaan + Nilai
          Persediaan + Stok Menipis (Update #018: per permission) */}
      {(showRekonsiliasi || showPersediaan) && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {showRekonsiliasi && <RekonsiliasiPersediaanWidget />}
          {showPersediaan && <InventoryValueWidget data={data} />}
          {showPersediaan && <LowStockWidget data={data} />}
        </div>
      )}

      {/* Update #018 — Widget Produksi & Pembelian (dashboard per role) */}
      {(showProduksi || showPembelian) && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {showProduksi && <ProduksiWidget data={data} />}
          {showPembelian && <PembelianWidget data={data} />}
        </div>
      )}

      {/* Bottom Section - Full Width */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Overdue Invoices Table */}
        {showPenjualan &&
          (loading ? (
            <WidgetSkeleton />
          ) : data?.fakturJatuhTempo ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Package className="h-4 w-4" />
                  Invoice Jatuh Tempo
                </CardTitle>
                <CardDescription>Daftar invoice yang perlu segera ditindaklanjuti</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>No. Invoice</TableHead>
                      <TableHead>Pelanggan</TableHead>
                      <TableHead className="text-right">Sisa</TableHead>
                      <TableHead>Jatuh Tempo</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.fakturJatuhTempo.items.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                          Tidak ada invoice jatuh tempo
                        </TableCell>
                      </TableRow>
                    ) : (
                      data.fakturJatuhTempo.items.map((f: FakturJatuhTempoItem) => (
                        <TableRow key={f.noFaktur}>
                          <TableCell className="font-mono text-xs">{f.noFaktur}</TableCell>
                          <TableCell className="text-sm">{f.pelanggan}</TableCell>
                          <TableCell className="text-right font-mono text-sm">
                            <div>{formatRp(f.jumlah)}</div>
                            {f.originalNilai != null && f.originalNilai !== f.jumlah && <div className="text-[10px] text-muted-foreground font-normal">Original: {formatRp(f.originalNilai)}</div>}
                          </TableCell>
                          <TableCell className="text-sm whitespace-nowrap">{formatDate(f.jatuhTempo)}</TableCell>
                          <TableCell>
                            {f.isOverdue ? (
                              <Badge className="bg-red-100 text-red-700 border-red-200 hover:bg-red-100 text-xs gap-1">
                                <AlertTriangle className="h-3 w-3" />
                                OVERDUE
                              </Badge>
                            ) : (
                              <Badge variant={f.status === 'SELESAI' ? 'default' : 'secondary'} className="text-xs">
                                {f.status}
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          ) : null)}

        {/* Recent Activity — semua role (Update #018) */}
        {loading ? (
          <WidgetSkeleton />
        ) : data?.aktivitasTerbaru ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Clock className="h-4 w-4" />
                Aktivitas Terbaru
              </CardTitle>
              <CardDescription>Transaksi dan aktivitas terkini</CardDescription>
            </CardHeader>
            <CardContent>
              {data.aktivitasTerbaru.items.length === 0 ? (
                <div className="flex h-[200px] items-center justify-center">
                  <p className="text-muted-foreground">Belum ada aktivitas</p>
                </div>
              ) : (
                <div className="max-h-[400px] overflow-y-auto space-y-3">
                  {data.aktivitasTerbaru.items.map((a: AktivitasItem, i: number) => (
                    <div key={i} className="flex items-start gap-3">
                      <div className="mt-0.5 rounded-full p-1.5 bg-muted">{activityIcon(a.tipe)}</div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium truncate">{a.deskripsi}</span>
                          <Badge variant="outline" className={`text-[10px] shrink-0 ${activityBadgeColor(a.tipe)}`}>
                            {a.tipe}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground">
                          <span>{a.nomor}</span>
                          <span>{formatDate(a.tanggal)}</span>
                          {a.jumlah != null && (
                            <span className={`font-mono ${a.jumlah >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                              {a.jumlah >= 0 ? '+' : ''}
                              {formatRp(a.jumlah)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
