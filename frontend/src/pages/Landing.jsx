import { useState } from 'react'

const DEMO_TOKENS = [
  { word: 'Я', translation: 'I', note: 'pronoun' },
  { word: 'читаю', translation: 'am reading', note: 'verb · читать' },
  { word: 'интересную', translation: 'interesting', note: 'adjective · accusative' },
  { word: 'книгу', translation: 'book', note: 'noun · accusative' },
]

const FEATURES = [
  {
    icon: 'tap',
    title: 'Tap-to-translate reader',
    text: 'Read real Russian text and tap any word for an instant, sentence-aware translation.',
  },
  {
    icon: 'context',
    title: 'Context that sticks',
    text: 'Every saved word keeps the sentence you met it in, so reviews bring the meaning back.',
  },
  {
    icon: 'repeat',
    title: 'Smart spaced repetition',
    text: 'Cards return right before you would forget them, so a few minutes a day is enough.',
  },
  {
    icon: 'cards',
    title: 'Flashcards and quizzes',
    text: 'Warm up with cards, then test yourself with multiple-choice quizzes on the same deck.',
  },
  {
    icon: 'folder',
    title: 'Folders and sharing',
    text: 'Group vocabulary by topic or textbook chapter, and share a list with one link.',
  },
  {
    icon: 'chart',
    title: 'Progress you can see',
    text: 'Streaks, retention, review forecast and card maturity, all in one honest dashboard.',
  },
]

const STEPS = [
  {
    title: 'Bring any text',
    text: 'Paste an article, open a YouTube transcript, or scan a page from a textbook.',
  },
  {
    title: 'Tap what you do not know',
    text: 'Read naturally. One tap gives you the meaning in context and saves it to your list.',
  },
  {
    title: 'Practice until it sticks',
    text: 'Your saved words come back as flashcards and quizzes, timed by spaced repetition.',
  },
]

const ICONS = {
  tap: ['M4 7h11a3 3 0 0 1 0 6H9l-3 4', 'M4 13h9', 'M17 15l3 3'],
  context: ['M4 6.5A2.5 2.5 0 0 1 6.5 4H20v14.5A1.5 1.5 0 0 1 18.5 20H6.5A2.5 2.5 0 0 1 4 17.5z', 'M8 8h8', 'M8 12h6'],
  repeat: ['M4 8a8 8 0 0 1 14-3l2 2', 'M20 4v4h-4', 'M20 16a8 8 0 0 1-14 3l-2-2', 'M4 20v-4h4'],
  cards: ['M5 7h11v13H5z', 'M8 4h11v13', 'M8 11h5', 'M8 15h5'],
  folder: ['M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z'],
  chart: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
}

