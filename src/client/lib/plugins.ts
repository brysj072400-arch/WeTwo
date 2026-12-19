import { shallowRef, type Component } from 'vue'
import { createRouter, createWebHistory, loadRouteLocation, type LocationQuery } from 'vue-router'
import Home from '../Home.vue'
import EmptyPage from '../components/EmptyPage.vue'
import { pluginModules } from '../generated/plugins.js'
import { profile } from './session.js'

export interface PluginPage {
  path: string
  label: string
  icon: Component
  component: Component | (() => Promise<Component>)
  order: number
  secondary?: boolean
  prepare?: (query: LocationQuery) => void
}
export interface HomeCard { placement?: 'home' | 'together'; area: 'hero' | 'feature' | 'quick' | 'details' | 'footer'; order: number; component: Component }
export interface ClientPlugin { pages?: PluginPage[]; home?: HomeCard[] }
export const pages = shallowRef<PluginPage[]>([])
export const homeCards = shallowRef<(HomeCard & {key:string})[]>([])
export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: (to, from, previous) => {
    if (to.path === from.path && (to.hash === '#share-sheet' || from.hash === '#share-sheet')) return false
    return previous ?? { top: 0 }
  },
  routes: [
    { name: 'home', path: '/', component: Home },
    { name: 'missing', path: '/:pathMatch(.*)*', component: EmptyPage },
  ],
})
let removeRoutes: (() => void)[] = []
let loadVersion = 0

router.beforeEach(to => {
  if (profile.value) pages.value.find(page => page.path === to.path)?.prepare?.(to.query)
})

export function warmPage(path: string): void {
  if (!profile.value || !navigator.onLine || path === router.currentRoute.value.path) return
  const page = pages.value.find(entry => entry.path === path)
  if (!page) return
  const destination = router.resolve(path)
  page.prepare?.(destination.query)
  void loadRouteLocation(destination).catch(() => {})
}

export async function loadPlugins(ids: string[]): Promise<void> {
  const version = ++loadVersion
  const known = pluginModules as Record<string, () => Promise<{ default: ClientPlugin }>>
  const activeIds=ids.filter(id=>Object.hasOwn(known,id))
  const modules = await Promise.all(activeIds.map(id => known[id]()))
  if (version !== loadVersion) return
  removePlugins()
  const navigation = modules.flatMap(item => item.default.pages ?? []).sort((a, b) => a.order - b.order)
  homeCards.value = modules.flatMap((item,i) => (item.default.home ?? []).map((card,j)=>({...card,key:activeIds[i]+'-'+j}))).sort((a, b) => a.order - b.order)
  pages.value = navigation
  removeRoutes = navigation.map(page => router.addRoute({ path: page.path, component: page.component }))
  if (router.currentRoute.value.path !== '/') await router.replace(router.currentRoute.value.fullPath)
}

export function clearPlugins(): void {
  loadVersion++
  removePlugins()
}

function removePlugins(): void {
  for (const remove of removeRoutes) remove()
  removeRoutes = []
  pages.value = []
  homeCards.value = []
}

