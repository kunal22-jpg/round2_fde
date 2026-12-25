import { create } from "zustand"
import {
  activateUploadedDataset,
  getFreightCostInr,
  getKpis,
  hydrateDatasetFromDb,
  removeUploadedDataset,
  setFreightCostInr,
  switchDataSource,
} from "./api"
import type { UploadedDatasetBundle } from "./dataset-db"
import type { KpiSummary, ShipmentFilters, ShipmentRecord } from "./types"

interface OpsState {
  kpis: KpiSummary | null
  filters: ShipmentFilters
  voiceTarget: ShipmentRecord | null
  uploadModalOpen: boolean
  dataSource: "demo" | "uploaded"
  datasetVersion: number
  uploadedMeta: {
    ndrFile?: string
    conversationsFile?: string
    totalNdrs: number
    joinedByAwb: number
    uploadedAt: string
    isEvalUnlabeled: boolean
  } | null
  freightCostInr: number
  hydrated: boolean
  tourActive: boolean
  tourStep: number
  tourRestoreUploaded: boolean
  tourQueueView: "board" | "inbox" | null

  hydrate: () => Promise<void>
  refreshKpis: () => Promise<void>
  setFilters: (patch: Partial<ShipmentFilters>) => void
  resetFilters: () => void
  openVoiceRescue: (shipment: ShipmentRecord) => void
  closeVoiceRescue: () => void
  openUploadModal: () => void
  closeUploadModal: () => void
  applyUploadedBundle: (bundle: UploadedDatasetBundle) => Promise<void>
  setDataSource: (source: "demo" | "uploaded") => Promise<void>
  clearUploaded: () => Promise<void>
  updateFreightCost: (cost: number) => Promise<void>
  startTour: () => Promise<void>
  stopTour: () => Promise<void>
  setTourStep: (step: number) => void
  setTourQueueView: (view: "board" | "inbox" | null) => void
  bumpVersion: () => void
}

const DEFAULT_FILTERS: ShipmentFilters = {
  status: "ALL",
  brand: "ALL",
  reason: "ALL",
  language: "ALL",
  fake_attempt: false,
  q: "",
}

const metaOf = (b: UploadedDatasetBundle | null) =>
  b
    ? {
        ndrFile: b.sourceFiles.ndrFile,
        conversationsFile: b.sourceFiles.conversationsFile,
        totalNdrs: b.totalNdrs,
        joinedByAwb: b.counts.joinedByAwb,
        uploadedAt: b.uploadedAt,
        isEvalUnlabeled: b.isEvalUnlabeled,
      }
    : null

export const useOpsStore = create<OpsState>((set, get) => ({
  kpis: null,
  filters: DEFAULT_FILTERS,
  voiceTarget: null,
  uploadModalOpen: false,
  dataSource: "demo",
  datasetVersion: 0,
  uploadedMeta: null,
  freightCostInr: getFreightCostInr(),
  hydrated: false,
  tourActive: false,
  tourStep: 0,
  tourRestoreUploaded: false,
  tourQueueView: null,

  hydrate: async () => {
    if (get().hydrated) return
    const { source, bundle } = await hydrateDatasetFromDb()
    set({
      dataSource: source,
      uploadedMeta: metaOf(bundle),
      hydrated: true,
      datasetVersion: get().datasetVersion + 1,
    })
    await get().refreshKpis()
  },

  refreshKpis: async () => {
    const kpis = await getKpis()
    set({ kpis })
  },

  setFilters: (patch) =>
    set((state) => ({ filters: { ...state.filters, ...patch } })),
  resetFilters: () => set({ filters: DEFAULT_FILTERS }),
  openVoiceRescue: (shipment) => set({ voiceTarget: shipment }),
  closeVoiceRescue: () => set({ voiceTarget: null }),
  openUploadModal: () => set({ uploadModalOpen: true }),
  closeUploadModal: () => set({ uploadModalOpen: false }),

  applyUploadedBundle: async (bundle) => {
    await activateUploadedDataset(bundle)
    set((state) => ({
      dataSource: "uploaded",
      uploadedMeta: metaOf(bundle),
      uploadModalOpen: false,
      datasetVersion: state.datasetVersion + 1,
    }))
    await get().refreshKpis()
  },

  setDataSource: async (source) => {
    switchDataSource(source)
    set((state) => ({
      dataSource: source,
      datasetVersion: state.datasetVersion + 1,
    }))
    await get().refreshKpis()
  },

  clearUploaded: async () => {
    await removeUploadedDataset()
    set((state) => ({
      dataSource: "demo",
      uploadedMeta: null,
      datasetVersion: state.datasetVersion + 1,
    }))
    await get().refreshKpis()
  },

  updateFreightCost: async (cost) => {
    setFreightCostInr(cost)
    set((state) => ({
      freightCostInr: Math.max(1, Math.round(cost)),
      datasetVersion: state.datasetVersion + 1,
    }))
    await get().refreshKpis()
  },

  startTour: async () => {
    const wasUploaded = get().dataSource === "uploaded"
    if (wasUploaded) {
      switchDataSource("demo")
      set((state) => ({
        dataSource: "demo",
        datasetVersion: state.datasetVersion + 1,
      }))
      await get().refreshKpis()
    }
    set({
      tourActive: true,
      tourStep: 0,
      tourRestoreUploaded: wasUploaded,
      uploadModalOpen: false,
      voiceTarget: null,
    })
  },

  stopTour: async () => {
    const shouldRestore = get().tourRestoreUploaded && Boolean(get().uploadedMeta)
    set({
      tourActive: false,
      tourStep: 0,
      tourRestoreUploaded: false,
      tourQueueView: null,
    })
    if (shouldRestore) {
      switchDataSource("uploaded")
      set((state) => ({
        dataSource: "uploaded",
        datasetVersion: state.datasetVersion + 1,
      }))
      await get().refreshKpis()
    }
  },

  setTourStep: (step) => set({ tourStep: Math.max(0, step) }),
  setTourQueueView: (view) => set({ tourQueueView: view }),
  bumpVersion: () =>
    set((state) => ({ datasetVersion: state.datasetVersion + 1 })),
}))
