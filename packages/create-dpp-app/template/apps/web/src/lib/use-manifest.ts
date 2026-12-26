// The names, sections and units of a profile that lists its own fields, for
// the pages that show the values afterwards. A passport's payload holds the
// values alone, so the rest is read from the profile the passport names.
import { api } from './api'
import { manifestReading, type ManifestReading } from './record'
import { useLoad } from './use-load'

/** Until the profile is read, and for one this app no longer holds, every field goes by its key. */
export function useManifest(profileId: string | undefined): ManifestReading & { loading: boolean } {
  const profile = useLoad(() => (profileId == null ? Promise.resolve(undefined) : api.profile(profileId)), [profileId])
  return { ...manifestReading(profile.data), loading: profileId != null && profile.loading }
}
