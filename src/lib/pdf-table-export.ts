'use client';

// === Update #101 — Export PDF untuk daftar & laporan (tabel HTML → PDF) ===
//
// Menjawab catatan user: "di modul buku besar tambah export ke pdf (excel
// sudah ada), di modul laporan juga — yang selama ini hanya export Excel
// ditambah export PDF juga."
//
// Pendekatan: reuse `generatePDF` pdf-utils (html2canvas-pro + jsPDF) yang
// sudah dipakai semua cetakan dokumen — hasil PDF WYSIWYG (mempertahankan
// format/bold/warna baris seperti di layar), A4, terpotong rapi per
// halaman, plus indikator "Halaman X dari Y" bawaan generatePDF.
//
// Karena tabel laporan hidup di dalam wadah `max-h-[70vh] overflow-y-auto`
// (hanya bagian terlihat yang dirender), tabel di-CLONE dulu ke wrapper
// off-screen penuh — clone juga dipakai untuk:
//   1. Melepas kelas `hidden md:table-cell` dsb. → SEMUA kolom tampil di
//      PDF walau jendela browser sempit (paritas dengan export Excel).
//   2. Menambah kepala judul + subjudul (periode/filter) + baris
//      "Dicetak <tanggal WIB>".
//   3. Mode gelap dipaksa terang selama capture (bg putih, teks gelap)
//      lalu dipulihkan — PDF laporan selalu versi terang.
//
// Orientasi otomatis: kolom ≥ 7 atau lebar tabel ≥ 1000px → A4 LANDSCAPE
// (pola #080 untuk daftar lebar); selain itu portrait. Bisa di-override
// lewat options.orientation.

import { generatePDF } from '@/lib/pdf-utils';

export interface TablePdfOptions {
  /** === Update #104 — nama usaha (Profil Perusahaan) — baris pertama kop PDF. ===
   * Bila diisi, tampil paling atas (20px bold) di atas judul laporan —
   * paritas kop PDF Pesanan Pembelian/ROP (#080) dan kop Excel report_sheet. */
  companyName?: string;
  /** Judul di kepala PDF. */
  title: string;
  /** Subjudul — mis. "Periode: 01/12/2025 — 31/12/2025" atau ringkasan filter. */
  subtitle?: string;
  /** Nama file unduhan (akhiran .pdf ditambahkan bila belum ada). */
  filename: string;
  /** Override orientasi; default otomatis (kolom ≥ 7 / lebar ≥ 1000px → landscape). */
  orientation?: 'portrait' | 'landscape';
}

/** Kelas penyembunyi kolom responsif (hidden md:table-cell, hidden lg:table-cell, ...) — dilepas di clone supaya kolom lengkap di PDF. */
const HIDDEN_RESPONSIVE = /(?:^|\s+)hidden:(?:sm|md|lg|xl|2xl):table-cell\b/g;

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
}

/** Jumlah kolom baris pertama tabel (menghormati colspan). */
function colCount(table: HTMLTableElement): number {
  const firstRow = table.querySelector('tr');
  if (!firstRow) return 0;
  let n = 0;
  firstRow.querySelectorAll('th, td').forEach((c) => {
    n += parseInt(c.getAttribute('colspan') || '1', 10) || 1;
  });
  return n;
}

/** Lebar render tabel (scrollWidth dulu — tabel di wadah scroll bisa lebih lebar dari layar). */
function tableWidth(t: HTMLTableElement): number {
  return t.scrollWidth || t.getBoundingClientRect().width || 0;
}

/** Baris kecil "Dicetak: <jam dinding WIB>" — konsisten normalisasi WIB #100. */
function dicetakWib(): string {
  const d = new Date();
  const tgl = d.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Jakarta' });
  const jam = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
  return `Dicetak ${tgl} pukul ${jam} WIB`;
}

/**
 * Export semua <table> di dalam `container` menjadi satu file PDF.
 * Return jumlah tabel yang diexport. Throw Error bila tidak ada tabel.
 */
