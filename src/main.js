/**
 * Daily Guardian — navigation, voice, storage, reminders, read-aloud.
 */

import { ensureRunAnywhereReady } from './runanywhereInit.js'
import { getGuardianSystemPrompt } from './systemPrompt.js'
import { parseGuardianAction, heuristicFromTranscript, stripActionLine } from './actionParser.js'
import * as store from './storage.js'
import { VoiceSession } from './voiceSession.js'

/** @typedef {'boot'|'ready'|'listening'|'busy'} S */

const voice = new VoiceSession()
/** @type {S} */
let appState = 'boot'

const el = {
  modelStatus: document.getElementById('model-status'),
  connBadge: document.getElementById('conn-badge'),
  voiceProgress: document.getElementById('voice-progress'),
  voiceProgressFill: document.getElementById('voice-progress-fill'),
  voiceStatus: document.getElementById('voice-status'),
  btnMic: document.getElementById('btn-mic'),
  voiceHint: document.getElementById('voice-hint'),
  voiceUser: document.getElementById('voice-user'),
  voiceAi: document.getElementById('voice-ai'),
  btnHomeVoice: document.getElementById('btn-home-voice'),
  statList: document.getElementById('stat-list'),
  statRem: document.getElementById('stat-rem'),
  shoppingUl: document.getElementById('shopping-ul'),
  formAddItem: document.getElementById('form-add-item'),
  inputItem: document.getElementById('input-item'),
  btnClearBought: document.getElementById('btn-clear-bought'),
  formReminder: document.getElementById('form-reminder'),
  inputRemText: document.getElementById('input-rem-text'),
  inputRemWhen: document.getElementById('input-rem-when'),
  remindersUl: document.getElementById('reminders-ul'),
  readerText: document.getElementById('reader-text'),
  btnRead: document.getElementById('btn-read'),
  btnStopRead: document.getElementById('btn-stop-read'),
  toast: document.getElementById('toast'),
}

let speechUtter = null

function showToast(msg) {
  if (!el.toast) return
  el.toast.textContent = msg
  el.toast.classList.add('toast--show')
  setTimeout(() => el.toast.classList.remove('toast--show'), 3200)
}

function setView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('view--active'))
  document.querySelectorAll('.nav__btn').forEach((b) => {
    b.classList.toggle('nav__btn--active', b.dataset.view === name)
    b.setAttribute('aria-current', b.dataset.view === name ? 'page' : 'false')
  })
  const map = { home: 'view-home', voice: 'view-voice', list: 'view-list', reminders: 'view-reminders', reader: 'view-reader' }
  document.getElementById(map[name])?.classList.add('view--active')
}

function navHandlers() {
  document.querySelectorAll('.nav__btn').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view || 'home'))
  })
  el.btnHomeVoice?.addEventListener('click', () => {
    setView('voice')
  })
}

function friendlyErr(e) {
  const m = e?.message || String(e)
  if (/NotAllowedError|Permission/i.test(m)) return 'Microphone blocked — allow it in browser settings.'
  return m || 'Something went wrong.'
}

async function refreshStats() {
  const [items, rems] = await Promise.all([store.getShoppingItems(), store.getReminders()])
  if (el.statList) el.statList.textContent = String(items.filter((i) => !i.done).length)
  if (el.statRem) el.statRem.textContent = String(rems.filter((r) => !r.fired && r.dueAt > Date.now()).length)
}

async function renderShopping() {
  const items = await store.getShoppingItems()
  el.shoppingUl.innerHTML = ''
  for (const it of items.sort((a, b) => b.id - a.id)) {
    const li = document.createElement('li')
    li.className = it.done ? 'done' : ''
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.checked = it.done
    cb.addEventListener('change', async () => {
      await store.setShoppingDone(it.id, cb.checked)
      await refreshStats()
      await renderShopping()
    })
    const span = document.createElement('span')
    span.textContent = it.text
    li.appendChild(cb)
    li.appendChild(span)
    el.shoppingUl.appendChild(li)
  }
}

