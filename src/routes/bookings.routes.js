import { Router } from 'express'
import { db } from '../db.js'
import { requireAuth, requireAdmin } from '../middleware/auth.js'

const router = Router()

const STATUSES = ['pending', 'confirmed', 'cancelled', 'refunded']
const SCREENS = ['Screen 1', 'Screen 2', 'Screen 3', 'Screen 4', 'Screen 5', 'IMAX']

const SHOW_TIMES = ['10:00', '13:00', '16:00', '19:30', '22:00']

function generateSeats(bookedSeats) {
  const rows = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
  const seats = []
  for (const row of rows) {
    for (let num = 1; num <= 12; num++) {
      const id = `${row}${num}`
      seats.push({ id, status: bookedSeats.includes(id) ? 'booked' : 'available' })
    }
  }
  return seats
}

router.get('/screens', (_req, res) => {
  res.json({ success: true, screens: SCREENS, showTimes: SHOW_TIMES })
})

router.get('/:movieId/seats', (req, res) => {
  const data = db.read()
  const movieId = Number(req.params.movieId)
  const m = data.movies.find((item) => item.id === movieId)
  if (!m) return res.status(404).json({ success: false, message: `Movie '${req.params.movieId}' not found.` })

  const showDate = req.query.date || new Date().toISOString().slice(0, 10)
  const showTime = req.query.time || '19:30'
  const screen = req.query.screen || 'Screen 3'

  const bookedSeats = data.bookings
    .filter((b) => b.movieId === movieId && b.showDate === showDate && b.showTime === showTime && b.screen === screen && b.status !== 'cancelled')
    .flatMap((b) => b.seats)

  const seats = generateSeats(bookedSeats)

  res.json({
    success: true,
    movie: { id: m.id, title: m.title, ticketPrice: m.ticketPrice },
    showDate,
    showTime,
    screen,
    totalSeats: seats.length,
    availableSeats: seats.filter((s) => s.status === 'available').length,
    seats,
  })
})

router.post('/', requireAuth, (req, res) => {
  const { movieId, showDate, showTime, screen, seats } = req.body || {}
  if (!movieId) return res.status(400).json({ success: false, message: 'movieId is required.' })
  if (!showDate || !showTime || !screen) return res.status(400).json({ success: false, message: 'showDate, showTime, and screen are required.' })
  if (!Array.isArray(seats) || seats.length === 0) return res.status(400).json({ success: false, message: 'seats array is required with at least one seat.' })
  if (seats.length > 10) return res.status(400).json({ success: false, message: 'Maximum 10 seats per booking.' })

  const data = db.read()
  const m = data.movies.find((item) => item.id === Number(movieId))
  if (!m) return res.status(404).json({ success: false, message: `Movie '${movieId}' not found.` })

  const bookedSeats = data.bookings
    .filter((b) => b.movieId === Number(movieId) && b.showDate === showDate && b.showTime === showTime && b.screen === screen && b.status !== 'cancelled')
    .flatMap((b) => b.seats)

  const conflict = seats.find((s) => bookedSeats.includes(s))
  if (conflict) return res.status(409).json({ success: false, message: `Seat '${conflict}' is already booked for this show.` })

  const SERVICE_FEE = 2.00
  const ticketPrice = m.ticketPrice
  const subtotal = ticketPrice * seats.length
  const serviceFee = SERVICE_FEE
  const total = Math.round((subtotal + serviceFee) * 100) / 100

  const booking = {
    id: `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    userId: req.user.id,
    movieId: m.id,
    movieTitle: m.title,
    showDate,
    showTime,
    screen,
    seats,
    ticketPrice,
    serviceFee,
    totalPrice: total,
    status: 'confirmed',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
  data.bookings.push(booking)
  db.write(data)
  res.status(201).json({ success: true, message: `${seats.length} ticket(s) booked for '${m.title}'.`, booking })
})

router.get('/me', requireAuth, (req, res) => {
  const data = db.read()
  const mine = data.bookings.filter((b) => b.userId === req.user.id)
  res.json({
    success: true,
    total: mine.length,
    bookings: mine,
  })
})

router.get('/', requireAdmin, (req, res) => {
  const data = db.read()
  const q = String(req.query.q || '').toLowerCase().trim()
  const status = req.query.status || 'all'

  let bookings = data.bookings
  if (q) {
    bookings = bookings.filter((b) =>
      `${b.id} ${b.movieTitle} ${b.seats.join(' ')}`.toLowerCase().includes(q)
    )
  }
  if (status !== 'all') bookings = bookings.filter((b) => b.status === status)

  res.json({ success: true, total: bookings.length, bookings })
})

router.patch('/:bookingId/status', requireAuth, (req, res) => {
  const { status } = req.body || {}
  if (!STATUSES.includes(status)) {
    return res.status(400).json({ success: false, message: `status must be one of: ${STATUSES.join(', ')}.` })
  }

  const data = db.read()
  const booking = data.bookings.find((b) => b.id === req.params.bookingId)
  if (!booking) return res.status(404).json({ success: false, message: `Booking '${req.params.bookingId}' not found.` })

  if (req.user.role === 'Customer' && booking.userId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'You can only update your own bookings.' })
  }

  if (status === 'cancelled' && booking.status !== 'confirmed' && booking.status !== 'pending') {
    return res.status(400).json({ success: false, message: 'Only pending or confirmed bookings can be cancelled.' })
  }

  booking.status = status
  booking.updatedAt = new Date().toISOString()
  db.write(data)
  res.json({ success: true, message: `Booking status updated to '${status}'.`, booking })
})

router.delete('/:bookingId', requireAuth, (req, res) => {
  const data = db.read()
  const index = data.bookings.findIndex((b) => b.id === req.params.bookingId)
  if (index === -1) return res.status(404).json({ success: false, message: `Booking '${req.params.bookingId}' not found.` })

  const booking = data.bookings[index]
  if (req.user.role === 'Customer' && booking.userId !== req.user.id) {
    return res.status(403).json({ success: false, message: 'You can only cancel your own bookings.' })
  }

  data.bookings.splice(index, 1)
  db.write(data)
  res.json({ success: true, message: `Booking '${req.params.bookingId}' deleted.` })
})

export default router
