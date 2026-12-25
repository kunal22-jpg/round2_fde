import type {
  BrandConfig,
  EvalSummary,
  OverviewAnalytics,
  RadarHotspot,
  ShipmentRecord,
} from "./types"

export interface ResolutionMixItem {
  label: string
  count: number
  pct: number
  avgMins: string
  cost: string
}

export interface RtoCurvePoint {
  label: string
  fullLabel: string
  current: number
  previous: number
}

export interface UploadedDatasetBundle {
  id: string
  uploadedAt: string
  sourceFiles: {
    ndrFile?: string
    conversationsFile?: string
  }
  counts: {
    ndrRows: number
    conversationRows: number
    joinedByAwb: number
    warnings: number
  }
  warnings: string[]
  shipments: ShipmentRecord[]
  hotspots: RadarHotspot[]
  brands: BrandConfig[]
  evalSummary: EvalSummary
  analytics: OverviewAnalytics
  resolutionMix: ResolutionMixItem[]
  rtoCurve: RtoCurvePoint[]
  totalNdrs: number
  baselineRtoPct: number
  pilotRtoPct: number
  isEvalUnlabeled: boolean
  guardrailCounts: {
    promisesBlocked: number
    invalidPincodes: number
    stopLocks: number
    fakeFlags: number
  }
}

const DB_NAME = "dellivery-ndr-datasets"
const DB_VERSION = 4
const STORE_NAME = "datasets"
const ACTIVE_KEY = "active"
const FREIGHT_KEY = "dellivery-freight-cost-inr"
const BRAND_OVERRIDES_KEY = "dellivery-brand-overrides"

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      } else {
        // Clear stale v1 bundles created before customer_turns / nested JSON mapping fixes
        req.transaction?.objectStore(STORE_NAME).clear()
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function saveUploadedDataset(
  bundle: UploadedDatasetBundle
): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite")
    tx.objectStore(STORE_NAME).put(bundle, ACTIVE_KEY)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

export async function loadUploadedDataset(): Promise<UploadedDatasetBundle | null> {
  try {
    const db = await openDb()
    const result = await new Promise<UploadedDatasetBundle | null>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly")
        const req = tx.objectStore(STORE_NAME).get(ACTIVE_KEY)
        req.onsuccess = () =>
          resolve((req.result as UploadedDatasetBundle) ?? null)
        req.onerror = () => reject(req.error)
      }
    )
    db.close()
    return result
  } catch {
    return null
  }
}

export async function clearUploadedDataset(): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite")
      tx.objectStore(STORE_NAME).delete(ACTIVE_KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // ignore IndexedDB errors
  }
}

export function getSavedFreightCost(): number {
  try {
    const raw = localStorage.getItem(FREIGHT_KEY)
    const num = Number(raw)
    return Number.isFinite(num) && num >= 1 ? num : 175
  } catch {
    return 175
  }
}

export function saveFreightCost(cost: number): void {
  try {
    localStorage.setItem(FREIGHT_KEY, String(Math.max(1, Math.round(cost))))
  } catch {
    // ignore
  }
}

export type BrandOverrides = Record<
  string,
  Partial<
    Pick<BrandConfig, "tone" | "allow_prepaid_switch" | "supported_languages">
  >
>

export function getBrandOverrides(): BrandOverrides {
  try {
    const raw = localStorage.getItem(BRAND_OVERRIDES_KEY)
    return raw ? (JSON.parse(raw) as BrandOverrides) : {}
  } catch {
    return {}
  }
}

export function saveBrandOverride(
  brandName: string,
  patch: Partial<
    Pick<BrandConfig, "tone" | "allow_prepaid_switch" | "supported_languages">
  >
): void {
  try {
    const all = getBrandOverrides()
    all[brandName] = { ...(all[brandName] || {}), ...patch }
    localStorage.setItem(BRAND_OVERRIDES_KEY, JSON.stringify(all))
  } catch {
    // ignore
  }
}
