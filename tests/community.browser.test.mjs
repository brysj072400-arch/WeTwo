import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium, devices, expect } from '@playwright/test'
import { createApp } from '../dist/server/src/server/app.js'
import { workspace, seed, ephemeralConfig } from './support.mjs'

async function pair(t, extra) {
  const {dir,close} = await workspace(t)
  const config = await ephemeralConfig()
  if (extra) {
    assert.ok(config.plugins[extra], '请在独立副本中先生成 moon-note 并重新构建')
    config.plugins[extra].enabled = true
  }
  const people = await seed(dir)
  const {app} = await createApp({config, dataDir:dir})
  close(() => app.close())
  const baseURL = await app.listen({host:'127.0.0.1', port:0})
  const browser = await chromium.launch(process.env.XIAOWU_PLAYWRIGHT_CHROMIUM ? {} : {channel:'chrome'})
  close(() => browser.close())
  return Promise.all(people.map(async (account,index) => {
    const context = await browser.newContext({
      ...devices['Pixel 7'], baseURL, viewport:{width:index ? 390 : 320, height:740},
      reducedMotion:index ? 'no-preference':'reduce',
    })
    close(() => context.close())
    const login = await context.request.post('/api/auth/login',{data:account,headers:{Origin:baseURL}})
    assert.equal(login.ok(),true)
    const page = await context.newPage()
    await page.goto('/together')
    await expect(page.locator('.together-hub')).toBeVisible()
    return page
  }))
}

test('相隔两个会话，邀请留在本机，点亮和收回在双方同步',{timeout:30000},async t=>{
  const [a,b]=await pair(t)
  const sky=page=>page.getByRole('region',{name:'双人极光'})
  const flip=page=>sky(page).getByRole('button',{name:/点亮我的星星|收回我的星星/}).click()
  for(const p of [a,b]) await expect(sky(p).getByRole('button',{name:'点亮我的星星'})).toBeEnabled()
  const initial=await sky(b).locator('h2').textContent()
  await sky(a).getByRole('button',{name:'换一句邀请'}).click()
  await expect(sky(a).locator('h2')).not.toHaveText(initial)
  await expect(sky(b).locator('h2')).toHaveText(initial)
  await flip(a)
  await expect(sky(b)).toHaveAttribute('data-phase','one')
  await flip(b)
  for (const p of [a,b]) {
    await expect(sky(p)).toHaveAttribute('data-phase','both')
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  await flip(a)
  await expect(sky(b)).toHaveAttribute('data-phase','one')
  await b.reload()
  await expect(sky(b).getByRole('button',{name:'收回我的星星'})).toBeEnabled()
  await flip(b)
  await expect(sky(a)).toHaveAttribute('data-phase','empty')
})

if(process.env.WETWO_TEMPLATE_TEST) test('新插件自动发现、同写保护、重访、清空、两端共享停用',{timeout:35000},async t=>{
  const [a,b]=await pair(t,'moon-note')
  const card=p=>p.getByRole('region',{name:'月光便签'})
  const button=(p,name)=>card(p).getByRole('button',{name,exact:true})
  const fill=async (p,value)=>{
    await button(p,'写便签').click()
    await card(p).getByRole('textbox').fill(value)
  }
  await fill(a,'等风来')
  await fill(b,'一起看海')
  await button(a,'保存便签').click()
  await expect(card(b).getByText('等风来',{exact:true})).toBeVisible()
  await expect(card(b).getByRole('textbox')).toHaveValue('一起看海')
  await expect(button(b,'保存便签')).toBeDisabled()
  await button(b,'已看过，保留草稿').click()
  await card(b).getByRole('textbox').fill('等风来，一起看海')
  await button(b,'保存便签').click()
  await expect(card(a).getByText('等风来，一起看海')).toBeVisible()
  await a.reload()
  await expect(card(a).getByText('等风来，一起看海')).toBeVisible()
  await fill(b,'')
  await button(b,'清空便签').click()
  await expect(card(a).getByText('你们想在这里留下一句什么话？')).toBeVisible()
  await b.goto('/settings')
  const toggle=b.locator('.module-row').filter({hasText:'月光便签'}).getByRole('switch')
  await expect(toggle).toBeChecked()
  await toggle.uncheck()
  await expect(card(a)).toHaveCount(0)
  await toggle.check()
  await expect(button(a,'写便签')).toBeEnabled()
})
