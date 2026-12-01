'use client';

import { loadSystemCOA } from '@/lib/coa';

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CurrencyInput } from '@/components/ui/currency-input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { cn } from '@/lib/utils';
import { formatRp, todayStr, terbilang } from '@/lib/pdf-utils';
import { api, ApiError } from '@/lib/api';
import { toast } from 'sonner';
import { useTabStore } from '@/store/tab-store';
import { useAuthStore } from '@/store/auth-store';
import { FormTabShell } from '@/components/erp/form-tab-shell';
import { useFormDraft, draftKey } from '@/hooks/use-form-draft';
import { DraftIndicator } from '@/components/erp/draft-indicator';
import { TrendingUp, Loader2, Trash2, Check, ChevronDown, Search, Info, ListRestart, FileText } from 'lucide-react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import type { KasBankAkunResponse, COADropdownResponse, PembayaranKasResponse, PembayaranKasCreate, PembayaranKasUpdate, JenisTransaksiKas, NomorPreviewResponse } from '@/types/api';
import { JenisTransaksiSelector, JenisTransaksiBadge } from '@/components/erp/cash-bank/forms/jenis-transaksi-selector';
import { EmbeddedSettlementForm } from '@/components/erp/pelunasan';
// === Update #16 — checkbox "Cek Kosong" (paritas Accurate) ===
import { Checkbox } from '@/components/ui/checkbox';

// ─── Types ────────────────────────────────────────────────────────────────

interface RincianRow {
  id: number;
  akunPerkiraanId: string;
  akunKode: string;
  akunNama: string;
  nilai: string;
  // === Update #16 — keterangan per baris (kolom Catatan grid detail,
  // paritas Accurate "Pembayaran Lain") ===
  keterangan: string;
}

// ─── Status Badge ────────────────────────────────────────────────────────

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

// ─── Helpers ─────────────────────────────────────────────────────────────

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

// === Update #16 — saldo bisa string (Decimal backend) atau number ===
function numSaldo(v: number | string | null | undefined): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v ?? 0);
  return isNaN(n) ? 0 : n;
}

// ─── KasBank Searchable Dropdown ──────────────────────────────────────────

