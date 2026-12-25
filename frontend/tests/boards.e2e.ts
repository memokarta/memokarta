import { randomUUID } from 'node:crypto'
import { button, expect, login, newSpace, openNewDocument, rpc, test } from './helpers'

test('invite an editor, collaborate, share a nested board, revoke access', async ({
  browser,
  page,
}) => {
  const editor = await browser.newPage()
  const guest = await browser.newPage()
  const email = randomUUID() + '@example.org'

  await login(page)
  await newSpace(page)
  await button(page, 'Switch workspace').click()
  await page.getByRole('menuitem', { name: 'Manage members' }).click()
  await page.getByLabel('Invite by email').fill(email)
  await button(page, 'Create link').click()

  const invite = await page.getByLabel('Copy value').inputValue()
  await button(page, 'Close').click()
  await editor.goto(invite)
  await editor.getByLabel('Local account').fill(email)
  await editor.getByLabel('Display name').fill('Sam')
  await button(editor, 'Continue locally').click()
  await expect(button(editor, 'Switch workspace')).toHaveText('Studio')

  await button(page, 'Board').click()
  await page.getByLabel('Name', { exact: true }).fill('Ideas')
  await page.getByLabel('Name', { exact: true }).press('Enter')
  await expect(editor.locator('.kind-board')).toHaveText('Ideas')
  await button(page, 'Open').click()
  await editor.locator('.kind-board').dblclick()

  for (const instance of [page, editor]) {
    await expect(instance.locator('.crumbs')).toContainText('Ideas')
  }

  await button(page, 'Note').click()
  const first = page.getByLabel('Card text')
  await first.fill('Запуск')
  await expect(editor.locator('.kind-note')).toContainText('Запуск')
  await editor.locator('.kind-note').dblclick()

  const second = editor.getByLabel('Card text')
  await expect(second).toHaveValue('Запуск')
  await Promise.all([first.fill('🪴 Запуск'), second.fill('Запуск tomorrow')])
  await expect(first).toHaveValue('🪴 Запуск tomorrow')
  await expect(second).toHaveValue('🪴 Запуск tomorrow')
  await first.press('Escape')
  await second.press('Escape')
  await page.reload()
  await expect(page.locator('.kind-note')).toHaveText('🪴 Запуск tomorrow')

  await button(page, 'Share').click()
  const publicSwitch = page.getByRole('switch', {
    name: 'Anyone with the link',
  })
  await publicSwitch.click()

  const url = await page.getByLabel('Copy value').inputValue()
  await guest.goto(url)
  await expect(guest.locator('.kind-note')).toHaveText('🪴 Запуск tomorrow')
  await expect(guest.getByRole('toolbar')).toHaveCount(0)
  await button(page, 'Close').click()
  await button(page, 'Share').click()
  await expect(publicSwitch).toBeChecked()
  await expect(page.getByLabel('Copy value')).toHaveValue(url)
  await publicSwitch.click()
  await expect(publicSwitch).not.toBeChecked()
  await guest.reload()
  await expect(
    guest.getByText('This link is no longer available.'),
  ).toBeVisible()
  await button(page, 'Close').click()

  const boardId = new URL(page.url()).pathname.split('/').pop()
  const { board } = await rpc(page, 'BoardService/GetBoard', { id: boardId })

  await editor.locator('.kind-note').click()
  await button(editor, 'Details').click()
  await expect(second).toHaveValue('🪴 Запуск tomorrow')
  await rpc(page, 'BoardService/SetVisibility', {
    id: board.items[0].id,
    visibility: 'private',
  })
  await expect(editor.getByText('This item is unavailable.')).toBeVisible()
  await expect(second).toHaveCount(0)
  await expect(editor.locator('.kind-note')).toHaveCount(0)
  await button(editor, 'Close').click()
  await expect(editor.getByText('This item is unavailable.')).toHaveCount(0)

  const { members } = await rpc(page, 'WorkspaceService/GetMembers', {
    workspaceId: board.workspaceId,
  })
  const target = members.find(
    (entry: { user: { email: string } }) => entry.user.email === email,
  )

  await rpc(page, 'WorkspaceService/ChangeMember', {
    workspaceId: board.workspaceId,
    userId: target.user.id,
  })
  await expect(editor.getByRole('toolbar')).toHaveCount(0)
  await expect(editor.getByText('This item is unavailable.')).toBeVisible()
  await guest.close()
  await editor.close()
})

