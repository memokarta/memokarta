import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import type { Page } from '@playwright/test'
import {
  button,
  expect,
  login,
  newSpace,
  rpc,
  settledViewport,
  test,
} from './helpers'

const permissions = ['knowledge:read', 'knowledge:write', 'assets:write']

function client(resource: string, token: string) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: 'Bearer ' + token,
  }

  async function call(
    method: string,
    params: Record<string, unknown> = {},
    status = 200,
    expectError = false,
  ) {
    const res = await fetch(resource, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: randomUUID(),
        method,
        params,
      }),
    })

    expect(res.status).toBe(status)

    if (status !== 200) return

    const body = await res.text()
    const frame = body
      .split('\n')
      .find((line) => line.startsWith('data:') && line.includes('jsonrpc'))
    const response = JSON.parse(frame ? frame.slice(5) : body)

    expect(response.error).toBeUndefined()
    expect(Boolean(response.result.isError)).toBe(expectError)

    return response.result
  }

  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = await call('tools/call', { name, arguments: args })

    return result.structuredContent
  }

  async function subscribe(uri: string) {
    const method = 'subscriptions/listen'
    const version = '2026-07-28'
    const response = await fetch(resource, {
      method: 'POST',
      headers: {
        ...headers,
        'Mcp-Method': method,
        'MCP-Protocol-Version': version,
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: randomUUID(),
        method,
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': version,
            'io.modelcontextprotocol/clientInfo': {
              name: 'MIND test',
              version: '1',
            },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
          notifications: { resourceSubscriptions: [uri] },
        },
      }),
    })

    expect(response.status).toBe(200)

    const lines = createInterface({ input: Readable.from(response.body!) })
    const stream = lines[Symbol.asyncIterator]()

    async function next() {
      for (;;) {
        const { value, done } = await stream.next()

        if (done) return
        if (value.startsWith('data:')) return JSON.parse(value.slice(5))
      }
    }

    expect(await next()).toMatchObject({
      method: 'notifications/subscriptions/acknowledged',
      params: { notifications: { resourceSubscriptions: [uri] } },
    })

    return next
  }

  async function rejected(name: string, args: Record<string, unknown>) {
    return call(
      'tools/call',
      { name, arguments: args },
      200,
      true,
    )
  }

  return { call, tool, subscribe, rejected }
}

test('OAuth grants access only to approved MCP tools and protects refresh tokens', async ({
  page,
  baseURL,
}) => {
  const origin = baseURL!
  const resource = origin + '/mcp'
  const redirect = 'http://127.0.0.1:39128/return'
  const discovery = await (
    await fetch(origin + '/.well-known/oauth-authorization-server')
  ).json()

  expect(discovery.scopes_supported).toEqual(permissions)

  const registration = await fetch(discovery.registration_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Research client',
      redirect_uris: [redirect],
      token_endpoint_auth_method: 'none',
    }),
  })

  expect(registration.status).toBe(201)

  const { client_id } = await registration.json()
  const verifier = randomBytes(32).toString('base64url')
  const query = new URLSearchParams({
    client_id,
    resource,
    redirect_uri: redirect,
    response_type: 'code',
    state: randomUUID(),
    scope: permissions.join(' '),
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  })

  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname
    .split('/')
    .pop()!
  const { board } = await rpc(
    page,
    'BoardService/GetBoard',
    { id: boardId },
  )
  const consent = await page.context().newPage()
  await consent.route(redirect + '*', (route) => route.fulfill({ body: 'OK' }))
  await consent.goto(discovery.authorization_endpoint + '?' + query)
  await expect(
    consent.getByText(/current and future workspaces you can edit/),
  ).toBeVisible()
  await expect(consent.getByRole('combobox')).toHaveCount(0)
  await consent.getByLabel('Create and edit content').check()
  await button(consent, 'Allow access').click()
  await consent.waitForURL(redirect + '*')

  const approved = new URL(consent.url()).searchParams
  expect(approved.get('state')).toBe(query.get('state'))
  await consent.close()

  async function exchange(
    input: Record<string, string>,
    expected = 200,
    includeResource = true,
  ) {
    const body = includeResource
      ? { client_id, resource, ...input }
      : { client_id, ...input }
    const response = await fetch(discovery.token_endpoint, {
      method: 'POST',
      body: new URLSearchParams(body),
    })

    expect(response.status).toBe(expected)

    return response.json()
  }

  const useCode = {
    grant_type: 'authorization_code',
    code: approved.get('code')!,
    redirect_uri: redirect,
    code_verifier: verifier,
  }

  await exchange(
    { ...useCode, code_verifier: randomBytes(32).toString('base64url') },
    400,
  )

  const issued = await exchange(useCode)

  expect(issued.scope).toBe('knowledge:read knowledge:write')
  await exchange(useCode, 400)

  const { call, tool } = client(resource, issued.access_token)
  const initialize = await call('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'MIND test', version: '1' },
  })

  expect(initialize.serverInfo.name).toBe('memokarta')
  expect(initialize.capabilities.resources.subscribe).toBe(true)
  expect(initialize.capabilities.extensions).toBeUndefined()

  const list = await call('tools/list')
  const tools = list.tools.map((entry: { name: string }) => entry.name)

  expect(tools.sort()).toEqual([
    'apply_changes',
    'bulk_update_items',
    'copy_boards',
    'create_item',
    'delete_unused_item',
    'edit_collection',
    'get_board',
    'get_board_tree',
    'get_collection',
    'get_history',
    'get_item',
    'get_items',
    'get_workspace',
    'list_blocks',
    'list_workspaces',
    'move_boards',
    'render_board',
    'render_item',
    'restore_revision',
    'search',
    'set_note_resolved',
    'update_item',
  ])

  const { workspaces, default_workspace_id } = await tool('list_workspaces')

  expect(workspaces).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: default_workspace_id, personal: true }),
      expect.objectContaining({
        id: board.workspaceId,
        home: boardId,
        personal: false,
      }),
    ]),
  )
  expect((await tool('get_workspace')).workspace.id).toBe(default_workspace_id)
  expect(
    (await tool('get_workspace', { workspace_id: board.workspaceId })).workspace
      .home,
  ).toBe(boardId)

  const input = {
    board_id: boardId,
    kind: 'note',
    operation_id: randomUUID(),
    content: { text: 'Compare these sources' },
  }
  const note = await tool('create_item', input)

  expect(await tool('create_item', input)).toEqual(note)
  await expect(page.locator('.kind-note')).toHaveCount(1)
  await expect(page.locator('.kind-note')).toHaveText(input.content.text)

  const uri = 'mind://item/' + note.item_id
  const result = await call('resources/read', { uri })

  expect(JSON.parse(result.contents[0].text).item.content.text).toBe(
    input.content.text,
  )
  await page.locator('.kind-note').click()
  await expect(button(page, 'Ask about selection')).toHaveCount(0)

  const refresh = {
    grant_type: 'refresh_token',
    refresh_token: issued.refresh_token,
  }
  const wrongTarget = await exchange(
    { ...refresh, resource: origin + '/other' },
    400,
  )

  expect(wrongTarget.error).toBe('invalid_target')

  const rotated = await exchange(refresh, 200, false)
  const refreshed = client(resource, rotated.access_token)

  await call(
    'tools/list',
    {},
    401,
  )
  await refreshed.call('tools/list')
  await exchange(refresh, 400, false)
  await refreshed.call(
    'tools/list',
    {},
    401,
  )
})

