// The units a profile's fields are entered in, for the pages that show the
// values afterwards. A passport's payload holds the number alone, so the unit
// is read from the profile the passport names.
import { api } from './api'
import { useLoad } from './use-load'

/** The unit of each field that has one, by the field's key. Empty until the profile is read, when it is not one this app holds, or for a profile held by a binding, whose document carries its own units. */
export function useUnits(profileId: string | undefined): Record<string, string> {
  const profile = useLoad(() => (profileId == null ? Promise.resolve(undefined) : api.profile(profileId)), [profileId])
  if (profile.data?.format !== 'manifest') return {}
  return Object.fromEntries(profile.data.fields.flatMap((field) => (field.unit == null ? [] : [[field.key, field.unit]])))
}
