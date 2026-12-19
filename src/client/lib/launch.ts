// Remove the one-time native bootstrap flag before Vue Router captures history.
// A normal refresh then opens the verified web release, preserving the route.
const address = new URL(window.location.href)
if (address.searchParams.has('__hut_open') || address.searchParams.has('__hut_start')) {
  if (address.searchParams.has('__hut_start') && address.pathname.startsWith('/api/app-shell/')) {
    address.pathname = address.pathname.slice('/api/app-shell'.length)
  }
  address.searchParams.delete('__hut_start')
  address.searchParams.delete('__hut_open')
  history.replaceState(history.state, '', address.pathname + address.search + address.hash)
}
