import { atlasMonthRange, knownLanguage, knownRegionFocus, resolveRegionFilter, normalizeLanguages, normalizeRegions } from './presentation'
import { monthIndex } from './month'
import type { AtlasData, AtlasRepo, Point3D, ViewMode, ViewState } from './types'

export { monthIndex, monthValue } from './month'

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function requireString(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${path} must be a non-empty string`)
}

function requireFinite(value: unknown, path: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${path} must be a finite number`)
}

function requireStringArray(value: unknown, path: string): asserts value is string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`${path} must be an array of strings`)
  }
}

function normalizeHttpUrl(value: unknown, path: string, nullable = false): string | null {
  if (nullable && (value === null || value === '')) return null
  requireString(value, path)
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    try {
      parsed = new URL(`https://${value}`)
    } catch {
      if (nullable) return null
      throw new Error(`${path} must be a valid URL`)
    }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    if (nullable) return null
    throw new Error(`${path} must use HTTP or HTTPS`)
  }
  return parsed.toString()
}

export function validMonth(value: string): boolean {
  return MONTH.test(value)
}

export function validAtlasMonth(value: string, data: AtlasData): boolean {
  if (!validMonth(value)) return false
  return monthIndex(value) <= atlasMonthRange(data).maxMonth
}

export function normalizeAtlasSince(value: string, data: AtlasData): string | null {
  return monthIndex(value) <= atlasMonthRange(data).minMonth ? null : value
}