test('manual MCP tokens grant file access separately and stop live updates on revocation', async ({
  page,
  baseURL,
}) => {
  await login(page)
  await newSpace(page)
  await button(page, 'Switch workspace').click()
  await page.getByRole('menuitem', { name: 'MCP connections' }).click()

  const address = page.getByLabel('Copy value').first()

  await expect(address).toHaveValue(baseURL + '/mcp')
  await page.getByText('Create a manual access token').click()
  await expect(page.getByRole('checkbox')).toHaveCount(3)
  await page.getByLabel('Connection name').fill('Notebook client')
  await page.getByLabel('Upload files').check()
  await button(page, 'Create token').click()
  await expect(button(page, 'Done')).toBeVisible()

  const token = await page.getByLabel('Copy value').last().inputValue()
  const { call, tool, subscribe } = client(await address.inputValue(), token)

  await button(page, 'Done').click()
  await expect(page.getByLabel('Copy value')).toHaveCount(1)
  await button(page, 'Close').click()

  const list = await call('tools/list')
  const tools = list.tools.map((entry: { name: string }) => entry.name)

  expect(tools).toContain('create_asset_upload')
  expect(tools).toContain('upload_asset')
  expect(tools).not.toContain('create_item')
  expect(tools).not.toContain('set_note_resolved')
  expect(tools).not.toContain('bulk_update_items')
  expect(tools).not.toContain('move_boards')
  expect(tools).not.toContain('copy_boards')

  const home = new URL(page.url()).pathname.split('/').pop()!
  const { board } = await rpc(
    page,
    'BoardService/GetBoard',
    { id: home },
  )
  const base64 = Buffer.from('Research notes').toString('base64')
  const upload = await tool('upload_asset', {
    workspace_id: board.workspaceId,
    name: 'notes.txt',
    base64,
  })
  const file = await call('resources/read', { uri: upload.uri })

  expect(file.contents[0].blob).toBe(base64)

  const uri = 'mind://item/' + home
  const next = await subscribe(uri)

  await button(page, 'Note').click()
  expect(await next()).toMatchObject({
    method: 'notifications/resources/updated',
    params: { uri },
  })
  await page.getByLabel('Card text').press('Escape')
  await button(page, 'Switch workspace').click()
  await page.getByRole('menuitem', { name: 'MCP connections' }).click()
  page.once('dialog', (dialog) => dialog.accept())
  await button(page, 'Disconnect Notebook client').click()
  await expect(page.getByText('No connections yet.')).toBeVisible()
  await call(
    'tools/list',
    {},
    401,
  )
  expect(await next()).toMatchObject({ result: {} })
})

async function connect(page: Page, scopes = permissions) {
  const url = new URL(page.url())
  const boardId = url.pathname.split('/').pop()!
  const { board } = await rpc(
    page,
    'BoardService/GetBoard',
    { id: boardId },
  )
  const { token } = await rpc(
    page,
    'McpService/CreateToken',
    { workspaceId: board.workspaceId, name: 'Test client', scopes },
  )

  return { boardId, ...client(url.origin + '/mcp', token) }
}

test('cleanup protects placements, other editors, collection members and shared file bytes', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, rejected, boardId } = await connect(page)
  const other = await connect(page)
  const base64 = Buffer.from('Keep until unused').toString('base64')
  const { asset_id } = await tool('upload_asset', { name: 'file.txt', base64 })
  const file = resolve(
    process.env.MIND_E2E_OUTPUT ?? 'test-results',
    'assets',
    asset_id,
  )

  const create = (kind: string, extra = {}) => tool('create_item', {
    board_id: boardId,
    content: { title: 'Unwanted' },
    kind,
    ...extra,
  })

  const first = await create('file', { asset_id })
  const last = await create('file', { asset_id })
  const note = await create('note')
  const frame = await create('frame')
  const collection = await create('collection', {
    collection_item_ids: [last.item_id],
  })
  const name = 'delete_unused_item'
  const deletion = { id: first.item_id, version: 1, asset_id, confirm: true }

  await rejected(name, deletion)
  await tool('apply_changes', {
    board_id: boardId,
    operation_id: randomUUID(),
    remove: [first, last, note, frame].map((item) => item.placement_id),
  })
  await rejected(name, { ...deletion, version: 2 })
  await rejected(name, { ...deletion, confirm: false })
  await rejected(name, { ...deletion, asset_id: randomUUID() })
  await other.rejected(name, deletion)

  expect(await tool(name, deletion)).toEqual({
    deleted: first.item_id,
    blob: 'shared',
  })
  expect(existsSync(file)).toBe(true)
  await rejected(name, { ...deletion, id: last.item_id })
  await tool('edit_collection', { id: collection.item_id, remove: [last.item_id] })
  expect(await tool(name, { ...deletion, id: last.item_id })).toEqual({
    deleted: last.item_id,
    blob: 'deleted',
  })
  expect(existsSync(file)).toBe(false)
  await rejected('get_item', { id: last.item_id })

  const results = await tool('search', { kind: 'file', query: 'Unwanted' })

  expect(results.items).toEqual([])

  await rpc(
    page,
    'BoardService/UpdateItem',
    { id: note.item_id, version: 1, content: { title: 'My note' } },
  )
  await rejected(name, { id: note.item_id, version: 2, confirm: true })

  const frameResult = await tool(name, {
    id: frame.item_id,
    version: 1,
    confirm: true,
  })

  expect(frameResult).toEqual({
    deleted: frame.item_id,
    blob: 'no_file',
  })
})

