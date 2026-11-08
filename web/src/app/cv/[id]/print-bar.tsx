"use client";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";

export function PrintBar({ fileName, jobId, label }: { fileName: string; jobId: string; label: string }) {
  function print() {
    const prev = document.title;
    document.title = fileName; // browsers use the title as the PDF file name
    window.print();
    setTimeout(() => { document.title = prev; }, 500);
  }
  return (
    <div className="cv-bar">
      <Link href={`/jobs/${jobId}?tab=cv`} className="cv-bar-link"><ArrowLeft size={16} /> Back to job</Link>
      <p className="cv-bar-label">{label}</p>
      <button onClick={print} className="cv-bar-btn"><Download size={16} /> Save as PDF</button>
    </div>
  );
}