export function validateAtlas(value: unknown): AtlasData {
  if (!isRecord(value)) throw new Error('Atlas data is not an object')
  const data = value as unknown as AtlasData
  if (data.schema_version !== 2 && data.schema_version !== 3) throw new Error('Unsupported atlas schema')
  requireString(data.generated_at, 'generated_at')
  requireString(data.owner, 'owner')
  if (data.embedding_model !== undefined) requireString(data.embedding_model, 'embedding_model')
  const territories = data.schema_version === 3
  if (territories ? data.layout !== 'territories' : data.layout !== 'umap' && data.layout !== 'force') {
    throw new Error('layout is invalid')
  }
  if (data.layout_alt !== 'umap' && data.layout_alt !== 'force') throw new Error('layout_alt is invalid')
  if (!isRecord(data.bounds) || !Array.isArray(data.bounds.x) || !Array.isArray(data.bounds.y)) {
    throw new Error('bounds are malformed')
  }
  if (data.bounds.x.length !== 2 || data.bounds.y.length !== 2) throw new Error('bounds must have two endpoints per axis')
  data.bounds.x.forEach((item, index) => requireFinite(item, `bounds.x[${index}]`))
  data.bounds.y.forEach((item, index) => requireFinite(item, `bounds.y[${index}]`))
  if (data.bounds.x[0] >= data.bounds.x[1] || data.bounds.y[0] >= data.bounds.y[1]) {
    throw new Error('bounds must have a positive span on each axis')
  }
  if (!isRecord(data.stats)) throw new Error('stats are missing')
  for (const key of ['repo_count', 'cluster_count', 'noise_count', 'low_confidence_count'] as const) {
    requireFinite(data.stats[key], `stats.${key}`)
  }
  if (!Array.isArray(data.repos) || !Array.isArray(data.clusters) || !Array.isArray(data.languages)) {
    throw new Error('Atlas collections are missing')
  }
  if (!data.repos.length) throw new Error('Atlas contains no repositories')
  const languageNames = new Set<string>()
  data.languages.forEach((language, index) => {
    requireString(language.name, `languages[${index}].name`)
    requireString(language.color, `languages[${index}].color`)
    requireFinite(language.count, `languages[${index}].count`)
    if (languageNames.has(language.name)) throw new Error(`Duplicate language ${language.name}`)
    languageNames.add(language.name)
  })
  const clusterIds = new Set<number>()
  const clusterLabels = new Set<string>()
  const clusterKeys = new Set<string>()
  data.clusters.forEach((cluster, index) => {
    requireFinite(cluster.id, `clusters[${index}].id`)
    if (!territories) cluster.key = `region-${cluster.id}`
    if (typeof cluster.key !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cluster.key)
      || cluster.key === 'unclustered' || clusterKeys.has(cluster.key)) {
      throw new Error(`clusters[${index}].key must be a unique region identifier`)
    }
    clusterKeys.add(cluster.key)
    requireString(cluster.label, `clusters[${index}].label`)
    if (cluster.label.toLocaleLowerCase() === 'unclustered') {
      throw new Error('Cluster label Unclustered is reserved')
    }
    if (typeof cluster.gloss !== 'string' || (territories && !cluster.gloss.trim())) {
      throw new Error(`clusters[${index}].gloss must be a description`)
    }
    requireFinite(cluster.member_count, `clusters[${index}].member_count`)
    if (clusterIds.has(cluster.id)) throw new Error(`Duplicate cluster ${cluster.id}`)
    if (clusterLabels.has(cluster.label.toLocaleLowerCase())) throw new Error(`Duplicate cluster label ${cluster.label}`)
    clusterIds.add(cluster.id)
    clusterLabels.add(cluster.label.toLocaleLowerCase())
    for (const [name, anchor] of [['label_anchor', cluster.label_anchor], ['label_anchor_alt', cluster.label_anchor_alt]] as const) {
      if (!territories && name === 'label_anchor_alt' && anchor === undefined) continue
      if (!isRecord(anchor)) throw new Error(`clusters[${index}].${name} is malformed`)
      requireFinite(anchor.x, `clusters[${index}].${name}.x`)
      requireFinite(anchor.y, `clusters[${index}].${name}.y`)
    }
    const requireClosedRings = (rings: unknown[], name: string) => {
      for (const ring of rings) {
        if (!Array.isArray(ring) || ring.length < 4 || ring.some(point => !Array.isArray(point)
          || point.length !== 2 || !point.every(Number.isFinite))
          || ring[0][0] !== ring.at(-1)![0] || ring[0][1] !== ring.at(-1)![1]) {
          throw new Error(`clusters[${index}].${name} must contain a closed polygon`)
        }
      }
    }
    if (cluster.semantic_outer !== undefined) {
      if (!Array.isArray(cluster.semantic_outer)) throw new Error(`clusters[${index}].semantic_outer is malformed`)
      requireClosedRings(cluster.semantic_outer, 'semantic_outer')
    }
    for (const [name, contours] of [['contours', cluster.contours], ['contours_alt', cluster.contours_alt]] as const) {
      if (name === 'contours_alt' && contours === undefined) continue
      if (!isRecord(contours) || !Array.isArray(contours.outer) || !Array.isArray(contours.inner)) {
        throw new Error(`clusters[${index}].${name} is malformed`)
      }
      if (territories && name === 'contours' && (contours.inner.length || contours.outer.length !== 1)) {
        throw new Error(`clusters[${index}].${name} has invalid territory geometry`)
      }
      if (territories) requireClosedRings([...contours.outer, ...contours.inner], name)
    }
  })
  if (data.region_aliases !== undefined && (!isRecord(data.region_aliases)
    || Object.values(data.region_aliases).some(key => !clusterKeys.has(key)))) {
    throw new Error('region_aliases must point to existing region keys')
  }
  if (data.fallback_label_ids !== undefined) {
    if (!Array.isArray(data.fallback_label_ids)) throw new Error('fallback_label_ids must be an array')
    const seen = new Set<number>()
    for (const id of data.fallback_label_ids) {
      if (!Number.isInteger(id) || !clusterIds.has(id) || seen.has(id)) {
        throw new Error('fallback_label_ids must contain unique existing integer cluster IDs')
      }
      seen.add(id)
    }
  }
  const repoNames = new Set<string>()
  const categoryCounts = new Map<string, number>()
  data.repos.forEach((repo, index) => {
    const path = `repos[${index}]`
    for (const key of ['full_name', 'name', 'url', 'one_liner', 'what_it_does', 'domain', 'platform', 'artifact_type', 'maturity', 'primary_language', 'primary_language_category'] as const) {
      requireString(repo[key], `${path}.${key}`)
    }
    if (!languageNames.has(repo.primary_language_category)) {
      throw new Error(`${path}.primary_language_category is absent from the language legend`)
    }
    categoryCounts.set(repo.primary_language_category, (categoryCounts.get(repo.primary_language_category) ?? 0) + 1)
    repo.url = normalizeHttpUrl(repo.url, `${path}.url`)!
    repo.homepage = normalizeHttpUrl(repo.homepage, `${path}.homepage`, true)
    for (const key of ['x', 'y', 'x_alt', 'y_alt', 'stars', 'size_r'] as const) {
      requireFinite(repo[key], `${path}.${key}`)
    }
    if ([repo.x, repo.x_alt].some(value => value < data.bounds.x[0] || value > data.bounds.x[1])
      || [repo.y, repo.y_alt].some(value => value < data.bounds.y[0] || value > data.bounds.y[1])) {
      throw new Error(`${path} coordinates are outside atlas bounds`)
    }
    if (repo.file_count !== null) requireFinite(repo.file_count, `${path}.file_count`)
    if (repo.cluster_id !== null && !clusterIds.has(repo.cluster_id)) throw new Error(`${path}.cluster_id is unknown`)
    if (!DAY.test(repo.created_at) || !DAY.test(repo.pushed_at)) throw new Error(`${path} has an invalid date`)
    requireStringArray(repo.techniques, `${path}.techniques`)
    requireStringArray(repo.topics, `${path}.topics`)
    if (!Array.isArray(repo.languages) || !Array.isArray(repo.neighbors)) throw new Error(`${path} collections are malformed`)
    repo.languages.forEach((language, languageIndex) => {
      requireString(language.name, `${path}.languages[${languageIndex}].name`)
      requireFinite(language.pct, `${path}.languages[${languageIndex}].pct`)
      requireString(language.color, `${path}.languages[${languageIndex}].color`)
    })
    if (typeof repo.archived !== 'boolean' || typeof repo.is_fork !== 'boolean' || typeof repo.low_confidence !== 'boolean' || (repo.tree_truncated !== undefined && typeof repo.tree_truncated !== 'boolean')) {
      throw new Error(`${path} flags are malformed`)
    }
    if (repoNames.has(repo.full_name)) throw new Error(`Duplicate repository ${repo.full_name}`)
    if (repo.parent_full_name !== null && typeof repo.parent_full_name !== 'string') throw new Error(`${path}.parent_full_name is malformed`)
    repoNames.add(repo.full_name)
  })
  data.repos.forEach((repo, index) => repo.neighbors.forEach((neighbor, neighborIndex) => {
    requireString(neighbor.full_name, `repos[${index}].neighbors[${neighborIndex}].full_name`)
    requireFinite(neighbor.similarity, `repos[${index}].neighbors[${neighborIndex}].similarity`)
    if (!repoNames.has(neighbor.full_name)) throw new Error(`Repository neighbor ${neighbor.full_name} is unknown`)
  }))
  if (data.stats.repo_count !== data.repos.length || data.stats.cluster_count !== data.clusters.length) {
    throw new Error('Atlas stats do not match its collections')
  }
  const memberCounts = new Map<number, number>()
  let noiseCount = 0
  let lowConfidenceCount = 0
  for (const repo of data.repos) {
    if (repo.cluster_id === null) noiseCount += 1
    else memberCounts.set(repo.cluster_id, (memberCounts.get(repo.cluster_id) ?? 0) + 1)
    if (repo.low_confidence) lowConfidenceCount += 1
  }
  if (data.stats.noise_count !== noiseCount) throw new Error('stats.noise_count does not match repositories')
  if (data.stats.low_confidence_count !== lowConfidenceCount) {
    throw new Error('stats.low_confidence_count does not match repositories')
  }
  data.clusters.forEach((cluster, index) => {
    if (cluster.member_count !== (memberCounts.get(cluster.id) ?? 0)) {
      throw new Error(`clusters[${index}].member_count does not match repositories`)
    }
  })
  for (const language of data.languages) {
    if (language.count !== (categoryCounts.get(language.name) ?? 0)) {
      throw new Error(`Language category count is incorrect for ${language.name}`)
    }
  }
  return data
}

