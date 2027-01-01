import type { Page } from '@playwright/test'

// A stand-in for YouTube's player page. It answers the postMessage API like the real one, and nothing goes to the internet.
const FAKE = `<!doctype html><title>fake player</title><script>
window.cmds = []
addEventListener('message', e => {
  let m; try { m = JSON.parse(e.data) } catch { return }
  if (m.event === 'listening') parent.postMessage(JSON.stringify({ event: 'onStateChange', info: 1 }), '*')
  if (m.event === 'command') { cmds.push(m.func); if (m.func !== 'stopVideo') parent.postMessage(JSON.stringify({ event: 'onStateChange', info: m.func === 'pauseVideo' ? 2 : 1 }), '*') }
})
window.finish = () => parent.postMessage(JSON.stringify({ event: 'onStateChange', info: 0 }), '*')
</script>`
export async function fakeYoutube(page: Page) {
  const asked: { url: string; referer?: string }[] = [], outside: string[] = []
  await page.route('https://www.youtube-nocookie.com/**', r => { asked.push({ url: r.request().url(), referer: r.request().headers().referer }); return r.fulfill({ contentType: 'text/html', body: FAKE }) })
  page.on('request', r => { if (!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url()) && !r.url().startsWith('https://www.youtube-nocookie.com/')) outside.push(r.url()) })
  const cmds = () => page.frames().find(f => f.url().startsWith('https://www.youtube-nocookie.com/'))!.evaluate(() => (window as any).cmds as string[])
  return { asked, outside, cmds }
}
