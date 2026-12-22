import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { button, login, newSpace, rpc } from './helpers'

test('authorize an agent and complete a selected-card request on a live board', async ({
  page,
  baseURL,
}) => {
  const origin = baseURL!
  const resource = origin + '/mcp'
  const redirect = 'http://127.0.0.1:39128/return'
  const discovery = await (
    await fetch(origin + '/.well-known/oauth-authorization-server')
  ).json()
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
    scope: 'knowledge:read knowledge:write requests:manage assets:write',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  })

  await login(page)
  await newSpace(page)

  const boardId = new URL(page.url()).pathname.split('/').pop()!
  const { board } = await rpc(page, 'BoardService/GetBoard', { id: boardId })
  const consent = await page.context().newPage()
  await consent.route(redirect + '*', (route) => route.fulfill({ body: 'OK' }))
  await consent.goto(discovery.authorization_endpoint + '?' + query)
  await consent.getByRole('combobox').selectOption({ value: board.workspaceId })
  await consent.getByLabel('Create and edit content').check()
  await consent.getByLabel('Claim and resolve requests').check()
  await button(consent, 'Allow access').click()
  await consent.waitForURL(redirect + '*')

  const approved = new URL(consent.url()).searchParams
  expect(approved.get('state')).toBe(query.get('state'))
  await consent.close()

  async function exchange(input: Record<string, string>, expected = 200) {
    const response = await fetch(discovery.token_endpoint, {
      method: 'POST',
      body: new URLSearchParams({ client_id, resource, ...input }),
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

  expect(issued.scope).toBe('knowledge:read knowledge:write requests:manage')
  await exchange(useCode, 400)

  async function call(
    method: string,
    params: Record<string, unknown>,
    token = issued.access_token,
    status = 200,
  ) {
    const res = await fetch(resource, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: 'Bearer ' + token,
      },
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
    expect(response.result.isError).not.toBe(true)

    return response.result
  }

  async function tool(name: string, args: Record<string, unknown> = {}) {
    const result = await call('tools/call', { name, arguments: args })

    return result.structuredContent
  }

  const initialize = await call('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'MIND test', version: '1' },
  })
  expect(initialize.serverInfo.name).toBe('mind')

  const list = await call('tools/list', {})
  expect(list.tools.map((entry: { name: string }) => entry.name)).not.toContain(
    'upload_asset',
  )
  expect((await tool('get_workspace')).workspace.home).toBe(boardId)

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

  const filter = {
    name: 'agent.requested',
    arguments: { board_id: boardId },
    cursor: null,
  }
  const { cursor } = await call('events/poll', filter)

  await page.locator('.kind-note').click()
  await button(page, 'Ask about selection').click()
  await button(page, 'Attach selection preview').click()
  await expect(page.getByAltText('Selection preview')).toBeVisible()
  await page.getByLabel('Instruction').fill('Compare the sources')
  await button(page, 'Queue request').click()
  await expect(page.getByText('Pending')).toBeVisible()

  const { events } = await call('events/poll', { ...filter, cursor })
  const id = events[0].data.request_id
  const claimed = await tool('claim_request', { id })

  expect(claimed.request.selection.placements).toEqual([note.placement_id])
  const uri = 'mind://asset/' + claimed.request.selection.screenshot_id
  const image = await call('resources/read', { uri })

  expect(image.contents[0].mimeType).toBe('image/png')
  await tool('resolve_request', { id, result: 'Comparison complete' })
  await expect(page.getByText('Comparison complete')).toBeVisible()

  const refresh = {
    grant_type: 'refresh_token',
    refresh_token: issued.refresh_token,
  }
  const rotated = await exchange(refresh)

  await call('tools/list', {}, issued.access_token, 401)
  await call('tools/list', {}, rotated.access_token)
  await exchange(refresh, 400)
  await call('tools/list', {}, rotated.access_token, 401)

  const { requests } = await rpc(page, 'AgentService/ListWork', { boardId })

  expect(requests[0].result).toBe('Comparison complete')
})
