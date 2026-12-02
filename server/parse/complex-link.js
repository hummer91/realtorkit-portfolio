import LZString from '../../shared/vendor/lz-string.js'

export class ComplexLinkError extends Error {
  constructor(shortLink = false, ambiguous = false) {
    super(ambiguous
      ? '여러 상세 화면이 있는 링크입니다. 등록할 단지나 재개발 구역의 상세 화면만 연 링크를 붙여 넣어 주세요.'
      : shortLink
      ? '단축 링크는 열어 봐야 단지를 알 수 있습니다. 브라우저 주소창의 단지 링크를 붙여 넣어 주세요.'
      : '네이버 부동산 단지 링크가 아닙니다. 단지 화면 주소창의 링크를 붙여 넣어 주세요.')
    this.code = 'invalid_link'
    this.status = 400
  }
}
const validId = value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))

// Read the pasted URL only. Never follow links or contact Naver.
export function parseComplexLink(input) {
  if (typeof input !== 'string' || input.length > 2000) throw new ComplexLinkError()
  const link = input.trim()
  if (validId(link)) return link
  try {
    const url = new URL(link.includes('://') ? link : `https://${link}`)
    if (!['http:', 'https:'].includes(url.protocol)) throw new ComplexLinkError()
    if (url.hostname === 'naver.me') throw new ComplexLinkError(true)
    let number
    if (['fin.land.naver.com', 'new.land.naver.com'].includes(url.hostname)) {
      number = /^\/complexes\/([1-9]\d*)\/?$/.exec(url.pathname)?.[1]
    } else if (url.hostname === 'm.land.naver.com') {
      number = /^\/complex\/(?:info\/)?([1-9]\d*)\/?$/.exec(url.pathname)?.[1]
    }
    if (url.hostname === 'fin.land.naver.com' && url.pathname === '/map') {
      const layers = JSON.parse(LZString.decompressFromEncodedURIComponent(url.searchParams.get('layer')))
      if (Array.isArray(layers)) {
        const details = layers.filter(layer => ['complex_detail', 'redevelopment_detail'].includes(layer?.id))
        if (details.length > 1) throw new ComplexLinkError(false, true)
        const layer = details[0]
        if (layer?.id === 'redevelopment_detail') {
          const id = layer.params?.redevelopmentAreaNo
          if ((typeof id === 'string' || typeof id === 'number') && validId(String(id))) return {kind:'redevelopment', no:String(id)}
          throw new ComplexLinkError()
        }
        const id = layer?.id === 'complex_detail' ? layer.params?.complexId : undefined
        if (typeof id === 'string' || typeof id === 'number') number = String(id)
      }
    }
    if (number && validId(number)) return number
  } catch (error) {
    if (error instanceof ComplexLinkError) throw error
  }
  throw new ComplexLinkError()
}
