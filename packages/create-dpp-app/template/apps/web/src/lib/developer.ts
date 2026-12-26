// What only someone developing this app sees: whether to show it, what each
// screen says about its own code, and how a file's name opens that file.
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { toast } from 'sonner'
import type { ReferenceKey } from '@/lib/references'
import { useHealth } from '@/lib/session'

/** Whether the developer's layer is shown: the app is served by the development server, or it is running the development session with no sign-in. */
export function useIsDeveloper(): boolean {
  const { health } = useHealth()
  return import.meta.env.DEV || health?.devSession != null
}

/** What a screen says about its own code. Every path is from the project's root. */
export interface ScreenNote {
  /** The file the screen is in. */
  page: string
  title: string
  /** One or two sentences. The rest is in the flow and the lists. */
  summary?: ReactNode
  /** What calls what, in order, each with a few words. */
  flow?: Array<[name: string, note: string]>
  /** Commands to run, each with a few words on what it does. */
  commands?: Array<[command: string, what: string]>
  /** Other files to open, each with a few words on what it holds. */
  files?: Array<[path: string, what: string]>
  /** The API routes behind the screen. */
  routes?: string[]
  /** Settings in `.env` that matter here. */
  settings?: string[]
  refs?: ReferenceKey[]
}

let current: ScreenNote | undefined
const listeners = new Set<() => void>()

function show(note: ScreenNote | undefined): void {
  current = note
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The note of the screen being shown, if it has one. */
export const useScreenNote = (): ScreenNote | undefined => useSyncExternalStore(subscribe, () => current)

/** Make this the note of the screen while the caller is on it. */
export function useShowNote(note: ScreenNote): void {
  useEffect(() => {
    show(note)
    return () => {
      if (current === note) show(undefined)
    }
  })
}

/** Whether a press can open this path in an editor. Only the development server can do it, and only for a file. */
export const canOpen = (path: string): boolean => import.meta.env.DEV && !path.endsWith('/')

/** Open a file of this project in the developer's editor. `section` is the heading to look for in a document. */
export async function openInEditor(path: string, section?: string): Promise<void> {
  const name = path.slice(path.lastIndexOf('/') + 1)
  try {
    // Vite answers this in development. It resolves the file from apps/web, where `npm run dev` starts it.
    const answer = await fetch(`/__open-in-editor?file=${encodeURIComponent(`../../${path}`)}`)
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`)
    // The answer does not say whether an editor was found. When none was, Vite prints why.
    toast(`Opening ${name} in your editor`, {
      description: `${section == null ? '' : `Find the heading “${section}”. `}If nothing opens, check the terminal running the app.`,
    })
  } catch {
    toast.error(`${name} couldn’t be opened`, { description: 'Check that npm run dev is still running.' })
  }
}