test('phone capture, preferences, rich text and collections', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, 'Account').click()
  await button(page, 'Русский').click()
  await page.keyboard.press('Escape')
  await button(page, 'Аккаунт').click()
  await button(page, 'Тёмная').click()
  await expect(button(page, 'Тёмная')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'Русский')).toHaveAttribute('aria-pressed', 'true')
  await button(page, 'Настройки аккаунта').click()
  await expect(page.getByRole('heading', { name: 'Ваш аккаунт' })).toBeVisible()
  await expect(button(page, 'Выйти')).toBeInViewport()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru')
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(button(page, 'Перемещение')).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.locator('.board-root')).toHaveAttribute('data-tool', 'hand')
  await expect(button(page, 'Заметка')).toBeInViewport()
  await button(page, 'Заметка').click()

  const text = page.getByLabel('Текст карточки')
  await expect(text).toBeFocused()
  await text.fill('Изучить прототип')
  await text.press('Escape')
  await expect(page.locator('.kind-note')).toHaveText('Изучить прототип')
  await button(page, 'Документ').click()
  await page.getByLabel('Название', { exact: true }).press('Escape')
  await button(page, 'Сведения').click()
  await page.locator('.tiptap').fill('Первые выводы')
  await expect(page.getByText('Сохранено', { exact: true })).toBeVisible()
  await button(page, 'Закрыть').click()
  await page.reload()
  await expect(page.locator('.kind-document')).toContainText('Первые выводы')
  await button(page, 'Ещё инструменты').click()
  await page.getByRole('menuitem', { name: 'Коллекция' }).click()
  await page.getByLabel('Название', { exact: true }).fill('Ссылки')
  await page.getByLabel('Название', { exact: true }).press('Enter')
  await button(page, 'Сведения').click()
  await button(page, 'Добавить карточки').click()
  await page.locator('label').filter({ hasText: 'Изучить прототип' }).click()
  await button(page, 'Добавить (1)').click()
  await expect(page.locator('.collection-table')).toContainText(
    'Изучить прототип',
  )
  await expect(button(page, 'Добавить карточки')).toBeEnabled()
  await page.reload()
  await expect(page.locator('.collection-table')).toContainText(
    'Изучить прототип',
  )
  await button(page, 'Исключить из коллекции').click()
  await expect(page.locator('.collection-table')).toHaveCount(0)
})

test('signing in from a document link opens that document', async ({
  page,
  browser,
}) => {
  await login(page)
  await newSpace(page)
  await openNewDocument(page)
  await page.locator('.tiptap').fill('Review the sketch')
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  const second = await browser.newPage()

  await second.goto(page.url())
  await button(second, 'Continue locally').click()
  await expect(second.locator('.tiptap')).toHaveText('Review the sketch')
  await expect(second).toHaveURL(page.url())
  await second.close()
})

test('a document links to the live card, respects privacy and restores backlinks', async ({
  page,
  browser,
}) => {
  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()!
  const { board } = await rpc(page, 'BoardService/GetBoard', { id: boardId })
  const email = randomUUID() + '@example.org'
  const invite = await rpc(page, 'WorkspaceService/Invite', {
    workspaceId: board.workspaceId,
    role: 'editor',
    email,
  })
  const editor = await browser.newPage()

  await editor.goto(invite.url)
  await editor.getByLabel('Local account').fill(email)
  await button(editor, 'Continue locally').click()
  await expect(button(editor, 'Switch workspace')).toHaveText('Studio')
  await button(page, 'Note').click()

  const note = page.getByLabel('Card text')

  await note.fill('Garden sketches')
  await note.press('Escape')
  await expect(page.getByText('Garden sketches')).toBeVisible()
  await openNewDocument(page)

  const body = page.locator('.tiptap')
  const saved = page.getByText('Saved', { exact: true })

  await body.fill('Review these ')
  await body.press('End')
  await expect(saved).toBeVisible()
  await button(page, 'Link a card').click()
  await page.getByLabel('Search', { exact: true }).fill('Garden')
  await page.getByRole('button', { name: /Garden sketches/ }).click()
  await expect(page.locator('.card-reference')).toHaveText('Garden sketches')
  await expect(saved).toBeVisible()
  await editor.goto(page.url())
  await expect(editor.locator('.card-reference')).toHaveText('Garden sketches')

  const doc = new URL(page.url()).searchParams.get('item')!

  await page.reload()
  await page.locator('.card-reference').click()
  await expect(note).toHaveValue('Garden sketches')
  await button(page, 'Backlinks').click()
  await expect(button(page, 'Document')).toBeVisible()
  await note.fill('Garden layout')
  await expect(editor.locator('.card-reference')).toHaveText('Garden layout')

  const id = new URL(page.url()).searchParams.get('item')!

  await rpc(page, 'BoardService/SetVisibility', { id, visibility: 'private' })
  await expect(editor.getByRole('img', { name: 'Unavailable card' })).toBeVisible()
  await expect(editor.getByRole('alert')).toContainText('unavailable')
  await expect(editor.getByText('Garden layout')).toHaveCount(0)

  const { revisions } = await rpc(page, 'BoardService/GetHistory', { id: doc })

  await rpc(page, 'BoardService/Restore', {
    id: doc,
    revisionId: revisions.at(-1).id,
    version: revisions[0].version,
  })

  const { backlinks } = await rpc(page, 'BoardService/GetItem', { id })

  expect(backlinks.map((link: { id: string }) => link.id)).toEqual([boardId])
  await editor.close()
})
