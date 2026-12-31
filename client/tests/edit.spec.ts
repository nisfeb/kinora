import { expect, owner, test } from './fixture'

const H = { 'X-Kinora': '1' }
const open = async (page: any, id = 'marigold') => {
  await page.goto('/#/i/' + encodeURIComponent('~fed:' + id))
  await page.getByRole('button', { name: 'Edit details' }).click()
  const dlg = page.getByRole('dialog', { name: /^Edit / })
  await expect(dlg.getByLabel('Title', { exact: true })).toBeVisible()
  return dlg
}
// Save waits for the answer to who sees more, because a save before it is asked to confirm
const save = async (dlg: any) => {
  await expect(dlg.getByText(/No profile or friend sees more|will see \d+ more|will no longer see|Cannot tell who/).first()).toBeVisible()
  const opens = await dlg.getByText(/will see \d+ more/).count() // the form has said by now if it asks
  await dlg.getByRole('button', { name: 'Save' }).click()
  // a change that lets someone see more is asked about once more, and these tests have no quarrel with it
  const sure = dlg.page().getByRole('alertdialog', { name: 'This lets people see more' })
  if (opens) await sure.getByRole('button', { name: 'Save and let them see it' }).click()
}
const spy = (page: any) => {
  const sent: any[] = []
  page.on('request', (r: any) => { if (r.method() !== 'GET' && r.url().includes('/api/admin/') && !r.url().endsWith('/api/admin/would')) sent.push([r.method(), new URL(r.url()).pathname.replace('/api/admin', ''), r.postDataJSON()]) })
  return sent
}

test.beforeEach(async ({ page }) => { await owner(page) })

