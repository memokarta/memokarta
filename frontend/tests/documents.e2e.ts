import { randomUUID } from 'node:crypto'
import { button, expect, login, newSpace, openNewDocument, rpc, test } from './helpers'

test('write, share and restore a formatted document without losing details', async ({
  page,
  browser,
}) => {
  await login(page)
  await newSpace(page)
  await openNewDocument(page)

  const title = page.getByLabel('Document title')
  const body = page.getByLabel('Document text')
  const saved = page.getByText('Saved', { exact: true })
  const tags = page.getByLabel('Tags separated by commas')

  await expect(title).toHaveAttribute('placeholder', 'Untitled')
  await expect(button(page, 'Ask an agent')).toHaveCount(0)
  await expect(tags).toBeHidden()
  await title.fill('Field notes')
  await title.press('Enter')
  await expect(body).toBeFocused()
  await button(page, 'Text style').click()
  await page.getByRole('menuitem', { name: 'Heading 2' }).click()
  await expect(body).toBeFocused()
  await page.keyboard.type('Ideas')
  await page.keyboard.press('Enter')
  await button(page, 'Bold').click()
  await expect(button(page, 'Bold')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.type('Compare sources')
  await expect(body.locator('h2')).toHaveText('Ideas')
  await expect(body.locator('strong')).toHaveText('Compare sources')
  await expect(page.getByText('3 words')).toBeVisible()
  await expect(saved).toBeVisible()

  await button(page, 'Full screen').click()
  await button(page, 'Details').click()
  await tags.fill('research, photos')
  await button(page, 'Backlinks').click()
  await expect(button(page, 'Home')).toBeVisible()
  await button(page, 'Details').click()
  await expect(tags).toHaveValue('research, photos')
  await button(page, 'Save details').click()
  await expect(page.getByText('Details saved')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tags).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(button(page, 'Full screen')).toBeVisible()

  await button(page, 'Share document').click()
  const publicSwitch = page.getByRole('switch', {
    name: 'Anyone with the link',
  })
  await publicSwitch.click()

  const guest = await browser.newPage()

  await guest.goto(await page.getByLabel('Copy value').inputValue())
  await expect(guest.getByRole('heading', { name: 'Field notes' })).toBeVisible()
  await expect(guest.getByText(/Compare sources/)).toBeVisible()
  await guest.close()
  await publicSwitch.click()
  await expect(publicSwitch).not.toBeChecked()
  await page.keyboard.press('Escape')

  await title.fill('Second title')
  await body.click()
  await expect(saved).toBeVisible()
  await button(page, 'Version history').click()
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, 'Restore').first().click()
  await expect(title).toHaveValue('Field notes')
  await page.reload()
  await expect(title).toHaveValue('Field notes')
  await expect(body.locator('strong')).toHaveText('Compare sources')
  await button(page, 'Details').click()
  await expect(tags).toHaveValue('research, photos')
})

test('closing a document saves its title and preserves conflicting drafts', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await openNewDocument(page)

  const title = page.getByLabel('Document title')

  await expect(title).toBeVisible()

  const id = new URL(page.url()).searchParams.get('item')
  const { item } = await rpc(
    page,
    'BoardService/GetItem',
    { id },
  )

  await title.fill('My local draft')
  await rpc(
    page,
    'BoardService/UpdateItem',
    {
      id,
      version: item.version,
      content: { ...item.content, title: 'Their draft' },
    },
  )
  await button(page, 'Close').click()
  await expect(page.getByRole('alert')).toHaveText(/Someone else renamed/)
  await expect(title).toHaveValue('My local draft')
  await button(page, 'Keep mine').click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(title).toHaveValue('My local draft')

  await title.fill('Final title')
  await button(page, 'Close').click()
  await expect(title).toHaveCount(0)
  await expect(page.locator('.kind-document')).toContainText('Final title')
})

test('a viewer on a phone can follow live edits without editing controls', async ({
  page,
  browser,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname
    .split('/')
    .pop()
  const { board } = await rpc(
    page,
    'BoardService/GetBoard',
    { id: boardId },
  )
  const email = randomUUID() + '@example.org'
  const invite = await rpc(
    page,
    'WorkspaceService/Invite',
    { workspaceId: board.workspaceId, role: 'viewer', email },
  )
  const reader = await browser.newPage({ viewport: { width: 360, height: 740 } })

  await reader.goto(invite.url)
  await reader.getByLabel('Local account').fill(email)
  await button(reader, 'Continue locally').click()
  await expect(button(reader, 'Switch workspace')).toHaveText('Studio')
  await button(reader, 'Switch workspace').click()
  await reader.getByRole('menuitem', { name: 'MCP connections' }).click()
  await expect(
    reader.getByText(/current and future workspaces you can edit/),
  ).toBeVisible()
  await button(reader, 'Close').click()
  await openNewDocument(page)
  await expect(page.getByLabel('Document text')).toBeVisible()
  await reader.goto(page.url())

  const title = reader.getByLabel('Document title')
  const body = reader.getByLabel('Document text')

  await expect(title).not.toBeEditable()
  await expect(body).toHaveAttribute('aria-readonly', 'true')
  await expect(button(reader, 'Text style')).toHaveCount(0)
  await expect(button(reader, 'Share document')).toHaveCount(0)
  await expect(button(reader, 'Close')).toBeInViewport()
  await page.getByLabel('Document title').fill('Long title for a narrow screen')
  await page.getByLabel('Document text').fill('A shared paragraph')
  await expect(title).toHaveValue('Long title for a narrow screen')
  await expect(body).toHaveText('A shared paragraph')
  await button(reader, 'Version history').click()
  await expect(reader.getByText(/Alex · v/).first()).toBeVisible()
  await expect(button(reader, 'Restore')).toHaveCount(0)
  await reader.close()
})
