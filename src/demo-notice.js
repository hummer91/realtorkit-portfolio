// Public copy: marks every page as a demo and keeps fictional article links from opening
// real listing pages.
const style = document.createElement('style')
style.textContent = `.demo-ribbon{position:relative;z-index:50;margin:0;padding:6px 12px;background:#fff4d6;color:#5c4400;border-bottom:1px solid #e8d28f;font:13px/1.4 system-ui,sans-serif;text-align:center}
.demo-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:60;max-width:min(92vw,420px);padding:10px 14px;border-radius:8px;background:#222;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px #0003}`
document.head.append(style)
const ribbon = document.createElement('p')
ribbon.className = 'demo-ribbon'
ribbon.textContent = '가상의 데이터로 만든 데모입니다. 단지·매물·중개사·고객은 모두 지어낸 값입니다.'
document.body.prepend(ribbon)
fetch('/api/demo/info').then(r => r.json()).then(({ reset_minutes: minutes }) => {
  if (minutes > 0) ribbon.textContent += ` 입력한 내용은 ${minutes % 60 ? `${minutes}분` : `${minutes / 60}시간`}마다 처음 상태로 돌아갑니다.`
}).catch(() => {})

let timer
document.addEventListener('click', event => {
  const link = event.target.closest?.('a[href^="https://fin.land.naver.com/"],a[href^="https://new.land.naver.com/"]')
  if (!link) return
  event.preventDefault()
  document.querySelector('.demo-toast')?.remove()
  const toast = document.createElement('p')
  toast.className = 'demo-toast'
  toast.setAttribute('role', 'status')
  toast.textContent = '데모 매물이라 연결된 네이버 매물 페이지가 없어요. 운영에서는 이 링크가 실제 매물 페이지를 엽니다.'
  document.body.append(toast)
  clearTimeout(timer)
  timer = setTimeout(() => toast.remove(), 3500)
}, true)
