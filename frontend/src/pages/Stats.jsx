import { useState } from 'react'
import { api } from '../api.js'
import { STATUSES } from '../statuses.js'

const DAY = 86400
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const GRADES = [
  { key: '1', label: 'Again', color: '#ef4444' },
  { key: '2', label: 'Hard', color: '#f59e0b' },
  { key: '3', label: 'Good', color: '#22c55e' },
  { key: '4', label: 'Easy', color: '#3b82f6' },
]

const MATURITY = [
  { key: 'new', label: 'New', color: '#3b82f6' },
  { key: 'learning', label: 'Learning', color: '#f59e0b' },
  { key: 'young', label: 'Young', color: '#84cc16' },
  { key: 'mature', label: 'Mature', color: '#22c55e' },
]

const SOURCE_LABELS = { text: 'Text', youtube: 'YouTube' }

const utc = (day) => new Date(day * 1000)

function fmtDay(day, options = {}) {
  return utc(day).toLocaleDateString(undefined, { timeZone: 'UTC', ...options })
}

function fmtFull(day) {
  return fmtDay(day, { weekday: 'short', month: 'short', day: 'numeric' })
}

function fmtShort(day) {
  return fmtDay(day, { month: 'numeric', day: 'numeric' })
}

function pct(part, whole) {
  return whole ? Math.round((part / whole) * 100) : 0
}

function num(value) {
  return Number(value || 0).toLocaleString()
}