function FeatureIcon({ name }) {
  const paths = ICONS[name] || ICONS.tap
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

function scrollTo(id) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

export default function Landing({ onStart, signedIn }) {
  const [active, setActive] = useState(3)

  return (
    <div className="landing">
      <header className="landing-topbar">
        <div className="landing-brand">
          <span className="brand-mark">РУ</span>
          <span className="landing-brand-text">
            <strong>VerbaRead</strong>
            <small>Read · tap · remember</small>
          </span>
        </div>
        <nav className="landing-nav" aria-label="Landing">
          <button type="button" onClick={() => scrollTo('features')}>
            Features
          </button>
          <button type="button" onClick={() => scrollTo('how')}>
            How it works
          </button>
        </nav>
        <div className="landing-top-actions">
          {signedIn ? null : (
            <button type="button" className="btn ghost small" onClick={onStart}>
              Sign in
            </button>
          )}
          <button type="button" className="btn primary small" onClick={onStart}>
            {signedIn ? 'Open the app' : 'Get started'}
          </button>
        </div>
      </header>

      <main>
        <section className="landing-hero">
          <div className="landing-hero-copy">
            <p className="landing-eyebrow">Russian reading, made stick</p>
            <h1 className="landing-title">
              Read Russian.
              <br />
              Keep <span className="landing-gradient">every word</span>.
            </h1>
            <p className="landing-sub">
              VerbaRead turns anything you read into vocabulary you actually remember. Tap a word for
              context-aware translation, then review it with smart spaced repetition.
            </p>
            <div className="landing-cta-row">
              <button type="button" className="btn primary landing-cta" onClick={onStart}>
                Start reading free
              </button>
              <button type="button" className="btn ghost landing-cta" onClick={() => scrollTo('how')}>
                See how it works
              </button>
            </div>
            <p className="landing-trust">Free to start · Text, YouTube and photos · No card needed</p>
          </div>

          <div className="landing-demo" aria-label="Interactive reader preview">
            <div className="landing-demo-head">
              <span className="landing-demo-dot" />
              <span>Reader preview</span>
              <span className="landing-demo-badge">A1 · short story</span>
            </div>
            <p className="landing-demo-sentence">
              {DEMO_TOKENS.map((token, index) => (
                <button
                  key={token.word}
                  type="button"
                  className={`landing-token${active === index ? ' active' : ''}`}
                  onClick={() => setActive(index)}
                >
                  {token.word}
                </button>
              ))}
            </p>
            <div className="landing-demo-pop" role="status">
              <strong>{DEMO_TOKENS[active].translation}</strong>
              <span>{DEMO_TOKENS[active].note}</span>
            </div>
            <div className="landing-demo-foot">
              <span className="landing-chip">+ saved to vocabulary</span>
              <span className="landing-demo-hint">Tap a word to try it</span>
            </div>
          </div>
        </section>

        <section className="landing-strip" aria-label="Highlights">
          <div><strong>Tap</strong><span>translate in context</span></div>
          <div><strong>Save</strong><span>keep the sentence</span></div>
          <div><strong>Review</strong><span>right before you forget</span></div>
          <div><strong>Track</strong><span>streaks and retention</span></div>
        </section>

        <section className="landing-section" id="features">
          <div className="landing-section-head">
            <p className="landing-eyebrow">Everything in one place</p>
            <h2 className="landing-h2">A reading habit that builds your vocabulary</h2>
            <p className="landing-section-sub">
              Stop juggling a reader, a translator, a flashcard app and a spreadsheet. VerbaRead keeps
              the whole loop together.
            </p>
          </div>
          <div className="landing-features">
            {FEATURES.map((feature) => (
              <article key={feature.title} className="landing-feature">
                <span className="landing-feature-icon">
                  <FeatureIcon name={feature.icon} />
                </span>
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-section" id="how">
          <div className="landing-section-head">
            <p className="landing-eyebrow">How it works</p>
            <h2 className="landing-h2">Three steps, then it is a habit</h2>
          </div>
          <div className="landing-steps">
            {STEPS.map((step, index) => (
              <article key={step.title} className="landing-step">
                <span className="landing-step-num">{index + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="landing-section landing-showcase">
          <div className="landing-showcase-copy">
            <p className="landing-eyebrow">From reading to recall</p>
            <h2 className="landing-h2">Meet a word once. Remember it for good.</h2>
            <p className="landing-section-sub">
              Every word you tap becomes a card with its context. Review it as a flashcard, then prove
              it with a quiz. Correct answers push the next review further out; misses bring it back
              sooner.
            </p>
            <ul className="landing-checks">
              <li>Flashcards with Again, Hard, Good and Easy</li>
              <li>Quiz mode built from the same deck</li>
              <li>Filter practice by folder or status</li>
            </ul>
            <button type="button" className="btn primary landing-cta" onClick={onStart}>
              Try a practice session
            </button>
          </div>
          <div className="landing-card-stage" aria-hidden="true">
            <div className="landing-flashcard">
              <div className="landing-flashcard-head">
                <span className="landing-status-dot" />
                <span>Learning</span>
              </div>
              <p className="landing-flashcard-lemma">книга</p>
              <p className="landing-flashcard-translation">book · noun</p>
              <div className="landing-grade-row">
                <span className="again">Again</span>
                <span className="hard">Hard</span>
                <span className="good">Good</span>
                <span className="easy">Easy</span>
              </div>
            </div>
            <div className="landing-mini-card">
              <span className="landing-mini-label">Retention</span>
              <strong>92%</strong>
              <span className="landing-mini-bar"><span style={{ width: '92%' }} /></span>
            </div>
          </div>
        </section>

        <section className="landing-cta-band">
          <h2>Your next Russian article can be your best lesson.</h2>
          <p>Read something you enjoy, tap the words you do not know, and let the reviews do the rest.</p>
          <button type="button" className="btn primary landing-cta" onClick={onStart}>
            Start reading free
          </button>
          <span className="landing-trust">No card needed · Your words stay yours</span>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-brand">
          <span className="brand-mark">РУ</span>
          <span className="landing-brand-text">
            <strong>VerbaRead</strong>
            <small>Read Russian, tap words, remember them.</small>
          </span>
        </div>
        <div className="landing-footer-links">
          <button type="button" onClick={() => scrollTo('features')}>Features</button>
          <button type="button" onClick={() => scrollTo('how')}>How it works</button>
          <button type="button" onClick={onStart}>Open app</button>
        </div>
      </footer>
    </div>
  )
}
