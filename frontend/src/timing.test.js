import test from 'node:test'
import assert from 'node:assert/strict'
import {
  boundaryChars,
  buildMediaMap,
  buildSpeechTimeline,
  charAtSpeechTime,
  cueWords,
  lessonWords,
  ordinalAtTime,
  speechTimeForChar,
  textChunks,
  wordTiming,
} from './timing.js'

function tokensFrom(words) {
  const tokens = []
  words.forEach((word, position) => {
    if (position) tokens.push({ kind: 'other', text: ' ' })
    tokens.push({ kind: 'word', text: word })
  })
  return tokens
}

test('cueWords splits Russian words and normalises', () => {
  assert.deepEqual(cueWords('Ещё раз, привет!'), ['еще', 'раз', 'привет'])
  assert.deepEqual(cueWords('кни́га'), ['книга'])
  assert.deepEqual(cueWords(''), [])
})

test('lessonWords keeps token indexes and skips punctuation', () => {
  const tokens = tokensFrom(['Однажды', 'в', 'зимний'])
  assert.deepEqual(lessonWords(tokens), [
    { index: 0, word: 'однажды' },
    { index: 2, word: 'в' },
    { index: 4, word: 'зимний' },
  ])
})

test('cues align to their lesson positions', () => {
  const tokens = tokensFrom(['Однажды', 'в', 'зимний', 'вечер', 'я', 'вышел', 'из', 'дома'])
  const cues = [
    { text: 'Однажды в зимний', start: 0, duration: 2 },
    { text: 'вечер я вышел из', start: 2, duration: 2 },
    { text: 'дома', start: 4, duration: 1 },
  ]
  const { ranges, slots } = buildMediaMap(tokens, cues)
  assert.deepEqual(slots, [0, 2, 4, 6, 8, 10, 12, 14])
  assert.deepEqual(ranges.map((range) => range.first), [0, 3, 7])
  assert.deepEqual(ranges.map((range) => range.last), [2, 6, 7])
  assert.deepEqual(ranges.map((range) => range.count), [3, 4, 1])
})

test('a duplicated cue word does not shift later cues', () => {
  const tokens = tokensFrom(['Однажды', 'в', 'зимний', 'вечер', 'я', 'вышел', 'из', 'дома'])
  const cues = [
    { text: 'Однажды в зимний вечер вечер', start: 0, duration: 2 },
    { text: 'вечер я вышел из', start: 2, duration: 2 },
    { text: 'дома', start: 4, duration: 1 },
  ]
  const { ranges } = buildMediaMap(tokens, cues)
  assert.deepEqual(ranges.map((range) => range.first), [0, 3, 7])
})

test('missing cue text falls back without breaking order', () => {
  const tokens = tokensFrom(['Привет', 'мир'])
  const cues = [
    { text: 'Неизвестные слова', start: 0, duration: 1 },
    { text: 'мир', start: 1, duration: 1 },
  ]
  const { ranges } = buildMediaMap(tokens, cues)
  assert.deepEqual(ranges.map((range) => range.first), [0, 1])
  assert.equal(ranges[0].count, 2)
})

test('cue ends are clamped to the next cue start', () => {
  const tokens = tokensFrom(['раз', 'два'])
  const cues = [
    { text: 'раз', start: 0, duration: 5 },
    { text: 'два', start: 1, duration: 1 },
  ]
  const { ranges } = buildMediaMap(tokens, cues)
  assert.equal(ranges[0].end, 1)
})

test('buildMediaMap is empty without cues', () => {
  const tokens = tokensFrom(['раз'])
  assert.deepEqual(buildMediaMap(tokens, []), { ranges: [], slots: [0] })
  assert.deepEqual(buildMediaMap([], [{ text: 'раз', start: 0, duration: 1 }]), { ranges: [], slots: [] })
})