test('Markdown imports open as native documents and metadata edits preserve citations', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, rejected, call, boardId } = await connect(page)
  const target = await tool('create_item', {
    board_id: boardId,
    kind: 'note',
    content: { title: 'Source card' },
  })
  const input = {
    board_id: boardId,
    kind: 'document',
    content: { title: 'Analysis', tags: ['draft'] },
    markdown: [
      '## Findings',
      '',
      '**Verified** by [spec](https://example.org/a) and [tests][b].',
      '',
      '- First step',
      '- Read [source](mind://item/' + target.item_id + ')',
      '',
      '[b]: https://example.org/b',
    ].join('\n'),
  }
  const { item_id: id } = await tool('create_item', input)
  const initial = await rpc(
    page,
    'BoardService/GetItem',
    { id },
  )
  const updated = await tool('update_item', {
    id,
    version: 1,
    content: { title: 'Results' },
  })
  const current = await rpc(
    page,
    'BoardService/GetItem',
    { id },
  )
  const { item, sources } = await tool('get_item', { id })
  const uri = 'mind://item/' + id
  const result = await call('resources/read', { uri })

  expect(JSON.parse(result.contents[0].text).sources).toEqual(sources)
  expect(sources).toEqual(['https://example.org/a', 'https://example.org/b'])
  expect(item.references).toEqual([target.item_id])
  expect(updated.item.content.tags).toEqual(['draft'])
  expect(item.content.text).toContain('Verified by spec and tests.')
  expect(current.state).toBe(initial.state)
  expect(current.item.epoch).toBe(initial.item.epoch)

  for (const markdown of [
    '[bad](javascript:alert)',
    '[missing](mind://item/' + randomUUID() + ')',
  ]) {
    await rejected('update_item', { id, version: 2, markdown })
  }

  await rejected('create_item', { ...input, kind: 'note' })
  await rejected('update_item', {
    id,
    version: 2,
    content: { text: 'Conflicting body' },
    markdown: '# Report',
  })
  await tool('apply_changes', {
    board_id: boardId,
    operation_id: randomUUID(),
    remove: [target.placement_id],
  })
  await rejected('delete_unused_item', {
    id: target.item_id,
    version: 1,
    confirm: true,
  })
  await page.goto('/b/' + boardId + '?item=' + id)

  const body = page.getByLabel('Document text')

  await expect(body.locator('h2')).toHaveText('Findings')
  await expect(body.locator('strong')).toHaveText('Verified')
  await expect(body.locator('li')).toHaveCount(2)
  await expect(body.locator('.card-reference')).toHaveText('Source card')
  await expect(body.getByRole('link', { name: 'tests' })).toHaveAttribute(
    'href',
    'https://example.org/b',
  )
  await page.context().route('https://example.org/**', (route) =>
    route.fulfill({ body: 'Spec' }),
  )

  const popup = page.context().waitForEvent('page')

  await body.getByRole('link', { name: 'spec' }).click()

  const citation = await popup

  await expect(citation).toHaveURL('https://example.org/a')
  await citation.close()
  await body.locator('.card-reference').click()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(
    'Source card',
  )

  const before = await tool('get_item', { id })

  await tool('update_item', {
    id,
    version: before.item.version,
    markdown: '## Published\n\n1. Revised',
  })
  await page.goto('/b/' + boardId + '?item=' + id)
  await expect(body.locator('h2')).toHaveText('Published')
  await expect(body.locator('ol li')).toHaveText('Revised')
  expect((await tool('get_item', { id })).sources).toEqual([])
})

test('discover lists and columns, protect linked items and switch between board and frame tabs', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { call, tool, rejected, boardId } = await connect(page)
  const catalog = await tool('list_blocks')
  const listed = (await call('tools/list')).tools
  const create = listed.find((entry: { name: string }) => entry.name === 'create_item')
  const kinds = ['tabs', 'list', 'columns']

  expect(catalog.kinds).toEqual(expect.arrayContaining(kinds))
  expect(create.inputSchema.properties.kind.enum).toEqual(catalog.kinds)
  expect((await tool('list_blocks', { query: 'columns' })).blocks).toContainEqual(
    expect.objectContaining({ kind: 'columns' }),
  )

  const add = (kind: string, content: object, x = 0, y = 0, extra = {}) =>
    tool('create_item', { kind, board_id: boardId, content, x, y, ...extra })
  const other = await add(
    'board',
    { title: 'Reports' },
    700,
    90,
  )
  const frame = await add(
    'frame',
    { title: 'Choices' },
    1900,
    380,
    { width: 252, height: 196 },
  )
  const tabs = await add('tabs', {
    title: 'Sections',
    rows: [
      { label: 'Overview', board_id: boardId },
      { label: 'Reports', board_id: other.item_id },
      { label: 'Decisions', frame_id: frame.item_id },
    ],
  })
  const columns = await add(
    'columns',
    {
      columns: [
        { title: 'Requirements', rows: [{ label: 'Brief', url: 'https://example.org/brief' }] },
        { title: 'Notes', rows: [{ label: 'Handover', item_id: tabs.item_id }] },
        { title: 'Conclusions', rows: [{ label: 'Approved' }] },
      ],
    },
    0,
    420,
  )

  expect((await tool('get_item', { id: columns.item_id })).item.references).toEqual([
    tabs.item_id,
  ])
  expect((await tool('search', { query: 'Handover' })).items).toHaveLength(1)

  for (const row of [
    { label: 'Wrong type', board_id: frame.item_id },
    { label: 'Missing', item_id: randomUUID() },
    { label: 'Unsafe', url: 'javascript:alert()' },
    { label: 'Ambiguous', board_id: boardId, item_id: frame.item_id },
  ]) {
    await rejected('create_item', {
      board_id: boardId,
      kind: 'list',
      content: { rows: [row] },
    })
  }

  await page.reload()
  await expect(page.locator('.list-columns section')).toHaveCount(3)
  await expect(page.getByRole('link', { name: 'Brief' })).toHaveAttribute(
    'href',
    'https://example.org/brief',
  )
  await expect(page.getByText('Approved', { exact: true })).toBeVisible()

  const rail = page.getByRole('navigation', { name: 'Sections' })
  const zoom = button(page, 'Reset zoom')

  await expect(rail.locator('[aria-current]')).toHaveText('Overview')
  await expect(zoom).toHaveText('57%')
  await settledViewport(page)
  await button(page, 'Zoom in').click()
  await expect(zoom).toHaveText('69%')

  await rail.getByText('Decisions').click()
  await expect(zoom).toHaveText('150%')
  await expect(page.locator('.floating-tabs [aria-current]')).toHaveText('Decisions')
  await page.locator('.floating-tabs').getByText('Reports').click()
  await expect(page).toHaveURL(new RegExp('/b/' + other.item_id))
  await expect(rail.locator('[aria-current]')).toHaveText('Reports')
  await rail.getByText('Overview').click()
  await expect(page).toHaveURL(new RegExp('/b/' + boardId))
  await expect(zoom).toHaveText('69%')
  await expect(rail.locator('[aria-current]')).toHaveText('Overview')

  const { item } = await tool('get_item', { id: boardId })

  await tool('update_item', {
    id: boardId,
    version: item.version,
    content: { properties: { start_frame_id: frame.item_id } },
  })
  await page.goto('/b/' + boardId)
  await expect(page).toHaveURL(new RegExp('frame=' + frame.item_id))
  await expect(zoom).toHaveText('150%')
  await button(page, 'Fit board').click()
  await expect(zoom).toHaveText('57%')
  expect(new URL(page.url()).searchParams.has('frame')).toBe(false)
})