export class AtlasRequestError extends Error {}

export async function loadAtlas(): Promise<AtlasData> {
  let response: Response
  try {
    response = await fetch('/atlas.json')
  } catch (cause) {
    throw new AtlasRequestError('Atlas request failed because the network is unavailable.', { cause })
  }
  if (!response.ok) throw new AtlasRequestError(`Atlas request failed (${response.status})`)
  return validateAtlas(await response.json())
}

export type GalaxyRepo = AtlasRepo & { xyz: Point3D; xyz_alt: Point3D }

// Optional on legacy snapshots. A broken 3D projection must not disable Map or List.
export function hasGalaxyPositions(repos: AtlasRepo[]): repos is GalaxyRepo[] {
  const valid = (p: unknown) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)
  return repos.length > 0 && repos.every(repo => valid(repo.xyz) && valid(repo.xyz_alt))
}

const isViewMode = (value: string | null): value is ViewMode =>
  value === 'map' || value === 'galaxy' || value === 'list'
const MODE_KEY = 'martins-atlas:view'

export function rememberMode(mode: ViewMode) {
  try { localStorage.setItem(MODE_KEY, mode) } catch { /* Private browsing can block storage. */ }
}

export function readLocation(data: AtlasData) {
  const result = readViewState(window.location.search, data)
  // Old deep links always open Map. Only a plain homepage consults the preference.
  if (!window.location.search) {
    try {
      const mode = localStorage.getItem(MODE_KEY)
      if (isViewMode(mode) && mode !== 'map') result.view.mode = mode
    } catch { /* Use the default map. */ }
  }
  return result
}