async function renderReminders() {
  const items = await store.getReminders()
  el.remindersUl.innerHTML = ''
  const upcoming = items
    .filter((r) => !r.fired)
    .sort((a, b) => a.dueAt - b.dueAt)
  for (const r of upcoming) {
    const li = document.createElement('li')
    const left = document.createElement('div')
    left.innerHTML = `<strong>${escapeHtml(r.text)}</strong><br/><small style="color:var(--muted)">${new Date(r.dueAt).toLocaleString()}</small>`
    const del = document.createElement('button')
    del.type = 'button'
    del.className = 'btn btn--ghost'
    del.textContent = 'Remove'
    del.addEventListener('click', async () => {
      await store.deleteReminder(r.id)
      showToast('Reminder removed')
      await refreshStats()
      await renderReminders()
    })
    li.appendChild(left)
    li.appendChild(del)
    el.remindersUl.appendChild(li)
  }
  if (!upcoming.length) {
    const li = document.createElement('li')
    li.textContent = 'No upcoming reminders.'
    el.remindersUl.appendChild(li)
  }
}

function escapeHtml(s) {
  const d = document.createElement('div')
  d.textContent = s
  return d.innerHTML
}

/**
 * @param {string} transcript
 * @param {string} response
 */
async function applyActions(transcript, response) {
  const plain = stripActionLine(response)
  const action = parseGuardianAction(response)

  if (action?.type === 'shopping' && action.items?.length) {
    for (const item of action.items) await store.addShoppingItem({ text: item })
    showToast(`Added ${action.items.length} item(s) to your list`)
  } else if (action?.type === 'reminder' && action.text && action.when) {
    const when = Date.parse(action.when)
    if (!Number.isNaN(when)) {
      await store.addReminder({ text: action.text, dueAt: when })
      showToast('Reminder saved')
    }
  } else if (!action || action.type === 'none') {
    const h = heuristicFromTranscript(transcript)
    if (h?.type === 'shopping' && h.items?.length) {
      for (const item of h.items) await store.addShoppingItem({ text: item })
      showToast(`Added ${h.items.length} item(s) (from your words)`)
    }
    if (h?.type === 'reminder' && h.when) {
      const when = Date.parse(h.when)
      if (!Number.isNaN(when)) {
        await store.addReminder({ text: h.text, dueAt: when })
        showToast('Reminder saved (from your words)')
      }
    }
  }

  await refreshStats()
  await renderShopping()
  await renderReminders()
  return plain
}

async function afterVoiceTurn(result) {
  appState = 'ready'
  setMicUi()
  el.voiceStatus.textContent = 'Ready'

  const { transcription, response } = result
  if (!response?.trim()) return

  const display = await applyActions(transcription, response)
  el.voiceAi.textContent = display || stripActionLine(response)

  try {
    await store.addConversation({ query: transcription, response })
  } catch {
    /* optional */
  }
}

function setMicUi() {
  el.btnMic.classList.remove('mic--live')
  el.btnMic.style.transform = ''
  if (appState === 'listening') el.btnMic.classList.add('mic--live')
}

async function handleMic() {
  if (appState === 'boot') return

  if (appState === 'listening') {
    appState = 'busy'
    setMicUi()
    el.voiceStatus.textContent = 'Stopping…'
    await voice.manualStopAndProcess(getGuardianSystemPrompt(), {
      onStatus: (s) => {
        el.voiceStatus.textContent = s
      },
      onTranscription: (t) => {
        el.voiceUser.textContent = t || '…'
        el.voiceUser.classList.remove('muted')
      },
      onResponseToken: (_, acc) => {
        el.voiceAi.textContent = stripActionLine(acc) || acc
      },
      onResponseComplete: (t) => {
        el.voiceAi.textContent = stripActionLine(t) || t
      },
      onError: (err) => {
        showToast(friendlyErr(err))
      },
      onDone: afterVoiceTurn,
    })
    return
  }

  if (appState === 'busy') return

  appState = 'listening'
  setMicUi()
  el.voiceUser.textContent = '…'
  el.voiceUser.classList.add('muted')
  el.voiceAi.textContent = '…'

  void voice.listenOneTurn(getGuardianSystemPrompt(), {
    onStatus: (s) => {
      el.voiceStatus.textContent = s
    },
    onAudioLevel: (level) => {
      const s = 1 + Math.min(1, level) * 0.2
      el.btnMic.style.transform = `scale(${s.toFixed(3)})`
    },
    onTranscription: (t) => {
      el.voiceUser.textContent = t || '…'
      el.voiceUser.classList.remove('muted')
    },
    onResponseToken: (_, acc) => {
      el.voiceAi.textContent = stripActionLine(acc) || acc
    },
    onResponseComplete: (t) => {
      el.voiceAi.textContent = stripActionLine(t) || t
    },
    onError: (err) => {
      showToast(friendlyErr(err))
    },
    onDone: afterVoiceTurn,
  })
}