test('cited fields stay traceable and snapshot values stay locked across clients', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, rejected, boardId } = await connect(page)
  const fields = [
    {
      name: 'Status',
      kind: 'status',
      tone: 'blue',
      value: 'In review',
      source_label: 'Review notes',
      source_url: 'https://example.org/review',
    },
    { name: 'Owner', kind: 'badge', value: 'Mobile' },
    { name: 'Ticket', kind: 'link', value: 'https://example.org/ticket' },
  ]
  const source = await tool('create_item', {
    board_id: boardId,
    kind: 'record',
    content: { title: 'Release', fields },
  })
  const master = { id: source.item_id, version: 1 }
  const input = {
    board_id: boardId,
    kind: 'derivative',
    master,
    content: { composition: ['Owner', 'Status'] },
  }
  const { item_id: id } = await tool('create_item', input)

  await rejected('create_item', { ...input, content: { title: 'Forgery' } })
  await rejected('update_item', { id, version: 1, content: { fields: [] } })
  await rejected('update_item', {
    id,
    version: 1,
    content: { composition: ['Missing'] },
  })
  await rejected('update_item', {
    ...master,
    content: { fields: [{ ...fields[0], source_url: 'file:///local' }] },
  })
  await rejected('update_item', {
    ...master,
    content: { fields: [fields[0], fields[0]] },
  })
  await tool('update_item', {
    ...master,
    content: { title: 'Released', fields: [{ name: 'Result', value: 'Updated' }] },
  })
  await rejected('create_item', input)

  const snapshot = await tool('get_item', { id })

  expect(snapshot.item.master).toEqual(master)
  expect(snapshot.item.content.fields).toEqual(fields)
  expect(snapshot.item.content.title).toBe('Release')
  await page.reload()

  const card = page.locator('.kind-derivative')
  const rows = card.locator('.field-pair')

  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Mobile')
  await expect(rows.last().getByRole('link')).toHaveAttribute(
    'href',
    'https://example.org/review',
  )
  await card.locator('h3 a').click()

  const dialog = page.getByRole('dialog')

  await expect(dialog.getByLabel('Title', { exact: true })).not.toBeEditable()
  await expect(dialog.locator('.field-pair')).toHaveCount(2)
  await expect(dialog.getByRole('link', { name: 'Ticket' })).toHaveAttribute(
    'href',
    'https://example.org/ticket',
  )
  await button(page, 'Hide field Owner').click()
  await button(page, 'Show field Ticket').click()
  await button(page, 'Save details').click()
  await expect(page.getByText('Details saved')).toBeVisible()
  await expect(rows.last()).toContainText('Ticket')
  await dialog.locator('.master-link').click()
  await expect(dialog.getByLabel('Title', { exact: true })).toHaveValue('Released')
  await dialog.getByRole('button', { name: 'Details', exact: true }).click()
  await button(page, 'Add field').click()
  await page.getByLabel('Field name').fill('Assignee')
  await page.getByLabel('Field value').fill('Alex')
  await button(page, 'Cite a source').click()
  await page.getByLabel('Citation URL').fill('https://example.org/people')
  await button(page, 'Save details').click()
  await expect(dialog.getByRole('link', { name: 'example.org' })).toBeVisible()
  await button(page, 'Close').click()
  await expect(card).not.toContainText('Alex')
  await page.locator('.kind-record').click()
  const snapshotSaved = page.waitForResponse('**/mind.v1.BoardService/ApplyChanges')

  await button(page, 'Create snapshot').click()
  await expect(card).toHaveCount(2)
  expect((await snapshotSaved).ok()).toBe(true)
  await page.reload()
  await expect(card.filter({ hasText: 'Alex' })).toHaveCount(1)
})

