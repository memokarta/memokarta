import {
  button,
  expect,
  login,
  newSpace,
  openNewDocument,
  rpc,
  test,
} from './helpers'

test('drop a portrait image on a moved tile and persist its proportions', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Upload image or file').click()

  const tile = page.locator('.react-flow__node-upload')
  const target = button(page, 'Choose a file')
  const boardId = new URL(page.url()).pathname
    .split('/')
    .pop()
  const original = await rpc(
    page,
    'BoardService/GetBoard',
    { id: boardId },
  )

  expect(original.board.placements ?? []).toHaveLength(0)
  await target.hover()
  await page.mouse.down()
  await page.mouse.move(
    422,
    303,
    { steps: 10 },
  )
  await page.mouse.up()

  const box = (await tile.boundingBox())!
  const image = await page.screenshot({
    clip: { x: 0, y: 0, width: 120, height: 320 },
  })
  const transfer = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer()
    const file = new File(
      [new Uint8Array(bytes)],
      'portrait.png',
      { type: 'image/png' },
    )

    data.items.add(file)

    return data
  }, Array.from(image))

  await target.dispatchEvent('drop', { dataTransfer: transfer })
  await expect(tile).toHaveCount(0)

  const card = page.locator('.kind-image')
  const asset = page.getByRole('img', { name: 'portrait.png' })

  await expect(asset).toHaveAttribute('aria-busy', 'false')

  const placed = (await card.boundingBox())!

  expect(placed.width / placed.height).toBeCloseTo(120 / 320)
  expect(placed.x + placed.width / 2).toBeCloseTo(box.x + box.width / 2, 0)
  expect(placed.y + placed.height / 2).toBeCloseTo(box.y + box.height / 2, 0)
  await page.reload()
  await expect(asset).toBeVisible()

  const restored = (await card.boundingBox())!

  expect(restored.width / restored.height).toBeCloseTo(120 / 320)
})

test('failed uploads keep a usable tile and do not save empty nodes', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Upload image or file').click()
  await page.route(
    '**/files/*?name=*',
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  )

  const tile = page.locator('.upload-tile')
  const chooser = page.waitForEvent('filechooser')

  await button(page, 'Choose a file').click()
  await (await chooser).setFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Reference'),
  })
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable')
  await expect(tile).toHaveAttribute('aria-busy', 'false')
  await expect(button(page, 'Choose a file')).toBeEnabled()
  await button(page, 'Remove upload tile').click()
  await expect(tile).toHaveCount(0)
  await expect(page.locator('.react-flow__node-card')).toHaveCount(0)
})

function silentWav() {
  const wav = Buffer.alloc(16044)

  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)

  return wav
}

test('play uploaded media, seek, and respect share access', async ({
  page,
  browser,
}) => {
  await login(page)
  await newSpace(page)

  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')!
    const stream = canvas.captureStream(12)
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' })
    const chunk = new Promise<Blob>((resolve) => {
      recorder.ondataavailable = (event) => resolve(event.data)
    })

    recorder.start()

    for (let frame = 0; frame < 8; frame++) {
      context.fillRect(
        frame * 10,
        0,
        10,
        80,
      )
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    recorder.stop()
    stream.getTracks().forEach((track) => track.stop())

    return Array.from(new Uint8Array(await (await chunk).arrayBuffer()))
  })
  const wav = silentWav()

  await button(page, 'Upload image or file').click()
  await page.locator('.upload-tile input').setInputFiles([
    {
      name: 'clip.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(bytes),
    },
    { name: 'sound.wav', mimeType: 'audio/wav', buffer: wav },
  ])
  await expect(page.locator('.kind-file')).toHaveCount(2)
  await page.reload()

  const videoCard = page.locator('.kind-file .hover-video')
  const video = page.locator('.kind-file video')
  const audio = page.locator('.kind-file audio')

  // Videos stay idle (poster only, no live <video> element) until hovered.
  await expect(videoCard).toBeVisible()
  await expect(video).toHaveCount(0)
  await expect(audio).toHaveAttribute('aria-busy', 'false')

  await videoCard.hover()
  await expect(video).toHaveAttribute('aria-busy', 'false')
  await video.evaluate(async (element: HTMLVideoElement) => {
    element.muted = true
    await element.play()
  })
  await page.mouse.move(10, 10)
  await expect(video).toHaveCount(0)
  await audio.evaluate((element: HTMLAudioElement) => {
    element.currentTime = 0.5
  })
  await expect(audio).toHaveJSProperty('currentTime', 0.5)

  const path = await audio.getAttribute('src')
  const headers = { Range: 'bytes=40-49' }
  const response = await page.request.get(path!, { headers })

  expect(response.status()).toBe(206)
  expect(response.headers()['content-range']).toBe('bytes 40-49/16044')
  expect(response.headers()['content-type']).toBe('audio/wav')
  expect(await response.body()).toEqual(wav.subarray(40, 50))
  await button(page, 'clip.bin').click()
  await expect(page.locator('.item-sheet video')).toBeVisible()
  await page.keyboard.press('Escape')
  await button(page, 'Share').click()

  const toggle = page.getByRole('switch', { name: 'Anyone with the link' })

  await toggle.click()

  const guest = await browser.newPage()
  await guest.goto(await page.getByLabel('Copy value').inputValue())

  const sharedCard = guest.locator('.kind-file .hover-video')
  const shared = guest.locator('.kind-file video')

  await expect(sharedCard).toBeVisible()
  await expect(shared).toHaveCount(0)
  await sharedCard.hover()
  await expect(shared).toHaveAttribute('aria-busy', 'false')

  const url = await shared.evaluate((element: HTMLVideoElement) => element.src)

  expect((await guest.request.get(url, { headers })).status()).toBe(206)
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect
    .poll(async () => (await guest.request.get(url, { headers })).ok())
    .toBe(false)
  await guest.close()
})

test('retain document audio after saving and sharing', async ({
  page,
  browser,
}) => {
  await login(page)
  await newSpace(page)
  await openNewDocument(page)

  const chooser = page.waitForEvent('filechooser')

  await button(page, 'Insert image, video or audio').click()
  await (await chooser).setFiles({
    name: 'silence.wav',
    mimeType: 'audio/wav',
    buffer: silentWav(),
  })
  await expect(page.locator('.doc-image audio')).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.locator('.doc-image audio')).toHaveAttribute('aria-busy', 'false')
  await button(page, 'Share document').click()
  await page.getByRole('switch', { name: 'Anyone with the link' }).click()

  const guest = await browser.newPage()

  await guest.goto(await page.getByLabel('Copy value').inputValue())
  await expect(guest.locator('article audio')).toHaveAttribute('aria-busy', 'false')
  await guest.close()
})
