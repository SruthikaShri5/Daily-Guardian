/**
 * Parse GUARDIAN_ACTION JSON from model output + light transcript heuristics.
 */

/**
 * @param {string} response
 * @returns {string}
 */
export function stripActionLine(response) {
  const idx = response.lastIndexOf('GUARDIAN_ACTION:')
  if (idx === -1) return response.trim()
  return response.slice(0, idx).trim()
}

/**
 * @param {string} response
 * @returns {{ type: 'none'|'shopping'|'reminder', items?: string[], text?: string, when?: string } | null}
 */
export function parseGuardianAction(response) {
  const lines = response.trim().split('\n')
  let jsonStr = ''
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim()
    if (line.startsWith('GUARDIAN_ACTION:')) {
      jsonStr = line.slice('GUARDIAN_ACTION:'.length).trim()
      break
    }
  }
  if (!jsonStr) return null
  try {
    const j = JSON.parse(jsonStr)
    if (!j || typeof j !== 'object') return null
    const type = j.type
    if (type === 'none') return { type: 'none' }
    if (type === 'shopping' && Array.isArray(j.items)) {
      return { type: 'shopping', items: j.items.map((x) => String(x).trim()).filter(Boolean) }
    }
    if (type === 'reminder' && j.text && j.when) {
      return { type: 'reminder', text: String(j.text), when: String(j.when) }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Fallback: "add milk and eggs to shopping list"
 * @param {string} transcript
 */
export function heuristicFromTranscript(transcript) {
  const t = transcript.trim()
  const lower = t.toLowerCase()

  const shop = lower.match(/(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:my\s+)?(?:the\s+)?shopping\s+list/)
  if (shop) {
    const raw = shop[1]
    const items = raw.split(/\s*(?:,|and)\s*/i).map((s) => s.trim()).filter(Boolean)
    if (items.length) return { type: 'shopping', items }
  }

  const rem = lower.match(
    /remind\s+me\s+(?:to\s+)?(.+?)\s+(?:at|@)\s*(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?|\d{1,2}:\d{2})/
  )
  if (rem) {
    const text = rem[1].replace(/\s+$/,'').trim()
    const whenStr = rem[2]
    const parsed = parseLooseTime(whenStr)
    if (parsed && text) return { type: 'reminder', text, when: parsed.toISOString() }
  }

  return null
}

/**
 * @param {string} s
 * @returns {Date | null}
 */
function parseLooseTime(s) {
  const x = s.trim().toLowerCase()
  const now = new Date()
  let h = 0
  let min = 0
  const hm = x.match(/(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)?/)
  if (hm) {
    h = parseInt(hm[1], 10)
    min = parseInt(hm[2], 10)
    const ap = hm[3]
    if (ap?.startsWith('p') && h < 12) h += 12
    if (ap?.startsWith('a') && h === 12) h = 0
  } else {
    const honly = x.match(/(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)/)
    if (!honly) return null
    h = parseInt(honly[1], 10)
    if (honly[2].startsWith('p') && h < 12) h += 12
    if (honly[2].startsWith('a') && h === 12) h = 0
  }
  const d = new Date(now)
  d.setHours(h, min, 0, 0)
  if (d <= now) d.setDate(d.getDate() + 1)
  return d
}