test('tabbed frames switch native cards and their edges without changing the rest of the board', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, rejected, boardId } = await connect(page)
  const panel = await tool('create_item', {
    board_id: boardId,
    kind: 'tab_view',
    content: { title: 'Compare' },
    x: 16,
    y: 30,
    tabs: [
      { id: 'one', label: 'Before' },
      { id: 'two', label: 'After' },
    ],
  })
  const input = {
    board_id: boardId,
    kind: 'note',
    group_id: panel.placement_id,
    tab_id: 'one',
    content: { text: 'Previous draft' },
  }
  const first = await tool('create_item', input)
  const second = await tool('create_item', {
    ...input,
    tab_id: 'two',
    content: { text: 'Current draft' },
  })
  const outside = await tool('create_item', {
    board_id: boardId,
    kind: 'record',
    content: { title: 'Unchanged' },
    x: 760,
    y: 130,
  })
  const change = {
    operation_id: randomUUID(),
    board_id: boardId,
    connect: [{
      id: randomUUID(),
      source: first.placement_id,
      target: outside.placement_id,
    }],
  }

  await tool('apply_changes', change)
  await rejected('create_item', { ...input, tab_id: 'missing' })
  await rejected('create_item', { ...input, x: 1000, y: 1000 })

  const get = async () => (await tool('get_board', { id: boardId })).board
  const prior = await get()
  const frame = prior.layout.placements[panel.placement_id]

  await rejected('apply_changes', {
    board_id: boardId,
    operation_id: randomUUID(),
    place: [{ ...frame, tabs: frame.tabs.slice(0, 1) }],
  })
  await page.reload()

  const viewport = page.locator('.react-flow__viewport')
  const note = page.locator('.kind-note')
  const fixed = page.locator('.kind-record')
  const tab = (name: string) => page.getByRole('tab', { name, exact: true })
  const edges = page.locator('.react-flow__edge')
  const area = page.locator('.kind-tab_view')

  await expect(note).toHaveText('Previous draft')
  await expect(edges).toHaveCount(1)
  await expect(tab('Before')).toHaveAttribute('aria-selected', 'true')
  await expect(area).toHaveCSS('opacity', '1')

  const transform = await viewport.getAttribute('style')
  const url = page.url()

  await tab('After').click()
  await expect(note).toHaveText('Current draft')
  await expect(edges).toHaveCount(0)
  await expect(fixed).toHaveText('Unchanged')
  expect(await viewport.getAttribute('style')).toBe(transform)
  expect(page.url()).toBe(url)
  expect((await get()).board.version).toBe(prior.board.version)
  await tab('After').press('ArrowLeft')
  await expect(edges).toHaveCount(1)
  await expect(note).toHaveText('Previous draft')
  await button(page, 'New tab').click()
  await page.getByLabel('Tab name').fill('Review')
  await page.getByLabel('Tab name').press('Enter')
  await expect(note).toHaveCount(0)
  await tab('After').click()
  await note.click()
  await button(page, 'Move to tab').click()
  await page.getByRole('menuitem', { name: 'Review' }).click()
  await expect(tab('Review')).toHaveAttribute('aria-selected', 'true')
  await expect(note).toHaveText('Current draft')

  const box = (await area.boundingBox())!
  const pointer = { x: box.x + box.width - 90, y: box.y + 22 }

  await page.mouse.move(pointer.x, pointer.y)
  await page.mouse.down()
  await page.mouse.move(
    pointer.x + 54,
    pointer.y + 34,
    { steps: 6 },
  )
  await page.mouse.up()

  const a = first.placement_id
  const b = second.placement_id

  await expect.poll(async () => (await get()).layout.placements[a].x)
    .toBeGreaterThan(prior.layout.placements[a].x)

  const next = (await get()).layout.placements

  expect(next[a].x).toEqual(next[b].x)
  expect(next[b].tab_id).toBe(next[panel.placement_id].tabs[2].id)
  await page.reload()
  await tab('Review').click()
  await expect(note).toHaveText('Current draft')
})

test('auto height follows wrapped text and keeps arrow anchors aligned without layout writes', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, boardId } = await connect(page)
  const input = {
    board_id: boardId,
    auto_height: true,
    width: 280,
    height: 410,
    y: 12,
  }
  const record = await tool('create_item', {
    ...input,
    kind: 'record',
    x: 0,
    content: {
      title: 'What changed?',
      text: 'Short',
      fields: [{ name: 'Result', kind: 'status', value: 'Reviewed' }],
    },
  })
  const note = await tool('create_item', {
    ...input,
    kind: 'note',
    x: 420,
    content: { text: 'Source' },
  })
  const { version } = await tool('apply_changes', {
    operation_id: randomUUID(),
    board_id: boardId,
    connect: [{
      id: randomUUID(),
      source: record.placement_id,
      target: note.placement_id,
    }],
  })

  await page.reload()

  const card = page.locator('.kind-record')
  const height = () => card.evaluate((element) => (element as HTMLElement).offsetHeight)
  const edge = page.locator('.react-flow__edge-path')

  async function centered() {
    const path = await edge.getAttribute('d')
    const y = Number(path?.match(/^M[^,]+,([\d.]+)/)?.[1])

    return Math.abs(y - (input.y + (await height()) / 2)) < 1
  }

  await expect(card).toBeVisible()
  await expect.poll(centered).toBe(true)

  const short = await height()

  expect(short).toBeLessThan(input.height)
  await tool('update_item', {
    id: record.item_id,
    version: 1,
    content: { text: 'A test of wrapping at a fixed width. '.repeat(11) },
  })
  await expect.poll(height).toBeGreaterThan(short + 120)
  await expect.poll(centered).toBe(true)
  expect(await card.evaluate((element) =>
    element.scrollHeight <= element.clientHeight,
  )).toBe(true)
  await tool('update_item', {
    id: record.item_id,
    version: 2,
    content: { text: 'Short' },
  })
  await expect.poll(height).toBe(short)
  await expect.poll(centered).toBe(true)
  expect((await tool('get_board', { id: boardId })).board.board.version).toBe(version)
  await card.click()

  const fit = button(page, 'Fit content')

  await expect(fit).toHaveAttribute('aria-pressed', 'true')
  await fit.click()
  await expect(fit).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(height).toBe(short)
})

test('pinned legend focuses sections beside the panel, protects references and closes on mobile', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, rejected, boardId } = await connect(page)
  const frame = async (x: number) => tool('create_item', {
    board_id: boardId,
    x,
    y: 0,
    width: 1400,
    height: 640,
    kind: 'frame',
    content: { title: x ? 'Research area' : 'Entry area' },
  })
  const overview = await frame(0)
  const focus = await frame(1570)
  const key = await tool('create_item', {
    board_id: boardId,
    kind: 'record',
    content: {
      title: 'Key',
      fields: [
        { name: 'API', value: 'Data flow', kind: 'solid', tone: 'blue' },
        { name: 'Path', value: 'Navigation', kind: 'dashed' },
      ],
    },
  })
  const sections = await tool('create_item', {
    board_id: boardId,
    kind: 'columns',
    content: { columns: [{
      title: 'Areas',
      rows: [{ label: 'Research', frame_id: focus.item_id }],
    }] },
  })
  const { version } = await tool('apply_changes', {
    board_id: boardId,
    operation_id: randomUUID(),
    remove: [sections.placement_id, key.placement_id],
  })
  const properties = {
    legend_id: key.item_id,
    sections_id: sections.item_id,
    start_frame_id: overview.item_id,
  }

  await rejected('update_item', {
    id: boardId,
    version,
    content: { properties: { ...properties, legend_id: sections.item_id } },
  })
  await tool('update_item', { id: boardId, version, content: { properties } })
  await page.reload()
  await button(page, 'Legend').click()

  const panel = page.getByRole('complementary', { name: 'Legend' })
  const target = page.locator('.kind-frame').filter({ hasText: 'Research area' })

  await expect(panel.getByText('Data flow')).toBeVisible()
  await button(page, 'Research').click()
  await expect(button(page, 'Research')).toHaveAttribute('aria-current', 'location')
  await expect.poll(async () => {
    const bounds = (await panel.boundingBox())!
    const frame = (await target.boundingBox())!

    return frame.x > bounds.x + bounds.width &&
      frame.x + frame.width <= page.viewportSize()!.width
  }).toBe(true)
  await button(page, 'Close legend').click()
  await expect(panel).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, 'Legend').click()
  await button(page, 'Overview').click()
  await expect(panel).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp('frame=' + overview.item_id))
})

