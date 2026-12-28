"use client";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";

export function PrintBar({ fileName, back, backLabel, label }: { fileName: string; back: string; backLabel: string; label: string }) {
  function print() {
    const prev = document.title;
    document.title = fileName.replace(/[^\w\s-]/g, "").trim(); // browsers use the title as the PDF file name
    window.print();
    setTimeout(() => { document.title = prev; }, 500);
  }
  return (
    <div className="cv-bar">
      <Link href={back} className="cv-bar-link"><ArrowLeft size={16} /> {backLabel}</Link>
      <p className="cv-bar-label">{label}</p>
      <button onClick={print} className="cv-bar-btn"><Download size={16} /> Save as PDF</button>
    </div>
  );
}
