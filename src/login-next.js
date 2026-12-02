export function loginDestination(search='',hash='') {
  const value=new URLSearchParams(search).get('next')||'/'
  const destination=value.includes('#')?value:value+hash
  return /^\/(?:customer|ad-copy)?(?:#[^\u0000-\u0020\\]*)?$/.test(destination)?destination:'/'
}
