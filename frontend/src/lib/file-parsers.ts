import Papa from "papaparse"
import * as XLSX from "xlsx"
import * as pdfjsLib from "pdfjs-dist"
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

export type RawRow = Record<string, unknown>

export interface ParsedFileResult {
  fileName: string
  format: "jsonl" | "json" | "csv" | "xlsx" | "pdf"
  rows: RawRow[]
  columns: string[]
  warnings: string[]
  sheetNames?: string[]
  activeSheet?: string
}

function collectColumns(rows: RawRow[]): string[] {
  const seen = new Set<string>()
  for (const row of rows.slice(0, 60)) {
    Object.keys(row).forEach((k) => {
      if (k && k.trim()) seen.add(k)
    })
  }
  return Array.from(seen)
}

function normalizeJsonRows(parsed: unknown): RawRow[] {
  if (Array.isArray(parsed)) {
    return parsed.filter((x): x is RawRow => Boolean(x) && typeof x === "object")
  }
  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>
    for (const key of [
      "data",
      "rows",
      "events",
      "conversations",
      "records",
      "items",
      "shipments",
      "ndrs",
    ]) {
      if (Array.isArray(obj[key])) {
        return (obj[key] as unknown[]).filter(
          (x): x is RawRow => Boolean(x) && typeof x === "object"
        )
      }
    }
    return [obj]
  }
  return []
}

async function parsePdfTextLines(file: File): Promise<{
  lines: string[]
  warnings: string[]
}> {
  const buf = await file.arrayBuffer()
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise
  const lines: string[] = []
  const warnings: string[] = []

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p)
    const content = await page.getTextContent()
    const byY = new Map<number, { x: number; str: string }[]>()

    for (const item of content.items) {
      if (!("str" in item)) continue
      const str = item.str.trim()
      if (!str) continue
      const tx = item.transform
      const x = Math.round(tx[4])
      const y = Math.round(tx[5] / 3) * 3
      const bucket = byY.get(y) || []
      bucket.push({ x, str })
      byY.set(y, bucket)
    }

    const sortedYs = Array.from(byY.keys()).sort((a, b) => b - a)
    for (const y of sortedYs) {
      const cells = byY.get(y)!.sort((a, b) => a.x - b.x)
      lines.push(cells.map((c) => c.str).join(" | "))
    }
  }

  if (lines.length === 0) {
    warnings.push(
      "No selectable text found in PDF (it may be a scanned image PDF — OCR requires backend processing)."
    )
  }
  return { lines, warnings }
}

function pdfLinesToRows(lines: string[]): RawRow[] {
  const cleaned = lines
    .map((l) => l.trim())
    .filter((l) => l.length > 1)

  if (cleaned.length === 0) return []

  // Try pipe-separated table if header has multiple columns
  const pipeLines = cleaned.filter((l) => l.includes("|"))
  if (pipeLines.length >= 2) {
    const header = pipeLines[0]
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean)
    if (header.length >= 2) {
      const rows: RawRow[] = []
      for (let i = 1; i < pipeLines.length; i++) {
        const vals = pipeLines[i].split("|").map((s) => s.trim())
        if (vals.length < 2) continue
        const row: RawRow = {}
        header.forEach((h, idx) => {
          row[h] = vals[idx] ?? ""
        })
        rows.push(row)
      }
      if (rows.length > 0) return rows
    }
  }

  // Try parsing AWB-like lines directly for unstructured NDR PDFs
  const awbLines = cleaned.filter((l) => /\b(DLV|AWB|SHP|ORD)[A-Z0-9-]{4,}/i.test(l))
  if (awbLines.length >= 1) {
    return awbLines.map((line, idx) => {
      const awb = line.match(/\b(DLV|AWB|SHP|ORD)[A-Z0-9-]{4,}/i)?.[0] ?? `PDF-${idx + 1}`
      const pin = line.match(/\b\d{6}\b/)?.[0] ?? ""
      const amount = line.match(/₹\s*([\d,]+)/)?.[1]?.replace(/,/g, "") ?? ""
      return {
        awb,
        pincode: pin,
        cod_amount: amount,
        remark: line,
      }
    })
  }

  return cleaned.map((line, idx) => ({
    row_no: idx + 1,
    remark: line,
  }))
}

export async function parseUploadedFile(
  file: File,
  preferredSheet?: string
): Promise<ParsedFileResult> {
  const lower = file.name.toLowerCase()
  const warnings: string[] = []

  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) {
    const text = await file.text()
    const rows: RawRow[] = []
    let skipped = 0
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const obj = JSON.parse(trimmed)
        if (obj && typeof obj === "object") rows.push(obj as RawRow)
        else skipped++
      } catch {
        skipped++
      }
    }
    if (skipped > 0) warnings.push(`Skipped ${skipped} malformed JSONL line(s).`)
    return {
      fileName: file.name,
      format: "jsonl",
      rows,
      columns: collectColumns(rows),
      warnings,
    }
  }

  if (lower.endsWith(".json")) {
    const text = await file.text()
    const parsed = JSON.parse(text) as unknown
    const rows = normalizeJsonRows(parsed)
    if (rows.length === 0) warnings.push("JSON file contained 0 object records.")
    return {
      fileName: file.name,
      format: "json",
      rows,
      columns: collectColumns(rows),
      warnings,
    }
  }

  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
    const text = await file.text()
    const parsed = Papa.parse<RawRow>(text, {
      header: true,
      skipEmptyLines: "greedy",
      dynamicTyping: false,
      transformHeader: (h) => h.trim(),
    })
    if (parsed.errors.length > 0) {
      warnings.push(`${parsed.errors.length} CSV parse warning(s) detected.`)
    }
    const rows = parsed.data.filter(
      (r) => Object.values(r).some((v) => String(v ?? "").trim() !== "")
    )
    return {
      fileName: file.name,
      format: "csv",
      rows,
      columns: collectColumns(rows),
      warnings,
    }
  }

  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    const buf = await file.arrayBuffer()
    const wb = XLSX.read(buf, { type: "array" })
    const sheetNames = wb.SheetNames
    const activeSheet =
      preferredSheet && sheetNames.includes(preferredSheet)
        ? preferredSheet
        : sheetNames[0]
    const ws = wb.Sheets[activeSheet]
    const rows = XLSX.utils.sheet_to_json<RawRow>(ws, { defval: "" })
    return {
      fileName: file.name,
      format: "xlsx",
      rows,
      columns: collectColumns(rows),
      warnings,
      sheetNames,
      activeSheet,
    }
  }

  if (lower.endsWith(".pdf")) {
    const { lines, warnings: pdfWarnings } = await parsePdfTextLines(file)
    const rows = pdfLinesToRows(lines)
    warnings.push(...pdfWarnings)
    if (rows.length > 0 && pdfWarnings.length === 0) {
      warnings.push("PDF rows extracted from selectable text — verify column mapping below.")
    }
    return {
      fileName: file.name,
      format: "pdf",
      rows,
      columns: collectColumns(rows),
      warnings,
    }
  }

  throw new Error(
    `Unsupported file format "${file.name}". Please upload .jsonl, .json, .csv, .tsv, .xlsx, .xls, or .pdf.`
  )
}
