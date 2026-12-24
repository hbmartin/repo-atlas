export type Point = [number, number]
export type Point3D = [number, number, number]
export type ViewMode = 'map' | 'galaxy' | 'list'

export interface AtlasLanguage {
  name: string
  count: number
  color: string
}

export interface AtlasCluster {
  id: number
  key?: string
  label: string
  gloss: string
  member_count: number
  label_anchor: { x: number; y: number }
  contours: { outer: Point[][]; inner: Point[][] }
  label_anchor_alt?: { x: number; y: number }
  contours_alt?: { outer: Point[][]; inner: Point[][] }
  semantic_outer?: Point[][]
}

export interface Neighbor {
  full_name: string
  similarity: number
}

export interface AtlasRepo {
  full_name: string
  name: string
  url: string
  homepage: string | null
  x: number
  y: number
  x_alt: number
  y_alt: number
  xyz?: Point3D
  xyz_alt?: Point3D
  cluster_id: number | null
  one_liner: string
  what_it_does: string
  domain: string
  platform: string
  techniques: string[]
  artifact_type: string
  maturity: string
  primary_language: string
  primary_language_category: string
  languages: { name: string; pct: number; color: string }[]
  topics: string[]
  stars: number
  file_count: number | null
  size_r: number
  created_at: string
  pushed_at: string
  archived: boolean
  is_fork: boolean
  parent_full_name: string | null
  low_confidence: boolean
  tree_truncated?: boolean
  neighbors: Neighbor[]
}

export interface AtlasData {
  schema_version: 2 | 3
  region_aliases?: Record<string, string>
  generated_at: string
  owner: string
  embedding_model?: string
  fallback_label_ids?: number[]
  layout: 'umap' | 'force' | 'territories'
  layout_alt: 'umap' | 'force'
  bounds: { x: [number, number]; y: [number, number] }
  stats: {
    repo_count: number
    cluster_count: number
    noise_count: number
    low_confidence_count: number
  }
  languages: AtlasLanguage[]
  clusters: AtlasCluster[]
  repos: AtlasRepo[]
}

export interface ViewState {
  mode?: ViewMode
  repo: string | null
  focusedRegion?: string | null
  languages: string[]
  regions: string[]
  since: string | null
  layoutAlt: boolean
}

export interface WebModelContext {
  registerTool(tool: {
    name: string
    title?: string
    description: string
    inputSchema: object
    annotations?: { readOnlyHint?: boolean; untrustedContentHint?: boolean }
    execute(input: unknown): unknown | Promise<unknown>
  }, options?: { signal?: AbortSignal }): void | Promise<void>
}

declare global {
  interface Document { readonly modelContext?: WebModelContext }
}

export type MapNavigationRequest = { nonce: number; kind: 'repo' | 'region' | 'overview'; target: string; clickToken?: number }
export type SelectionOptions = { clickToken?: number }
