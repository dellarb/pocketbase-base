import { useEffect } from 'react'
import { useLocation } from 'react-router'
import { isFormDirty } from './formDirty'
import { isMutating } from './mutationGate'
import { alreadyReloadedFor, CURRENT_BUILD, deployedBuild, markReloadFor } from './version'

/**
 * Reloads the tab onto a newly deployed front end when the user navigates, and
 * lands them on the page they asked for.
 *
 * The reload is only ever done on a *navigation*, never on a click that saves:
 * a save in flight (`isMutating`) or an open form with unsaved changes
 * (`isFormDirty`) defers it, because a reload there would destroy the user's
 * work. Navigation is the safe moment — the old page is about to be replaced
 * anyway, and the destination is a URL.
 *
 * "Replay their request" is therefore just the destination URL: a full page load
 * of the page they clicked through to. There is no click to re-simulate, so a
 * build that renamed a route or removed a record cannot replay something stale.
 * `location.replace` is used rather than setting `href` so the reloaded page
 * does not leave the superseded build in the back-button history.
 */
export function useVersionCheck(): void {
  const { pathname, search, hash } = useLocation()

  useEffect(() => {
    // Do not pull the page out from under a save or an unsaved form.
    if (isMutating() || isFormDirty()) return

    let active = true
    const target = `${pathname}${search}${hash}`
    void deployedBuild().then((deployed) => {
      if (!active || !deployed) return
      if (deployed === CURRENT_BUILD) return
      // Already reloaded once for this build and it still reports the old one:
      // the new bundle is not being served (CDN lag, failed deploy). Reloading
      // again would loop, so wait for the next deploy instead.
      if (alreadyReloadedFor(deployed)) return
      markReloadFor(deployed)
      window.location.replace(target)
    })
    return () => {
      active = false
    }
  }, [pathname, search, hash])
}

/** Manual reload, for a drift the automatic path declined to act on. */
export function reloadForLatestVersion(): void {
  void deployedBuild().then((deployed) => {
    if (deployed) markReloadFor(deployed)
    window.location.reload()
  })
}