export function readViewState(search: string, data: AtlasData): { view: ViewState; unknown: string[] } {
  const params = new URLSearchParams(search)
  const knownKeys = new Set(['repo', 'lang', 'region', 'since', 'layout', 'focus', 'view'])
  const unknown = [...params.keys()].filter((key) => !knownKeys.has(key))
  const scalarParameter = (key: 'repo' | 'since' | 'layout' | 'focus' | 'view', recognized: (value: string) => boolean) => {
    const [value = null, ...ignored] = params.getAll(key).filter(Boolean)
    if (value === null) return { value, recognized: false as const }
    const valueRecognized = recognized(value)
    if (!valueRecognized) unknown.push(`${key}=${value}`)
    for (const item of ignored) if (item !== value) unknown.push(`${key}=${item}`)
    return valueRecognized
      ? { value, recognized: true as const }
      : { value, recognized: false as const }
  }
  const repoParameter = scalarParameter('repo', value => data.repos.some((item) => item.full_name === value))
  const languages: string[] = []
  for (const parameter of params.getAll('lang')) {
    if (!parameter) continue
    if (knownLanguage(data, parameter)) {
      languages.push(parameter)
    } else if (!parameter.includes(',')) {
      unknown.push(`lang=${parameter}`)
    } else {
      for (const value of parameter.split(',').filter(Boolean)) {
        if (knownLanguage(data, value)) languages.push(value)
        else unknown.push(`lang=${value}`)
      }
    }
  }
  const regions: string[] = []
  for (const value of params.getAll('region').filter(Boolean)) {
    const region = resolveRegionFilter(data, value)
    if (region !== undefined) regions.push(region)
    else unknown.push(`region=${value}`)
  }
  const focus = scalarParameter('focus', value => knownRegionFocus(data, value))
  const sinceParameter = scalarParameter('since', value => validAtlasMonth(value, data))
  const layoutParameter = scalarParameter('layout', value => value === 'alt')
  const mode = scalarParameter('view', isViewMode).value
  const view = {
    ...(isViewMode(mode) ? { mode } : {}),
    repo: repoParameter.recognized ? repoParameter.value : null,
    ...(focus.recognized ? { focusedRegion: focus.value } : {}),
    languages: normalizeLanguages(languages),
    regions: normalizeRegions(regions),
    since: sinceParameter.recognized ? normalizeAtlasSince(sinceParameter.value, data) : null,
    layoutAlt: layoutParameter.recognized,
  }
  return { view, unknown: [...new Set(unknown)] }
}

