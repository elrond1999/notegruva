"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { errorMessage } from "@/lib/error-message"
import type { GatherAnswer, GatherLine, GatherRequest, GatherResult, GatherSet } from "@/lib/text-gather-types"
import {
  gatherQuestion,
  loadedAnswer,
  pickedTexts,
  setRequest,
  stagingRequest,
  togglePick,
  type GatherChoice,
  type GatherQuestion,
  type PickedLine,
} from "./text-gather-model"

export type Gathered = Extract<GatherResult, { ok: true }>

/** What a page with a lightbox gives it, so a tap on a line gathers pages. */
export interface TextGatherHost {
  /** The set on screen, or null in the staging area. */
  onSet: string | null
  loadLines: (fileId: string, signal: AbortSignal) => Promise<GatherLine[]>
  count: (fileId: string, texts: string[]) => Promise<GatherAnswer | null>
  gather: (request: GatherRequest) => Promise<GatherResult>
  /** The pages have moved. The lightbox closes by itself. */
  onGathered: (result: Gathered) => void
}

/** Null where lines cannot be tapped. A context, since a set's page opens the
 *  lightbox from four places. */
export const TextGatherContext = createContext<TextGatherHost | null>(null)

/** A page turned past is not asked about. */
const SETTLE_MS = 250
/** After the last letter typed in a picked text. */
const TYPING_MS = 400

const NO_LINES: GatherLine[] = []
const START: GatherChoice = { unsorted: true, sets: new Set() }

export interface TextGather {
  onSet: boolean
  lines: GatherLine[]
  picks: PickedLine[]
  texts: string[]
  answer: GatherAnswer | null
  choice: GatherChoice
  /** Which button is working: "here", "new" or a set's id. */
  busy: string | null
  error: string | null
  /** The pages changed since they were counted, so nothing moved. */
  changed: boolean
  question: GatherQuestion | null
  toggleLine: (line: number) => void
  editText: (line: number, text: string) => void
  removeLine: (line: number) => void
  setUnsorted: (on: boolean) => void
  setTicked: (noteSetId: string, on: boolean) => void
  gatherHere: () => void
  gatherInto: (set: GatherSet | null) => void
  answerQuestion: (yes: boolean) => void
  close: () => void
}

/**
 * The lines of the page on screen and what is picked on it. `fileId` is null
 * while its lines cannot be tapped (no host, an edited or unread image).
 */
export function useTextGather(fileId: string | null, onDone: () => void): TextGather {
  const host = useContext(TextGatherContext)
  const hostRef = useRef(host)
  hostRef.current = host
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone
  const pageId = host ? fileId : null

  const [loaded, setLoaded] = useState<{ fileId: string; lines: GatherLine[] } | null>(null)
  const cache = useRef(new Map<string, GatherLine[]>())
  const [picks, setPicks] = useState<PickedLine[]>([])
  const [counted, setCounted] = useState<{ key: string; answer: GatherAnswer } | null>(null)
  const [choice, setChoice] = useState<GatherChoice>(START)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  const [asked, setAsked] = useState<{ request: GatherRequest; button: string } | null>(null)

  const close = useCallback(() => {
    setPicks([])
    setCounted(null)
    setChoice(START)
    setError(null)
    setChanged(false)
    setAsked(null)
  }, [])

  useEffect(() => {
    close()
    if (!pageId) return
    const known = cache.current.get(pageId)
    if (known) return setLoaded({ fileId: pageId, lines: known })
    const abort = new AbortController()
    const timer = setTimeout(() => {
      hostRef.current
        ?.loadLines(pageId, abort.signal)
        .then((lines) => {
          if (abort.signal.aborted) return
          cache.current.set(pageId, lines)
          setLoaded({ fileId: pageId, lines })
        })
        // Without its lines the page just cannot be tapped.
        .catch(() => undefined)
    }, SETTLE_MS)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [pageId, close])

  const lines = pageId && loaded?.fileId === pageId ? loaded.lines : NO_LINES
  const texts = pickedTexts(picks)
  const key = JSON.stringify([pageId, ...texts])
  const known = loadedAnswer(picks, lines)
  // An answer from the server is newer than the one that came with the page.
  const answer = counted?.key === key ? counted.answer : known
  const missing = pageId !== null && texts.length > 0 && answer === null

  useEffect(() => {
    if (!missing || !pageId) return
    let current = true
    const timer = setTimeout(() => {
      hostRef.current
        ?.count(pageId, (JSON.parse(key) as string[]).slice(1))
        .then((next) => {
          if (current && next) setCounted({ key, answer: next })
        })
        .catch((err: unknown) => {
          if (current) setError(errorMessage(err, "Kunne ikke telle sidene"))
        })
    }, TYPING_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [missing, pageId, key])

  const pick = useCallback((change: (picks: PickedLine[]) => PickedLine[]) => {
    setPicks(change)
    setError(null)
    setChanged(false)
  }, [])

  const send = async (request: GatherRequest, button: string) => {
    if (!host) return
    setAsked(null)
    setBusy(button)
    setError(null)
    try {
      const result = await host.gather(request)
      if ("ok" in result) {
        cache.current.clear()
        close()
        onDoneRef.current()
        host.onGathered(result)
      } else if ("changed" in result) {
        setCounted({ key, answer: result.changed })
        setChanged(true)
      } else if ("needsConfirmation" in result) {
        setAsked({ request, button })
      } else {
        setError(result.error)
      }
    } catch (err) {
      setError(errorMessage(err, "Kunne ikke hente sidene"))
    } finally {
      setBusy(null)
    }
  }

  return {
    onSet: host?.onSet != null,
    lines,
    picks,
    texts,
    answer,
    choice,
    busy,
    error,
    changed,
    question: asked && answer ? gatherQuestion(answer, asked.request, host?.onSet != null) : null,
    toggleLine: (line) => {
      const text = lines[line]?.text
      if (text !== undefined && !busy) pick((prev) => togglePick(prev, line, text))
    },
    editText: (line, text) => pick((prev) => prev.map((p) => (p.line === line ? { ...p, text } : p))),
    removeLine: (line) => pick((prev) => prev.filter((p) => p.line !== line)),
    setUnsorted: (unsorted) => setChoice((prev) => ({ ...prev, unsorted })),
    setTicked: (id, on) =>
      setChoice((prev) => {
        const sets = new Set(prev.sets)
        if (on) sets.add(id)
        else sets.delete(id)
        return { ...prev, sets }
      }),
    gatherHere: () => {
      if (host?.onSet && pageId && answer) void send(setRequest(host.onSet, pageId, texts, answer, choice), "here")
    },
    gatherInto: (set) => {
      if (pageId && answer) void send(stagingRequest(pageId, texts, answer, set), set?.id ?? "new")
    },
    answerQuestion: (yes) => {
      if (yes && asked) void send({ ...asked.request, confirmed: true }, asked.button)
      else setAsked(null)
    },
    close,
  }
}
