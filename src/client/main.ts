import './lib/launch.js'
import { createApp } from 'vue'
import App from './App.vue'
import { router } from './lib/plugins.js'
import { inAndroidApp } from './lib/android.js'
import './style.css'
import './night.css'
import './glass.css'
import './seasons/controls.css'
import './seasons/styles.js'

document.documentElement.toggleAttribute('data-native-insets', inAndroidApp)
createApp(App).use(router).mount('#app')
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {}) })
}
