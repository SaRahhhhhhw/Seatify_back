import { Router } from 'express'
import { db } from '../db.js'
import { requireAdmin } from '../middleware/auth.js'

const router = Router()

const GENRES = ['Action', 'Comedy', 'Drama', 'Horror', 'Sci-Fi', 'Animation']
const STATUSES = ['now_showing', 'coming_soon', 'ended']

function validateMoviePayload(body, { partial = false } = {}) {
  const errors = []
  if (!partial || body.title !== undefined) {
    if (!body.title || typeof body.title !== 'string' || body.title.trim().length < 2) {
      errors.push('title is required (min 2 characters).')
    }
  }
  if (!partial || body.description !== undefined) {
    if (!body.description || typeof body.description !== 'string' || body.description.trim().length < 10) {
      errors.push('description is required (min 10 characters).')
    }
  }
  if (!partial || body.director !== undefined) {
    if (!body.director || typeof body.director !== 'string' || body.director.trim().length < 2) {
      errors.push('director is required (min 2 characters).')
    }
  }
  if (!partial || body.genre !== undefined) {
    if (body.genre && !GENRES.includes(body.genre)) errors.push(`genre must be one of: ${GENRES.join(', ')}.`)
  }
  if (body.ticketPrice !== undefined && body.ticketPrice !== '' && (Number.isNaN(Number(body.ticketPrice)) || Number(body.ticketPrice) < 0)) {
    errors.push('ticketPrice must be a non-negative number.')
  }
  if (body.duration !== undefined && body.duration !== '' && (Number.isNaN(Number(body.duration)) || Number(body.duration) < 1)) {
    errors.push('duration must be a positive number (minutes).')
  }
  if (body.rating !== undefined && body.rating !== '' && (Number.isNaN(Number(body.rating)) || Number(body.rating) < 0 || Number(body.rating) > 10)) {
    errors.push('rating must be between 0 and 10.')
  }
  if (body.status && !STATUSES.includes(body.status)) errors.push(`status must be one of: ${STATUSES.join(', ')}.`)
  return errors
}

router.get('/', (req, res) => {
  const data = db.read()
  const q = String(req.query.q || '').toLowerCase().trim()
  const genre = req.query.genre || 'all'
  const status = req.query.status || 'all'

  const filtered = data.movies.filter((m) => {
    const matchesQuery =
      !q ||
      `${m.title} ${m.description} ${m.director} ${(m.cast || []).join(' ')}`.toLowerCase().includes(q)
    const matchesGenre = genre === 'all' || m.genre === genre
    const matchesStatus = status === 'all' || m.status === status
    return matchesQuery && matchesGenre && matchesStatus
  })

  res.json({
    success: true,
    total: filtered.length,
    movies: filtered,
  })
})

router.post('/', requireAdmin, (req, res) => {
  const errors = validateMoviePayload(req.body || {})
  if (errors.length) return res.status(400).json({ success: false, message: errors.join(' '), errors })

  const data = db.read()
  const now = new Date().toISOString()

  const m = {
    id: db.nextId('movies'),
    title: req.body.title.trim(),
    description: req.body.description.trim(),
    genre: req.body.genre || 'Drama',
    director: req.body.director.trim(),
    cast: Array.isArray(req.body.cast) ? req.body.cast : [],
    duration: Number(req.body.duration) || 120,
    rating: Number(req.body.rating) || 0,
    ticketPrice: req.body.ticketPrice === '' || req.body.ticketPrice === undefined ? 12.99 : Number(req.body.ticketPrice),
    releaseDate: req.body.releaseDate || '',
    status: req.body.status || 'coming_soon',
    poster: req.body.poster || '',
    createdAt: now,
    updatedAt: now,
  }
  data.movies.push(m)
  db.write(data)
  res.status(201).json({ success: true, message: 'Movie created.', movie: m })
})

router.get('/:id', (req, res) => {
  const data = db.read()
  const id = Number(req.params.id)
  const m = data.movies.find((item) => item.id === id)
  if (!m) return res.status(404).json({ success: false, message: `Movie '${req.params.id}' not found.` })
  res.json({ success: true, movie: m })
})

router.put('/:id', requireAdmin, (req, res) => {
  const data = db.read()
  const id = Number(req.params.id)
  const m = data.movies.find((item) => item.id === id)
  if (!m) return res.status(404).json({ success: false, message: `Movie '${req.params.id}' not found.` })

  const errors = validateMoviePayload(req.body || {}, { partial: true })
  if (errors.length) return res.status(400).json({ success: false, message: errors.join(' '), errors })

  const allowed = ['title', 'description', 'genre', 'director', 'cast', 'duration', 'rating', 'ticketPrice', 'releaseDate', 'status', 'poster']
  for (const key of allowed) {
    if (req.body[key] !== undefined) {
      if (key === 'ticketPrice' || key === 'duration' || key === 'rating') {
        m[key] = req.body[key] === '' ? 0 : Number(req.body[key])
      } else {
        m[key] = req.body[key]
      }
    }
  }
  m.updatedAt = new Date().toISOString()
  db.write(data)
  res.json({ success: true, message: 'Movie updated.', movie: m })
})

router.delete('/:id', requireAdmin, (req, res) => {
  const data = db.read()
  const id = Number(req.params.id)
  const index = data.movies.findIndex((item) => item.id === id)
  if (index === -1) return res.status(404).json({ success: false, message: `Movie '${req.params.id}' not found.` })

  const [removed] = data.movies.splice(index, 1)
  data.bookings = data.bookings.filter((b) => b.movieId !== removed.id)
  db.write(data)
  res.json({ success: true, message: `Movie '${removed.title}' deleted.` })
})

export default router