export async function exportTablesToPdf(container: HTMLElement, opts: TablePdfOptions): Promise<number> {
  const tables = Array.from(container.querySelectorAll<HTMLTableElement>('table'));
  if (!tables.length) {
    throw new Error('Tidak ada tabel yang bisa diexport — tampilkan data terlebih dahulu.');
  }

  const maxCols = Math.max(...tables.map(colCount));
  const maxWidth = Math.max(...tables.map(tableWidth));
  const orientation: 'portrait' | 'landscape' = opts.orientation ?? (maxCols >= 7 || maxWidth >= 1000 ? 'landscape' : 'portrait');

  // Wrapper off-screen: lebar cukup untuk kolom terlebar (min 760px agar
  // tabel sempit pun tidak terlalu menyusut saat dipetakan ke A4).
  const wrapperId = `pdf-table-export-${Date.now()}`;
  const wrapper = document.createElement('div');
  wrapper.id = wrapperId;
  wrapper.style.cssText = ['position:fixed', 'left:-9999px', 'top:0', 'z-index:-1', 'background:#ffffff', 'color:#0f172a', 'padding:16px', `width:${Math.max(maxWidth, 760)}px`].join(';');

  const head = document.createElement('div');
  // === Update #104 — kop: nama usaha (bila diberikan) di atas judul laporan.
  // Dengan company → company 20px bold + judul 15px bold (paritas kop PDF
  // daftar Pesanan Pembelian #080); tanpa company → tampilan lama (judul 22px). ===
  const companyLine = opts.companyName ? `<div style="font-size:20px;font-weight:700;color:#0f172a;line-height:1.2;margin-bottom:2px;">${escapeHtml(opts.companyName)}</div>` : '';
  const titleSize = opts.companyName ? 15 : 22;
  const sub = opts.subtitle ? `<div style="font-size:13px;color:#475569;margin-bottom:4px;">${escapeHtml(opts.subtitle)}</div>` : '';
  head.innerHTML = companyLine + `<div style="font-size:${titleSize}px;font-weight:700;color:#0f172a;margin-bottom:2px;">${escapeHtml(opts.title)}</div>` + sub + `<div style="font-size:11px;color:#94a3b8;margin-bottom:12px;">${escapeHtml(dicetakWib())}</div>`;
  wrapper.appendChild(head);

  tables.forEach((t, i) => {
    const clone = t.cloneNode(true) as HTMLTableElement;
    // Kolom responsif tampil SEMUA di PDF (hidden md:table-cell dsb. dilepas;
    // kelas "hidden" polos TIDAK disentuh — memang disembunyikan permanen).
    clone.querySelectorAll<HTMLElement>('th, td').forEach((c) => {
      // Catatan: HIDDEN_RESPONSIVE ber-flag g — JANGAN dipakai dengan
      // .test() berulang (lastIndex melanjut) — langsung replace + bandingkan.
      const cleaned = c.className.replace(HIDDEN_RESPONSIVE, ' ').replace(/\s+/g, ' ').trim();
      if (cleaned !== c.className) c.className = cleaned;
    });
    clone.style.width = '100%';
    if (i > 0) clone.style.marginTop = '10px';
    wrapper.appendChild(clone);
  });

  document.body.appendChild(wrapper);

  // Mode gelap → paksa terang selama capture (PDF laporan selalu versi
  // terang: teks gelap di atas putih), dipulihkan di finally.
  const root = document.documentElement;
  const wasDark = root.classList.contains('dark');
  if (wasDark) root.classList.remove('dark');
  try {
    const filename = /\.(pdf)$/i.test(opts.filename) ? opts.filename : `${opts.filename}.pdf`;
    await generatePDF(wrapperId, filename, { orientation });
  } finally {
    if (wasDark) root.classList.add('dark');
    wrapper.remove();
  }
  return tables.length;
}

/**
 * Subjudul periode dari endpoint export spec (query dari/sampai/as_of)
 * → "Periode: 01/12/2025 — 31/12/2025" / "Per Tanggal: 31/12/2025".
 * Return undefined bila endpoint tidak memuat periode.
 */
export function periodeLabelFromEndpoint(endpoint: string): string | undefined {
  try {
    const q = new URLSearchParams(endpoint.split('?')[1] ?? '');
    const dari = q.get('dari');
    const sampai = q.get('sampai');
    const asOf = q.get('as_of');
    const dd = (iso: string) => iso.split('-').reverse().join('/');
    if (dari && sampai) return `Periode: ${dd(dari)} — ${dd(sampai)}`;
    if (asOf) return `Per Tanggal: ${dd(asOf)}`;
  } catch {
    /* endpoint tanpa query periode — biarkan undefined */
  }
  return undefined;
}
