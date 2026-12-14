// No persistence. Only a signed-in process can compare the opaque marker.
// Custom tokens, ID tokens and the exchange response never enter the app cache.
export type DirectHint = { apiKey: string; customToken: string; stamp: string; until: number }
const endpoint = 'https://firestore.googleapis.com/v1/projects/ungcheon-school-helper/databases/(default)/documents/schools/ungcheon/syncSignals/current'
const exchange = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key='

export function createDirectCheck() {
  let current: { owner: string; key: string; stamp: string; until: number; id: Promise<string> } | undefined
  async function request(url: string, options: RequestInit, external?: AbortSignal) {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    if (external?.aborted) cancel()
    external?.addEventListener('abort', cancel, {once:true})
    const timer = setTimeout(cancel, 3500)
    try {
      const response = await fetch(url, {...options, cache:'no-store', credentials:'omit', redirect:'error',
        referrerPolicy:'no-referrer', signal:controller.signal})
      if (!response.ok) return null
      return await response.json()
    } catch { return null }
    finally { clearTimeout(timer); external?.removeEventListener('abort',cancel) }
  }
  return {
    clear() { current = undefined },
    remember(owner: string, key: string, hint?: DirectHint) {
      current = undefined
      if (!owner || !key || !hint || !/^[a-f0-9]{64}$/.test(hint.stamp) || !Number.isSafeInteger(hint.until) ||
          hint.until*1000 <= Date.now() || hint.until*1000 > Date.now()+1860000 || !hint.customToken || !hint.apiKey) return
      const id = request(exchange+encodeURIComponent(hint.apiKey), {method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({token:hint.customToken,returnSecureToken:true})})
        .then(result => typeof result?.idToken === 'string' ? result.idToken : '')
      current = {owner, key, stamp:hint.stamp, until:hint.until, id}
    },
    async unchanged(owner: string, key: string, signal?: AbortSignal) {
      const check = current
      if (!check || owner !== check.owner || key !== check.key || signal?.aborted || Date.now() >= check.until*1000) return false
      const id = await check.id
      if (!id || signal?.aborted || current !== check) return false
      const result = await request(endpoint, {headers:{Authorization:'Bearer '+id}}, signal)
      const fields = result?.fields
      return current === check && !signal?.aborted && Date.now() < check.until*1000 &&
        !!fields && Object.keys(fields).length === 1 && fields.stamp?.stringValue === check.stamp
    }
  }
}
