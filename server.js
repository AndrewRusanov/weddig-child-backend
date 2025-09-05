require('dotenv').config()
const express = require('express')
const cors = require('cors')
const { google } = require('googleapis')

const {
  GOOGLE_SHEETS_ID,
  GOOGLE_SHEETS_RANGE = 'Sheet1!A2:B2',
  GOOGLE_CLIENT_EMAIL,
  GOOGLE_PRIVATE_KEY,
  POLL_MS = '3000',
  PORT = '8080',
  CORS_ORIGIN = '*',
} = process.env

if (!GOOGLE_SHEETS_ID || !GOOGLE_CLIENT_EMAIL || !GOOGLE_PRIVATE_KEY) {
  console.error('Missing env variables. Check .env!')
  process.exit(1)
}

// Auth using service account
const auth = new google.auth.JWT(
  GOOGLE_CLIENT_EMAIL,
  null,
  // replace literal \n sequences with actual newlines
  GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
  ['https://www.googleapis.com/auth/spreadsheets.readonly']
)

const sheets = google.sheets({ version: 'v4', auth })

const app = express()
app.use(cors({ origin: CORS_ORIGIN }))
app.use(express.json())

let lastData = null // { a, b, updatedAt, hash }
let clients = [] // SSE clients

function hashData(a, b) {
  return `${a}|${b}`
}

async function fetchValuesOnce() {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: GOOGLE_SHEETS_ID,
    range: GOOGLE_SHEETS_RANGE,
    valueRenderOption: 'UNFORMATTED_VALUE',
  })

  const values = res.data.values || []
  const row = values[0] || []
  const a = Number(row[0] ?? 0)
  const b = Number(row[1] ?? 0)

  const data = {
    a,
    b,
    updatedAt: new Date().toISOString(),
    hash: hashData(a, b),
  }
  return data
}

async function poll() {
  try {
    const data = await fetchValuesOnce()
    if (!lastData || data.hash !== lastData.hash) {
      lastData = data
      const payload = `data: ${JSON.stringify(lastData)}\n\n`
      clients.forEach(res => res.write(payload))
      console.log(`Update: A=${data.a}, B=${data.b} @ ${data.updatedAt}`)
    }
  } catch (e) {
    console.error('Poll error:', e?.message || e)
  }
}

// Start polling loop
setInterval(poll, Number(POLL_MS))
poll()

app.get('/api/healthz', (_, res) => res.send('ok'))

app.get('/api/values', async (_, res) => {
  try {
    if (!lastData) {
      lastData = await fetchValuesOnce()
    }
    res.json(lastData)
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch values' })
  }
})

// SSE endpoint
app.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  if (lastData) {
    res.write(`data: ${JSON.stringify(lastData)}\n\n`)
  }

  clients.push(res)
  req.on('close', () => {
    clients = clients.filter(c => c !== res)
  })
})

app.listen(Number(PORT), () => {
  console.log(`Backend listening on http://localhost:${PORT}`)
})