test('time maps to words by character weight', () => {
  const words = ['Я', 'купил', 'интересную', 'книгу']
  const { ranges } = buildMediaMap(tokensFrom(words), [
    { text: words.join(' '), start: 10, duration: 2 },
  ])
  assert.equal(ranges.length, 1)
  assert.deepEqual(ranges[0].chars, [1, 6, 16, 21])
  assert.equal(ordinalAtTime(ranges, 10), 0)
  assert.equal(ordinalAtTime(ranges, 10.1), 1)
  assert.equal(ordinalAtTime(ranges, 11), 2)
  assert.equal(ordinalAtTime(ranges, 11.9), 3)
  assert.equal(ordinalAtTime(ranges, 40), null)
})

test('wordTiming returns the span of one word', () => {
  const words = ['Я', 'купил', 'интересную', 'книгу']
  const { ranges } = buildMediaMap(tokensFrom(words), [
    { text: words.join(' '), start: 0, duration: 2 },
  ])
  const first = wordTiming(ranges, 0)
  const second = wordTiming(ranges, 1)
  const last = wordTiming(ranges, 3)
  assert.equal(first.start, 0)
  assert.ok(Math.abs(first.end - 0.12) < 0.001)
  assert.ok(Math.abs(second.start - (2 * 1) / 21) < 0.001)
  assert.ok(Math.abs(second.end - (2 * 6) / 21) < 0.001)
  assert.ok(Math.abs(last.start - (2 * 16) / 21) < 0.001)
  assert.ok(Math.abs(last.end - 2) < 0.001)
  assert.equal(wordTiming(ranges, 9), null)
})

test('textChunks keeps offsets and splits on sentence ends', () => {
  const text = 'Первое предложение. Второе предложение! Третье? '.repeat(3).trim()
  const chunks = textChunks(text, 60)
  assert.ok(chunks.length >= 3)
  assert.equal(chunks[0].start, 0)
  chunks.forEach((chunk, position) => {
    assert.equal(text.slice(chunk.start, chunk.end), chunk.text)
    if (position) assert.ok(chunk.start >= chunks[position - 1].end)
  })
  const rebuilt = chunks.map((chunk) => chunk.text).join(' ')
  assert.ok(rebuilt.includes('Первое предложение.'))
})

test('textChunks never loses a word of a long sentence', () => {
  const text = 'слово '.repeat(200).trim()
  const chunks = textChunks(text, 60)
  const joined = chunks.map((chunk) => chunk.text).join(' ')
  assert.equal(joined.replace(/\s+/g, ' '), text)
})

test('boundaryChars maps sentence marks onto the chunk text', () => {
  const text = 'Привет мир. Как дела?'
  const marks = boundaryChars(text, [
    { offset: 0, duration: 1.5, text: 'Привет мир.' },
    { offset: 1.6, duration: 1.2, text: 'Как дела?' },
  ])
  assert.deepEqual(marks.map((mark) => mark.charStart), [0, 12])
  assert.equal(marks[1].charEnd, text.length)
})

test('speech timeline maps time to characters and back', () => {
  const segments = [
    {
      start: 0,
      text: 'Один два. Три.',
      duration: 4,
      boundaries: boundaryChars('Один два. Три.', [
        { offset: 0, duration: 2, text: 'Один два.' },
        { offset: 2.2, duration: 1.8, text: 'Три.' },
      ]),
    },
  ]
  const timeline = buildSpeechTimeline(segments)
  assert.equal(timeline.sentences.length, 2)
  assert.equal(charAtSpeechTime(timeline, 0), 0)
  assert.equal(charAtSpeechTime(timeline, 1.9), 8)
  assert.equal(charAtSpeechTime(timeline, 2.3), 10)
  assert.equal(charAtSpeechTime(timeline, 4), 13)
  const resume = speechTimeForChar(timeline, 10)
  assert.ok(resume >= 2.2 && resume < 2.5)
  assert.equal(speechTimeForChar(timeline, 999), 4)
})

test('speech timeline falls back to whole-segment marks', () => {
  const timeline = buildSpeechTimeline([
    { start: 0, text: 'Без границ.', duration: 2, boundaries: [] },
    { start: 11, text: 'Ещё.', duration: 1, boundaries: [] },
  ])
  assert.equal(timeline.sentences.length, 2)
  assert.equal(timeline.sentences[1].charStart, 11)
  assert.equal(timeline.duration, 3)
})
