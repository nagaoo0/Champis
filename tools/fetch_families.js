// fetches the family and genus of each species from iNaturalist into src/data/families.json
// usage: npm run families
import { readFileSync, writeFileSync } from 'node:fs'

const HEADERS = { 'User-Agent': 'champi-build/0.1 (https://github.com/nagaoo0/Champis)' }
const API = 'https://api.inaturalist.org/v1/taxa'
const RANKS = ['phylum', 'class', 'order', 'family']

const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const read = (file) => JSON.parse(readFileSync(new URL(`../src/data/${file}`, import.meta.url), 'utf8'))

async function getJson(url) {
  for (let i = 1; i <= 4; i++) {
    const res = await fetch(url, { headers: HEADERS })
    if (res.ok) {
      await pause(1000)
      return res.json()
    }
    await pause(2000 * i)
  }
  throw new Error('request failed: ' + url)
}

const species = read('species.json')
const external = read('external.json')

// species id -> iNaturalist taxon id, from the external links
const taxonIds = {}
for (const id of Object.keys(species)) {
  const match = external[id]?.inaturalist?.match(/\/(\d+)$/)
  if (match) taxonIds[id] = Number(match[1])
}

// ids ending in -spp look up the genus
const lookupName = (sp) => sp.current ?? sp.latin.replace(/ spp\.$/, '')

// search by name: the exact name, or a synonym when inaturalist says that name matched
async function findByName(id) {
  const name = lookupName(species[id]).toLowerCase()
  const { results } = await getJson(`${API}?q=${encodeURIComponent(name)}&rank=species,genus&per_page=5`)
  const found = results.find((t) => t.name.toLowerCase() === name) ?? results.find((t) => t.matched_term?.toLowerCase() === name)
  return found?.id
}

// taxon id -> taxon with its ancestors, 30 per call
const taxa = new Map()
async function loadTaxa(ids) {
  ids = [...new Set(ids)].filter((t) => !taxa.has(t))
  for (let i = 0; i < ids.length; i += 30) {
    console.log(`taxa ${i}/${ids.length}`)
    const { results } = await getJson(`${API}/${ids.slice(i, i + 30).join(',')}`)
    for (const t of results) taxa.set(t.id, t)
  }
}

const byRankOf = (taxonId) => {
  const taxon = taxa.get(taxonId)
  return taxon ? Object.fromEntries([...(taxon.ancestors ?? []), taxon].map((t) => [t.rank, t])) : {}
}

await loadTaxa(Object.values(taxonIds))

// no id, or a taxon without family (often an old name): try the name search
for (const id of Object.keys(species).filter((id) => !byRankOf(taxonIds[id]).family)) {
  const found = await findByName(id)
  if (found) taxonIds[id] = found
}
await loadTaxa(Object.values(taxonIds))

const skipped = []
const families = {}
for (const id of Object.keys(species).sort()) {
  const byRank = byRankOf(taxonIds[id])
  if (!byRank.family) {
    skipped.push(id)
    continue
  }
  families[id] = {
    path: RANKS.map((r) => byRank[r]?.name).filter(Boolean).join(' / '),
    family: [byRank.family.id, byRank.family.name],
  }
  if (byRank.genus) families[id].genus = [byRank.genus.id, byRank.genus.name]
}

const lines = Object.entries(families).map(([id, f]) => ` ${JSON.stringify(id)}: ${JSON.stringify(f)}`)
writeFileSync(new URL('../src/data/families.json', import.meta.url), `{\n${lines.join(',\n')}\n}\n`)
console.log(`${Object.keys(families).length}/${Object.keys(species).length} species with a family`)
if (skipped.length) console.log('without family:', skipped.join(', '))
