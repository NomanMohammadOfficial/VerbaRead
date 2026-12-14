import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api.js'
import { useAuth } from '../auth.jsx'
import { STATUSES, statusMeta } from '../statuses.js'

function displayNameFromSession(session) {
  const local = (session?.user?.email || '').split('@')[0]
  return local
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .slice(0, 40)
}

const ENTRY_SPLIT = /^(.+?)\s*(?:=|:|\t|;|—|–|\s-\s|\s{2,})\s*(.*)$/

function parseEntries(raw) {
  return String(raw || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(ENTRY_SPLIT)
      if (match) return { word: match[1].trim(), translation: match[2].trim() }
      return { word: line, translation: '' }
    })
}

function FolderIcon() {
  return (
    <svg viewBox="0 0 48 40" aria-hidden="true" focusable="false">
      <path d="M4.5 12.5c0-2.2 1.8-4 4-4h9.6c1.1 0 2.2.5 3 1.3l2.3 2.2h15.6c2.2 0 4 1.8 4 4v16.5c0 2.2-1.8 4-4 4H8.5c-2.2 0-4-1.8-4-4V12.5z" />
    </svg>
  )
}

function BulkAddPanel({ folder, notify, onDone, onClose }) {
  const [rawText, setRawText] = useState('')
  const [rows, setRows] = useState([])
  const [ocrBusy, setOcrBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')

  function applyParsed(text) {
    setRawText(text)
    setRows(parseEntries(text))
  }

  async function onFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setStatus('')
    const isImage =
      file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(file.name)

    if (isImage) {
      setOcrBusy(true)
      setStatus('Scanning the image for text…')
      try {
        const result = await api.ocr(file)
        const text = result.text || ''
        const combined = rawText.trim() ? `${rawText.trim()}\n${text}` : text
        applyParsed(combined)
        setStatus(`Detected ${parseEntries(text).length} lines. Check anything that looks off.`)
        notify?.('Text detected — review before adding')
      } catch (err) {
        setStatus('')
        notify?.(err.message, 'error')
      } finally {
        setOcrBusy(false)
      }
      return
    }

    try {
      const text = await file.text()
      const combined = rawText.trim() ? `${rawText.trim()}\n${text}` : text
      applyParsed(combined)
      setStatus(`Loaded ${parseEntries(text).length} lines from ${file.name}`)
    } catch (err) {
      notify?.(err.message, 'error')
    }
  }

  function updateRow(index, patch) {
    setRows((list) => list.map((row, i) => (i === index ? { ...row, ...patch } : row)))
  }

  function removeRow(index) {
    setRows((list) => list.filter((_, i) => i !== index))
  }

  async function submit() {
    const words = rows
      .map((row) => ({ word: row.word.trim(), translation: row.translation.trim() }))
      .filter((row) => row.word)
    if (!words.length) {
      notify?.('Add at least one word first', 'error')
      return
    }
    setSaving(true)
    try {
      const result = await api.bulkAddWords({ words, folder_id: folder?.id || null })
      const extra = result.skipped ? ` · ${result.skipped} skipped` : ''
      notify?.(`Added ${result.created} · updated ${result.updated}${extra}`)
      onDone?.()
      onClose?.()
    } catch (err) {
      notify?.(err.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const ready = rows.filter((row) => row.word.trim()).length

  return (
    <div className="card import-card bulk-card">
      <div className="bulk-head">
        <strong>Bulk add words</strong>
        {folder ? <span className="hint-inline">into “{folder.name}”</span> : null}
        <button type="button" className="btn ghost small" onClick={onClose}>
          Close
        </button>
      </div>

      <label className="field">
        <span className="field-label">Photo or file</span>
        <input
          className="input"
          type="file"
          accept="image/*,.txt,.csv"
          disabled={ocrBusy || saving}
          onChange={onFile}
        />
        <span className="hint-inline">
          Snap a photo of your word page, or upload a .txt / .csv. Text is detected, then you edit
          and confirm every line before anything is saved.
        </span>
      </label>
      {status ? <span className="hint-inline">{status}</span> : null}

      <label className="field">
        <span className="field-label">Entries</span>
        <textarea
          className="textarea"
          rows={6}
          value={rawText}
          placeholder={'яблоко = apple\nкнига — book\nчитать: to read'}
          onChange={(event) => setRawText(event.target.value)}
        />
        <div className="head-actions">
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setRows(parseEntries(rawText))
              setStatus(`${parseEntries(rawText).length} lines ready`)
            }}
          >
            Parse lines
          </button>
        </div>
      </label>

      {rows.length ? (
        <div className="bulk-rows">
          {rows.map((row, index) => (
            <div className="bulk-row" key={index}>
              <input
                className="input"
                value={row.word}
                placeholder="Russian word"
                onChange={(event) => updateRow(index, { word: event.target.value })}
              />
              <input
                className="input"
                value={row.translation}
                placeholder="Meaning"
                onChange={(event) => updateRow(index, { translation: event.target.value })}
              />
              <button
                type="button"
                className="btn danger ghost small"
                onClick={() => removeRow(index)}
                aria-label={`Remove ${row.word || 'row'}`}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="head-actions">
        <button
          type="button"
          className="btn primary"
          onClick={submit}
          disabled={saving || ocrBusy || !ready}
        >
          {saving ? 'Adding…' : `Add ${ready} ${ready === 1 ? 'word' : 'words'}`}
        </button>
      </div>
    </div>
  )
}

function ShareDialog({ folder, notify, onClose, onChanged }) {
  const { session } = useAuth()
  const [share, setShare] = useState(() => ({
    shared: Boolean(folder.share_token),
    token: folder.share_token || null,
  }))
  const [loaded, setLoaded] = useState(Boolean(folder.share_token))
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const inputRef = useRef(null)
  const copyTimer = useRef(null)

  useEffect(() => {
    let alive = true
    api
      .wordFolderShare(folder.id)
      .then((info) => {
        if (alive) setShare(info)
      })
      .catch((err) => {
        if (alive) setLoadError(err.message || 'Could not load share settings.')
      })
      .finally(() => {
        if (alive) setLoaded(true)
      })
    return () => {
      alive = false
    }
  }, [folder.id])

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => () => clearTimeout(copyTimer.current), [])

  const link = share.token ? `${window.location.origin}/s/${share.token}` : ''
  const wordCount = (folder.word_ids || []).length
  const countLabel = `${wordCount} ${wordCount === 1 ? 'word' : 'words'}`

  function flashCopied() {
    setCopied(true)
    clearTimeout(copyTimer.current)
    copyTimer.current = setTimeout(() => setCopied(false), 2000)
  }

  async function copyLink(value = link) {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      flashCopied()
      notify?.('Share link copied')
    } catch {
      inputRef.current?.focus()
      inputRef.current?.select()
      notify?.('Select the link and copy it', 'error')
    }
  }

  async function createShare() {
    setBusy(true)
    try {
      const info = await api.shareWordFolder(folder.id, {
        shared_by: displayNameFromSession(session) || null,
      })
      setShare(info)
      onChanged?.()
      notify?.('Share link ready')
      if (info.token) copyLink(`${window.location.origin}/s/${info.token}`)
    } catch (err) {
      notify?.(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function stopShare() {
    if (!window.confirm('Stop sharing this folder? The link will stop working.')) return
    setBusy(true)
    try {
      await api.unshareWordFolder(folder.id)
      setShare({ shared: false, token: null })
      setCopied(false)
      onChanged?.()
      notify?.('Sharing stopped')
    } catch (err) {
      notify?.(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal share-modal" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div>
            <p className="share-eyebrow">Share folder</p>
            <h2 className="modal-title">{folder.name}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <p className="share-hint">
          Anyone with the link can view and practice these {countLabel} — no account needed. They
          can also save the list to their own vocabulary.
        </p>

        {loadError ? <p className="share-error">{loadError}</p> : null}

        {!loaded ? (
          <div className="state-card">Checking share link…</div>
        ) : share.shared ? (
          <>
            <label className="field">
              <span className="field-label">Public link</span>
              <div className="share-link-row">
                <input
                  ref={inputRef}
                  className="input share-link-input"
                  value={link}
                  readOnly
                  onFocus={(event) => event.target.select()}
                />
                <button type="button" className="btn primary small" onClick={() => copyLink()}>
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </label>
            <div className="share-modal-actions">
              <a className="btn ghost small" href={link} target="_blank" rel="noreferrer">
                Preview
              </a>
              <button
                type="button"
                className="btn danger ghost small"
                onClick={stopShare}
                disabled={busy}
              >
                Stop sharing
              </button>
            </div>
          </>
        ) : (
          <div className="share-modal-actions">
            <button type="button" className="btn primary" onClick={createShare} disabled={busy}>
              {busy ? 'Creating link…' : 'Create share link'}
            </button>
          </div>
        )}

        <p className="share-modal-note">
          Words stay in your account. You can stop sharing at any time.
        </p>
      </div>
    </div>
  )
}

export default function Vocabulary({ onChanged, notify }) {
  const [words, setWords] = useState([])
  const [folders, setFolders] = useState([])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [shareFolder, setShareFolder] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [menuFor, setMenuFor] = useState(null)
  const [currentFolderId, setCurrentFolderId] = useState(() => {
    try {
      return window.sessionStorage.getItem('vr:wfolder') || null
    } catch {
      return null
    }
  })
  const cancelRef = useRef(false)

  useEffect(() => {
    try {
      if (currentFolderId) window.sessionStorage.setItem('vr:wfolder', currentFolderId)
      else window.sessionStorage.removeItem('vr:wfolder')
    } catch {
      // ignore storage failures
    }
  }, [currentFolderId])

  useEffect(() => {
    if (menuFor === null) return undefined
    const onPointer = (event) => {
      if (!event.target.closest?.('.word-menu')) setMenuFor(null)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') setMenuFor(null)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuFor])

  const load = useCallback(async () => {
    setError('')
    try {
      const [data, folderData] = await Promise.all([
        api.words({ q: query.trim(), status: status === 'all' ? '' : status, limit: 2000 }),
        api.wordFolders().catch(() => []),
      ])
      setWords(data)
      setFolders(folderData)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [query, status])

  useEffect(() => {
    const delay = query.trim() ? 240 : 0
    const timer = setTimeout(load, delay)
    return () => clearTimeout(timer)
  }, [load, query])

  const wordIds = useMemo(() => new Set(words.map((word) => Number(word.id))), [words])

  const folderOf = useMemo(() => {
    const map = new Map()
    for (const folder of folders) {
      for (const id of folder.word_ids || []) {
        const numeric = Number(id)
        if (wordIds.has(numeric)) map.set(numeric, folder.id)
      }
    }
    return map
  }, [folders, wordIds])

  const currentFolder = folders.find((folder) => folder.id === currentFolderId) || null
  const filtering = Boolean(query.trim()) || status !== 'all'

  const visibleWords = useMemo(() => {
    if (currentFolder) {
      return words.filter((word) => folderOf.get(Number(word.id)) === currentFolder.id)
    }
    if (filtering) return words
    return words.filter((word) => !folderOf.has(Number(word.id)))
  }, [words, folderOf, currentFolder, filtering])

  function folderCount(folder) {
    return (folder.word_ids || []).filter((id) => wordIds.has(Number(id))).length
  }

  async function save(id, patch) {
    setBusyId(id)
    try {
      const updated = await api.patchWord(id, patch)
      setWords((list) =>
        list.map((item) =>
          item.id === id
            ? { ...item, ...updated, context_count: updated.context_count ?? item.context_count }
            : item,
        ),
      )
      onChanged?.()
      return updated
    } catch (err) {
      notify(err.message, 'error')
      return null
    } finally {
      setBusyId(null)
    }
  }

  function commitTranslation(word, value) {
    if (cancelRef.current) {
      cancelRef.current = false
      setEditing(null)
      return
    }
    const trimmed = value.trim()
    setEditing(null)
    if (!trimmed || trimmed === (word.translation || '').trim()) return
    save(word.id, { translation: trimmed })
  }

  async function removeWord(word) {
    if (!window.confirm(`Remove “${word.lemma}” and its history?`)) return
    try {
      await api.deleteWord(word.id)
      setWords((list) => list.filter((item) => item.id !== word.id))
      onChanged?.()
      notify('Word removed')
    } catch (err) {
      notify(err.message, 'error')
    }
  }

  async function moveWord(wordId, folderId) {
    try {
      await api.assignWordFolder(wordId, folderId || null)
      await load()
      notify(folderId ? 'Moved to folder' : 'Removed from folder')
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
      await api.createWordFolder({ name, color: folders.length % 6 })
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
      await api.patchWordFolder(folder.id, { name: trimmed })
      await load()
      notify('Folder renamed')
    } catch (err) {
      notify(err.message, 'error')
    }
  }

  async function confirmDeleteFolder(deleteWords) {
    const folder = deleteTarget
    if (!folder) return
    setDeleting(true)
    try {
      await api.deleteWordFolder(folder.id, deleteWords)
      if (currentFolderId === folder.id) setCurrentFolderId(null)
      setDeleteTarget(null)
      await load()
      onChanged?.()
      notify(deleteWords ? 'Folder and its words deleted' : 'Folder deleted')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setDeleting(false)
    }
  }

  const showFolderGrid = !currentFolder && !filtering
  const nothingAtAll = !loading && !error && words.length === 0 && folders.length === 0
  const deleteCount = deleteTarget ? folderCount(deleteTarget) : 0

  return (
    <div className="page">
      <header className="page-head">
        <div>
          {currentFolder ? (
            <div className="crumb">
              <button type="button" className="crumb-link" onClick={() => setCurrentFolderId(null)}>
                Vocabulary
              </button>
              <span aria-hidden="true">/</span>
              <span>{currentFolder.name}</span>
            </div>
          ) : null}
          <h1 className="page-title">{currentFolder ? currentFolder.name : 'Vocabulary'}</h1>
          <p className="page-sub">
            {currentFolder
              ? `${visibleWords.length} ${visibleWords.length === 1 ? 'word' : 'words'}`
              : `${words.length} words · ${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}`}
          </p>
        </div>
        <div className="head-actions">
          {currentFolder ? (
            <>
              <button type="button" className="btn ghost small" onClick={() => setCurrentFolderId(null)}>
                ← Vocabulary
              </button>
              <button type="button" className="btn primary small" onClick={() => setShareFolder(currentFolder)}>
                Share
              </button>
            </>
          ) : (
            <button type="button" className="btn primary small" onClick={() => setCreatingFolder(true)}>
              New folder
            </button>
          )}
          <button
            type="button"
            className="btn ghost small"
            onClick={() => setBulkOpen((open) => !open)}
          >
            {bulkOpen ? 'Hide bulk add' : 'Bulk add'}
          </button>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => api.downloadAnki().catch((err) => notify?.(err.message, 'error'))}
          >
            Export Anki
          </button>
        </div>
      </header>

      {bulkOpen ? (
        <BulkAddPanel
          folder={currentFolder}
          notify={notify}
          onDone={() => {
            load()
            onChanged?.()
          }}
          onClose={() => setBulkOpen(false)}
        />
      ) : null}

      <div className="card toolbar">
        <input
          className="input"
          value={query}
          placeholder="Search lemma or translation"
          onChange={(event) => setQuery(event.target.value)}
        />
        <select className="select" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="all">All statuses</option>
          {STATUSES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </div>

      {loading ? <div className="state-card">Loading words…</div> : null}
      {!loading && error ? <div className="state-card hint error">{error}</div> : null}
      {nothingAtAll ? (
        <div className="state-card">
          No words here yet. Add them in bulk above, or open a lesson and tap a word.
        </div>
      ) : null}

      {showFolderGrid ? (
        <section className="folder-section">
          <div className="folder-grid">
            {folders.map((folder) => (
              <article key={folder.id} className="folder-card">
                <button
                  type="button"
                  className="folder-open"
                  onClick={() => setCurrentFolderId(folder.id)}
                >
                  <span className={`folder-icon fc-${(Number(folder.color) || 0) % 6}`}>
                    <FolderIcon />
                  </span>
                  <span className="folder-text">
                    <span className="folder-name">{folder.name}</span>
                    <span className="folder-count">
                      {folderCount(folder)} {folderCount(folder) === 1 ? 'word' : 'words'}
                      {folder.share_token ? ' · Shared' : ''}
                    </span>
                  </span>
                </button>
                <div className="folder-tools">
                  <button type="button" className="btn ghost small" onClick={() => setShareFolder(folder)}>
                    Share
                  </button>
                  <button type="button" className="btn ghost small" onClick={() => renameFolder(folder)}>
                    Rename
                  </button>
                  <button
                    type="button"
                    className="btn danger ghost small"
                    onClick={() => setDeleteTarget(folder)}
                  >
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

      {showFolderGrid && folders.length > 0 && visibleWords.length > 0 ? (
        <div className="list-heading">Unfiled</div>
      ) : null}

      {!loading && !error && !nothingAtAll && visibleWords.length === 0 ? (
        <div className="state-card">
          {currentFolder
            ? 'No words in this folder yet. Move words here from the list, or add them in bulk.'
            : filtering
              ? 'No words match that search.'
              : 'No unfiled words. Open a folder to see its words.'}
        </div>
      ) : null}

      <div className="word-list">
        {visibleWords.map((word) => {
          const meta = statusMeta(word.status)
          const folderValue = folderOf.get(Number(word.id)) || ''
          return (
            <div key={word.id} className="card word-row">
              <span className="dot" style={{ background: meta.color }} />
              <div className="word-lemma">
                <strong>{word.lemma}</strong>
                {word.surface && word.surface !== word.lemma ? (
                  <span className="hint-inline"> · {word.surface}</span>
                ) : null}
                {word.grammar ? <p className="meta-line">{word.grammar}</p> : null}
              </div>
              <div className="word-translation">
                {editing?.id === word.id ? (
                  <input
                    className="input translation-edit"
                    autoFocus
                    defaultValue={editing.value}
                    onFocus={() => {
                      cancelRef.current = false
                    }}
                    onBlur={(event) => commitTranslation(word, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur()
                      if (event.key === 'Escape') {
                        cancelRef.current = true
                        setEditing(null)
                      }
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="translation-value"
                    onClick={() => setEditing({ id: word.id, value: word.translation || '' })}
                  >
                    {word.translation || 'Add translation'}
                  </button>
                )}
              </div>
              <div className="word-actions">
                <span className="dot-label">{word.due_label}</span>
                {word.context_count ? <span className="dot-label">{word.context_count} ctx</span> : null}
                <select
                  className={`select status-select st-${word.status}`}
                  value={word.status}
                  disabled={busyId === word.id}
                  onChange={(event) => save(word.id, { status: Number(event.target.value) })}
                >
                  {STATUSES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
                <div className="word-menu">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Options for ${word.lemma}`}
                    aria-haspopup="menu"
                    aria-expanded={menuFor === word.id}
                    onClick={() => setMenuFor(menuFor === word.id ? null : word.id)}
                  >
                    ⋯
                  </button>
                  {menuFor === word.id ? (
                    <div className="word-menu-pop" role="menu">
                      {folders.length > 0 ? (
                        <label className="word-menu-field">
                          <span className="field-label">Folder</span>
                          <select
                            className="select"
                            value={folderValue}
                            onChange={(event) => {
                              setMenuFor(null)
                              moveWord(word.id, event.target.value || null)
                            }}
                          >
                            <option value="">No folder</option>
                            {folders.map((folder) => (
                              <option key={folder.id} value={folder.id}>
                                {folder.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <span className="word-menu-hint">No folders yet.</span>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        className="word-menu-item danger"
                        onClick={() => {
                          setMenuFor(null)
                          removeWord(word)
                        }}
                      >
                        Remove word
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {deleteTarget ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            if (!deleting) setDeleteTarget(null)
          }}
        >
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <div>
                <p className="share-eyebrow">Delete folder</p>
                <h2 className="modal-title">{deleteTarget.name}</h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setDeleteTarget(null)}
                aria-label="Close"
                disabled={deleting}
              >
                ×
              </button>
            </div>

            <p className="share-hint">
              {deleteCount === 0
                ? 'This folder is empty. Deleting it cannot be undone.'
                : `This folder holds ${deleteCount} ${deleteCount === 1 ? 'word' : 'words'}. Choose whether to delete them too.`}
            </p>

            <div className="share-modal-actions">
              <button
                type="button"
                className="btn ghost"
                onClick={() => confirmDeleteFolder(false)}
                disabled={deleting}
              >
                {deleting ? 'Working…' : 'Delete folder only'}
              </button>
              {deleteCount > 0 ? (
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => confirmDeleteFolder(true)}
                  disabled={deleting}
                >
                  Delete folder + {deleteCount} {deleteCount === 1 ? 'word' : 'words'}
                </button>
              ) : null}
            </div>

            {deleteCount > 0 ? (
              <p className="share-modal-note">
                Deleting the words also removes their translations and review history. This cannot be
                undone.
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {shareFolder ? (
        <ShareDialog
          folder={shareFolder}
          notify={notify}
          onClose={() => setShareFolder(null)}
          onChanged={() => {
            load()
            onChanged?.()
          }}
        />
      ) : null}
    </div>
  )
}
