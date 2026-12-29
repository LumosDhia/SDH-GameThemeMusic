import { themeAudios } from './bootMusic'

/*
 * Rotating hero pictures, and a trailer in the hero area when left idle.
 *
 * Files live in userdata/<id>/config/grid, which Steam serves as /customimages:
 *   <appid>_slide1.jpg, <appid>_slide2.jpg, ...  pictures, numbered without gaps
 *   <appid>_trailer.png                          an H.264 MP4 (Steam only serves
 *                                                image extensions from there)
 */
const BASE = 'https://steamloopback.host/customimages/'
const SLIDE_MS = 7000
const IDLE_MS = 60000
const HERO =
  /(?:customimages\/|libraryhero\/|assets\/)(\d+)(?:_hero\.|_slide\d+\.|\/(?:[^/?]+\/)?library_hero\.)/
const INPUT_EVENTS = [
  'vgp_onbuttondown',
  'vgp_onbuttonup',
  'vgp_onok',
  'vgp_oncancel',
  'vgp_ondirection',
  'keydown',
  'pointerdown',
  'touchstart',
  'click'
]

const exists = async (file: string) => {
  try {
    return (await fetch(BASE + file, { method: 'HEAD' })).ok
  } catch {
    return false
  }
}

export default function patchHeroShow(): () => void {
  const slides = new Map<number, { count: number; checkedAt: number }>()
  let index = 0
  let changedAt = Date.now()
  let inputAt = Date.now()
  let video: HTMLVideoElement | null = null
  let paused: HTMLAudioElement[] = []
  let listening: Window | null = null
  let busy = false
  let lastInput = ''

  const uiWindow = (): Window | undefined =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).SteamUIStore?.WindowStore?.GamepadUIMainWindowInstance
      ?.BrowserWindow

  const closeTrailer = () => {
    inputAt = Date.now()
    if (!video) return
    video.pause()
    video.remove()
    video = null
    paused.forEach((a) => a.src && a.play())
    paused = []
  }

  const onInput = (e: Event) => {
    lastInput = e.type
    closeTrailer()
  }

  const listen = (win: Window) => {
    if (listening === win) return
    INPUT_EVENTS.forEach((n) => listening?.removeEventListener(n, onInput, true))
    INPUT_EVENTS.forEach((n) => win.addEventListener(n, onInput, true))
    listening = win
  }

  const slideCount = async (appId: number) => {
    const known = slides.get(appId)
    if (known && Date.now() - known.checkedAt < 60000) return known.count
    let count = 0
    while (count < 30 && (await exists(`${appId}_slide${count + 1}.jpg`))) count++
    slides.set(appId, { count, checkedAt: Date.now() })
    return count
  }

  const show = (img: HTMLImageElement, url: string) => {
    img.style.transition = 'opacity 0.6s'
    img.style.opacity = '0'
    setTimeout(() => {
      img.src = url
      img.style.opacity = '1'
    }, 600)
  }

  // Plays on top of the hero picture, under Steam's own gradient and logo
  const playTrailer = (img: HTMLImageElement, appId: number) => {
    const parent = img.parentElement
    if (!parent) return
    paused = [...themeAudios].filter((a) => !a.paused)
    paused.forEach((a) => a.pause())
    const player = img.ownerDocument.createElement('video')
    player.src = `${BASE}${appId}_trailer.png`
    player.style.cssText = `position:absolute;left:${img.offsetLeft}px;top:${img.offsetTop}px;width:${img.offsetWidth}px;height:${img.offsetHeight}px;object-fit:cover;pointer-events:none`
    player.onended = closeTrailer
    player.onerror = closeTrailer
    img.after(player)
    video = player
    player.play().catch(closeTrailer)
  }

  const tick = async () => {
    const win = uiWindow()
    if (!win) return
    listen(win)
    const doc = win.document

    const heroes = [...doc.querySelectorAll('img')]
      .map((img) => ({
        img,
        appId: Number(HERO.exec(img.src)?.[1] ?? 0),
        width: img.getBoundingClientRect().width
      }))
      .filter((h) => h.appId && h.width > 300)

    const running =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((window as any).SteamUIStore?.RunningApps?.length ?? 0) > 0
    if (running) {
      closeTrailer()
      return
    }

    if (video && (!video.isConnected || video.offsetWidth === 0)) closeTrailer()

    if (!video && Date.now() - changedAt >= SLIDE_MS) {
      changedAt = Date.now()
      index++
      for (const { img, appId } of heroes) {
        const count = await slideCount(appId)
        if (count > 1) show(img, `${BASE}${appId}_slide${(index % count) + 1}.jpg`)
      }
    }

    const current = heroes[0]
    if (
      !video &&
      current &&
      Date.now() - inputAt >= IDLE_MS &&
      doc.visibilityState === 'visible' &&
      (await exists(`${current.appId}_trailer.png`))
    ) {
      playTrailer(current.img, current.appId)
    }
  }

  const timer = setInterval(() => {
    if (busy) return
    busy = true
    tick()
      .catch(console.error)
      .finally(() => (busy = false))
  }, 1000)

  // For checking over the CEF console why the trailer did or did not start
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(window as any).__heroShow = () => ({
    idle: Math.round((Date.now() - inputAt) / 1000),
    lastInput,
    playing: !!video
  })

  // Not in the SteamClient typings
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pad = (SteamClient as any).Input.RegisterForControllerInputMessages(() => {
    lastInput = 'controller'
    closeTrailer()
  })

  return () => {
    clearInterval(timer)
    closeTrailer()
    pad?.unregister()
    INPUT_EVENTS.forEach((n) => listening?.removeEventListener(n, onInput, true))
  }
}
