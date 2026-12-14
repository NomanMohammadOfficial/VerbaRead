import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api.js'
import { STATUSES, statusMeta } from '../statuses.js'

const GRADES = [
  { value: 1, label: 'Again', kind: 'again' },
  { value: 2, label: 'Hard', kind: 'hard' },
  { value: 3, label: 'Good', kind: 'good' },
  { value: 4, label: 'Easy', kind: 'easy' },
]

const LIMITS = [20, 50, 100]

function highlight(sentence, needle) {
  if (!sentence || !needle) return sentence
  const at = sentence.toLowerCase().indexOf(needle.toLowerCase())
  if (at < 0) return sentence
  return [
    sentence.slice(0, at),
    <mark key="mark">{sentence.slice(at, at + needle.length)}</mark>,
    sentence.slice(at + needle.length),
  ]
}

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

export default function Practice({ onChanged, notify }) {
  const [queue, setQueue] = useState([])
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sessionCount, setSessionCount] = useState(0)
  const [done, setDone] = useState(false)

  const [folders, setFolders] = useState([])
  const [folderId, setFolderId] = useState('')
  const [status, setStatus] = useState('')
  const [scope, setScope] = useState('due')
  const [limit, setLimit] = useState(20)

  const [mode, setMode] = useState('review')
  const [quizSeed, setQuizSeed] = useState(0)
  const [quizIndex, setQuizIndex] = useState(0)
  const [quizSelected, setQuizSelected] = useState(null)
  const [quizScore, setQuizScore] = useState(0)
  const [quizDone, setQuizDone] = useState(false)
  const [gradedIds, setGradedIds] = useState(() => new Set())

  useEffect(() => {
    let alive = true
    api
      .wordFolders()
      .then((data) => {
        if (alive) setFolders(Array.isArray(data) ? data : [])
      })
      .catch(() => {
        if (alive) setFolders([])
      })
    return () => {
      alive = false
    }
  }, [])

  const resetQuiz = useCallback(() => {
    setQuizIndex(0)
    setQuizSelected(null)
    setQuizScore(0)
    setQuizDone(false)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    setDone(false)
    setIndex(0)
    setRevealed(false)
    setGradedIds(new Set())
    resetQuiz()
    try {
      const data = await api.practiceDue({
        limit,
        folder_id: folderId || undefined,
        status: status === '' ? undefined : status,
        scope,
      })
      setQueue(data.words || [])
    } catch (err) {
      setError(err.message)
      setQueue([])
    } finally {
      setLoading(false)
    }
  }, [folderId, limit, resetQuiz, scope, status])

  useEffect(() => {
    load()
  }, [load])

  const quizDeck = useMemo(
    () => shuffle(queue.filter((word) => (word.translation || '').trim())),
    // quizSeed forces a re-shuffle even though the queue is unchanged
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queue, quizSeed],
  )

  const quizCurrent = quizDeck[quizIndex]
  const quizOptions = useMemo(
    () => (quizCurrent ? buildOptions(quizDeck, quizCurrent) : []),
    [quizCurrent, quizDeck],
  )

  async function grade(value) {
    const card = queue[index]
    if (!card || busy) return
    setBusy(true)
    try {
      const result = await api.grade(card.id, value)
      setSessionCount((count) => count + 1)
      notify(`Next review ${result.next_due}`)
      onChanged?.()
      if (index + 1 >= queue.length) {
        setDone(true)
      } else {
        setIndex(index + 1)
        setRevealed(false)
      }
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function recordQuizGrade(word, correct) {
    if (!word || gradedIds.has(word.id)) return
    setGradedIds((prev) => new Set(prev).add(word.id))
    try {
      await api.grade(word.id, correct ? 3 : 1)
      setSessionCount((count) => count + 1)
      onChanged?.()
    } catch (err) {
      notify(err.message, 'error')
    }
  }

  function chooseAnswer(option) {
    if (quizSelected !== null) return
    const correct = option === quizCurrent.translation
    setQuizSelected(option)
    if (correct) setQuizScore((value) => value + 1)
    recordQuizGrade(quizCurrent, correct)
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
    setQuizSeed((value) => value + 1)
    resetQuiz()
  }

  const card = queue[index]
  const meta = card ? statusMeta(card.status) : null
  const progress = queue.length && !done ? ((index + 1) / queue.length) * 100 : 0
  const quizProgress = quizDeck.length ? ((quizIndex + 1) / quizDeck.length) * 100 : 0
  const scorePercent = quizDeck.length ? Math.round((quizScore / quizDeck.length) * 100) : 0
  const filtersActive = Boolean(folderId || status !== '' || scope !== 'due' || limit !== 20)

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Practice</h1>
          <p className="page-sub">
            {mode === 'review'
              ? queue.length > 0 && !done
                ? `${index + 1} of ${queue.length}`
                : `${sessionCount} reviewed`
              : quizDeck.length
                ? `${quizScore} correct · ${quizDeck.length} questions`
                : 'No words with translations'}
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn ghost small" onClick={load} disabled={loading}>
            Reload queue
          </button>
        </div>
      </header>

      <div className="practice-filters">
        <label className="practice-filter">
          <span className="field-label">Folder</span>
          <select className="select" value={folderId} onChange={(event) => setFolderId(event.target.value)}>
            <option value="">All words</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name || 'Untitled folder'} ({(folder.word_ids || []).length})
              </option>
            ))}
          </select>
        </label>
        <label className="practice-filter">
          <span className="field-label">Status</span>
          <select className="select" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">Any status</option>
            {STATUSES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="practice-filter">
          <span className="field-label">Words</span>
          <select className="select" value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value="due">Only due</option>
            <option value="all">All in scope</option>
          </select>
        </label>
        <label className="practice-filter">
          <span className="field-label">Session size</span>
          <select
            className="select"
            value={limit}
            onChange={(event) => setLimit(Number(event.target.value))}
          >
            {LIMITS.map((value) => (
              <option key={value} value={value}>
                {value} words
              </option>
            ))}
          </select>
        </label>
        {filtersActive ? (
          <button
            type="button"
            className="btn ghost small practice-filter-reset"
            onClick={() => {
              setFolderId('')
              setStatus('')
              setScope('due')
              setLimit(20)
            }}
          >
            Reset filters
          </button>
        ) : null}
      </div>

      {loading ? <div className="state-card">Loading reviews…</div> : null}
      {!loading && error ? <div className="state-card hint error">{error}</div> : null}

      {!loading && !error ? (
        <div className="share-study-top practice-mode-row">
          <div className="share-mode-switch" role="group" aria-label="Practice mode">
            <button
              type="button"
              className={`share-mode${mode === 'review' ? ' active' : ''}`}
              onClick={() => setMode('review')}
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
          {mode === 'quiz' && quizDeck.length >= 2 ? (
            <button type="button" className="btn ghost small" onClick={restartQuiz}>
              Shuffle
            </button>
          ) : null}
        </div>
      ) : null}

      {!loading && !error && mode === 'review' && done ? (
        <div className="state-card">
          <p>Session complete.</p>
          <p className="dot-label">{sessionCount} cards reviewed</p>
          <button type="button" className="btn primary" onClick={load}>
            Start again
          </button>
        </div>
      ) : null}

      {!loading && !error && mode === 'review' && !done && queue.length === 0 ? (
        <div className="state-card">
          <p>Nothing due right now.</p>
          <p className="dot-label">
            {filtersActive
              ? 'Try another folder, status or “All in scope”.'
              : 'Open a lesson and tap a few words to start learning.'}
          </p>
          <button type="button" className="btn ghost" onClick={load}>
            Check again
          </button>
        </div>
      ) : null}

      {!loading && !error && mode === 'review' && !done && card ? (
        <div className="practice-stage">
          <div className="card flashcard">
            <div className="flash-head">
              <span className="dot" style={{ background: meta.color }} />
              <span className="badge">{meta.label}</span>
            </div>
            <p className="flash-lemma">{card.lemma}</p>
            {card.surface && card.surface !== card.lemma ? <p className="dot-label">seen as {card.surface}</p> : null}
            {queue.length > 1 ? (
              <div className="share-progress-row practice-progress">
                <span>
                  {index + 1} / {queue.length}
                </span>
                <div className="share-progress">
                  <span style={{ width: `${progress}%` }} />
                </div>
              </div>
            ) : null}

            {revealed ? (
              <>
                <p className="flash-translation">{card.translation || 'No translation yet'}</p>
                {card.grammar ? <p className="dot-label">{card.grammar}</p> : null}
                {card.context ? (
                  <blockquote className="flash-context">{highlight(card.context, card.surface || card.lemma)}</blockquote>
                ) : null}
                <div className="grade-row">
                  {GRADES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={`grade-btn ${item.kind}`}
                      disabled={busy}
                      onClick={() => grade(item.value)}
                    >
                      <strong>{item.label}</strong>
                      {card.options?.[String(item.value)] ? <span>{card.options[String(item.value)]}</span> : null}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <button type="button" className="btn primary" onClick={() => setRevealed(true)}>
                Show answer
              </button>
            )}
          </div>
        </div>
      ) : null}

      {!loading && !error && mode === 'quiz' ? (
        quizDone ? (
          <div className="share-quiz-result card">
            <span className="share-eyebrow">Quiz complete</span>
            <strong className="share-quiz-score">{scorePercent}%</strong>
            <span className="share-meta">
              {quizScore} of {quizDeck.length} correct
            </span>
            <div className="share-study-actions">
              <button type="button" className="btn primary" onClick={restartQuiz}>
                Try again
              </button>
              <button type="button" className="btn ghost" onClick={() => setMode('review')}>
                Back to flashcards
              </button>
            </div>
          </div>
        ) : quizCurrent ? (
          <>
            <div className="share-progress-row practice-progress">
              <span>
                Question {quizIndex + 1} / {quizDeck.length} · {quizScore} correct
              </span>
              <div className="share-progress">
                <span style={{ width: `${quizProgress}%` }} />
              </div>
            </div>
            <div className="share-quiz card practice-quiz">
              <span className="share-quiz-lemma">{quizCurrent.lemma}</span>
              {quizCurrent.grammar ? <span className="share-word-grammar">{quizCurrent.grammar}</span> : null}
              <div className="share-quiz-options">
                {quizOptions.map((option) => {
                  const isCorrect = option === quizCurrent.translation
                  const isChosen = quizSelected === option
                  const state =
                    quizSelected === null ? '' : isCorrect ? ' correct' : isChosen ? ' wrong' : ' muted'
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
          <div className="state-card">
            <p>Quiz needs words with translations.</p>
            <p className="dot-label">Add translations in your vocabulary, then reload the queue.</p>
            <button type="button" className="btn ghost" onClick={() => setMode('review')}>
              Back to flashcards
            </button>
          </div>
        )
      ) : null}
    </div>
  )
}
