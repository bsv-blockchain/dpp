import { readFileSync } from 'node:fs'
import { beforeAll, expect, it } from 'vitest'
import { reviewComponents } from '../../oneColor/components.js'
import { assembly } from './components.js'
import { prepareGs1 } from './inspection.js'

const fixture = assembly()
beforeAll(prepareGs1)

it('links both wheels to a continuing bicycle without closing any history', async () => {
  const { policy, histories, changes } = await fixture
  const pinned = JSON.parse(readFileSync(new URL('./allocation/assembly.json', import.meta.url), 'utf8'))
  expect({ policy, histories, changes }).toEqual(pinned)
  const first = reviewComponents(policy, histories, changes)
  expect(first).toMatchObject({ status: 'verified', intervals: [
    { component: policy.items[1].passportId, until: changes[1].change.event.eventTime },
    { component: policy.items[2].passportId, parent: policy.items[0].passportId },
  ] })
  expect(first.intervals[1].until).toBeUndefined()
  expect(histories.map(h => h.transactions.length)).toEqual([1, 1, 1])
  expect(reviewComponents(policy, histories, [...changes, ...changes].reverse())).toEqual(first)
  expect(reviewComponents(policy, histories, changes.slice(1)).status).toBe('incomplete')
  expect(reviewComponents(policy, histories, changes, '/unavailable/epcis').status).toBe('incomplete')
})

it('requires both controllers, prevents cycles and distinguishes a new installation from replay', async () => {
  const { policy, histories, changes, decide } = await fixture
  const plus = async (next: Awaited<ReturnType<typeof decide>>) => reviewComponents({
    ...policy, eventIds: [...policy.eventIds, next.change.event.eventID],
  }, histories, [...changes, next])
  expect((await plus(await decide(30, 2, 0))).reason).toBe('cyclic-relationship')
  expect((await plus(await decide(30, 1, 2))).reason).toBe('already-installed')
  expect((await plus(await decide(30, 0, 2, changes[0].change.event.eventID))).reason).toBe('wrong-installation')
  expect((await plus(await decide(30, 0, 1))).intervals).toHaveLength(3)
  const wrong = structuredClone(changes)
  wrong[1].parentSignature = wrong[1].componentSignature
  expect(reviewComponents(policy, histories, wrong).reason).toBe('bad-component-signature')
  const conflict = await decide(10, 0, 2)
  expect(reviewComponents(policy, histories, [...changes, conflict]).reason).toBe('conflicting-event')
})