async function boot() {
  el.modelStatus.textContent = 'Loading local AI (first visit may download models)…'
  el.connBadge.textContent = 'Local · Private'
  el.voiceProgress.classList.remove('hidden')
  el.voiceProgressFill.style.width = '5%'

  try {
    await ensureRunAnywhereReady((phase, index, total) => {
      el.modelStatus.textContent = phase
      const pct = total ? Math.min(96, 4 + Math.round(((index + 1) / (total + 2)) * 92)) : 50
      el.voiceProgressFill.style.width = `${pct}%`
    })
    el.voiceProgressFill.style.width = '100%'
    el.modelStatus.textContent = 'AI ready — fully offline'
    appState = 'ready'
    el.btnMic.disabled = false
    el.voiceStatus.textContent = 'Tap the mic to talk'
    el.voiceHint.textContent = 'Tap → speak → tap again to finish. Works best with clear English.'
  } catch (e) {
    console.error(e)
    el.modelStatus.textContent = friendlyErr(e)
    appState = 'ready'
    el.btnMic.disabled = false
    el.voiceStatus.textContent = 'Voice unavailable until models load'
  } finally {
    setTimeout(() => el.voiceProgress.classList.add('hidden'), 400)
  }
}

function reminderLoop() {
  setInterval(async () => {
    try {
      const now = Date.now()
      const rems = await store.getReminders()
      for (const r of rems) {
        if (r.fired) continue
        if (r.dueAt > now) continue
        await store.markReminderFired(r.id)
        showToast(`Reminder: ${r.text}`)
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification('Daily Guardian', { body: r.text })
        }
        await refreshStats()
        await renderReminders()
      }
    } catch {
      /* ignore */
    }
  }, 25000)
}

el.formAddItem?.addEventListener('submit', async (e) => {
  e.preventDefault()
  const t = el.inputItem.value.trim()
  if (!t) return
  await store.addShoppingItem({ text: t })
  el.inputItem.value = ''
  showToast('Item added')
  await refreshStats()
  await renderShopping()
})

el.btnClearBought?.addEventListener('click', async () => {
  await store.clearPurchasedShopping()
  showToast('Cleared purchased items')
  await refreshStats()
  await renderShopping()
})

el.formReminder?.addEventListener('submit', async (e) => {
  e.preventDefault()
  const text = el.inputRemText.value.trim()
  const whenVal = el.inputRemWhen.value
  if (!text || !whenVal) return
  const dueAt = new Date(whenVal).getTime()
  if (Number.isNaN(dueAt)) return
  await store.addReminder({ text, dueAt })
  el.inputRemText.value = ''
  showToast('Reminder scheduled')
  await refreshStats()
  await renderReminders()
})

el.btnRead?.addEventListener('click', () => {
  const t = el.readerText.value.trim()
  if (!t) return
  if (typeof speechSynthesis === 'undefined') {
    showToast('Read-aloud not supported here')
    return
  }
  speechSynthesis.cancel()
  speechUtter = new SpeechSynthesisUtterance(t)
  speechUtter.rate = 0.95
  speechSynthesis.speak(speechUtter)
  showToast('Reading…')
})

el.btnStopRead?.addEventListener('click', () => {
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
})

el.btnMic?.addEventListener('click', () => {
  handleMic().catch((e) => {
    console.error(e)
    showToast(friendlyErr(e))
    appState = 'ready'
    setMicUi()
  })
})

document.getElementById('btn-notify')?.addEventListener('click', async () => {
  if (typeof Notification === 'undefined') {
    showToast('Notifications not supported in this browser')
    return
  }
  const p = await Notification.requestPermission()
  showToast(p === 'granted' ? 'Notifications enabled' : 'Notifications not granted')
})

window.addEventListener('appinstalled', () => {
  showToast('Daily Guardian is installed — open it from your home screen.')
})

navHandlers()
setView('home')
refreshStats().then(() => renderShopping().then(() => renderReminders()))
boot()
reminderLoop()

// Default datetime-local: next hour rounded
;(function defaultReminderInput() {
  const inp = el.inputRemWhen
  if (!inp) return
  const d = new Date()
  d.setMinutes(0, 0, 0)
  d.setHours(d.getHours() + 1)
  const pad = (n) => String(n).padStart(2, '0')
  inp.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
})()
