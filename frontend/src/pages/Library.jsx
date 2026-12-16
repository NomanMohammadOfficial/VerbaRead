import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'

function timeAgo(seconds) {
  if (!seconds) return 'never opened'
  const diff = Math.floor(Date.now() / 1000) - Number(seconds)
  if (diff < 90) return 'just now'
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`
  if (diff < 86400 * 30) return `${Math.round(diff / 86400)}d ago`
  return new Date(Number(seconds) * 1000).toLocaleDateString()
}

function FolderIcon() {
  return (
    <svg viewBox="0 0 48 40" aria-hidden="true" focusable="false">
      <path d="M4.5 12.5c0-2.2 1.8-4 4-4h9.6c1.1 0 2.2.5 3 1.3l2.3 2.2h15.6c2.2 0 4 1.8 4 4v16.5c0 2.2-1.8 4-4 4H8.5c-2.2 0-4-1.8-4-4V12.5z" />
    </svg>
  )
}

export default function Library({ onOpenLesson, notify }) {
  const [lessons, setLessons] = useState([])
  const [folders, setFolders] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('text')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [audioUrl, setAudioUrl] = useState('')
  const [preview, setPreview] = useState(null)
  const [fetching, setFetching] = useState(false)
  const [saving, setSaving] = useState(false)
  const [manualText, setManualText] = useState('')
  const [currentFolderId, setCurrentFolderId] = useState(() => {
    try {
      return window.sessionStorage.getItem('vr:folder') || null
    } catch {
      return null
    }
  })
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')

  useEffect(() => {
    try {
      if (currentFolderId) window.sessionStorage.setItem('vr:folder', currentFolderId)
      else window.sessionStorage.removeItem('vr:folder')
    } catch {
      // ignore storage failures
    }
  }, [currentFolderId])

  const load = useCallback(async () => {
    setError('')
    try {
      const data = await api.lessons()
      setLessons(data)
      try {
        setFolders(await api.folders())
      } catch {
        setFolders([])
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const lessonIds = useMemo(() => new Set(lessons.map((lesson) => Number(lesson.id))), [lessons])

  const folderOf = useMemo(() => {
    const map = new Map()
    for (const folder of folders) {
      for (const id of folder.lesson_ids || []) {
        const numeric = Number(id)
        if (lessonIds.has(numeric)) map.set(numeric, folder.id)
      }
    }
    return map
  }, [folders, lessonIds])

  const currentFolder = folders.find((folder) => folder.id === currentFolderId) || null

  const visibleLessons = useMemo(() => {
    if (currentFolder) {
      return lessons.filter((lesson) => folderOf.get(Number(lesson.id)) === currentFolder.id)
    }
    return lessons.filter((lesson) => !folderOf.has(Number(lesson.id)))
  }, [lessons, folderOf, currentFolder])

  function folderCount(folder) {
    return (folder.lesson_ids || []).filter((id) => lessonIds.has(Number(id))).length
  }

  async function fetchTranscript() {
    if (!url.trim()) {
      notify('Paste a YouTube link first', 'error')
      return
    }
    setFetching(true)
    try {
      const result = await api.youtube(url.trim())
      setPreview(result)
      if (!title.trim() && (result.title || result.videoId)) {
        setTitle(result.title || `YouTube ${result.videoId}`)
      }
      if (result.cues?.length) {
        notify(`${result.cues.length} cues (${result.language || 'auto'})`)
      } else {
        notify(result.error || 'No transcript found. Paste the text below.', 'error')
      }
    } catch (err) {
      setPreview(null)
      notify(err.message, 'error')
    } finally {
      setFetching(false)
    }
  }

  async function importLesson(event) {
    event.preventDefault()
    const body = {}
    if (title.trim()) body.title = title.trim()
    if (currentFolder) body.folder_id = currentFolder.id
    if (tab === 'youtube') {
      if (!url.trim()) {
        notify('Paste a YouTube link', 'error')
        return
      }
      body.source_type = 'youtube'
      body.youtube_url = url.trim()
      if (audioUrl.trim()) body.audio_url = audioUrl.trim()
      if (manualText.trim()) {
        body.text = manualText.trim()
        body.cues = []
      } else if (preview?.cues?.length) {
        body.cues = preview.cues
        if (!body.title && preview.title) body.title = preview.title
      } else {
        // Fetch automatically on Add; add the video even if no transcript is found.
        setFetching(true)
        try {
          const result = await api.youtube(url.trim())
          setPreview(result)
          if (result.cues?.length) body.cues = result.cues
          if (!body.title && result.title) body.title = result.title
        } catch {
          // ignore: still add the video below
        } finally {
          setFetching(false)
        }
      }
    } else {
      if (text.trim().length < 20) {
        notify('Paste at least a couple of sentences', 'error')
        return
      }
      body.text = text.trim()
      if (audioUrl.trim()) body.audio_url = audioUrl.trim()
    }

    setSaving(true)
    try {
      const lesson = await api.createLesson(body)
      setTitle('')
      setText('')
      setUrl('')
      setAudioUrl('')
      setPreview(null)
      setManualText('')
      await load()
      notify('Lesson added')
      onOpenLesson(lesson.id)
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  async function removeLesson(id) {
    if (!window.confirm('Delete this lesson? Word history stays.')) return
    try {
      await api.deleteLesson(id)
      await load()
      notify('Lesson deleted')
    } catch (err) {
      notify(err.message, 'error')
    }
  }

  async function submitFolder(event) {
    event.preventDefault()
    const name = newFolderName.trim()
    if (!name) {
      notify('Name the folder', 'error')
      return
    }
    try {
      await api.createFolder({ name, color: folders.length % 6 })
      setNewFolderName('')
      setCreatingFolder(false)
      await load()
      notify('Folder created')
    } catch (err) {
      notify(err.message, 'error')
    }
  }

  async function renameFolder(folder) {
    const name = window.prompt('Folder name', folder.name)
    if (name === null) return
    const trimmed = name.trim()
    if (!trimmed || trimmed === folder.name) return
    try {
      await api.patchFolder(folder.id, { name: trimmed })
      await load()
      notify('Folder renamed')
    } catch (err) {
      notify(err.message, 'error')
    }
  }

  async function deleteFolder(folder) {
    if (!window.confirm(`Delete “${folder.name}”? Lessons inside are kept.`)) return
    try {
      await api.deleteFolder(folder.id)
      if (currentFolderId === folder.id) setCurrentFolderId(null)
      await load()
      notify('Folder deleted')
    } catch (err) {
      notify(err.message, 'error')
    }
  }

  async function moveLesson(lessonId, folderId) {
    try {
      await api.assignLessonFolder(lessonId, folderId || null)
      await load()
      notify(folderId ? 'Moved to folder' : 'Removed from folder')
    } catch (err) {
      notify(err.message, 'error')
    }
  }

  const showFolderGrid = !currentFolder
  const atRoot = !currentFolder
  const nothingAtAll = !loading && !error && lessons.length === 0 && folders.length === 0

  return (
    <div className="page">
      <header className="page-head">
        <div>
          {currentFolder ? (
            <div className="crumb">
              <button type="button" className="crumb-link" onClick={() => setCurrentFolderId(null)}>
                Library
              </button>
              <span aria-hidden="true">/</span>
              <span>{currentFolder.name}</span>
            </div>
          ) : null}
          <h1 className="page-title">{currentFolder ? currentFolder.name : 'Library'}</h1>
          <p className="page-sub">
            {currentFolder
              ? `${visibleLessons.length} ${visibleLessons.length === 1 ? 'lesson' : 'lessons'} · tap a word to save it`
              : `${lessons.length} lessons · ${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}`}
          </p>
        </div>
        <div className="head-actions">
          {atRoot ? (
            <button type="button" className="btn primary small" onClick={() => setCreatingFolder(true)}>
              New folder
            </button>
          ) : (
            <button type="button" className="btn ghost small" onClick={() => setCurrentFolderId(null)}>
              ← Library
            </button>
          )}
          <button type="button" className="btn ghost small" onClick={load}>
            Refresh
          </button>
        </div>
      </header>

      <form className="card import-card" onSubmit={importLesson}>
        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'text'}
            className={`tab${tab === 'text' ? ' active' : ''}`}
            onClick={() => setTab('text')}
          >
            Paste text
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'youtube'}
            className={`tab${tab === 'youtube' ? ' active' : ''}`}
            onClick={() => setTab('youtube')}
          >
            YouTube
          </button>
        </div>

        {currentFolder ? (
          <p className="hint-inline">Adding to “{currentFolder.name}”</p>
        ) : null}

        <label className="field">
          <span className="field-label">{tab === 'youtube' ? 'Title (optional — auto from video)' : 'Title (optional)'}</span>
          <input
            className="input"
            value={title}
            placeholder={tab === 'youtube' ? 'Filled from the video — rename later' : 'В гостях у бабушки'}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>

        {tab === 'text' ? (
          <label className="field">
            <span className="field-label">Russian text</span>
            <textarea
              className="textarea"
              rows={7}
              value={text}
              placeholder="В субботу я поехал к бабушке..."
              onChange={(event) => setText(event.target.value)}
            />
            <span className="hint-inline">{text.trim().length} characters</span>
          </label>
        ) : (
          <>
            <label className="field">
              <span className="field-label">YouTube link</span>
              <div className="inline-field">
                <input
                  className="input"
                  value={url}
                  placeholder="https://www.youtube.com/watch?v=..."
                  onChange={(event) => {
                    setUrl(event.target.value)
                    setPreview(null)
                    setManualText('')
                  }}
                />
                <button type="button" className="btn ghost small" onClick={fetchTranscript} disabled={fetching}>
                  {fetching ? 'Fetching…' : 'Fetch transcript'}
                </button>
              </div>
              {preview ? (
                <span className={`hint-inline${preview.cues?.length ? '' : ' error'}`}>
                  {preview.cues?.length
                    ? `${preview.cues.length} cues · ${preview.language || 'auto'}`
                    : preview.error || 'No transcript found. Paste the text below.'}
                </span>
              ) : null}
            </label>

            {!preview?.cues?.length ? (
              <details className="field" open>
                <summary>Paste the transcript text</summary>
                <textarea
                  className="textarea"
                  rows={6}
                  value={manualText}
                  placeholder="Paste the Russian transcript here..."
                  onChange={(event) => setManualText(event.target.value)}
                />
              </details>
            ) : null}
          </>
        )}

        <label className="field">
          <span className="field-label">Audio URL (optional)</span>
          <input
            className="input"
            value={audioUrl}
            placeholder="https://.../audio.mp3"
            onChange={(event) => setAudioUrl(event.target.value)}
          />
        </label>

        <div className="head-actions">
          <button type="submit" className="btn primary" disabled={saving || fetching}>
            {saving ? 'Adding…' : fetching ? 'Fetching transcript…' : 'Add lesson'}
          </button>
        </div>
      </form>

      {loading ? <div className="state-card">Loading lessons…</div> : null}
      {!loading && error ? <div className="state-card hint error">{error}</div> : null}

      {nothingAtAll ? (
        <div className="state-card">No lessons yet. Paste Russian text or a YouTube link above.</div>
      ) : null}

      {showFolderGrid ? (
        <section className="folder-section">
          <div className="folder-grid">
            {folders.map((folder) => (
              <article key={folder.id} className="folder-card">
                <button type="button" className="folder-open" onClick={() => setCurrentFolderId(folder.id)}>
                  <span className={`folder-icon fc-${(Number(folder.color) || 0) % 6}`}>
                    <FolderIcon />
                  </span>
                  <span className="folder-text">
                    <span className="folder-name">{folder.name}</span>
                    <span className="folder-count">
                      {folderCount(folder)} {folderCount(folder) === 1 ? 'lesson' : 'lessons'}
                    </span>
                  </span>
                </button>
                <div className="folder-tools">
                  <button type="button" className="btn ghost small" onClick={() => renameFolder(folder)}>
                    Rename
                  </button>
                  <button type="button" className="btn danger ghost small" onClick={() => deleteFolder(folder)}>
                    Delete
                  </button>
                </div>
              </article>
            ))}

            {creatingFolder ? (
              <form className="folder-card folder-new" onSubmit={submitFolder}>
                <input
                  className="input"
                  autoFocus
                  placeholder="Folder name"
                  value={newFolderName}
                  onChange={(event) => setNewFolderName(event.target.value)}
                />
                <div className="folder-new-actions">
                  <button type="submit" className="btn primary small" disabled={!newFolderName.trim()}>
                    Create
                  </button>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => {
                      setCreatingFolder(false)
                      setNewFolderName('')
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <button type="button" className="folder-card folder-add" onClick={() => setCreatingFolder(true)}>
                <span className="folder-add-plus" aria-hidden="true">
                  +
                </span>
                <span className="folder-add-label">New folder</span>
              </button>
            )}
          </div>
        </section>
      ) : null}

      {atRoot && folders.length > 0 && visibleLessons.length > 0 ? (
        <div className="list-heading">Unfiled</div>
      ) : null}

      {!loading && !error && !nothingAtAll && visibleLessons.length === 0 ? (
        <div className="state-card">
          {currentFolder
            ? 'No lessons in this folder yet. Add one above or move lessons from another folder.'
            : 'No unfiled lessons. Open a folder to see its lessons.'}
        </div>
      ) : null}

      <div className="lesson-list">
        {visibleLessons.map((lesson) => {
          const pct = Math.round((lesson.knownWords / Math.max(1, lesson.uniqueWords)) * 100)
          const folderValue = folderOf.get(Number(lesson.id)) || ''
          return (
            <article key={lesson.id} className="card lesson-card">
              <div className="lesson-top">
                <h3>
                  <button type="button" className="lesson-title" onClick={() => onOpenLesson(lesson.id)}>
                    {lesson.title}
                  </button>
                </h3>
                <div className="lesson-actions">
                  <span className={`badge${lesson.source_type === 'youtube' ? ' video' : ''}`}>
                    {lesson.source_type === 'youtube' ? 'video' : 'text'}
                  </span>
                  <select
                    className="select folder-select"
                    aria-label={`Move ${lesson.title} to a folder`}
                    value={folderValue}
                    onChange={(event) => moveLesson(lesson.id, event.target.value || null)}
                  >
                    <option value="">No folder</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn ghost small" onClick={() => onOpenLesson(lesson.id)}>
                    Read
                  </button>
                  <button type="button" className="btn danger ghost small" onClick={() => removeLesson(lesson.id)}>
                    Delete
                  </button>
                </div>
              </div>
              <p className="meta-line">
                <span>{lesson.uniqueWords} words</span>
                <span> · {timeAgo(lesson.last_opened_at)}</span>
              </p>
              <p className="lesson-excerpt">{lesson.excerpt}…</p>
              <div className="lesson-progress">
                <div className="lesson-progress-bar" style={{ width: `${pct}%` }} />
              </div>
              <div className="lesson-counts">
                <span className="dot-label">
                  {lesson.knownWords}/{lesson.uniqueWords} known
                </span>
                {lesson.newWords > 0 ? <span className="chip st-1">{lesson.newWords} new</span> : null}
                {lesson.learningWords > 0 ? <span className="chip st-2">{lesson.learningWords} learning</span> : null}
                {lesson.knownWords > 0 ? <span className="chip st-3">{lesson.knownWords} known</span> : null}
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}