export function writeViewState(state: ViewState): string {
  const params = new URLSearchParams()
  if (state.mode) params.set('view', state.mode)
  if (state.repo) params.set('repo', state.repo)
  if (state.focusedRegion) params.set('focus', state.focusedRegion)
  for (const language of normalizeLanguages(state.languages)) params.append('lang', language)
  for (const region of normalizeRegions(state.regions)) params.append('region', region)
  if (state.since) params.set('since', state.since)
  if (state.layoutAlt) params.set('layout', 'alt')
  const value = params.toString()
  return value ? `?${value}` : window.location.pathname
}

export function searchableText(repo: AtlasRepo): string[] {
  return [
    repo.one_liner, ...repo.techniques,
    repo.what_it_does, repo.domain, repo.platform, ...repo.topics,
  ].map((value) => value.toLocaleLowerCase())
}

function nameTokens(name: string): string[] {
  const separated = name.split(/[^A-Za-z0-9]+/).filter(Boolean)
  const divided = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/([0-9])([A-Za-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  return [...new Set([...separated, ...divided].map(token => token.toLocaleLowerCase()))]
}

type SearchEntry = {
  repo: AtlasRepo
  name: string
  fullName: string
  tokens: string[]
  primaryLanguage: string
  compositionLanguages: string[]
  exactMetadata: Set<string>
  fields: string[]
  weights: number[]
}

const searchIndices = new WeakMap<AtlasRepo[], SearchEntry[]>()

function searchIndex(repos: AtlasRepo[]): SearchEntry[] {
  const cached = searchIndices.get(repos)
  if (cached) return cached
  const index = repos.map(repo => ({
    repo,
    name: repo.name.toLocaleLowerCase(),
    fullName: repo.full_name.toLocaleLowerCase(),
    tokens: nameTokens(repo.name),
    primaryLanguage: repo.primary_language?.toLocaleLowerCase() ?? '',
    compositionLanguages: repo.languages?.map(language => language.name.toLocaleLowerCase()) ?? [],
    exactMetadata: new Set([...repo.techniques, ...repo.topics, repo.domain, repo.platform]
      .map(value => value.toLocaleLowerCase())),
    fields: searchableText(repo),
    weights: [7, ...repo.techniques.map(() => 5), 3, 4, 4, ...repo.topics.map(() => 4)],
  }))
  searchIndices.set(repos, index)
  return index
}

export function searchRepos(repos: AtlasRepo[], query: string): AtlasRepo[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return []
  const ranked = searchIndex(repos)
    .map((entry) => {
      const textScore = entry.fields.reduce((sum, value, index) => sum + (value.includes(needle) ? entry.weights[index] ?? 1 : 0), 0)
      const tier = entry.fullName === needle ? 8 : entry.name === needle ? 7
        : entry.name.startsWith(needle) ? 6
        : entry.tokens.some(token => token.startsWith(needle)) ? 5
        : entry.primaryLanguage === needle ? 4 : entry.compositionLanguages.includes(needle) ? 3
        : entry.exactMetadata.has(needle) ? 2
        : textScore ? 1 : 0
      return { repo: entry.repo, tier, textScore }
    })
    .filter((entry) => entry.tier > 0)
    .sort((a, b) => b.tier - a.tier || b.textScore - a.textScore
      || a.repo.name.localeCompare(b.repo.name))
  return ranked.slice(0, 8)
    .map((entry) => entry.repo)
}