function timeAgo(seconds) {
  if (!seconds) return 'never opened'
  const diff = Math.floor(Date.now() / 1000) - Number(seconds)
  if (diff < 90) return 'just now'
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`
  if (diff < 86400 * 30) return `${Math.round(diff / 86400)}d ago`
  return new Date(Number(seconds) * 1000).toLocaleDateString()
}

function ActivityHeatmap({ days, metric }) {
  if (!Array.isArray(days) || days.length === 0) {
    return <p className="hint">No activity recorded yet.</p>
  }
  const map = new Map(days.map((item) => [item.day, item.count || 0]))
  const first = days[0].day
  const last = days[days.length - 1].day
  const gridStart = first - utc(first).getUTCDay() * DAY
  const gridEnd = last + (6 - utc(last).getUTCDay()) * DAY
  const cells = []
  for (let day = gridStart; day <= gridEnd; day += DAY) {
    cells.push({ day, count: map.get(day) || 0, real: day >= first && day <= last })
  }
  const weeks = []
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7))
  const max = Math.max(1, ...days.map((item) => item.count || 0))
  const level = (count) => {
    if (!count) return 0
    const ratio = count / max
    if (ratio >= 0.75) return 4
    if (ratio >= 0.5) return 3
    if (ratio >= 0.25) return 2
    return 1
  }
  const total = days.reduce((sum, item) => sum + (item.count || 0), 0)
  const groups = []
  for (const week of weeks) {
    const month = utc(week[0].day).getUTCMonth()
    const lastGroup = groups[groups.length - 1]
    if (lastGroup && lastGroup.month === month) lastGroup.span += 1
    else groups.push({ month, span: 1 })
  }

  return (
    <div className="heatmap">
      <div className="heatmap-wrap">
        <div className="heatmap-weekdays" aria-hidden="true">
          {['', 'Mon', '', 'Wed', '', 'Fri', ''].map((label, index) => (
            <span key={index}>{label}</span>
          ))}
        </div>
        <div className="heatmap-main">
          <div className="heatmap-months" style={{ gridTemplateColumns: `repeat(${weeks.length}, 12px)` }}>
            {groups.map((group, index) => (
              <span key={index} style={{ gridColumn: `span ${group.span}` }}>
                {MONTHS[group.month]}
              </span>
            ))}
          </div>
          <div
            className="heatmap-grid"
            role="img"
            aria-label={`${total} ${metric} in the last year`}
          >
            {cells.map((cell) => (
              <span
                key={cell.day}
                className={`hm-cell ${cell.real ? `l${level(cell.count)}` : 'l-none'}`}
                title={cell.real ? `${fmtFull(cell.day)}: ${cell.count} ${metric}` : undefined}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="hm-foot">
        <span className="muted">
          {num(total)} {metric} in the last year
        </span>
        <span className="hm-scale">
          Less
          {[0, 1, 2, 3, 4].map((value) => (
            <span key={value} className={`hm-cell l${value}`} />
          ))}
          More
        </span>
      </div>
    </div>
  )
}

function Forecast({ forecast, overdue }) {
  const items = Array.isArray(forecast) ? forecast : []
  if (items.length === 0) {
    return <p className="hint">No scheduled reviews yet.</p>
  }
  const max = Math.max(1, ...items.map((item) => item.count || 0))
  return (
    <div className="forecast">
      <div className="forecast-bars">
        {items.map((item, index) => {
          const height = Math.max(2, ((item.count || 0) / max) * 100)
          return (
            <div
              key={item.day}
              className={`forecast-col ${index === 0 ? 'is-today' : ''}`}
              title={`${fmtFull(item.day)}: ${item.count} card${item.count === 1 ? '' : 's'}`}
            >
              <span className="forecast-count" style={{ bottom: `calc(${height}% + 3px)` }}>
                {item.count || ''}
              </span>
              <span className="forecast-bar" style={{ height: `${height}%` }} />
              <span className="forecast-label">
                {index === 0 ? 'Today' : fmtShort(item.day)}
              </span>
            </div>
          )
        })}
      </div>
      {overdue > 0 ? (
        <p className="hint">
          {num(overdue)} overdue card{overdue === 1 ? '' : 's'} folded into today.
        </p>
      ) : null}
    </div>
  )
}

function AnswerButtons({ grades }) {
  const total = GRADES.reduce((sum, grade) => sum + (grades[grade.key] || 0), 0)
  return (
    <>
      <div className="answer-bar">
        {GRADES.map((grade) => {
          const value = grades[grade.key] || 0
          if (!value) return null
          return (
            <span
              key={grade.key}
              className="answer-seg"
              style={{ width: `${(value / total) * 100}%`, background: grade.color }}
              title={`${grade.label}: ${num(value)}`}
            />
          )
        })}
      </div>
      <div className="answer-list">
        {GRADES.map((grade) => {
          const value = grades[grade.key] || 0
          return (
            <div key={grade.key} className="answer-row">
              <span className="dot" style={{ background: grade.color }} />
              <span className="answer-name">{grade.label}</span>
              <span className="answer-count">{num(value)}</span>
              <span className="answer-pct">{pct(value, total)}%</span>
            </div>
          )
        })}
      </div>
    </>
  )
}

function MaturityDonut({ maturity }) {
  const total = MATURITY.reduce((sum, item) => sum + (maturity[item.key] || 0), 0)
  let acc = 0
  const stops = MATURITY.map((item) => {
    const share = total ? ((maturity[item.key] || 0) / total) * 100 : 0
    const stop = `${item.color} ${acc}% ${acc + share}%`
    acc += share
    return stop
  })
  return (
    <div className="maturity">
      <div
        className="donut"
        style={total ? { background: `conic-gradient(${stops.join(', ')})` } : undefined}
      >
        <div className="donut-hole">
          <strong>{num(total)}</strong>
          <span>cards</span>
        </div>
      </div>
      <div className="maturity-legend">
        {MATURITY.map((item) => {
          const value = maturity[item.key] || 0
          return (
            <div key={item.key} className="maturity-row">
              <span className="maturity-swatch" style={{ background: item.color }} />
              <span className="maturity-name">{item.label}</span>
              <span className="maturity-count">{num(value)}</span>
              <span className="maturity-pct">{pct(value, total)}%</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function DayBars({ days }) {
  if (!Array.isArray(days) || days.length === 0) return null
  const max = Math.max(1, ...days.map((item) => item.count || 0))
  return (
    <div className="day-bars">
      {days.map((item, index) => (
        <div
          key={item.day}
          className="day-col"
          title={`${fmtFull(item.day)}: ${item.count} review${item.count === 1 ? '' : 's'}`}
        >
          <span className="day-bar" style={{ height: `${Math.max(2, (item.count / max) * 100)}%` }} />
          {index % 5 === 0 ? <span className="day-label">{fmtShort(item.day)}</span> : null}
        </div>
      ))}
    </div>
  )
}

export default function Stats({ stats, refreshStats, notify }) {
  const [activityMetric, setActivityMetric] = useState('reviews')

  if (!stats) {
    return (
      <div className="page">
        <div className="state-card">Loading…</div>
      </div>
    )
  }

  const byStatus = stats.byStatus || {}
  const total = STATUSES.reduce((sum, item) => sum + (byStatus[String(item.value)] || 0), 0)
  const scale = Math.max(1, total)
  const reviews = stats.reviews || {}
  const grades = reviews.grades || {}
  const maturity = stats.maturity || {}
  const added = stats.added || {}
  const reading = stats.reading || {}
  const activity = stats.activity || {}
  const forecast = Array.isArray(stats.forecast) ? stats.forecast : []
  const recent = Array.isArray(reviews.recent) ? reviews.recent : []
  const streak = reviews.currentStreak ?? stats.streakDays ?? 0
  const tomorrow = forecast[1]?.count ?? 0
  const sources = reading.sources || {}
  const recentLessons = Array.isArray(reading.recent) ? reading.recent : []
  const activityDays = activityMetric === 'reviews' ? activity.reviews : activity.added

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Progress</h1>
          <p className="page-sub">
            {num(stats.totalWords)} words · {num(reviews.total ?? reviews.lastYear)} reviews ·{' '}
            {num(reading.total ?? stats.lessons)} lessons
          </p>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="btn ghost"
            onClick={() => api.downloadAnki().catch((err) => notify?.(err.message, 'error'))}
          >
            Export Anki
          </button>
          <button type="button" className="btn" onClick={refreshStats}>
            Refresh
          </button>
        </div>
      </header>

      <div className="stat-grid">
        <div className="card stat-card">
          <span className="stat-label">Words saved</span>
          <span className="stat-value">{num(stats.totalWords)}</span>
          <span className="stat-hint">+{num(added.thisWeek)} this week</span>
        </div>
        <div className="card stat-card">
          <span className="stat-label">Reviews</span>
          <span className="stat-value">{num(reviews.total ?? reviews.lastYear)}</span>
          <span className="stat-hint">{num(reviews.last7)} in the last 7 days</span>
        </div>
        <div className="card stat-card">
          <span className="stat-label">Due now</span>
          <span className="stat-value">{num(stats.due)}</span>
          <span className="stat-hint">{num(tomorrow)} due tomorrow</span>
        </div>
        <div className="card stat-card">
          <span className="stat-label">Streak</span>
          <span className="stat-value">{num(streak)}d</span>
          <span className="stat-hint">best {num(reviews.longestStreak ?? streak)}d</span>
        </div>
        <div className="card stat-card">
          <span className="stat-label">Retention</span>
          <span className="stat-value">{reviews.lastYear ? `${reviews.retention}%` : '—'}</span>
          <span className="stat-hint">
            {num(reviews.passed)} passed · {num(reviews.failed)} missed
          </span>
        </div>
        <div className="card stat-card">
          <span className="stat-label">Lessons</span>
          <span className="stat-value">{num(reading.total ?? stats.lessons)}</span>
          <span className="stat-hint">{num(reading.openedThisWeek)} opened this week</span>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="section-title">Activity</h2>
            <p className="card-sub">A year of showing up, one day at a time.</p>
          </div>
          <div className="segmented" role="group" aria-label="Activity metric">
            <button
              type="button"
              className={`seg-btn ${activityMetric === 'reviews' ? 'active' : ''}`}
              onClick={() => setActivityMetric('reviews')}
            >
              Reviews
            </button>
            <button
              type="button"
              className={`seg-btn ${activityMetric === 'added' ? 'active' : ''}`}
              onClick={() => setActivityMetric('added')}
            >
              Words added
            </button>
          </div>
        </div>
        <ActivityHeatmap days={activityDays} metric={activityMetric === 'reviews' ? 'reviews' : 'words added'} />
      </section>

      <div className="stats-columns">
        <section className="card">
          <h2 className="section-title">Review forecast</h2>
          <p className="card-sub">Cards scheduled over the next 14 days.</p>
          <Forecast forecast={forecast} overdue={stats.overdue || 0} />
        </section>

        <section className="card">
          <h2 className="section-title">Answer buttons</h2>
          <p className="card-sub">
            {num(reviews.lastYear)} reviews in the last year · {num(reviews.activeDays)} active days ·{' '}
            {num(reviews.averagePerActiveDay)} avg/day
          </p>
          <AnswerButtons grades={grades} />
        </section>
      </div>

      <div className="stats-columns">
        <section className="card">
          <h2 className="section-title">Card maturity</h2>
          <p className="card-sub">How deeply your words are rooted.</p>
          <MaturityDonut maturity={maturity} />
        </section>

        <section className="card">
          <h2 className="section-title">Reviews · last 30 days</h2>
          <p className="card-sub">
            {num(reviews.last30)} reviews · {num(reviews.today)} today · {num(reviews.yesterday)}{' '}
            yesterday
          </p>
          <DayBars days={recent} />
          {recent.length === 0 ? (
            <p className="hint">No reviews yet. Practice a few words to start the chart.</p>
          ) : null}
        </section>
      </div>

      <div className="stats-columns">
        <section className="card">
          <h2 className="section-title">Word status</h2>
          <div className="distribution">
            {STATUSES.map((item) => (
              <span
                key={item.value}
                className="distribution-seg"
                style={{
                  width: `${((byStatus[String(item.value)] || 0) / scale) * 100}%`,
                  background: item.color,
                }}
                title={`${item.label}: ${byStatus[String(item.value)] || 0}`}
              />
            ))}
          </div>
          <div className="legend">
            {STATUSES.map((item) => (
              <span key={item.value} className="legend-item">
                <span className="dot" style={{ background: item.color }} />
                {item.label} · {byStatus[String(item.value)] || 0}
              </span>
            ))}
          </div>
        </section>

        <section className="card">
          <h2 className="section-title">Reading</h2>
          <p className="card-sub">
            {num(reading.createdThisWeek)} added this week · {num(reading.openedThisWeek)} opened
          </p>
          <div className="source-list">
            {Object.entries(sources).map(([source, count]) => (
              <div key={source} className="source-row">
                <span className="source-name">{SOURCE_LABELS[source] || source}</span>
                <span className="source-bar-track">
                  <span
                    className="source-bar"
                    style={{ width: `${pct(count, reading.total || 1)}%` }}
                  />
                </span>
                <span className="source-count">{num(count)}</span>
              </div>
            ))}
            {Object.keys(sources).length === 0 ? <p className="hint">No lessons imported yet.</p> : null}
          </div>
          {recentLessons.length > 0 ? (
            <div className="reading-list">
              {recentLessons.map((lesson) => (
                <div key={lesson.id} className="reading-row">
                  <span className="reading-title">{lesson.title}</span>
                  <span className="reading-meta">
                    {SOURCE_LABELS[lesson.source_type] || lesson.source_type} ·{' '}
                    {timeAgo(lesson.last_opened_at)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  )
}
