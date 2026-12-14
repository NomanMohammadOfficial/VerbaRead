import { useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { useAuth } from '../auth.jsx'
import Login from '../Login.jsx'

function shuffle(list) {
  const copy = [...list]
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    const temp = copy[i]
    copy[i] = copy[j]
    copy[j] = temp
  }
  return copy
}

function navigate(path) {
  if (window.location.pathname === path) return
  window.history.pushState({}, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

function openFolder(folderId) {
  if (folderId) {
    try {
      window.sessionStorage.setItem('vr:wfolder', folderId)
    } catch {
      // ignore storage failures
    }
  }
  navigate('/words')
}

function importTitle(result) {
  if (result.already_owned) return 'Already in your vocabulary'
  if (result.total > 0) return 'Saved to your vocabulary'
  if (result.kept > 0) return 'Already in your vocabulary'
  return 'Nothing to save'
}

function importMessage(result, fallbackName) {
  const name = result.folder?.name || fallbackName
  if (result.already_owned) {
    return `“${name}” is your own folder, so there is nothing to copy.`
  }
  if (result.total > 0) {
    const kept = result.kept
      ? ` ${result.kept} already ${result.kept === 1 ? 'was' : 'were'} in other folders and kept in place.`
      : ''
    return `${result.total} ${result.total === 1 ? 'word' : 'words'} added to “${name}”.${kept}`
  }
  if (result.kept > 0) {
    return `All ${result.kept} ${result.kept === 1 ? 'word is' : 'words are'} already in your vocabulary.`
  }
  return 'This list has no words to save.'
}

function buildOptions(words, current) {
  const seen = new Set([current.translation])
  const pool = []
  for (const word of words) {
    const translation = (word.translation || '').trim()
    if (!translation || seen.has(translation)) continue
    seen.add(translation)
    pool.push(translation)
  }
  return shuffle([current.translation, ...shuffle(pool).slice(0, 3)])
}

export default function SharedFolder({ token }) {
  const { enabled, session } = useAuth()
  const signedIn = !enabled || Boolean(session)

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('study')
  const [mode, setMode] = useState('cards')
  const [order, setOrder] = useState([])
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [quizIndex, setQuizIndex] = useState(0)
  const [quizSelected, setQuizSelected] = useState(null)
  const [quizScore, setQuizScore] = useState(0)
  const [quizDone, setQuizDone] = useState(false)
  const [search, setSearch] = useState('')
  const [showAuth, setShowAuth] = useState(false)
  const [importing, setImporting] = useState(false)
  const [imported, setImported] = useState(null)
  const [importError, setImportError] = useState('')

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    setData(null)
    setImported(null)
    setImportError('')
    api
      .sharedFolder(token)
      .then((payload) => {
        if (!alive) return
        const words = payload?.words || []
        setData({ ...payload, words })
        setOrder(shuffle(words.map((_, i) => i)))
        setIndex(0)
        setRevealed(false)
        setQuizIndex(0)
        setQuizSelected(null)
        setQuizScore(0)
        setQuizDone(false)
      })
      .catch((err) => {
        if (alive) setError(err.message || 'This shared folder could not be loaded.')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [token])

  useEffect(() => {
    if (signedIn && showAuth) setShowAuth(false)
  }, [signedIn, showAuth])

  useEffect(() => {
    if (!showAuth) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') setShowAuth(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showAuth])

  const words = useMemo(() => data?.words || [], [data])
  const deck = useMemo(
    () => order.map((position) => words[position]).filter(Boolean),
    [order, words],
  )
  const quizDeck = useMemo(
    () => order.map((position) => words[position]).filter((word) => word?.translation),
    [order, words],
  )
  const current = deck[index]
  const quizCurrent = quizDeck[quizIndex]
  const quizOptions = useMemo(
    () => (quizCurrent ? buildOptions(quizDeck, quizCurrent) : []),
    [quizCurrent, quizDeck],
  )
  const filteredWords = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return words
    return words.filter((word) =>
      [word.lemma, word.surface, word.translation, word.grammar]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(query)),
    )
  }, [search, words])

  useEffect(() => {
    if (tab !== 'study' || mode !== 'cards' || showAuth || !deck.length) return undefined
    const onKey = (event) => {
      const tag = event.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault()
        if (revealed) {
          setIndex((value) => (value + 1) % deck.length)
          setRevealed(false)
        } else {
          setRevealed(true)
        }
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        setIndex((value) => (value + 1) % deck.length)
        setRevealed(false)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        setIndex((value) => (value - 1 + deck.length) % deck.length)
        setRevealed(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deck.length, mode, revealed, showAuth, tab])

  function reshuffle() {
    setOrder(shuffle(words.map((_, i) => i)))
    setIndex(0)
    setRevealed(false)
    setQuizIndex(0)
    setQuizSelected(null)
    setQuizScore(0)
    setQuizDone(false)
  }

  function previousCard() {
    if (!deck.length) return
    setIndex((value) => (value - 1 + deck.length) % deck.length)
    setRevealed(false)
  }

  function nextCard() {
    if (!deck.length) return
    setIndex((value) => (value + 1) % deck.length)
    setRevealed(false)
  }

  function chooseAnswer(option) {
    if (quizSelected !== null) return
    setQuizSelected(option)
    if (option === quizCurrent.translation) setQuizScore((value) => value + 1)
  }

  function nextQuestion() {
    if (quizIndex + 1 >= quizDeck.length) {
      setQuizDone(true)
      return
    }
    setQuizIndex((value) => value + 1)
    setQuizSelected(null)
  }

  function restartQuiz() {
    setOrder(shuffle(words.map((_, i) => i)))
    setQuizIndex(0)
    setQuizSelected(null)
    setQuizScore(0)
    setQuizDone(false)
  }

  async function handleImport() {
    if (!signedIn) {
      setShowAuth(true)
      return
    }
    setImporting(true)
    setImportError('')
    try {
      const result = await api.importSharedFolder(token)
      setImported(result)
    } catch (err) {
      setImportError(err.message || 'Could not save this list. Please try again.')
    } finally {
      setImporting(false)
    }
  }

  const progress = deck.length ? ((index + 1) / deck.length) * 100 : 0
  const quizProgress = quizDeck.length ? ((quizIndex + 1) / quizDeck.length) * 100 : 0
  const scorePercent = quizDeck.length ? Math.round((quizScore / quizDeck.length) * 100) : 0

  return (
    <div className="share-page">
      <header className="share-topbar">
        <button type="button" className="share-brand" onClick={() => navigate('/')}>
          <span className="brand-mark">РУ</span>
          <span className="share-brand-text">
            <strong>VerbaRead</strong>
            <small>Read · tap · remember</small>
          </span>
        </button>
        <div className="share-top-actions">
          {signedIn ? (
            <button type="button" className="btn ghost small" onClick={() => navigate('/words')}>
              My vocabulary
            </button>
          ) : (
            <button type="button" className="btn ghost small" onClick={() => setShowAuth(true)}>
              Sign in
            </button>
          )}
        </div>
      </header>

      <main className="share-main">
        {loading ? <div className="state-card">Loading shared folder…</div> : null}

        {!loading && error ? (
          <div className="share-empty">
            <p className="share-eyebrow">Shared vocabulary</p>
            <h1 className="share-title">This link is not available</h1>
            <p className="share-meta">{error}</p>
            <button type="button" className="btn primary" onClick={() => navigate('/')}>
              Go to VerbaRead
            </button>
          </div>
        ) : null}

        {!loading && !error && data ? (
          <>
            <section className="share-hero">
              <div className="share-hero-copy">
                <p className="share-eyebrow">Shared vocabulary folder</p>
                <h1 className="share-title">{data.name || 'Vocabulary list'}</h1>
                {data.shared_by ? (
                  <p className="share-byline">
                    <span className="share-by-avatar" aria-hidden="true">
                      {data.shared_by.charAt(0)}
                    </span>
                    <span>
                      Shared by <strong>{data.shared_by}</strong>
                    </span>
                  </p>
                ) : null}
                <p className="share-meta">
                  {words.length} {words.length === 1 ? 'word' : 'words'} · shared with a link
                </p>
              </div>
              <div className="share-save">
                {imported ? (
                  <div className="share-saved">
                    <strong>{importTitle(imported)}</strong>
                    <span>{importMessage(imported, data.name)}</span>
                    <div className="share-saved-actions">
                      <button
                        type="button"
                        className="btn primary small"
                        onClick={() => openFolder(imported.folder?.id)}
                      >
                        {imported.folder ? 'Open my folder' : 'Open my vocabulary'}
                      </button>
                      <button type="button" className="btn ghost small" onClick={() => setImported(null)}>
                        Keep studying
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn primary"
                      onClick={handleImport}
                      disabled={importing}
                    >
                      {importing
                        ? 'Saving…'
                        : signedIn
                          ? `Save ${words.length} words to my vocabulary`
                          : 'Sign in to save this list'}
                    </button>
                    <span className="share-save-hint">
                      Free · keeps a copy in your own account
                    </span>
                    {importError ? <p className="share-error">{importError}</p> : null}
                  </>
                )}
              </div>
            </section>

            <div className="share-tabs" role="tablist" aria-label="Shared folder views">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'study'}
                className={`share-tab${tab === 'study' ? ' active' : ''}`}
                onClick={() => setTab('study')}
              >
                Practice
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'words'}
                className={`share-tab${tab === 'words' ? ' active' : ''}`}
                onClick={() => setTab('words')}
              >
                All words
              </button>
            </div>

            {tab === 'study' ? (
              <section className="share-study card">
                <div className="share-study-top">
                  <div className="share-mode-switch" role="group" aria-label="Practice mode">
                    <button
                      type="button"
                      className={`share-mode${mode === 'cards' ? ' active' : ''}`}
                      onClick={() => setMode('cards')}
                    >
                      Flashcards
                    </button>
                    <button
                      type="button"
                      className={`share-mode${mode === 'quiz' ? ' active' : ''}`}
                      onClick={() => setMode('quiz')}
                      disabled={quizDeck.length < 2}
                      title={quizDeck.length < 2 ? 'Add translations to use quiz mode' : undefined}
                    >
                      Quiz
                    </button>
                  </div>
                  <button type="button" className="btn ghost small" onClick={reshuffle}>
                    Shuffle
                  </button>
                </div>

                {mode === 'cards' ? (
                  deck.length ? (
                    <>
                      <div className="share-progress-row">
                        <span>
                          {index + 1} / {deck.length}
                        </span>
                        <div className="share-progress">
                          <span style={{ width: `${progress}%` }} />
                        </div>
                      </div>
                      <div
                        className="share-card"
                        role="button"
                        tabIndex={0}
                        onClick={() => setRevealed((value) => !value)}
                        onKeyDown={(event) => {
                          if (event.key === ' ' || event.key === 'Enter') {
                            event.preventDefault()
                            setRevealed((value) => !value)
                          }
                        }}
                      >
                        {current?.surface && current.surface !== current.lemma ? (
                          <span className="share-card-note">form: {current.surface}</span>
                        ) : null}
                        <span className="share-card-lemma">{current?.lemma}</span>
                        {current?.grammar ? (
                          <span className="share-word-grammar">{current.grammar}</span>
                        ) : null}
                        {revealed ? (
                          <>
                            <span className="share-card-divider" />
                            <span className="share-card-translation">
                              {current?.translation || 'No translation yet'}
                            </span>
                          </>
                        ) : (
                          <span className="share-card-hint">Tap or press Space to reveal</span>
                        )}
                      </div>
                      <div className="share-study-actions">
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={previousCard}
                          disabled={deck.length < 2}
                        >
                          ← Previous
                        </button>
                        {revealed ? (
                          <button type="button" className="btn primary" onClick={nextCard}>
                            Next word →
                          </button>
                        ) : (
                          <button type="button" className="btn primary" onClick={() => setRevealed(true)}>
                            Show translation
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="state-card">This folder does not have any words yet.</div>
                  )
                ) : quizDone ? (
                  <div className="share-quiz-result">
                    <span className="share-eyebrow">Quiz complete</span>
                    <strong className="share-quiz-score">{scorePercent}%</strong>
                    <span className="share-meta">
                      {quizScore} of {quizDeck.length} correct
                    </span>
                    <div className="share-study-actions">
                      <button type="button" className="btn primary" onClick={restartQuiz}>
                        Try again
                      </button>
                      <button type="button" className="btn ghost" onClick={() => setMode('cards')}>
                        Back to flashcards
                      </button>
                    </div>
                  </div>
                ) : quizCurrent ? (
                  <>
                    <div className="share-progress-row">
                      <span>
                        Question {quizIndex + 1} / {quizDeck.length} · {quizScore} correct
                      </span>
                      <div className="share-progress">
                        <span style={{ width: `${quizProgress}%` }} />
                      </div>
                    </div>
                    <div className="share-quiz">
                      <span className="share-quiz-lemma">{quizCurrent.lemma}</span>
                      {quizCurrent.grammar ? (
                        <span className="share-word-grammar">{quizCurrent.grammar}</span>
                      ) : null}
                      <div className="share-quiz-options">
                        {quizOptions.map((option) => {
                          const isCorrect = option === quizCurrent.translation
                          const isChosen = quizSelected === option
                          const state =
                            quizSelected === null
                              ? ''
                              : isCorrect
                                ? ' correct'
                                : isChosen
                                  ? ' wrong'
                                  : ' muted'
                          return (
                            <button
                              key={option}
                              type="button"
                              className={`share-quiz-option${state}`}
                              onClick={() => chooseAnswer(option)}
                              disabled={quizSelected !== null}
                            >
                              {option}
                              {quizSelected !== null && isCorrect ? ' ✓' : null}
                            </button>
                          )
                        })}
                      </div>
                      {quizSelected !== null ? (
                        <button type="button" className="btn primary" onClick={nextQuestion}>
                          {quizIndex + 1 >= quizDeck.length ? 'See result' : 'Next question'}
                        </button>
                      ) : (
                        <p className="share-quiz-hint">Choose the correct translation.</p>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="state-card">Add translations to practice this list as a quiz.</div>
                )}
              </section>
            ) : (
              <section className="share-words card">
                <div className="share-words-toolbar">
                  <input
                    className="input"
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search this list…"
                    aria-label="Search shared words"
                  />
                  <span className="share-word-count">
                    {filteredWords.length} of {words.length}
                  </span>
                </div>
                {filteredWords.length ? (
                  <ul className="share-word-list">
                    {filteredWords.map((word, position) => (
                      <li className="share-word" key={`${word.lemma}-${position}`}>
                        <div className="share-word-main">
                          <span className="share-word-lemma">{word.lemma}</span>
                          {word.grammar ? (
                            <span className="share-word-grammar">{word.grammar}</span>
                          ) : null}
                          {word.surface && word.surface !== word.lemma ? (
                            <span className="share-word-surface">form: {word.surface}</span>
                          ) : null}
                        </div>
                        <span className="share-word-translation">
                          {word.translation || 'No translation yet'}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="share-empty-text">No words match “{search}”.</p>
                )}
              </section>
            )}

            <footer className="share-footer">
              <span>
                Made with <strong>VerbaRead</strong> — read Russian, tap words, remember them.
              </span>
              <button type="button" className="btn ghost small" onClick={() => navigate('/')}>
                Build your own list
              </button>
            </footer>
          </>
        ) : null}
      </main>

      {showAuth ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowAuth(false)}
        >
          <div className="share-auth-modal" onClick={(event) => event.stopPropagation()}>
            <Login
              onBack={() => setShowAuth(false)}
              subtitle="Sign in to save this shared folder to your own vocabulary."
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}