test('card inline code and diff blocks highlight syntax, preview on canvas and copy exact text', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)
  await page.context().grantPermissions(['clipboard-write', 'clipboard-read'])

  const { tool, boardId } = await connect(page)
  const before = 'type: object\ncount: 1'
  const after = 'type: object\ncount: 2'
  const codeSample = 'const limit = 2'
  const body = [
    'Result structure:',
    '',
    '```ts',
    codeSample,
    '```',
    '',
    '```diff yaml',
    '--- a/Baseline',
    '+++ b/Preview',
    ' type: object',
    '-count: 1',
    '+count: 2',
    '```',
  ].join('\n')
  const { item_id: id } = await tool('create_item', {
    board_id: boardId,
    kind: 'record',
    content: {
      title: 'List',
      text: body,
      fields: [
        { name: 'Edition', kind: 'badge', value: 'v2' },
        { name: 'Reference', kind: 'code', value: 'shelf/4' },
        {
          name: 'Suggested by Alex',
          value: 'Include a total',
          source_label: 'Cite',
          source_url: 'https://example.org/review',
        },
      ],
      composition: ['Edition', 'Reference'],
    },
  })

  await tool('update_item', { id, version: 1, content: { title: 'List items' } })
  expect((await tool('get_item', { id })).item.content.text).toBe(body)
  await page.reload()
  await expect(page.locator('.card-face .canvas-code')).toContainText(codeSample)
  await expect(page.locator('.card-face .canvas-diff')).toContainText('count: 2')
  expect(
    await page
      .locator('.card-face .canvas-code')
      .evaluate((el) => getComputedStyle(el).flexShrink),
  ).toBe('0')
  await expect(page.locator('.card-face')).not.toContainText('Include a total')
  await page.locator('.block-title').click()

  const codeBlock = page.locator('.code-block')
  const comparison = page.locator('.comparison')
  const codeSyntax = codeBlock.locator('code span[style*="--shiki-token-"]').first()
  const diffSyntax = comparison.locator('code span[style*="--shiki-token-"]').first()

  await expect(codeSyntax).toBeVisible()
  await button(page, 'Copy code').click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(codeSample)

  await expect(comparison).toContainText('Baseline')
  await expect(comparison).toContainText('Preview')
  await expect(comparison.locator('.comparison-line[data-change="+"]')).toHaveCount(1)
  await expect(comparison.locator('.comparison-line[data-change="-"]')).toHaveCount(1)
  await expect(diffSyntax).toBeVisible()
  await page.locator('.block-more-fields summary').click()
  await expect(page.getByRole('link', { name: 'Cite' })).toHaveAttribute(
    'href',
    'https://example.org/review',
  )

  for (const [tab, source] of [['Before', before], ['After', after]]) {
    await comparison.getByRole('tab', { name: tab }).click()
    await expect(diffSyntax).toBeVisible()
    await button(page, 'Copy text').click()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(source)
  }

  await button(page, 'Edit').click()
  await page.getByLabel('Card text').fill('```diff yaml\n type: object\n count: 1\n```')
  await button(page, 'Preview').click()
  await expect(comparison).toContainText('Unchanged')
})


test('document code and diff blocks use language aliases, preserve source and allow inline edits', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, boardId } = await connect(page)
  const source = '@doc("Tree")\nmodel Tree { name?: string; }'
  const { item_id: id } = await tool('create_item', {
    board_id: boardId,
    kind: 'document',
    content: { title: 'Trees' },
    markdown: [
      '```tsp',
      source,
      '```',
      '',
      '```diff ts',
      ' const ok = true',
      '-const oldValue = 1',
      '+const newValue = 2',
      '```',
    ].join('\n'),
  })

  await page.goto('/b/' + boardId + '?item=' + id)

  const code = page.getByLabel('Document text').locator('pre code').first()
  const colored = code.locator('span[style*="--shiki-token-"]')
  const language = page.getByLabel('Syntax')
  const comparison = page.locator('.doc-diff-block .comparison')

  await expect(colored.first()).toBeVisible()
  expect(await code.textContent()).toBe(source)
  await expect(comparison).toBeVisible()
  await expect(comparison.locator('.comparison-line[data-change="+"]')).toHaveCount(1)
  await expect(comparison.locator('.comparison-line[data-change="-"]')).toHaveCount(1)
  await expect(comparison.locator('code span[style*="--shiki-token-"]').first()).toBeVisible()

  await button(page, 'Edit diff').click()
  await expect(button(page, 'Preview')).toBeVisible()
  await button(page, 'Preview').click()
  await expect(comparison).toBeVisible()

  await code.click()
  await expect(language).toHaveValue('tsp')
  await language.fill('unknown-syntax')
  await expect(colored).toHaveCount(0)
  expect(await code.textContent()).toBe(source)
  await language.fill('ts')
  await expect(colored.first()).toBeVisible()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(colored.first()).toBeVisible()
  await expect(comparison).toBeVisible()
  await code.click()
  await expect(language).toHaveValue('ts')
  expect(await code.textContent()).toBe(source)
})

