import express from 'express'
import pixelmatch from 'pixelmatch'
import sharp from 'sharp'
import { promisify } from 'util'
import puppeteer from 'puppeteer-core'
import dotenv from 'dotenv'
import { PNG } from 'pngjs'
import * as cheerio from 'cheerio'
import chromium from '@sparticuz/chromium'

dotenv.config()
PNG.prototype.promisifyParse = promisify(PNG.prototype.parse)

const PORT = process.env.PORT || 5000

// A slow remote resource in the answer, or an unreachable target image, must fail the check
// instead of holding the function until the platform kills it.
const RENDER_TIMEOUT_MS = 15_000
const TARGET_FETCH_TIMEOUT_MS = 10_000
const PROTOCOL_TIMEOUT_MS = 30_000

// Vercel (Fluid compute) sends concurrent requests to one instance and every check starts its own
// Chromium (about 150-250 MB each), so without a cap a burst of checks runs the function out of
// memory. Checks over the cap wait their turn.
const MAX_CONCURRENT_CHECKS = Number(process.env.MAX_CONCURRENT_CHECKS) || 3
let runningChecks = 0
const waitingChecks = []

const acquireCheckSlot = () => {
  if (runningChecks < MAX_CONCURRENT_CHECKS) {
    runningChecks++
    return Promise.resolve()
  }
  return new Promise((resolve) => waitingChecks.push(resolve))
}

const releaseCheckSlot = () => {
  const next = waitingChecks.shift()
  // The slot passes straight to the next waiting check, so the count stays the same.
  if (next) next()
  else runningChecks--
}

// The bundled Chromium only runs on Linux. Locally (e.g. macOS) point this at an installed
// Chrome or Chromium.
const LOCAL_CHROME_PATH = process.env.CHROME_EXECUTABLE_PATH

const launchBrowser = async () => {
  if (LOCAL_CHROME_PATH) {
    return puppeteer.launch({
      executablePath: LOCAL_CHROME_PATH,
      headless: true,
      protocolTimeout: PROTOCOL_TIMEOUT_MS,
    })
  }

  return puppeteer.launch({
    args: await puppeteer.defaultArgs({
      args: chromium.args,
      headless: 'shell',
    }),
    executablePath: await chromium.executablePath(),
    headless: 'shell',
    protocolTimeout: PROTOCOL_TIMEOUT_MS,
  })
}

const app = express()

app.use(express.json())

// Health check: lets a deploy be verified without rendering anything.
app.get('/', (req, res) => {
  res.json({ status: 'ok' })
})

app.post('/', async (req, res) => {
  const { targetUrl, html } = req.body ?? {}

  let browser

  await acquireCheckSlot()

  try {
    browser = await launchBrowser()
    const page = await browser.newPage()

    // The app's preview strips scripts (DOMPurify), so the check must not run them either.
    // A script could also hang the render (an endless loop) or draw the target itself.
    await page.setJavaScriptEnabled(false)
    await page.setViewport({ width: 333, height: 266 })

    const $ = cheerio.load(html)
    const answerImageHTML = $.html()

    await page.setContent(answerImageHTML, { timeout: RENDER_TIMEOUT_MS })

    const answerImagePng = await page.screenshot({ type: 'png' })

    const targetResponse = await fetch(targetUrl, {
      signal: AbortSignal.timeout(TARGET_FETCH_TIMEOUT_MS),
    })
    const targetImageBuffer = Buffer.from(await targetResponse.arrayBuffer())

    const trimedTargetImage = await sharp(targetImageBuffer).toBuffer()
    const targetImageToCheck = await new PNG({}).promisifyParse(
      trimedTargetImage
    )

    const { width, height } = targetImageToCheck

    const trimedAnswerImage = await sharp(answerImagePng)
      .resize(width, height)
      .toBuffer()

    const answerImageToCheck = await new PNG({}).promisifyParse(
      trimedAnswerImage
    )

    const missmatch = pixelmatch(
      answerImageToCheck.data,
      targetImageToCheck.data,
      null,
      width,
      height,
      {
        /*
       The larger they are, the more we ignore color differentiation; the issue of aliasing on the edges also decreases.
       */
        threshold: 0.2,
      }
    )

    const pixelQty = width * height
    const percDiff = (missmatch / pixelQty) * 100
    const tolerance = Math.max(1, Math.floor(pixelQty * 0.006))

    let result

    /*
    The whole difficulty lies in properly balancing the tolerance multiplier (0.006) and the threshold.
    A threshold that is too high will cause colors to be ignored but will reduce aliasing; the current settings seem to work well, but it's possible that I’ve missed some task or case.
    */
    if (missmatch <= tolerance) {
      result = 100
    } else {
      result = Math.round(100 - percDiff)
    }
    // todo: hardcore level, easy level - pixel perfect or not
    res.send(
      JSON.stringify({
        result: String(result),
      })
    )
  } catch (error) {
    console.error('COUNT MATCH ERROR: ', error)
    res.send(JSON.stringify(0))
  } finally {
    // Without this a failed check leaves Chromium running in a warm instance.
    await browser?.close().catch(() => {})
    releaseCheckSlot()
  }
})

// Vercel imports the app (Express framework preset); `npm start` runs it as a plain server.
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`)
  })
}

export default app