test.describe('editing that sticks', () => {
  test('a field is marked yours or found, and one field goes back to the found value', async ({ page }) => {
    const sent = spy(page)
    let dlg = await open(page)
    const found = await dlg.getByLabel('Title', { exact: true }).inputValue()
    await expect(dlg.getByRole('button', { name: /Use the found/ })).toHaveCount(0)
    // "Found" is said only for a value that was found, and the hint is not run into it
    await expect(dlg.locator('#ef-title-help')).toHaveText(/^Found\.\s*$/)
    await expect(dlg.locator('#ef-summary-help')).toHaveText(/^Found\./)
    const year = dlg.locator('#ef-year-help')
    await expect(year).toHaveText('Found. Between 1800 and 2200. Empty shows no year.')
    await expect(year.locator('.hint')).toHaveText('Between 1800 and 2200. Empty shows no year.')
    await expect(dlg.locator('#ef-collections-help')).toHaveText(/^Nothing found\. Separated by commas\.$/)
    await dlg.getByLabel('Title', { exact: true }).fill('Marigold Lane')
    await dlg.getByLabel('Studio', { exact: true }).fill('My Studio')
    await save(dlg)
    await expect(dlg).toHaveCount(0)
    dlg = await open(page)
    await expect(dlg.getByLabel('Title', { exact: true })).toHaveValue('Marigold Lane')
    await expect(dlg.getByRole('button', { name: /Use the found/ })).toHaveCount(2)
    await dlg.getByRole('button', { name: 'Use the found title' }).click()
    await expect(dlg.getByLabel('Title', { exact: true })).toHaveValue(found)
    await save(dlg)
    await expect(dlg).toHaveCount(0)
    expect(sent.map(x => x[2])).toEqual([{ title: 'Marigold Lane', studio: 'My Studio' }, { title: null }])
    dlg = await open(page)
    await expect(dlg.getByLabel('Title', { exact: true })).toHaveValue(found)
    await expect(dlg.getByLabel('Studio', { exact: true })).toHaveValue('My Studio')
  })

  test('an edit made right after another one keeps both', async ({ page }) => {
    const sent = spy(page)
    let dlg = await open(page)
    await dlg.getByLabel('Studio', { exact: true }).fill('First Studio')
    await save(dlg)
    await expect(dlg).toHaveCount(0)
    // the page behind has the new value, and the next form is opened at once, without leaving the page
    await expect(page.locator('main')).toContainText('First Studio')
    dlg = await open(page)
    await expect(dlg.getByLabel('Studio', { exact: true })).toHaveValue('First Studio')
    await dlg.getByLabel('Tagline', { exact: true }).fill('Second line')
    await save(dlg)
    await expect(dlg).toHaveCount(0)
    expect(sent.map(x => x[2])).toEqual([{ studio: 'First Studio' }, { tagline: 'Second line' }])
    dlg = await open(page)
    await expect(dlg.getByLabel('Studio', { exact: true })).toHaveValue('First Studio')
    await expect(dlg.getByLabel('Tagline', { exact: true })).toHaveValue('Second line')
    const it = await (await page.request.get('/api/items/~fed:marigold')).json()
    expect([it.studio, it.tagline]).toEqual(['First Studio', 'Second line'])
  })

  test('a rating is cleared only after a warning, and cancelling sends nothing', async ({ page }) => {
    const sent = spy(page)
    const dlg = await open(page)
    await dlg.getByLabel('Age rating', { exact: true }).fill('')
    await expect(dlg.getByText('A profile that allows unrated titles may then see this title')).toBeVisible()
    await save(dlg)
    const ask = page.getByRole('alertdialog')
    await expect(ask).toContainText('may become visible to a profile that allows unrated titles')
    await ask.getByRole('button', { name: 'Cancel' }).click()
    expect(sent).toEqual([])
    await save(dlg)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Clear the rating' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent).toEqual([['PUT', expect.stringContaining('/items/'), { clear: { rating: true } }]])
    // going back to the found rating is not a clearing
    const d2 = await open(page)
    await expect(d2.getByLabel('Age rating', { exact: true })).toHaveValue('')
    await d2.getByRole('button', { name: 'Use the found age rating' }).click()
    await expect(d2.getByLabel('Age rating', { exact: true })).not.toHaveValue('')
    await save(d2)
    await expect(d2).toHaveCount(0)
    expect(sent.at(-1)![2]).toEqual({ rating: null, clear: { rating: false } })
  })

  test('tags are added and removed apart from the other fields, and the form says who stops seeing the title', async ({ page }) => {
    const r = await page.request.post('/api/admin/profiles', { headers: H, data: { name: 'Zed', limits: { libs: null, block: ['Heist'] } } })
    expect(r.ok()).toBeTruthy()
    const sent = spy(page)
    let dlg = await open(page)
    await dlg.getByLabel('Add a tag', { exact: true }).fill('Heist, Cozy')
    await dlg.getByRole('button', { name: 'Add tag' }).click()
    await expect(dlg.getByText(/Zed( \(in the groups? [^)]*\))? will no longer see 1 title/)).toBeVisible()
    await save(dlg)
    await expect(dlg).toHaveCount(0)
    expect(sent).toEqual([['POST', '/tags', { refs: ['~fed:marigold'], add: ['Heist', 'Cozy'], del: [] }]])
    dlg = await open(page)
    await expect(dlg.getByRole('list', { name: 'Tags of this title' })).toContainText('Heist')
    await expect(dlg.getByText(/Zed( \(in the groups? [^)]*\))? will no longer see/)).toHaveCount(0)
    await dlg.getByRole('button', { name: 'Remove tag Heist' }).click()
    await expect(dlg.getByText(/Zed( \(in the groups? [^)]*\))? will see 1 more title/)).toBeVisible()
    await dlg.getByRole('button', { name: 'Save' }).click()
    // it names who sees more, and saves only after the owner agrees
    const sure = page.getByRole('alertdialog', { name: 'This lets people see more' })
    await expect(sure).toContainText(/Zed( \(in the groups? [^)]*\))? will see 1 more title/)
    await sure.getByRole('button', { name: 'Save and let them see it' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent.at(-1)).toEqual(['POST', '/tags', { refs: ['~fed:marigold'], add: [], del: ['Heist'] }])
    // the labels of the title are its tags and the labels of its files together
    const c = await (await page.request.get('/api/items/~fed:marigold')).json()
    expect(c.labels).toContain('Cozy')
    expect(c.labels).not.toContain('Heist')
  })

  test('tags of many titles are added to what they have, and a failure says what was not changed', async ({ page }) => {
    const post = (data: unknown) => page.request.post('/api/admin/tags', { headers: H, data })
    const refs = ['~fed:marigold', '~fed:harbors1e1']
    expect((await (await post({ refs, add: ['Heist'] })).json()).changed).toEqual(refs)
    const labels = async () => (await (await page.request.get('/api/items/~fed:marigold')).json()).labels
    // the label of the file is kept, and tags are added to it
    expect(await labels()).toEqual(expect.arrayContaining(['from-file', 'Heist']))
    await post({ refs, add: [], del: ['Heist'] })
    expect(await labels()).toContain('from-file')
    expect(await labels()).not.toContain('Heist')
    const bad = await post({ refs: [...refs, '~pel:reef'], add: ['x'] })
    expect(bad.status()).toBe(404)
    const jam = await (await post({ refs, add: ['Jammed'] })).json()
    expect(jam).toMatchObject({ changed: [], unchanged: refs, error: expect.stringContaining('did not accept') })
  })

  test('a changed question is never answered by the old answer, and the ship is asked what is saved', async ({ page }) => {
    const asked: any[] = []
    page.on('request', (r: any) => { if (r.url().endsWith('/api/admin/would')) asked.push(r.postDataJSON()) })
    const dlg = await open(page)
    const studio = dlg.getByLabel('Studio', { exact: true })
    await studio.fill('One')
    await expect(dlg.getByText('No profile or friend sees more')).toBeVisible()
    expect(asked).toEqual([{ iid: 'marigold', edit: { studio: 'One' } }])
    // in the render after the change, before any effect has run, it is loading and not the old answer
    const text = await studio.evaluate(async (el: HTMLInputElement) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'Two')
      el.dispatchEvent(new Event('input', { bubbles: true }))
      for (let i = 0; i < 5; i++) await Promise.resolve()
      return el.closest('[role=dialog]')!.textContent
    })
    expect(text).toContain('Checking who this changes')
    expect(text).not.toContain('No profile or friend sees more')
    await expect(dlg.getByText('No profile or friend sees more')).toBeVisible()
    await dlg.getByLabel('Add a tag', { exact: true }).fill('Cozy')
    await dlg.getByRole('button', { name: 'Add tag' }).click()
    await expect(dlg.getByText('No profile or friend sees more')).toBeVisible()
    expect(asked.at(-1)).toEqual({ iid: 'marigold', edit: { studio: 'Two' }, tags: { refs: ['~fed:marigold'], add: ['Cozy'], del: [] } })
  })

  test('the panel names the groups of a person or a friend, and only names without them', async ({ page }, info) => {
    // the phone and the desktop share one mock, so each has its own person and friend
    const [who, fr] = info.project.name === 'phone' ? ['Pia', '~dun'] : ['Dax', '~wes']
    const put = (m: 'post' | 'put', url: string, data: unknown) => page.request[m](url, { headers: H, data })
    const zed = await (await put('post', '/api/admin/profiles', { name: who, limits: { libs: null, block: ['Heist'] } })).json()
    await put('put', `/api/admin/shares/${fr}`, { limits: { libs: null, items: [], block: ['Heist'], folders: [] }, comet: false })
    await put('post', '/api/admin/tags', { refs: ['~fed:marigold'], add: ['Heist'] })
    const group = (name: string, pids: string[], ships: string[]) => put('post', '/api/admin/groups', { name, pids, ships, libs: [], folders: [], age: null, unrated: false, block: [] })
    // what the panel says when the tag Heist is taken off
    const says = async () => {
      const dlg = await open(page)
      await dlg.getByRole('button', { name: 'Remove tag Heist' }).click()
      const panel = dlg.getByRole('status')
      await expect(panel).toContainText('will see 1 more title')
      const t = await panel.innerText()
      await dlg.getByRole('button', { name: 'Cancel' }).click()
      await expect(dlg).toHaveCount(0)
      return t
    }
    let t = await says()
    expect(t).toContain(`${who} will see 1 more title`)
    expect(t).toContain(`The friend ${fr} will see 1 more title`)
    expect(t).not.toContain('(in the group')
    expect((await group('Family', [zed.id], [])).ok()).toBeTruthy()
    t = await says()
    expect(t).toContain(`${who} (in the group Family) will see`)
    expect(t).toContain(`The friend ${fr} will see`)
    expect((await group('Kin', [zed.id], [fr])).ok()).toBeTruthy()
    t = await says()
    expect(t).toContain(`${who} (in the groups Family, Kin) will see`)
    expect(t).toContain(`The friend ${fr} (in the group Kin) will see`)
    // when the groups cannot be read, the names are plain
    await page.route('**/api/admin/groups', r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x","message":"x"}' }))
    t = await says()
    expect(t).toContain(`${who} will see`)
    expect(t).not.toContain('(in the group')
  })

  // Save is pressed while the answer is on its way. The confirm that opens keeps its question.
  const late = async (page: any, answer: unknown) => {
    let release!: () => void
    const held = new Promise<void>(r => { release = r })
    await page.route('**/api/admin/would', async (r: any) => { await held; await r.fulfill({ json: answer }) })
    return release
  }
  const none = { covers: 'all', profiles: {}, ships: {} }
  const more = { covers: 'all', profiles: { kid: { gain: { count: 1, titles: [{ ref: '~fed:marigold', title: 'Marigold' }] }, lose: { count: 0, titles: [] } } }, ships: {} }

  test('a confirm opened before the answer stays until it is answered, also when the answer says nothing changes', async ({ page }) => {
    const release = await late(page, none)
    const sent = spy(page)
    const dlg = await open(page)
    await dlg.getByLabel('Studio', { exact: true }).fill('Late')
    await dlg.getByRole('button', { name: 'Save' }).click()
    const ask = page.getByRole('alertdialog', { name: 'Cannot tell who this changes' })
    await expect(ask).toBeVisible()
    release()
    await expect(dlg.getByText('No profile or friend sees more')).toBeVisible()
    await expect(ask).toBeVisible()
    expect(sent).toEqual([])
    await ask.getByRole('button', { name: 'Save anyway' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent.map(x => x[2])).toEqual([{ studio: 'Late' }])
  })

  test('a confirm opened before the answer never saves what the answer then says opens titles, without asking again', async ({ page }) => {
    const release = await late(page, more)
    const sent = spy(page)
    const dlg = await open(page)
    await dlg.getByLabel('Studio', { exact: true }).fill('Later')
    await dlg.getByRole('button', { name: 'Save' }).click()
    const ask = page.getByRole('alertdialog', { name: 'Cannot tell who this changes' })
    await expect(ask.getByRole('button', { name: 'Save anyway' })).toBeVisible()
    release()
    await expect(dlg.getByRole('status').getByText(/will see 1 more title/)).toBeVisible()
    // the button is not changed under the finger
    await expect(ask.getByRole('button', { name: 'Save anyway' })).toBeVisible()
    await ask.getByRole('button', { name: 'Save anyway' }).click()
    expect(sent).toEqual([])
    const sure = page.getByRole('alertdialog', { name: 'This lets people see more' })
    await expect(sure).toContainText('will see 1 more title')
    await sure.getByRole('button', { name: 'Save and let them see it' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent.map(x => x[2])).toEqual([{ studio: 'Later' }])
  })

  test('when the ship cannot say who a change reaches, the form says so and Save asks first', async ({ page }) => {
    await page.route('**/api/admin/would', r => r.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'cannot-tell', message: 'The ship could not say who this changes.' }) }))
    const sent = spy(page)
    const dlg = await open(page)
    await dlg.getByLabel('Studio', { exact: true }).fill('Elsewhere')
    await expect(dlg.getByText('Cannot tell who this changes.')).toBeVisible()
    await expect(dlg.getByText('No profile or friend sees more')).toHaveCount(0)
    await dlg.getByRole('button', { name: 'Save' }).click()
    const ask = page.getByRole('alertdialog', { name: 'Cannot tell who this changes' })
    await ask.getByRole('button', { name: 'Cancel' }).click()
    expect(sent).toEqual([])
    await dlg.getByRole('button', { name: 'Save' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Save anyway' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent.map(x => x[2])).toEqual([{ studio: 'Elsewhere' }])
  })

  test('when there are too many titles to check, the confirm says so', async ({ page }) => {
    await page.route('**/api/admin/would', r => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'too-big', message: 'Too many titles to check.' }) }))
    const sent = spy(page)
    const dlg = await open(page)
    await dlg.getByLabel('Studio', { exact: true }).fill('Many')
    await expect(dlg.getByText('Cannot tell who this changes.')).toBeVisible()
    await dlg.getByRole('button', { name: 'Save' }).click()
    const ask = page.getByRole('alertdialog', { name: 'Too many titles to check at once' })
    await expect(ask).toContainText('cannot check this many titles')
    await ask.getByRole('button', { name: 'Cancel' }).click()
    expect(sent).toEqual([])
  })

  test('a scanned year out of range does not block a save, and a bad one that you type is named at its field', async ({ page }) => {
    await page.route('**/api/admin/items/marigold', async r => {
      if (r.request().method() !== 'GET') return r.fallback()
      const j = await (await r.fetch()).json()
      j.scanned.year = 1750
      return r.fulfill({ json: j })
    })
    const sent = spy(page)
    const dlg = await open(page)
    await expect(dlg.getByLabel('Year', { exact: true })).toHaveValue('1750')
    await dlg.getByLabel('Studio', { exact: true }).fill('Fine')
    await save(dlg)
    await expect(dlg).toHaveCount(0)
    expect(sent.map(x => x[2])).toEqual([{ studio: 'Fine' }])
    const d2 = await open(page)
    await d2.getByLabel('Year', { exact: true }).fill('3000')
    const year = d2.getByLabel('Year', { exact: true })
    await expect(d2.getByText('Use a year between 1800 and 2200')).toBeVisible()
    await expect(year).toHaveAttribute('aria-describedby', /ef-year-err/)
    await expect(d2.getByRole('button', { name: 'Save' })).toBeEnabled()
    await d2.getByLabel('Studio', { exact: true }).focus()
    await d2.getByRole('button', { name: 'Save' }).click()
    await expect(year).toBeFocused()
    expect(sent.length).toBe(1)
  })

  test('people are rows that are added and removed', async ({ page }) => {
    const sent = spy(page)
    const dlg = await open(page)
    const n = await dlg.getByLabel(/^Name of person \d+$/).count() // the scan found some
    await dlg.getByRole('button', { name: 'Add a person' }).click()
    await dlg.getByLabel('Name of person 1').fill('Ann')
    await dlg.getByLabel('Role of person 1').fill('Mara')
    await dlg.getByLabel('Job of person 1').selectOption('director')
    await dlg.getByRole('button', { name: 'Add a person' }).click()
    await dlg.getByRole('button', { name: `Remove person ${n + 1}` }).click()
    await save(dlg)
    await expect(dlg).toHaveCount(0)
    const people = sent.map(x => x[2])[0].people
    expect([sent.length, people.length, people[0]]).toEqual([1, n, { name: 'Ann', role: 'Mara', job: 'director' }])
  })
})