test('documents render GFM tables, interactive task lists, footnotes and embedded asset images', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, boardId } = await connect(page, [
    'knowledge:read',
    'knowledge:write',
    'assets:write',
  ])
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 48, height: 48 } })
  const { asset_id } = await tool('upload_asset', {
    name: 'diagram.png',
    base64: png.toString('base64'),
  })
  const { item_id: id } = await tool('create_item', {
    board_id: boardId,
    kind: 'document',
    content: { title: 'Rich GFM' },
    markdown: [
      '| Feature | State |',
      '| :--- | ---: |',
      '| Tables | **Live** |',
      '',
      '- [x] Ship tables',
      '- [ ] Check off item',
      '',
      'See diagram[^1]:',
      '',
      `![System diagram](mind://asset/${asset_id})`,
      '',
      'Press <kbd>⌘K</kbd> for H<sub>2</sub>O, 2<sup>8</sup>, <mark>key</mark>, and <u>note</u>.',
      '',
      '<details>',
      '<summary>More details</summary>',
      '',
      'Collapsed **body** inside details.',
      '',
      '</details>',
      '',
      '<script>alert("literal")</script>',
      '',
      '[^1]: Uploaded through MCP asset storage.',
    ].join('\n'),
  })

  await page.goto('/b/' + boardId + '?item=' + id)

  const body = page.getByLabel('Document text')

  await expect(body.locator('table th')).toHaveText(['Feature', 'State'])
  await expect(body.locator('table td strong')).toHaveText('Live')
  await expect(body.locator('table td').nth(1)).toHaveCSS('text-align', 'right')
  await expect(body.locator('kbd')).toHaveText('⌘K')
  await expect(body.locator('sub')).toHaveText('2')
  await expect(body.locator('mark')).toHaveText('key')
  await expect(body.locator('u')).toHaveText('note')
  await expect(body).toContainText('<script>alert("literal")</script>')
  await expect(body.locator('script')).toHaveCount(0)

  const detailsToggle = body.getByRole('button', { name: 'More details' })

  await expect(detailsToggle).toHaveAttribute('aria-expanded', 'false')
  await detailsToggle.click()
  await expect(detailsToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(body.locator('.doc-details-body strong')).toHaveText('body')

  const checks = body.locator('.doc-task-item input[type="checkbox"]')

  await expect(checks).toHaveCount(2)
  await expect(checks.nth(0)).toBeChecked()
  await expect(checks.nth(1)).not.toBeChecked()
  await checks.nth(1).click()
  await expect(checks.nth(1)).toBeChecked()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()

  await expect(body.locator('.doc-footnote-ref')).toContainText('[1]')
  await expect(body.locator('.doc-footnote-def')).toContainText(
    'Uploaded through MCP asset storage.',
  )

  const img = body.locator('.doc-image img')

  await expect(img).toBeVisible()
  await expect(img).toHaveAttribute('src', '/files/' + asset_id + '/content')
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true)

  await page.reload()
  await expect(
    page.getByLabel('Document text').locator('.doc-task-item input[type="checkbox"]').nth(1),
  ).toBeChecked()
})

test('MCP notes keep their source lines, counts and citations through patches', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, rejected, boardId } = await connect(page)
  const { item_id: id } = await tool('create_item', {
    board_id: boardId,
    kind: 'record',
    content: {
      title: 'Versioned card',
      text: [
        'Intro',
        'Text',
        '```diff',
        '-left',
        '+first',
        '+second',
        '```',
      ].join('\n'),
      notes: [
        { kind: 'info', text: 'Read this', anchor: { target: 'text', line: 2 } },
        { kind: 'action', text: 'Verify left', anchor: { target: 'text', line: 4 } },
        {
          kind: 'action',
          text: 'Check the number',
          attribution: 'Alex',
          source_label: 'Source',
          source_url: 'https://example.org/details',
          anchor: { target: 'text', line: 6 },
        },
      ],
    },
  })
  const get = async () => (await tool('get_item', { id })).item
  const original = await get()
  const notes = original.content.notes
  const summary = (await tool('get_board', { id: boardId })).board.items[0]

  expect(notes[0].anchor.quote).toBe('Text')
  expect(notes[1].anchor.quote).toBe('-left')
  expect(notes[2].anchor.quote).toBe('+second')
  expect(summary).toMatchObject({ open_actions: 2, note_count: 3 })
  expect(summary.content.notes).toBeUndefined()
  expect((await tool('search', { query: 'Check the number' })).items[0].id).toBe(id)

  for (const note of [
    { ...notes[0], resolved: true },
    { ...notes[0], kind: 'invalid' },
    { ...notes[0], source_url: 'javascript:alert()' },
    { ...notes[1], anchor: { target: 'text', line: 99 } },
    { ...notes[1], anchor: { target: 'text', line: 4, quote: 'stale' } },
  ]) {
    await rejected('update_item', {
      id,
      version: 1,
      content: { notes: [note] },
    })
  }

  const toggle = { id, version: 1, note_id: notes[1].id, resolved: true }

  await rejected('set_note_resolved', { ...toggle, note_id: notes[0].id })
  expect((await tool('set_note_resolved', toggle)).open_actions).toBe(1)
  await rejected('set_note_resolved', toggle)
  await tool('update_item', {
    id,
    version: 2,
    content: {
      text: [
        'New',
        'Intro',
        'Text',
        '```diff',
        '-different',
        '+first',
        '+new',
        '+second',
        '```',
      ].join('\n'),
    },
  })

  const moved = (await get()).content.notes

  expect(moved[0].anchor).toMatchObject({ line: 3, quote: 'Text' })
  expect(moved[1].resolved).toBe(true)
  expect(moved[1].anchor).toMatchObject({ line: 4, detached: true, quote: '-left' })
  expect(moved[2]).toEqual({ ...notes[2], anchor: { ...notes[2].anchor, line: 8 } })
  expect((await tool('set_note_resolved', {
    ...toggle,
    version: 3,
    resolved: false,
  })).open_actions).toBe(2)
  await tool('update_item', { id, version: 4, content: { text: 'New\nIntro\nText' } })
  expect((await get()).content.notes[2].anchor.detached).toBe(true)
  await tool('update_item', { id, version: 5, content: { notes: [] } })
  expect((await get()).open_actions).toBe(0)
})

test('compact card styling comes from fields, with editable labels and full values in collections', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { tool, boardId } = await connect(page)
  const { blocks } = await tool('list_blocks', { query: 'compact' })
  const card = blocks.find((block: { kind: string }) => block.kind === 'record')

  expect(card.content.properties.display).toBe('compact')

  const fields = [
    { name: 'Category', kind: 'badge', value: 'Mixed Case', tone: 'red' },
    { name: 'Shelf', kind: 'code', value: 'shelf/section/4', short_value: 'Section 4' },
    { name: 'Availability', kind: 'status', value: 'In stock', tone: 'green' },
    { name: 'Details', value: 'An extra field' },
  ]
  const { item_id: id } = await tool('create_item', {
    board_id: boardId,
    kind: 'record',
    content: {
      title: 'Field guide',
      url: 'https://example.org/guide',
      properties: { display: 'compact', source_label: 'Guide', source_icon: 'file' },
      fields,
      composition: ['Category', 'Shelf', 'Availability'],
    },
  })
  const table = await tool('create_item', {
    board_id: boardId,
    kind: 'collection',
    content: { title: 'Catalogue' },
    collection_item_ids: [id],
  })

  await page.reload()

  const face = page.locator('.card-face[data-display=compact]')

  await expect(face.locator('[data-type=badge]')).toHaveText('Mixed Case')
  await expect(face.locator('[data-type=badge]')).toHaveAttribute('data-tone', 'red')
  await expect(face.locator('[data-type=code]')).toHaveText('Section 4')
  await expect(face).not.toContainText('An extra field')
  await face.locator('.block-title').click()

  const dialog = page.getByRole('dialog')

  await expect(dialog).toContainText('shelf/section/4')
  await dialog.getByRole('button', { name: 'Details' }).click()
  await button(page, 'Shelf').click()
  await page.getByLabel('Short value on canvas').fill('Row four')
  await dialog.getByRole('group', { name: 'Source icon' }).getByRole('button', { name: 'Pen' }).click()
  await button(page, 'Save details').click()
  await expect(page.getByText('Details saved')).toBeVisible()

  const saved = (await tool('get_item', { id })).item.content

  expect(saved.properties.source_icon).toBe('pen')
  expect(saved.fields[1]).toEqual({ ...fields[1], short_value: 'Row four' })
  await page.goto('/b/' + boardId + '?item=' + table.item_id)
  await expect(page.locator('th')).toHaveText(['Card', 'Category', 'Shelf', 'Availability', ''])
  await expect(page.locator('tbody')).toContainText('shelf/section/4')
  await expect(page.locator('tbody')).not.toContainText('Row four')
  await page.getByLabel('Status', { exact: true }).selectOption('In stock')
  await expect(page.locator('tbody tr')).toHaveCount(1)
})

