import { call } from '@decky/api'
import { getCache } from '../cache/musicCache'

/** Every theme player element, so the boot music can take over a playing one */
export const themeAudios = new Set<HTMLAudioElement>()
/** Elements kept alive across a game launch: the player must not stop them */
export const heldAudios = new Set<HTMLAudioElement>()

const MAX_BOOT_MS = 90000

/**
 * Keep the theme playing while a game starts and fade it out once the game
 * window has focus.
 */
export default function patchBootMusic(): () => void {
  let music: HTMLAudioElement | null = null
  let bootApp = 0
  let timer: ReturnType<typeof setInterval> | undefined

  const stop = () => {
    clearInterval(timer)
    const fading = music
    music = null
    bootApp = 0
    if (!fading) return
    const step = fading.volume / 15
    const fade = setInterval(() => {
      if (step > 0 && fading.volume > step) {
        fading.volume -= step
        return
      }
      clearInterval(fade)
      fading.pause()
      fading.src = ''
      heldAudios.delete(fading)
      themeAudios.delete(fading)
    }, 100)
  }

  const start = async (appId: number) => {
    stop()
    bootApp = appId
    // Take over the element that is already playing so the song does not restart.
    // This has to happen before any await, the game page unmounts right away.
    const playing = [...themeAudios].find((a) => !a.paused)
    if (playing) {
      heldAudios.add(playing)
      music = playing
    } else {
      const cache = await getCache(appId)
      if (!cache?.videoId) return
      const url = await call<[string], string | null>(
        'single_yt_url',
        cache.videoId
      )
      if (!url || bootApp !== appId) return
      const settings = await call<[string, object], { volume?: number }>(
        'get_setting',
        'settings',
        { volume: 1 }
      )
      music = new Audio(url)
      music.loop = true
      music.volume = cache.volume ?? settings?.volume ?? 1
      heldAudios.add(music)
      await music.play()
    }
    const startedAt = Date.now()
    timer = setInterval(() => {
      themeAudios.forEach((a) => !heldAudios.has(a) && a.pause())
      if (Date.now() - startedAt > MAX_BOOT_MS) stop()
    }, 500)
  }

  const launch = SteamClient.Apps.RegisterForGameActionStart(
    (_: number, gameId: string, action: string) => {
      if (action !== 'LaunchApp') return
      const id = BigInt(gameId)
      start(Number(id > 0xffffffffn ? id >> 32n : id)).catch(console.error)
    }
  )
  // Not in the SteamClient typings
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const focus = (SteamClient as any).System.UI.RegisterForFocusChangeEvents(
    (e: { focusedApp?: { appid: number } }) => {
      if (bootApp && e.focusedApp?.appid === bootApp) stop()
    }
  )
  const lifetime =
    SteamClient.GameSessions.RegisterForAppLifetimeNotifications(
      (n: AppState) => {
        if (!n.bRunning && n.unAppID === bootApp) stop()
      }
    )

  return () => {
    stop()
    launch.unregister()
    focus.unregister()
    lifetime.unregister()
  }
}
