const BASE = '/api'

let accessToken = null

export function setAccessToken(token) {
  accessToken = token || null
}

function authHeaders() {
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {}
}

async function parseResponse(response) {
  if (response.status === 401 && typeof window !== 'undefined') {
    window.dispatchEvent(new Event('auth:unauthorized'))
  }
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`
    try {
      const data = await response.json()
      const detail = data?.detail
      if (typeof detail === 'string') {
        message = detail
      } else if (Array.isArray(detail)) {
        message = detail.map((item) => item?.msg || item?.detail || 'Invalid input').join('; ')
      }
    } catch {
      message = message || 'Request failed'
    }
    throw new Error(message)
  }
  if (response.status === 204) return null
  return response.json()
}

async function request(path, options = {}) {
  const init = { ...options, headers: { ...authHeaders(), ...(options.headers || {}) } }
  if (
    init.body !== undefined &&
    typeof init.body !== 'string' &&
    !(typeof FormData !== 'undefined' && init.body instanceof FormData) &&
    !(typeof Blob !== 'undefined' && init.body instanceof Blob)
  ) {
    init.body = JSON.stringify(init.body)
    init.headers = { 'Content-Type': 'application/json', ...init.headers }
  }
  return parseResponse(await fetch(`${BASE}${path}`, init))
}

function query(params) {
  const search = new URLSearchParams()
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '' || value === false) return
    search.set(key, String(value))
  })
  const text = search.toString()
  return text ? `?${text}` : ''
}

export const api = {
  health: () => request('/health'),
  lessons: () => request('/lessons'),
  createLesson: (body) => request('/lessons', { method: 'POST', body }),
  getLesson: (id) => request(`/lessons/${id}`),
  patchLesson: (id, body) => request(`/lessons/${id}`, { method: 'PATCH', body }),
  deleteLesson: (id) => request(`/lessons/${id}`, { method: 'DELETE' }),
  assignLessonFolder: (id, folderId) =>
    request(`/lessons/${id}/folder`, { method: 'PATCH', body: { folder_id: folderId } }),
  folders: () => request('/folders'),
  createFolder: (body) => request('/folders', { method: 'POST', body }),
  patchFolder: (id, body) => request(`/folders/${id}`, { method: 'PATCH', body }),
  deleteFolder: (id) => request(`/folders/${id}`, { method: 'DELETE' }),
  reader: (id) => request(`/lessons/${id}/reader`),
  lookup: (body) => request('/lookup', { method: 'POST', body }),
  dictionary: (word, cache = true) => request(`/dictionary${query({ word, cache })}`),
  explain: (body) => request('/explain', { method: 'POST', body }),
  phrase: (body) => request('/phrase', { method: 'POST', body }),
  words: (params = {}) => request(`/words${query(params)}`),
  getWord: (id) => request(`/words/${id}`),
  patchWord: (id, body) => request(`/words/${id}`, { method: 'PATCH', body }),
  deleteWord: (id) => request(`/words/${id}`, { method: 'DELETE' }),
  bulkAddWords: (body) => request('/words/bulk', { method: 'POST', body }),
  wordFolders: () => request('/word-folders'),
  createWordFolder: (body) => request('/word-folders', { method: 'POST', body }),
  patchWordFolder: (id, body) => request(`/word-folders/${id}`, { method: 'PATCH', body }),
  deleteWordFolder: (id, deleteWords = false) =>
    request(`/word-folders/${id}${deleteWords ? '?delete_words=true' : ''}`, { method: 'DELETE' }),
  wordFolderShare: (id) => request(`/word-folders/${id}/share`),
  shareWordFolder: (id, body) => request(`/word-folders/${id}/share`, { method: 'POST', body }),
  unshareWordFolder: (id) => request(`/word-folders/${id}/share`, { method: 'DELETE' }),
  sharedFolder: (token) => request(`/share/${encodeURIComponent(token)}`),
  importSharedFolder: (token) =>
    request(`/share/${encodeURIComponent(token)}/import`, { method: 'POST' }),
  assignWordFolder: (id, folderId) =>
    request(`/words/${id}/folder`, { method: 'PATCH', body: { folder_id: folderId } }),
  ocr: (file, language = 'rus') =>
    request(`/ocr${query({ language, filename: file.name })}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    }),
  practiceDue: (params = {}) => request(`/practice/due${query(params)}`),
  grade: (id, grade) => request(`/practice/${id}`, { method: 'POST', body: { grade } }),
  stats: () => request('/stats'),
  youtube: (url) => request(`/youtube${query({ url })}`),
  translate: (text, target = 'en') => request(`/translate${query({ text, target })}`),
  ttsUrl: (text, voice = 'ru-RU-SvetlanaNeural') => `${BASE}/tts${query({ text, voice })}`,
  ttsTimeline: (text, voice = 'ru-RU-SvetlanaNeural') =>
    request(`/tts/timeline${query({ text, voice })}`),
  me: () => request('/me'),
  async downloadAnki() {
    const response = await fetch(`${BASE}/export/anki`, { headers: authHeaders() })
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('auth:unauthorized'))
    }
    if (!response.ok) {
      let message = `${response.status} ${response.statusText}`
      try {
        const data = await response.json()
        if (typeof data?.detail === 'string') message = data.detail
      } catch {
        // keep status text
      }
      throw new Error(message)
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'ru-reader-anki.txt'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  },
}