test('validate card layout and styling by kind', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { rejected, boardId } = await connect(page)

  for (const content of [
    { properties: { display: 'unknown' } },
    { properties: { display: 'cover' } },
    { properties: { source_icon: 'unknown' } },
    { fields: [{ name: 'Edition', value: 'Second', tone: 'unknown' }] },
  ]) {
    await rejected('create_item', {
      board_id: boardId,
      kind: 'record',
      content: { title: 'Book', ...content },
    })
  }
})

test('button targets are checked, indexed and removed from public links', async ({ page }) => {
  await login(page)
  await newSpace(page)

  const { tool, rejected, boardId } = await connect(page)
  const target = await tool('create_item', {
    kind: 'note',
    board_id: boardId,
    content: { title: 'Target', notes: [{ kind: 'action', text: 'Internal' }] },
  })
  const link = { display: 'destination', item_id: target.item_id }
  const create = {
    board_id: boardId,
    kind: 'bookmark',
    content: { title: 'Shortcut', properties: link },
  }

  for (const properties of [
    { ...link, board_id: boardId },
    { ...link, item_id: randomUUID() },
    { display: 'destination', board_id: target.item_id },
  ]) {
    await rejected('create_item', { ...create, content: { properties } })
  }

  const { item_id: id } = await tool('create_item', create)

  expect((await tool('get_item', { id })).item.references).toEqual([target.item_id])
  const { url } = await rpc(
    page,
    'BoardService/CreateShare',
    { id: boardId },
  )
  const shared = await rpc(
    page,
    'BoardService/ReadShare',
    { token: new URL(url).pathname.split('/').pop() },
  )
  const shortcut = shared.board.items.find((entry: { id: string }) => entry.id === id)
  const entry = shared.board.items.find((entry: { id: string }) => entry.id === target.item_id)

  expect(shortcut.content.properties.item_id).toBeUndefined()
  expect(entry.openActions).toBeFalsy()
  expect(entry.content.notes).toBeUndefined()
})

test('direct upload URLs avoid base64 in MCP calls and enforce single-use, revocation, and SSRF checks', async ({
  page,
}) => {
  await login(page)
  await newSpace(page)

  const { call, tool, rejected, boardId } = await connect(page)
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0sQAAAAASUVORK5CYII=',
    'base64',
  )

  await rejected('create_asset_upload', { name: 'empty.png', size_bytes: 0 })
  await rejected('create_asset_upload', {
    name: 'huge.png',
    size_bytes: 16 * 1024 * 1024 + 1,
  })
  await rejected('upload_asset', { name: 'missing.png' })
  await rejected('upload_asset', {
    name: 'both.png',
    url: 'https://example.com/a.png',
    base64: png.toString('base64'),
  })

  for (const unsafeUrl of [
    'http://127.0.0.1/a.png',
    'https://127.0.0.1/a.png',
    'https://169.254.169.254/latest/meta-data/',
    'file:///etc/passwd',
  ]) {
    await rejected('upload_asset', { name: 'unsafe.png', url: unsafeUrl })
  }

  const ticket = await tool('create_asset_upload', {
    name: 'pixel.png',
    size_bytes: png.length,
  })

  expect(ticket.method).toBe('PUT')
  expect(ticket.max_bytes).toBe(16 * 1024 * 1024)
  expect(ticket.upload_url).toContain('/mcp/uploads/')
  expect(ticket.uri).toBe('mind://asset/' + ticket.asset_id)

  // Empty body fails without consuming the ticket.
  const emptyPut = await fetch(ticket.upload_url, {
    method: 'PUT',
    body: Buffer.alloc(0),
  })
  expect(emptyPut.status).toBe(400)
  expect(emptyPut.headers.get('cache-control')).toBe('no-store')

  // Cross-origin PUT is blocked.
  const crossOrigin = await fetch(ticket.upload_url, {
    method: 'PUT',
    headers: { origin: 'https://evil.example' },
    body: png,
  })
  expect(crossOrigin.status).toBe(403)

  // Upload raw PNG bytes directly to the single-use URL.
  const uploaded = await fetch(ticket.upload_url, {
    method: 'PUT',
    headers: { 'content-type': 'image/png' },
    body: png,
  })
  expect(uploaded.status).toBe(200)
  expect(uploaded.headers.get('cache-control')).toBe('no-store')
  expect(await uploaded.json()).toEqual({
    asset_id: ticket.asset_id,
    media_type: 'image/png',
    name: 'pixel.png',
    size: png.length,
    uri: ticket.uri,
  })

  // Replaying the same upload URL fails.
  const replay = await fetch(ticket.upload_url, {
    method: 'PUT',
    body: png,
  })
  expect(replay.status).toBe(401)

  const read = await call('resources/read', { uri: ticket.uri })
  expect(read.contents[0].mimeType).toBe('image/png')
  expect(read.contents[0].blob).toBe(png.toString('base64'))

  const created = await tool('create_item', {
    board_id: boardId,
    kind: 'image',
    asset_id: ticket.asset_id,
    content: { title: 'Direct pixel' },
  })
  expect(created.item_id).toBeTruthy()

  await page.reload()
  await expect(page.locator('.kind-image img')).toHaveCount(1)
})