function KasBankSearch({ value, onValueChange, error, options, loading, placeholder }: { value: string; onValueChange: (v: string) => void; error?: string; options: KasBankAkunResponse[]; loading?: boolean; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.id === value);
  const coaNama = selected?.akunPerkiraan?.nama || selected?.nama;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className={cn('w-full justify-between text-sm font-normal', !selected && 'text-muted-foreground', error && 'border-destructive')} disabled={loading}>
          {loading ? (
            <span className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Memuat...
            </span>
          ) : selected ? (
            coaNama
          ) : (
            placeholder || 'Pilih kas/bank'
          )}
          <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command>
          <CommandInput placeholder="Cari kas/bank..." />
          <CommandList>
            <CommandEmpty>Tidak ditemukan.</CommandEmpty>
            <CommandGroup>
              {options.map((opt) => {
                const nama = opt.akunPerkiraan?.nama || opt.nama;
                const kode = opt.akunPerkiraan?.kode || opt.kode;
                return (
                  <CommandItem
                    key={opt.id}
                    value={`${kode} ${nama} ${opt.jenis}`}
                    onSelect={() => {
                      onValueChange(opt.id);
                      setOpen(false);
                    }}>
                    <Check className={cn('mr-2 h-4 w-4', value === opt.id ? 'opacity-100' : 'opacity-0')} />
                    <div className="flex flex-col">
                      <span className="text-sm">{nama}</span>
                      <span className="text-[11px] text-muted-foreground">
                        {kode} · {opt.jenis}
                      </span>
                    </div>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ─── COA Searchable Dropdown ──────────────────────────────────────────────

// === Update #081 — disabledIds (akun sudah dipakai → di-strike/disabled)
// DIHAPUS: akun COA yang sama sekarang BOLEH dipakai beberapa kali di
// Rincian Pembayaran (permintaan user: "misalkan Biaya Perjalanan Dinas
// mau tambah lagi Rincian Pembayaran pakai Biaya Perjalanan Dinas lagi
// seharusnya jadi bisa"). ===
function CoaSearch({ onSelect, options, loading }: { onSelect: (id: string, kode: string, nama: string) => void; options: COADropdownResponse[]; loading?: boolean }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const handleSelect = useCallback(
    (id: string, kode: string, nama: string) => {
      onSelect(id, kode, nama);
      setOpen(false);
      setSearch('');
    },
    [onSelect]
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="w-full justify-start gap-2 text-sm font-normal text-muted-foreground" disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Cari/Pilih Akun Perkiraan
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command shouldFilter={true}>
          <CommandInput placeholder="Cari akun perkiraan..." value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>Akun tidak ditemukan.</CommandEmpty>
            <CommandGroup heading="Daftar Akun Perkiraan">
              {options.map((opt) => (
                <CommandItem key={`${opt.id}-${opt.kode}`} value={`${opt.kode} ${opt.nama} ${opt.header}`} onSelect={() => handleSelect(opt.id, opt.kode, opt.nama)}>
                  <div className="flex flex-col">
                    <span className="text-sm">
                      {opt.kode} — {opt.nama}
                    </span>
                    <span className="text-[11px] text-muted-foreground">{opt.header}</span>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ─── Rincian Section ──────────────────────────────────────────────────────

function RincianSection({ label, rows, onAddRow, onRemoveRow, onUpdateNilai, onUpdateKeterangan, error, coaOptions, coaLoading }: { label: string; rows: RincianRow[]; onAddRow: (id: string, kode: string, nama: string) => void; onRemoveRow: (id: number) => void; onUpdateNilai: (id: number, val: string) => void; onUpdateKeterangan: (id: number, val: string) => void; error?: string; coaOptions: COADropdownResponse[]; coaLoading?: boolean }) {
  const totalNilai = useMemo(() => rows.reduce((sum, r) => sum + (parseInt(r.nilai.replace(/\D/g, ''), 10) || 0), 0), [rows]);

  return (
    <div className="space-y-3">
      <Label className="text-sm font-medium">{label}</Label>

      <CoaSearch onSelect={onAddRow} options={coaOptions} loading={coaLoading} />

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50">
              <TableHead className="whitespace-nowrap w-12 text-center">No</TableHead>
              <TableHead className="whitespace-nowrap">Akun</TableHead>
              <TableHead className="whitespace-nowrap">Nama Akun</TableHead>
              <TableHead className="whitespace-nowrap text-right w-44">Jumlah</TableHead>
              {/* === Update #16 — kolom Catatan per baris (paritas Accurate) === */}
              <TableHead className="whitespace-nowrap w-56">Keterangan</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center text-muted-foreground text-sm">
                  Belum ada data
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row, idx) => (
                <TableRow key={row.id}>
                  <TableCell className="text-center text-sm text-muted-foreground">{idx + 1}</TableCell>
                  <TableCell className="font-mono text-sm whitespace-nowrap">{row.akunKode}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{row.akunNama}</TableCell>
                  <TableCell className="text-right">
                    <CurrencyInput placeholder="0" value={row.nilai} onValueChange={(v) => onUpdateNilai(row.id, v)} className="text-right font-mono h-8 text-sm" />
                  </TableCell>
                  <TableCell>
                    <Input value={row.keterangan} onChange={(e) => onUpdateKeterangan(row.id, e.target.value)} placeholder="Catatan baris (opsional)" className="h-8 text-sm" maxLength={255} />
                  </TableCell>
                  <TableCell className="p-1">
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-red-500 hover:text-red-700 hover:bg-red-50" onClick={() => onRemoveRow(row.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* === Update #16 — Jumlah + Terbilang live (paritas Accurate) === */}
      <div className="flex justify-end">
        <div className="w-full max-w-md space-y-1 rounded-md bg-muted/40 px-3 py-2 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Jumlah: </span>
            <span className="font-mono font-semibold">{formatRp(totalNilai)}</span>
          </div>
          <div className="text-xs italic text-muted-foreground">Terbilang: {terbilang(totalNilai)}</div>
        </div>
      </div>

      <FieldError msg={error} />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Main Form Component
// ═══════════════════════════════════════════════════════════════════════════

interface Props {
  mode?: 'create' | 'edit';
  id?: string;
}

/** Bentuk data draft otomatis (localStorage) untuk mode create. */
interface PembayaranDraftData {
  kasBankId: string;
  tanggal: string;
  // Update #16 — noNukti & info cek Tgl/Jumlah keluar dari form/draft
  // (ala Accurate; Tgl/Jumlah Cek tetap ada di DB & print Bayar Pemasok)
  noCek: string;
  cekKosong: boolean;
  mataUang: string;
  nilaiTukar: string;
  penerima: string;
  catatan: string;
  rincianRows: RincianRow[];
  // === Update #02 — jenis transaksi ===
  jenisTransaksi?: JenisTransaksiKas;
}

export default function PembayaranForm({ mode, id }: Props) {
  const activeTabId = useTabStore((s) => s.activeTabId);
  const closeTab = useTabStore((s) => s.closeTab);
  const refreshListTab = useTabStore((s) => s.refreshListTab);

  const isEdit = !!id || mode === 'edit';
  const isCreate = !isEdit;
  // Update #16 — judul ala Accurate Desktop ("Pembayaran Lain")
  const title = isEdit ? 'Edit Pembayaran' : 'Pembayaran Lain';

  // ── Draft otomatis (mode create saja; form edit memuat data server) ──
  const userId = useAuthStore((s) => s.user?.id ?? 'anon');
  const draft = useFormDraft<PembayaranDraftData>(draftKey(userId, 'kasbank', 'pembayaran', 'create'));
  const skipNextSaveRef = useRef(false);

  // ── Dropdown data ──
  const [kasBankOptions, setKasBankOptions] = useState<KasBankAkunResponse[]>([]);
  const [coaOptions, setCoaOptions] = useState<COADropdownResponse[]>([]);
  const [dropdownLoading, setDropdownLoading] = useState(true);

  // ── Form state ──
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(isEdit);
  const [kasBankId, setKasBankId] = useState('');
  const [tanggal, setTanggal] = useState(todayStr());
  const [rincianRows, setRincianRows] = useState<RincianRow[]>([]);
  const [noCek, setNoCek] = useState('');
  // === Update #16 — "Cek Kosong" (paritas Accurate): True = via cek kosong,
  // No. Cek dinonaktifkan & boleh kosong ===
  const [cekKosong, setCekKosong] = useState(false);
  // === Update cetak "Bayar Pemasok" — mata uang & nilai tukar (multi-currency
  // di masa depan); Tgl/Jumlah Cek keluar dari form ala Accurate ===
  const [mataUang, setMataUang] = useState('IDR');
  const [nilaiTukar, setNilaiTukar] = useState('1');
  const [penerima, setPenerima] = useState('');
  const [catatan, setCatatan] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  // === Update #16 — preview nomor dokumen berikutnya (form ala Accurate;
  // VC ASI/YYYY/NNN untuk Pembayaran Lain) ===
  const [nomorPreview, setNomorPreview] = useState('');
  const [nomorPreviewLoading, setNomorPreviewLoading] = useState(false);
  // Kelebihan ASAHI: saldo kas/bank terpilih tampil langsung di form
  const selectedKasBank = useMemo(() => kasBankOptions.find((o) => o.id === kasBankId) ?? null, [kasBankOptions, kasBankId]);

  // Read-only display (edit mode)
  const [editNoBukti, setEditNoBukti] = useState('');
  const [editStatus, setEditStatus] = useState('');
  const [editTotalNilai, setEditTotalNilai] = useState(0);
  const [editJenisTransaksi, setEditJenisTransaksi] = useState<string>('');

  // === Update #02 — jenis transaksi ===
  const [jenisTransaksi, setJenisTransaksi] = useState<JenisTransaksiKas>('TRANSAKSI_LAINNYA');

  const isPelunasanInvoice = jenisTransaksi === 'PELUNASAN_INVOICE';

  // ── Update #13 (Kas & Bank) — kembali ke kartu pilihan Jenis Transaksi dari
  // alur Pembayaran Invoice. dirty dilaporkan EmbeddedSettlementForm; isian
  // pelunasan tersimpan otomatis sebagai draft dan dipulihkan bila user memilih
  // Pembayaran Invoice kembali, jadi konfirmasi hanya untuk menghindari klik salah. ──
  const [settlementDirty, setSettlementDirty] = useState(false);
  const [backConfirmOpen, setBackConfirmOpen] = useState(false);

  // ── Draft otomatis: pulihkan sekali saat mount (hanya create + ada draft) ──
  const restoredRef = useRef(false);
  useEffect(() => {
    if (!isCreate || restoredRef.current) return;
    restoredRef.current = true;
    const d = draft.draft;
    if (!d) return;
    setKasBankId(d.kasBankId || '');
    setTanggal(d.tanggal || todayStr());
    setNoCek(d.noCek || '');
    setCekKosong(!!d.cekKosong);
    setMataUang(d.mataUang || 'IDR');
    setNilaiTukar(d.nilaiTukar || '1');
    setPenerima(d.penerima || '');
    setCatatan(d.catatan || '');
    setRincianRows(Array.isArray(d.rincianRows) ? d.rincianRows : []);
    // Update #02 — pulihkan jenis transaksi
    if (d.jenisTransaksi) setJenisTransaksi(d.jenisTransaksi);
    toast.info('Draft isian dipulihkan', { description: 'Isian terakhir form Pembayaran dimuat kembali otomatis.' });
  }, []);

  // ── Draft otomatis: simpan tiap perubahan (lewati render pertama agar form kosong tidak menimpa draft) ──
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    if (isCreate) {
      draft.saveDraft({ kasBankId, tanggal, noCek, cekKosong, mataUang, nilaiTukar, penerima, catatan, rincianRows, jenisTransaksi });
    }
  }, [kasBankId, tanggal, noCek, cekKosong, mataUang, nilaiTukar, penerima, catatan, rincianRows, jenisTransaksi]);

  // ── Draft otomatis: buang draft → kosongkan form ──
  const handleDiscardDraft = useCallback(() => {
    skipNextSaveRef.current = true;
    draft.clearDraft();
    setKasBankId('');
    setTanggal(todayStr());
    setNoCek('');
    setCekKosong(false);
    setMataUang('IDR');
    setNilaiTukar('1');
    setPenerima('');
    setCatatan('');
    setRincianRows([]);
    setJenisTransaksi('TRANSAKSI_LAINNYA');
    setErrors({});
  }, []);

  // ── Fetch dropdowns ──
  const fetchDropdowns = useCallback(async () => {
    setDropdownLoading(true);
    try {
      const [kbRes, coaRes] = await Promise.all([api.get<KasBankAkunResponse[]>('/master/kas-bank-dropdown'), loadSystemCOA()]);
      setKasBankOptions(kbRes);
      // === Update #081 — akun kas/bank (Kas Kecil s/d akun bank) + Akun
      // Clearing / Ayat Silang DIHAPUS dari pilihan Rincian Pembayaran
      // (permintaan user: "untuk akun COA Kas Kecil sampai Akun Clearing /
      // Ayat Silang dihapus saja"). Akun lawan pembayaran = akun BEBAN/BIAYA
      // dst.; perpindahan antar kas/bank memakai modul Pindah Buku. ===
      const kasBankAkunIds = new Set(kbRes.flatMap((k) => (k.akunPerkiraan?.id ? [k.akunPerkiraan.id] : [])));
      setCoaOptions(coaRes.filter((a) => !kasBankAkunIds.has(a.id) && a.systemAccountType !== 'BANK_CLEARING' && a.systemAccountType !== 'CASH_BANK'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.detail : 'Gagal memuat data referensi');
    } finally {
      setDropdownLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDropdowns();
  }, [fetchDropdowns]);

  // === Update #16 — preview nomor dokumen berikutnya (form ala Accurate).
  // VC ASI/YYYY/NNN untuk Pembayaran Lain; di-refetch saat tahun tanggal
  // berubah. Indikatif — nomor final di-generate backend saat create. ===
  useEffect(() => {
    if (isEdit) return;
    let cancelled = false;
    setNomorPreviewLoading(true);
    api
      .get<NomorPreviewResponse>(`/kas-bank/pembayaran/next-nomor?jenis=TRANSAKSI_LAINNYA&tanggal=${tanggal}`)
      .then((res) => {
        if (!cancelled) setNomorPreview(res.nomor);
      })
      .catch(() => {
        if (!cancelled) setNomorPreview('');
      })
      .finally(() => {
        if (!cancelled) setNomorPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isEdit, tanggal]);

  // ── Fetch edit data ──
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await api.get<PembayaranKasResponse>(`/kas-bank/pembayaran/${id}`);
        if (cancelled) return;
        setTanggal(res.tanggal);
        setKasBankId(res.kasBankId);
        setNoCek(res.noCek || '');
        setCekKosong(!!res.cekKosong);
        setMataUang(res.mataUang || 'IDR');
        setNilaiTukar(res.nilaiTukar != null ? String(res.nilaiTukar) : '1');
        setPenerima(res.penerima || '');
        setCatatan(res.catatan || '');
        setEditNoBukti(res.noBukti);
        setEditStatus(res.status);
        setEditTotalNilai(res.totalNilai);
        setEditJenisTransaksi(res.jenisTransaksi || 'TRANSAKSI_LAINNYA');
      } catch (err) {
        if (!cancelled) toast.error(err instanceof ApiError ? err.detail : 'Gagal memuat data pembayaran');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  // ── Rincian handlers ──
  // === Update #081 — akun yang SAMA boleh ditambah berkali-kali (guard
  // duplikat dihapus — mirror CoaSearch di atas). ===
  const addRincianRow = useCallback((akunId: string, kode: string, nama: string) => {
    setRincianRows((prev) => [...prev, { id: Date.now() + prev.length, akunPerkiraanId: akunId, akunKode: kode, akunNama: nama, nilai: '', keterangan: '' }]);
  }, []);

  const removeRincianRow = useCallback((rowId: number) => {
    setRincianRows((prev) => prev.filter((r) => r.id !== rowId));
  }, []);

  const updateNilai = useCallback((rowId: number, val: string) => {
    setRincianRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, nilai: val } : r)));
  }, []);

  // === Update #16 — keterangan per baris rincian ===
  const updateKeterangan = useCallback((rowId: number, val: string) => {
    setRincianRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, keterangan: val } : r)));
  }, []);

  // ── Validation ──
  const validate = useCallback((): boolean => {
    const e: Record<string, string> = {};
    if (!isEdit && !kasBankId) e.kasBank = 'Kas/Bank wajib dipilih';
    if (!tanggal) e.tanggal = 'Tanggal wajib diisi';
    // Update #16 — validasi No Bukti dihapus (field tidak ada lagi ala Accurate;
    // backend auto-isi = nomor dokumen)
    if (!isEdit) {
      // Update #02 — validasi rincian Pembayaran Lainnya
      if (rincianRows.length === 0) e.rincian = 'Rincian pembayaran wajib diisi';
      const hasEmptyNilai = rincianRows.some((r) => !r.nilai || parseInt(r.nilai.replace(/\D/g, ''), 10) <= 0);
      if (hasEmptyNilai) e.rincian = 'Semua rincian harus memiliki nilai lebih dari 0';
      if (!(parseFloat(nilaiTukar.replace(',', '.')) > 0)) e.nilaiTukar = 'Nilai tukar harus lebih dari 0';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }, [isEdit, kasBankId, tanggal, rincianRows, nilaiTukar]);

  // ── Submit ──
  const handleSubmit = useCallback(async () => {
    if (!validate()) return;
    setSubmitting(true);
    try {
      if (isEdit && id) {
        const payload: PembayaranKasUpdate = {
          tanggal,
          kasBankId: kasBankId || undefined,
          noCek: noCek.trim() || null,
          cekKosong, // Update #16 — paritas Accurate
          mataUang: mataUang.trim().toUpperCase() || 'IDR',
          nilaiTukar: parseFloat(nilaiTukar.replace(',', '.')) || 1,
          penerima: penerima.trim() || null,
          catatan: catatan.trim() || null
        };
        await api.put<PembayaranKasResponse>(`/kas-bank/pembayaran/${id}`, payload);
        toast.success('Pembayaran berhasil diperbarui');
      } else {
        // Update #02 — payload Pembayaran Lainnya (Pembayaran Invoice lewat alur settlement)
        const payload: PembayaranKasCreate = {
          tanggal,
          kasBankId,
          // Update #16 — tanpa noNukti & Tgl/Jumlah Cek (ala Accurate);
          // backend auto-isi noNukti = nomor dokumen
          noCek: cekKosong ? undefined : noCek.trim() || undefined,
          cekKosong, // Update #16 — paritas Accurate
          mataUang: mataUang.trim().toUpperCase() || 'IDR',
          nilaiTukar: parseFloat(nilaiTukar.replace(',', '.')) || 1,
          penerima: penerima.trim() || undefined,
          catatan: catatan.trim() || undefined,
          rincian: rincianRows.map((r) => ({
            akunPerkiraanId: r.akunPerkiraanId,
            nilai: parseInt(r.nilai.replace(/\D/g, ''), 10) || 0,
            keterangan: r.keterangan.trim() || undefined // Update #16 — catatan per baris
          })),
          jenisTransaksi: 'TRANSAKSI_LAINNYA'
        };
        await api.post<PembayaranKasResponse>('/kas-bank/pembayaran', payload);
        toast.success(`Pembayaran berhasil dicatat${nomorPreview ? ` — nomor berikutnya: ${nomorPreview}` : ''}`);
      }
      if (isCreate) draft.clearDraft();
      refreshListTab('cash-bank', 'pembayaran');
      if (activeTabId) closeTab(activeTabId);
    } catch (err) {
      if (err instanceof ApiError) {
        toast.error(err.detail);
      } else {
        toast.error(isEdit ? 'Gagal memperbarui pembayaran' : 'Gagal mencatat pembayaran');
      }
    } finally {
      setSubmitting(false);
    }
  }, [validate, isEdit, id, tanggal, kasBankId, noCek, cekKosong, mataUang, nilaiTukar, penerima, catatan, rincianRows, activeTabId, closeTab, refreshListTab, draft, isCreate, nomorPreview]);

  // ── Close tab ──
  const handleClose = useCallback(() => {
    if (activeTabId) closeTab(activeTabId);
  }, [activeTabId, closeTab]);

  // ── Update #13 — kembali ke kartu pilihan Jenis Transaksi (alur Pembayaran Invoice) ──
  const handleBackToJenisSelector = useCallback(() => {
    if (settlementDirty) {
      setBackConfirmOpen(true);
      return;
    }
    setJenisTransaksi('TRANSAKSI_LAINNYA');
  }, [settlementDirty]);

  const confirmBackToJenisSelector = useCallback(() => {
    setBackConfirmOpen(false);
    setSettlementDirty(false);
    setJenisTransaksi('TRANSAKSI_LAINNYA');
  }, []);

  if (loading) {
    return (
      <FormTabShell title={title}>
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </FormTabShell>
    );
  }

  // ── Update #02 — jenis Pembayaran Invoice: render alur pelunasan embedded ──
  // (pilih supplier → invoice pembelian outstanding → nominal → posting).
  // Update #13 — banner jenis transaksi + tombol "Ganti Jenis Transaksi" agar
  // user bisa kembali ke kartu pilihan Jenis Transaksi tanpa menutup tab.
  if (isCreate && isPelunasanInvoice) {
    return (
      <FormTabShell title="Tambah Pembayaran — Pembayaran Invoice">
        <div className="max-w-5xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
            <div className="flex items-center gap-1.5 text-sm">
              <Info className="h-4 w-4 text-emerald-600" aria-hidden="true" />
              <span className="text-muted-foreground">Jenis Transaksi:</span>
              <JenisTransaksiBadge jenis="PELUNASAN_INVOICE" />
            </div>
            <Button variant="outline" size="sm" className="gap-2" onClick={handleBackToJenisSelector}>
              <ListRestart className="h-4 w-4" aria-hidden="true" />
              Ganti Jenis Transaksi
            </Button>
          </div>
          <EmbeddedSettlementForm jenis="hutang" onFinished={handleClose} onDirtyChange={setSettlementDirty} />
        </div>

        {/* Konfirmasi bila isian pelunasan sudah terisi (draft tetap tersimpan & dipulihkan bila kembali) */}
        <AlertDialog open={backConfirmOpen} onOpenChange={setBackConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Kembali ke pilihan Jenis Transaksi?</AlertDialogTitle>
              <AlertDialogDescription>Isian pelunasan Anda sudah tersimpan otomatis sebagai draft — bila nanti memilih &quot;Pembayaran Invoice&quot; kembali, isian akan dipulihkan. Lanjutkan ganti jenis transaksi?</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Batal</AlertDialogCancel>
              <AlertDialogAction onClick={confirmBackToJenisSelector}>Ya, Ganti Jenis</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </FormTabShell>
    );
  }

  return (
    <FormTabShell title={title}>
      <Card className="max-w-4xl">
        <CardContent className="p-6">
          <div className="space-y-5">
            {/* Read-only info bar (edit mode) */}
            {isEdit && (
              <div className="flex flex-wrap gap-3 rounded-md bg-muted/50 p-3">
                <div className="flex items-center gap-1.5 text-xs">
                  <Info className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-muted-foreground">No. Dokumen:</span>
                  <span className="font-medium">{editNoBukti}</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs">
                  <Info className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-muted-foreground">Status:</span>
                  <StatusBadge status={editStatus} />
                </div>
                <div className="flex items-center gap-1.5 text-xs">
                  <Info className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-muted-foreground">Total Nilai:</span>
                  <span className="font-medium">{formatRp(editTotalNilai)}</span>
                </div>
                {/* Update #02 — jenis transaksi (immutable setelah create) */}
                <div className="flex items-center gap-1.5 text-xs">
                  <Info className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-muted-foreground">Jenis Transaksi:</span>
                  <JenisTransaksiBadge jenis={editJenisTransaksi || 'TRANSAKSI_LAINNYA'} />
                </div>
              </div>
            )}

            {/* Update #02 — pemilih Jenis Transaksi (create saja; immutable setelah create) */}
            {!isEdit && (
              <div className="space-y-2">
                <Label className="text-sm font-medium">
                  Jenis Transaksi <span className="text-destructive">*</span>
                </Label>
                <JenisTransaksiSelector value={jenisTransaksi} onValueChange={(v) => setJenisTransaksi(v)} jenisDokumen="pembayaran" />
              </div>
            )}

            {/* === Update #16 — header ala Accurate "Pembayaran Lain":
                Dibayar dari (+ saldo) · Tanggal · No. Dokumen (preview otomatis) === */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Req label="Dibayar dari" />
                <KasBankSearch value={kasBankId} onValueChange={setKasBankId} error={errors.kasBank} options={kasBankOptions} loading={dropdownLoading} />
                {/* Kelebihan ASAHI: saldo kas/bank terpilih tampil langsung */}
                {selectedKasBank && (
                  <p className="text-xs text-muted-foreground">
                    Saldo: <span className={`font-mono font-semibold ${numSaldo(selectedKasBank.saldo) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>{formatRp(numSaldo(selectedKasBank.saldo))}</span>
                  </p>
                )}
                <FieldError msg={errors.kasBank} />
              </div>
              <div className="space-y-1.5">
                <Req label="Tanggal" />
                <Input type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} className={errors.tanggal ? 'border-destructive' : ''} />
                <FieldError msg={errors.tanggal} />
              </div>
            </div>

            {/* Update #16 — No. Dokumen otomatis (preview VC ASI/YYYY/NNN, ala
                Accurate "No. Voucher"; nomor final di-generate backend saat simpan) */}
            {!isEdit && (
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">No. Dokumen</Label>
                <div className="relative">
                  <Input readOnly value={nomorPreviewLoading ? 'Memuat nomor…' : nomorPreview || 'Otomatis saat disimpan'} className="font-mono bg-muted/50 pr-9" />
                  <FileText className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                </div>
                <p className="text-[11px] text-muted-foreground">Nomor voucher otomatis — terbit saat transaksi disimpan.</p>
              </div>
            )}

            <Separator />

            {/* Rincian Pembayaran (create mode only) */}
            {!isEdit && (
              <>
                <RincianSection label="Rincian Pembayaran" rows={rincianRows} onAddRow={addRincianRow} onRemoveRow={removeRincianRow} onUpdateNilai={updateNilai} onUpdateKeterangan={updateKeterangan} error={errors.rincian} coaOptions={coaOptions} coaLoading={dropdownLoading} />
                <Separator />
              </>
            )}

            {/* Info Lainnya */}
            <div className="space-y-4">
              <Label className="text-sm font-medium">Info Lainnya</Label>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {/* === Update #16 — "Cek Kosong" (paritas Accurate): dicentang
                    → No. Cek dinonaktifkan & dikosongkan === */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Cek Kosong</Label>
                  <label className="flex h-9 items-center gap-2 text-sm text-muted-foreground">
                    <Checkbox
                      checked={cekKosong}
                      onCheckedChange={(v) => {
                        const on = v === true;
                        setCekKosong(on);
                        if (on) setNoCek('');
                      }}
                    />
                    Pembayaran via cek kosong (no. cek diisi belakangan)
                  </label>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">No Cek</Label>
                  <Input value={noCek} onChange={(e) => setNoCek(e.target.value)} placeholder={cekKosong ? '— cek kosong —' : 'Nomor cek (opsional)'} disabled={cekKosong} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Mata Uang</Label>
                  <Input value={mataUang} onChange={(e) => setMataUang(e.target.value.toUpperCase())} placeholder="IDR" maxLength={8} />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Nilai Tukar</Label>
                  <Input type="text" inputMode="decimal" value={nilaiTukar} onChange={(e) => setNilaiTukar(e.target.value.replace(',', '.'))} placeholder="1" className="text-right font-mono" />
                  <p className="text-[11px] text-muted-foreground">Contoh: 1 (IDR); untuk valas isi kurs berlaku.</p>
                </div>
              </div>
              {/* Update #16 — Tgl Cek & Jumlah Cek keluar dari form (ala Accurate;
                  data kolom DB & print "Bayar Pemasok" tetap tersedia) */}
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Penerima</Label>
                <Textarea value={penerima} onChange={(e) => setPenerima(e.target.value)} placeholder="Nama penerima pembayaran" rows={2} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Catatan</Label>
                <Textarea value={catatan} onChange={(e) => setCatatan(e.target.value)} placeholder="Catatan tambahan terkait transaksi" rows={2} />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 mt-6">
            {isCreate && (
              <div className="mr-auto">
                <DraftIndicator hasDraft={draft.hasDraft} ageLabel={draft.draftAgeLabel} onDiscard={handleDiscardDraft} formLabel="Pembayaran" />
              </div>
            )}
            <Button variant="outline" onClick={handleClose} disabled={submitting}>
              Batal
            </Button>
            <Button onClick={handleSubmit} disabled={submitting}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {submitting ? 'Menyimpan...' : isEdit ? 'Simpan Perubahan' : 'Simpan'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </FormTabShell>
  );
}
